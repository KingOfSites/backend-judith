import { MessageRole, ModelTier, User } from "@prisma/client";
import { prisma } from "../db/client.js";
import { carregarRegras } from "../regras/repository.js";
import { planejarTurno, PlanoTurno } from "../regras/fluxo.js";
import { pedidoDocumentoNovo, pedidoSoDoPdf, reaproveitaDados } from "../regras/pedido.js";
import { isPedidoHumano, registrarPedidoHumano } from "./humano.js";
import { getKnowledgeContext } from "./conhecimento.js";
import { askJudith, ChatTurn } from "./claude.js";
import { processarOnboarding } from "./onboarding/flow.js";
import { carregarTextosOnboarding, nomeParaSaudacao, preencher, TEXTOS_RESERVA } from "./onboarding/textos.js";
import { checarCota, registrarUso, trialVencido } from "./quota.js";
import { routeIntent } from "./router.js";
import { classificarIntencao, MENSAGEM_FORA_DO_ESCOPO_RESERVA } from "./intencao.js";
import { KnowledgeSearchError, knowledgeMessage, motivoRetida } from "../knowledge/errors.js";
import { respostaSmalltalk, smalltalk, tipoSmalltalk } from "./smalltalk.js";
import { createHash } from "node:crypto";
import { AREAS, Area } from "../knowledge/areas.js";
import { ehMesmaDuvida } from "./cota-duvida.js";
import { Leitura, LeituraCodigo, MENSAGEM_LEITURA, montarMensagemComDocumento } from "./leitura.js";
import { contratoNaoSeparado, DocumentoExtraido, extrairDocumento, gerarPdf, nomeDoArquivo, semMarcas } from "./pdf.js";
import type { Citacao } from "../evolution/types.js";
import {
  confirmacaoPendente, confirmarCancelamento, desistirCancelamento, desistirExclusaoDados, iniciarCancelamento,
  isConfirmacao, isDesistenciaExclusao, isNegativa, isPedidoCancelamento, isPedidoExclusaoDados, limparConfirmacao, pedirExclusaoDados,
} from "./cancelamento.js";
import {
  criarLembrete, extrairLembrete, isPedidoAvulso, isPedidoCota, isPedidoLembretes, listarLembretes, pediuEmTexto, respostaSemPlano, resumoCota,
} from "./autoatendimento.js";
import { mensagemTrivial } from "./fila.js";

// Só usada se o fundador não tiver definido a mensagem no Admin (Classificadores e desvio).
export const MENSAGEM_ANEXO_RESERVA =
  "Não consegui ler esse arquivo agora. Pode mandar de novo em instantes, ou copiar e colar o texto do documento na conversa? Nada foi descontado da sua cota. 🙂";

// Mensagem de entrega do documento. Hoje é editada em Onboarding (entregaDocumento); a chave antiga
// de Regras (mensagemEntregaDocumento) continua valendo se for a única preenchida.
export const MENSAGEM_ENTREGA_RESERVA = TEXTOS_RESERVA.entregaDocumento;

// Limite de histórico de sessão (Seção 4.5 do briefing v6): 8 turnos cheios.
const TURN_WINDOW = 8;
// Janela de sessão: após 30 min sem mensagem, abre nova sessão. Com pendência, a sessão segue aberta
// por mais tempo, sem cobrar de novo: dúvida em andamento por 2 h, documento (análise ou redação) em
// andamento por 72 h. Espec v2.1 §5 do fundador; em 26/11/2026 a resposta à pergunta de esclarecimento,
// 47 min depois, caiu em sessão nova e cobrou outra dúvida.
const SESSION_IDLE_MIN = 30;
export const PENDENTE_DUVIDA_MIN = 2 * 60;
export const PENDENTE_DOCUMENTO_MIN = 72 * 60;

export function sessaoAberta(s: { lastSeenAt?: Date | null; fluxo?: string | null; duvidaCobradaEm?: Date | null }, agora = Date.now()): boolean {
  if (!s.lastSeenAt) return true;
  const parada = (agora - new Date(s.lastSeenAt).getTime()) / 60_000;
  if (parada <= SESSION_IDLE_MIN) return true;
  if (s.fluxo && parada <= PENDENTE_DOCUMENTO_MIN) return true;
  if (s.duvidaCobradaEm && parada <= PENDENTE_DUVIDA_MIN) return true;
  return false;
}

async function getOrCreateActiveSession(userId: string) {
  const recent = await prisma.session.findFirst({
    where: { userId, closed: false },
    orderBy: { lastSeenAt: "desc" },
  });
  if (recent && sessaoAberta(recent)) return recent;
  return prisma.session.create({ data: { userId } });
}

type TurnoSalvo = ChatTurn & { createdAt?: Date; funcao?: string; clarify?: boolean; novoDocumento?: boolean; meta?: unknown };

async function loadHistory(sessionId: string): Promise<TurnoSalvo[]> {
  const recent = await prisma.message.findMany({
    where: { sessionId, role: { in: [MessageRole.USER, MessageRole.ASSISTANT] } },
    orderBy: { createdAt: "desc" },
    take: TURN_WINDOW * 2,
  });
  return recent
    .reverse()
    // Aviso de resposta retida (meta.retida) fica na conversa do painel, mas não é fala da JUDITH pro modelo.
    .filter((m) => !(m.meta && typeof m.meta === "object" && "retida" in (m.meta as object)))
    .map((m) => {
      const meta = m.meta && typeof m.meta === "object" ? (m.meta as { funcao?: unknown; clarify?: unknown; novoDocumento?: unknown }) : {};
      return {
        role: m.role === MessageRole.USER ? ("user" as const) : ("assistant" as const),
        content: m.content,
        createdAt: m.createdAt,
        meta: m.meta,
        ...(typeof meta.funcao === "string" ? { funcao: meta.funcao } : {}),
        ...(meta.clarify === true ? { clarify: true } : {}),
        ...(meta.novoDocumento === true ? { novoDocumento: true } : {}),
      };
    });
}

// Conversa do documento atual: começa na mensagem que pediu o último documento novo da sessão. O contrato
// anterior não entra no seguinte (e não é pago de novo em tokens a cada mensagem).
function historicoDoDocumento(history: TurnoSalvo[]): TurnoSalvo[] {
  let i = history.length - 1;
  while (i >= 0 && !history[i]!.novoDocumento) i--;
  return i < 0 ? history : history.slice(i > 0 && history[i - 1]!.role === "user" ? i - 1 : i);
}

type DocumentoSalvo = { titulo: string; texto: string };

// O documento separado fica gravado na mensagem; mensagem antiga, sem ele, é lida de novo.
function documentoDaMensagem(m: { content: string; meta?: unknown }): DocumentoExtraido | null {
  const salvo = m.meta && typeof m.meta === "object" ? (m.meta as { documento?: Partial<DocumentoSalvo> }).documento : undefined;
  if (typeof salvo?.texto === "string" && typeof salvo.titulo === "string") return { documento: salvo.texto, titulo: salvo.titulo, antes: "", depois: "" };
  return extrairDocumento(m.content);
}

// Último documento que a JUDITH redigiu para este cliente: nesta sessão ou nas últimas 72 h. Resposta de
// análise e de dúvida não conta, mesmo citando cláusulas.
async function ultimoDocumento(userId: string, sessionId: string, history: TurnoSalvo[]): Promise<DocumentoExtraido | null> {
  // Para (null) em vez de seguir para trás quando o documento mais novo ainda não saiu ou não deu para separar:
  // em 09/12/2026 o PDF saiu com o contrato de dois dias antes. Sem documento, o modelo escreve de novo.
  const achar = (itens: { content: string; meta?: unknown }[]): DocumentoExtraido | null | undefined => {
    for (const m of itens) {
      const meta = (m.meta && typeof m.meta === "object" ? m.meta : {}) as { funcao?: unknown; documento?: DocumentoSalvo; abriuDocumento?: unknown };
      if (meta.funcao && meta.funcao !== "redacao") continue;
      const d = documentoDaMensagem(m);
      if (d) return d;
      if (meta.abriuDocumento === true || contratoNaoSeparado(m.content)) return null;
    }
    return undefined;
  };
  const naJanela = achar([...history].reverse().filter(h => h.role === "assistant"));
  if (naJanela !== undefined) return naJanela;
  const antigas = await prisma.message.findMany({
    where: { role: MessageRole.ASSISTANT, OR: [{ sessionId }, { session: { userId }, createdAt: { gte: new Date(Date.now() - PENDENTE_DOCUMENTO_MIN * 60_000) } }] },
    orderBy: { createdAt: "desc" }, take: 40, select: { content: true, meta: true },
  }).catch(() => []);
  return achar(antigas) ?? null;
}

// O modelo escreve "o PDF foi gerado e enviado" sem ter como anexar nada (09/12/2026).
const DIZ_QUE_MANDOU_PDF = /\b(?:pdf|arquivo)\b[^.!?\n]{0,60}\b(?:gerad[oa]|enviad[oa]|anexad[oa]|pronto|em anexo|a[ií] est[áa])|\b(?:gerei|enviei|mandei|anexei|segue|aqui est[áa])\b[^.!?\n]{0,40}\bpdf\b/i;
const MENSAGEM_SEM_PDF = "Não encontrei um documento pronto nesta conversa para gerar o PDF. Me diz qual documento você quer que eu escreva, ou cola o texto aqui, que eu preparo. Nada foi descontado da sua cota. 🙂";

// Análise cobra pelo documento, não pelo pedido: arquivo lido com texto de verdade ou texto colado com corpo
// de documento (cláusulas coladas contam). Em 01/12/2026 um print de conversa (186 caracteres) cobrou uma análise.
export const MINIMO_DOCUMENTO = 300;
export function temDocumentoParaAnalise(texto: string, anexo: { caracteres: number } | null): boolean {
  if (anexo) return anexo.caracteres >= MINIMO_DOCUMENTO;
  const t = texto.replace(/\s+/g, " ").trim();
  return t.length >= MINIMO_DOCUMENTO || (t.match(/\bcl[áa]usulas?\b|\bart(?:igo)?s?\.?\s*\d/giu) ?? []).length >= 2;
}

// Área usada na pergunta anterior mais recente desta sessão (dentro da mesma janela de
// histórico). O rastro de cada pergunta é gravado com o id da mensagem do usuário.
async function loadPreviousArea(sessionId: string): Promise<Area | null> {
  const questions = await prisma.message.findMany({
    where: { sessionId, role: MessageRole.USER },
    orderBy: { createdAt: "desc" },
    take: TURN_WINDOW,
    select: { id: true },
  });
  if (!questions.length) return null;
  const traces = await prisma.knowledgeInteraction.findMany({ where: { id: { in: questions.map(q => q.id) } } });
  for (const q of questions) {
    const area = (traces.find(t => t.id === q.id)?.payload as { area?: unknown } | undefined)?.area;
    if (typeof area === "string" && AREAS.includes(area as Area)) return area as Area;
  }
  return null;
}

// Arquivo recebido: lido (texto do documento) ou não lido (motivo).
export type AnexoInput = { leitura: Leitura; fileName?: string } | { erro: LeituraCodigo };

export type HandleInput = {
  whatsappNumber: string;
  pushName?: string;
  text: string;
  hasAttachment: boolean;
  anexo?: AnexoInput;
  messageId?: string;
  // Mensagem citada ("responder" no WhatsApp): diz de qual documento ou pergunta o cliente está falando.
  citacao?: Citacao;
};

// textoAntes: o que o modelo escreveu em volta do documento ("Segue o recibo", "deixei o endereço a preencher");
// vai como mensagem antes do PDF. texto: o documento em si, se o envio do arquivo falhar.
export type DocumentoPronto = { pdf: Buffer; fileName: string; titulo: string; mensagemEntrega: string; texto: string; textoAntes?: string };

export type Autoatendimento = "cota" | "lembretes" | "lembrete_criado" | "avulso" | "sem_plano" | "fora_do_escopo" | "saudacao";

export type HandleOutput = {
  // Lista de mensagens pra mandar em sequência (WhatsApp-first style)
  replies: string[];
  sessionId?: string;
  userId: string;
  modelUsed?: string;
  knowledgeFailure?: string;
  // Resposta da base (função dúvida): a última mensagem de replies pode receber 👍/👎.
  feedbackInteractionId?: string;
  // Turno resolvido sem modelo: arquivo que não foi lido, pedido de humano, cancelamento, exclusão.
  anexoNaoLido?: boolean;
  pedidoHumano?: boolean;
  cancelamento?: "pedido" | "confirmado" | "desistiu";
  exclusaoDados?: "pedido" | "desistiu";
  // Turno resolvido sem modelo: cota, lembretes, avulso, sem plano, fora do escopo.
  autoatendimento?: Autoatendimento;
  // Mensagem sem pedido (".", emoji, "ok"): ignorada, sem resposta, sem modelo e sem cota.
  trivial?: boolean;
  // IA pausada pela equipe (atendimento humano): a mensagem é guardada e ninguém responde por aqui.
  pausado?: boolean;
  // Documento redigido: vai como PDF com a mensagem de encerramento no lugar do texto.
  documento?: DocumentoPronto;
  // Documento redigido entregue em texto (a pedido do cliente ou PDF indisponível): texto + entrega.
  entregaEmTexto?: boolean;
  // Intenção lida pelo classificador editável (ou "palavras-chave" quando ele falhou/não rodou).
  intencao?: { valor: string; origem: string };
  // Rastro das Regras de Composição/Análise: o que subiu neste turno (vai pro log).
  regras?: {
    funcao: string;
    tipo: string | null;
    desvio: boolean;
    cobrou: boolean;
    motivo: string;
    trocouDeFluxo?: boolean;
    usadas: string[];
    ausentes?: string[];
    cortadas?: string[];
  };
  // Cota: se este turno consumiu e por quê (dúvida por tema).
  cota?: { cobrou: boolean; motivo: string };
};

function idEstavel(user: User, messageId?: string): string | undefined {
  return messageId ? createHash("sha256").update(JSON.stringify([user.id, messageId])).digest("hex") : undefined;
}

function duplicada(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "P2002";
}

// Turno resolvido sem modelo (humano, cancelamento, exclusão, autoatendimento): grava o par pergunta/resposta.
async function gravarTurnoFixo(user: User, sessionId: string, entrada: string, resposta: string, meta: Record<string, string | boolean>, messageId?: string): Promise<boolean> {
  const id = idEstavel(user, messageId);
  try {
    await prisma.message.create({ data: { ...(id ? { id } : {}), sessionId, role: MessageRole.USER, content: entrada } });
  } catch (error) {
    if (id && duplicada(error)) return false;
    throw error;
  }
  await prisma.message.create({ data: { sessionId, role: MessageRole.ASSISTANT, content: resposta, meta } });
  await prisma.session.update({ where: { id: sessionId }, data: { lastSeenAt: new Date() } });
  return true;
}

export async function handleInbound(input: HandleInput): Promise<HandleOutput> {
  // 1. Passa pelo onboarding primeiro
  const { user, resultado } = await processarOnboarding({
    whatsappNumber: input.whatsappNumber,
    pushName: input.pushName,
    texto: input.text || "(anexo)",
  });

  // IA pausada pela equipe (Painel → usuário → Atendimento humano): guarda a mensagem na sessão
  // para quem atende ler no painel e não responde nada. Vale até a hora marcada.
  if (user.iaPausadaAte && user.iaPausadaAte > new Date()) {
    const session = await getOrCreateActiveSession(user.id);
    const id = idEstavel(user, input.messageId);
    try {
      await prisma.message.create({ data: { ...(id ? { id } : {}), sessionId: session.id, role: MessageRole.USER, content: input.text || "(anexo)", meta: { pausado: true } } });
      await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    } catch (error) {
      if (!(id && duplicada(error))) throw error;
    }
    return { replies: [], userId: user.id, sessionId: session.id, pausado: true };
  }

  if (resultado.tipo === "responder") {
    // Onboarding cuidou do turno — não chama IA
    return {
      replies: resultado.mensagens,
      userId: user.id,
    };
  }

  // 2. Regras de Composição/Análise: só entram em cena quando há tipos cadastrados no Admin.
  //    Sem cadastro, o fluxo é exatamente o de antes.
  const regras = await carregarRegras();
  const textos = await carregarTextosOnboarding();

  // Arquivo que não pôde ser lido (formato, tamanho, sem texto ou falha): aviso sem modelo e
  // sem cota. Com leitura, o texto do documento entra no pipeline como análise.
  if (input.hasAttachment && (!input.anexo || "erro" in input.anexo)) {
    const codigo = input.anexo && "erro" in input.anexo ? input.anexo.erro : "FALHA";
    const mensagem = codigo === "FALHA" ? regras.config.mensagemAnexoNaoLido?.trim() || MENSAGEM_ANEXO_RESERVA : MENSAGEM_LEITURA[codigo];
    return { replies: [mensagem], userId: user.id, anexoNaoLido: true };
  }
  const anexoLido = input.anexo && "leitura" in input.anexo ? input.anexo : null;
  let texto = anexoLido ? montarMensagemComDocumento(resultado.mensagemParaIA === "(anexo)" ? "" : resultado.mensagemParaIA, anexoLido.leitura, anexoLido.fileName) : resultado.mensagemParaIA;

  const session = await getOrCreateActiveSession(user.id);
  const history = await loadHistory(session.id);
  const historyDoc = historicoDoDocumento(history);
  const fluxoAberto = regras.habilitadas && Boolean(session.fluxo);
  // Minutos parado desde a última mensagem; com fluxo aberto, uma pausa longa pesa no planejador.
  const pausaMin = session.lastSeenAt ? Math.max(0, (Date.now() - new Date(session.lastSeenAt).getTime()) / 60_000) : 0;

  // 3. Cancelamento em confirmação: SIM cancela, NÃO mantém, qualquer outra coisa segue normal.
  if (!anexoLido && confirmacaoPendente(user)) {
    if (isConfirmacao(texto)) {
      const mensagem = await confirmarCancelamento(user);
      await gravarTurnoFixo(user, session.id, texto, mensagem, { funcao: "cancelamento", etapa: "confirmado" }, input.messageId);
      return { replies: [mensagem], userId: user.id, sessionId: session.id, cancelamento: "confirmado" };
    }
    if (isNegativa(texto)) {
      const mensagem = await desistirCancelamento(user);
      await gravarTurnoFixo(user, session.id, texto, mensagem, { funcao: "cancelamento", etapa: "desistiu" }, input.messageId);
      return { replies: [mensagem], userId: user.id, sessionId: session.id, cancelamento: "desistiu" };
    }
    await limparConfirmacao(user);
  }

  // Onboarding deixou seguir — checa assinatura/cota antes de chamar IA.
  // Com documento em andamento, um "ok" é resposta da coleta, não conversa fiada.
  // A saudação de quem volta é editável em Onboarding (saudacaoRetorno).
  // Com documento em andamento só o cumprimento forte ("oi", "fala judith, bom dia") sai do fluxo.
  const commonReply = !anexoLido ? smalltalk(texto, { saudacao: preencher(textos.saudacaoRetorno, { nome: nomeParaSaudacao(user.nome) }), fluxoAberto }) : null;
  if (commonReply) return { replies: [commonReply], userId: user.id };

  // ".", "?", emoji, "ok": não há pedido. Nada de modelo, nada de cota, nenhuma resposta. Antes,
  // um "." no meio de uma análise refazia a análise e cobrava de novo.
  if (!anexoLido && mensagemTrivial(texto, fluxoAberto)) {
    return { replies: [], userId: user.id, sessionId: session.id, trivial: true };
  }

  // Turnos resolvidos sem modelo e sem cota.
  const fixo = async (mensagem: string, meta: Record<string, string>, extra: Partial<HandleOutput>): Promise<HandleOutput> => {
    await gravarTurnoFixo(user, session.id, texto, mensagem, meta, input.messageId);
    return { replies: [mensagem], userId: user.id, sessionId: session.id, ...extra };
  };

  // Esses pedidos valem mesmo com documento em andamento: em 01/12/2026 "quantas dúvidas restam?" com uma
  // análise aberta foi pro modelo e saiu retida. Nenhum deles se confunde com resposta de coleta.
  if (!anexoLido) {
    // Cancelar a assinatura da JUDITH: pede confirmação com o uso do mês. Sem modelo e sem cota.
    if (isPedidoCancelamento(texto)) return fixo(await iniciarCancelamento(user), { funcao: "cancelamento", etapa: "pedido" }, { cancelamento: "pedido" });
    // LGPD: exclusão dos dados (ou desistência dela).
    if (user.exclusaoSolicitadaEm && isDesistenciaExclusao(texto)) return fixo(await desistirExclusaoDados(user), { funcao: "exclusao", etapa: "desistiu" }, { exclusaoDados: "desistiu" });
    if (isPedidoExclusaoDados(texto)) return fixo(await pedirExclusaoDados(user), { funcao: "exclusao", etapa: "pedido" }, { exclusaoDados: "pedido" });
    // Pedido de atendimento humano: mensagem fixa com o canal, alerta no painel, sem modelo e sem cota.
    if (isPedidoHumano(texto)) {
      const mensagem = await registrarPedidoHumano({ userId: user.id, whatsappNumber: user.whatsappNumber, nome: user.nome, texto, mensagemConfigurada: regras.config.mensagemAtendimentoHumano });
      return fixo(mensagem, { funcao: "humano" }, { pedidoHumano: true });
    }
    // Autoatendimento: cota do mês, lembretes (ver e criar) e avulso sem plano.
    if (isPedidoCota(texto)) return fixo(await resumoCota(user), { funcao: "autoatendimento", tipo: "cota" }, { autoatendimento: "cota" });
    if (isPedidoLembretes(texto)) return fixo(await listarLembretes(user), { funcao: "autoatendimento", tipo: "lembretes" }, { autoatendimento: "lembretes" });
    const lembrete = extrairLembrete(texto);
    if (lembrete) return fixo(await criarLembrete(user, lembrete), { funcao: "autoatendimento", tipo: "lembrete_criado", titulo: lembrete.titulo }, { autoatendimento: "lembrete_criado" });
    if (isPedidoAvulso(texto)) return fixo(await respostaSemPlano(user, "duvida", "pedido_avulso"), { funcao: "autoatendimento", tipo: "avulso" }, { autoatendimento: "avulso" });
  }

  // "Consegue gerar o PDF?" de um documento já escrito: monta o arquivo aqui, sem modelo e sem cota. Antes a
  // pergunta ia pro modelo caro com o prompt inteiro e o contrato no histórico, só para ele escrever "pronto".
  const entregaDocumento = textos.entregaDocumento !== TEXTOS_RESERVA.entregaDocumento
    ? textos.entregaDocumento
    : regras.config.mensagemEntregaDocumento?.trim() || textos.entregaDocumento;
  if (!anexoLido && pedidoSoDoPdf(texto) && !pediuEmTexto(texto)) {
    const doc = await ultimoDocumento(user.id, session.id, history);
    if (doc) {
      try {
        const pdf = await gerarPdf(doc.documento, { titulo: doc.titulo, rodape: textos.rodapePdf });
        const fileName = nomeDoArquivo(doc.titulo);
        const nova = await gravarTurnoFixo(user, session.id, texto, `(PDF enviado: ${doc.titulo})`, { funcao: "redacao", entrega: "pdf", pdf: fileName, pdfDe: "resposta anterior", cobrou: false }, input.messageId);
        if (!nova) return { replies: [], userId: user.id, sessionId: session.id };
        return {
          replies: [], userId: user.id, sessionId: session.id, cota: { cobrou: false, motivo: "PDF de documento já redigido" },
          documento: { pdf, fileName, titulo: doc.titulo, mensagemEntrega: entregaDocumento, texto: doc.documento },
        };
      } catch (error) {
        console.warn(JSON.stringify({ msg: "redacao.pdf.falhou", erro: error instanceof Error ? error.message : String(error) }));
      }
    }
  }

  // Lido antes de juntar a mensagem citada, que pode trazer um pedido antigo. Com arquivo, o turno é análise.
  const pedidoNovo = !anexoLido && pedidoDocumentoNovo(texto);
  const manterConversa = reaproveitaDados(texto);

  // Resposta a uma mensagem citada (arrastada no WhatsApp): o trecho citado vai junto pro classificador,
  // pro planejador e pro modelo, pra saber de qual documento ou pergunta o cliente está falando. Em 26/11
  // o fundador respondeu à mensagem do recibo com os dados que faltavam e eles foram parar no contrato.
  if (input.citacao?.texto.trim() && !anexoLido) {
    const trecho = input.citacao.texto.trim().replace(/\s+/g, " ").slice(0, 400);
    texto = `${texto}\n\n(Em resposta a esta mensagem ${input.citacao.propria ? "anterior do próprio cliente" : "da JUDITH"}: "${trecho}")`;
  }

  // 4. Intenção: palavras-chave do router e, sem anexo nem fluxo aberto, o classificador editável
  //    (Regras → Classificadores). Ele decide dúvida / redação / análise / fora do escopo / saudação /
  //    conta; se falhar, valem as palavras-chave.
  let route = routeIntent({ text: texto, hasAttachment: Boolean(anexoLido) });
  let intencao: NonNullable<HandleOutput["intencao"]> = { valor: route.funcao, origem: "palavras-chave" };
  if (pedidoNovo) {
    // "Faz um contrato de..." nunca é dúvida, com ou sem documento aberto, diga o classificador o que disser.
    route = { ...route, funcao: "redacao", tier: ModelTier.SONNET, reason: "pedido de documento novo" };
    intencao = { valor: "redacao", origem: "pedido explícito" };
  } else if (!anexoLido && !fluxoAberto) {
    const lida = await classificarIntencao(regras.config, texto, history);
    if (lida.origem === "classificador") {
      intencao = { valor: lida.intencao, origem: "classificador" };
      if (lida.intencao === "fora_do_escopo") {
        const mensagem = regras.config.mensagemForaDoEscopo?.trim() || MENSAGEM_FORA_DO_ESCOPO_RESERVA;
        return fixo(mensagem, { funcao: "fora_do_escopo", intencao: "fora_do_escopo" }, { autoatendimento: "fora_do_escopo", intencao });
      }
      // Cumprimento ou pergunta sobre a própria conta que escapou dos detectores fixos: resposta fixa, sem cota.
      if (lida.intencao === "conta") {
        return fixo(await resumoCota(user), { funcao: "autoatendimento", tipo: "cota", intencao: "conta" }, { autoatendimento: "cota", intencao });
      }
      if (lida.intencao === "saudacao") {
        const tipo = tipoSmalltalk(texto) ?? (/\b(obrigad|brigad|valeu|agrade)/i.test(texto) ? "agradecimento" : "saudacao");
        const mensagem = respostaSmalltalk(tipo, { saudacao: preencher(textos.saudacaoRetorno, { nome: nomeParaSaudacao(user.nome) }) });
        return fixo(mensagem, { funcao: "saudacao", intencao: "saudacao" }, { autoatendimento: "saudacao", intencao });
      }
      if (lida.intencao !== route.funcao) {
        route = { ...route, funcao: lida.intencao, tier: lida.intencao === "duvida" ? route.tier : ModelTier.SONNET, reason: `classificador de intenção: ${lida.intencao}` };
      }
    }
  }

  let plano: PlanoTurno | null = null;
  if (regras.habilitadas) {
    plano = await planejarTurno({
      snapshot: regras,
      estado: { fluxo: session.fluxo, fluxoTipo: session.fluxoTipo, fluxoOcioso: session.fluxoOcioso, fluxoCobrado: session.fluxoCobrado },
      funcaoRoteada: route.funcao,
      texto,
      anteriores: historyDoc,
      pausaMin,
      pedidoNovo,
      arquivoNovo: Boolean(anexoLido && temDocumentoParaAnalise(texto, anexoLido.leitura)),
      documentoEntregue: historyDoc.some(h => h.role === "assistant" && h.funcao === "redacao" && documentoDaMensagem(h) !== null),
      ultimaFuncao: [...history].reverse().find(h => h.role === "assistant")?.funcao ?? null,
      lerIntencao: async () => {
        const lida = await classificarIntencao(regras.config, texto, history);
        if (lida.origem !== "classificador") return null;
        intencao = { valor: lida.intencao, origem: "classificador" };
        return lida.intencao;
      },
    });
    if (plano.funcao !== route.funcao) {
      route = { ...route, funcao: plano.funcao, tier: plano.funcao === "duvida" ? route.tier : ModelTier.SONNET, reason: plano.motivo };
    }

    if (plano.desvio) {
      // Desvio antes do modelo caro: mensagem fixa, sem chamada ao modelo e sem consumir cota.
      const desvioId = idEstavel(user, input.messageId);
      try {
        await prisma.message.create({ data: { ...(desvioId ? { id: desvioId } : {}), sessionId: session.id, role: MessageRole.USER, content: texto } });
      } catch (error) {
        if (desvioId && duplicada(error)) return { replies: [], userId: user.id, sessionId: session.id };
        throw error;
      }
      await prisma.message.create({ data: { sessionId: session.id, role: MessageRole.ASSISTANT, content: plano.desvio.mensagem } });
      await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(), ...plano.proximoEstado } });
      return {
        replies: [plano.desvio.mensagem],
        sessionId: session.id,
        userId: user.id,
        intencao,
        regras: { funcao: plano.funcao, tipo: plano.tipo, desvio: true, cobrou: false, usadas: [], motivo: plano.motivo },
      };
    }
  }

  // Cota é por documento (redação/análise) e por TEMA na dúvida: continuação da mesma dúvida,
  // resposta às perguntas de coleta e esclarecimentos não consomem de novo.
  let cobrar = plano ? plano.cobrar : true;
  let cotaMotivo = route.funcao === "duvida" ? "primeira dúvida da sessão" : "primeiro turno do documento";
  if (route.funcao === "duvida" && session.duvidaCobradaEm && session.duvidaTema) {
    // Pergunta em aberto (espec v2.1 §5): a última resposta da JUDITH terminou com uma pergunta ao cliente.
    // Resposta curta à pergunta de esclarecimento é continuação, sem consultar o classificador; nos demais
    // casos o classificador recebe a pergunta em aberto como dado.
    const ultima = [...history].reverse().find(h => h.role === "assistant");
    const pendente = ultima && (ultima.clarify || /\?\s*$/.test(ultima.content.trim())) ? ultima.content : null;
    const decisao = pendente && ultima?.clarify && texto.trim().length <= 200 && !/\?/.test(texto)
      ? { mesma: true, origem: "pendente" as const }
      : await ehMesmaDuvida(regras.config, session.duvidaTema, texto, history, pendente);
    if (decisao.mesma) {
      cobrar = false;
      cotaMotivo = decisao.origem === "falha" ? "classificador de tema indisponível: não cobra" : decisao.origem === "pendente" ? "resposta à pergunta em aberto" : "continuação da mesma dúvida";
    } else {
      cotaMotivo = "dúvida nova (tema diferente)";
    }
  } else if (!cobrar && plano) {
    cotaMotivo = "turno seguinte do mesmo documento";
  } else if (plano?.novoDocumento && route.funcao !== "duvida") {
    cotaMotivo = "documento novo na mesma conversa";
  }
  // Análise cobra pelo documento, não pelo pedido: "analisa esse contrato pra mim" sem arquivo é só a
  // abertura da coleta. Em 26/11/2026 o pedido e o documento cobraram duas análises.
  if (route.funcao === "analise" && cobrar && !temDocumentoParaAnalise(texto, anexoLido ? anexoLido.leitura : null)) {
    cobrar = false;
    cotaMotivo = "pedido de análise sem documento: cobra quando o documento chegar";
  }
  // fluxoCobrado registra o que foi cobrado de fato: o pedido sem documento deixa o fluxo aberto e ainda
  // não cobrado; o documento, quando chegar, cobra.
  const proximoEstadoFluxo = plano ? { ...plano.proximoEstado, ...(plano.proximoEstado.fluxo && plano.cobrar ? { fluxoCobrado: cobrar } : {}) } : {};

  // Histórico por assunto (espec v2.1 §3.2): o gerador da dúvida recebe a conversa desde o início da dúvida
  // atual (mesmo tema) e nada de antes; dúvida nova começa limpa. Teto de 8 turnos. A busca usa o mesmo recorte.
  const inicioAssunto = session.duvidaCobradaEm ? new Date(session.duvidaCobradaEm).getTime() - 1_000 : 0;
  const historicoAssunto: ChatTurn[] = route.funcao === "duvida" && !cobrar && session.duvidaCobradaEm && session.duvidaTema
    ? [{ role: "user" as const, content: session.duvidaTema }, ...history.filter(h => !h.createdAt || new Date(h.createdAt).getTime() >= inicioAssunto).map(h => ({ role: h.role, content: h.content }))].slice(-TURN_WINDOW * 2)
    : [];

  const cota = cobrar ? await checarCota(user, route.funcao) : { allowed: true as const };
  if (!cota.allowed) {
    if (cota.motivo === "pagamento_indisponivel") {
      return {
        replies: ["Sua cota para este serviço acabou e não consegui gerar o link de pagamento agora. Tente novamente em instantes; nenhum crédito foi consumido."],
        userId: user.id,
      };
    }
    if (cota.motivo === "cota_estourada") {
      return {
        replies: [
          `Você já usou tudo que seu plano inclui esse mês pra ${cota.servicoLabel}. Pra continuar agora, sem esperar o mês virar, é só pagar avulso por esse link:\n\n${cota.linkCompra}`,
        ],
        userId: user.id,
      };
    }
    // Sem plano ativo: texto editável em Onboarding (trialEncerrado / avulsoSemPlano) com o link avulso.
    const mensagem = await respostaSemPlano(user, route.funcao, trialVencido(user) ? "trial_encerrado" : "sem_plano");
    return fixo(mensagem, { funcao: "autoatendimento", tipo: "sem_plano" }, { autoatendimento: "sem_plano", intencao });
  }

  // Lida antes de gravar a mensagem atual, para não pegar a própria pergunta.
  // Só ajuda a busca: se a leitura falhar, segue como pergunta sem área anterior.
  const previousArea = route.funcao === "duvida" && history.length ? await loadPreviousArea(session.id).catch(() => null) : null;

  // Persist incoming text before any fallible search/generation. Stable transport ID prevents
  // duplicate history and charging on webhook redelivery; a new user message has a new ID.
  const incomingId = idEstavel(user, input.messageId);
  let persistedIncomingId = incomingId;
  try {
    const saved = await prisma.message.create({
      data: {
        ...(incomingId ? { id: incomingId } : {}), sessionId: session.id, role: MessageRole.USER, content: texto,
        ...(anexoLido ? { meta: { anexo: { tipo: anexoLido.leitura.mimetype, paginas: anexoLido.leitura.paginas, caracteres: anexoLido.leitura.caracteres, arquivo: anexoLido.fileName ?? null, modeloLeitura: anexoLido.leitura.modelo } } } : {}),
      },
    });
    persistedIncomingId = saved.id;
  } catch (error) {
    if (incomingId && duplicada(error)) return { replies: [], userId: user.id, sessionId: session.id };
    throw error;
  }
  await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });

  // Redação que consulta a base (ex.: petição de Juizado): mesma busca da dúvida com o relato
  // do cliente, sempre puxando processual. Se a busca falhar, a redação segue só com as regras.
  let contextoBase: string | undefined;
  let blocosBase: string[] | undefined;
  if (plano?.consultaBase) {
    try {
      const ctx = await getKnowledgeContext(texto, history, null, ["processual"]);
      contextoBase = ctx.text;
      blocosBase = ctx.chunks.map(c => `${c.areas.join("/")} · ${c.chapter}`);
    } catch (error) {
      blocosBase = [];
      console.warn(JSON.stringify({ msg: "redacao.consultaBase.falhou", code: error instanceof KnowledgeSearchError ? error.code : String(error).slice(0, 120) }));
    }
  }

  const documentoNovo = Boolean(plano?.novoDocumento) && !manterConversa;
  // Começo de um documento: o "gera o PDF" seguinte não pode voltar para o contrato anterior a este ponto.
  const abriuDocumento = route.funcao === "redacao" && Boolean(plano) && (Boolean(plano?.novoDocumento) || Boolean(plano?.trocouDeFluxo) || !session.fluxo) && (pedidoNovo || !/\bpdf\b/i.test(texto));
  let result;
  try {
    result = await askJudith({
      tier: route.tier,
      funcao: route.funcao,
      user,
      // Documento novo (sem fluxo aberto antes): a conversa anterior era dúvida e não entra. Em
      // 09/11/2026 o "quero um contrato" levou as perguntas anteriores sem resposta e o modelo
      // respondeu a elas em vez de coletar os dados do contrato. Troca de fluxo (análise → redação)
      // e turnos seguintes do mesmo documento continuam com o histórico inteiro.
      history: route.funcao === "duvida" ? historicoAssunto : plano && (documentoNovo || !session.fluxo && !plano.trocouDeFluxo) ? [] : historyDoc,
      userMessage: texto,
      interactionId: persistedIncomingId,
      previousArea,
      regras: plano?.pacote ? { sempre: plano.pacote.sempre, doTipo: plano.pacote.doTipo, contextoBase } : undefined,
    });
  } catch (error) {
    if (!(error instanceof KnowledgeSearchError)) throw error;
    // Resposta retida: três textos editáveis em Regras → Classificadores (sem suporte, base não cobre,
    // falha técnica). O aviso enviado fica registrado na conversa do painel, marcado como retida; não
    // entra no histórico do modelo e não cobra.
    const mensagem = knowledgeMessage(error.code, regras.config);
    const motivo = motivoRetida(error.code);
    await prisma.message.create({ data: { sessionId: session.id, role: MessageRole.ASSISTANT, content: mensagem, meta: { funcao: route.funcao, retida: motivo, codigo: error.code, cobrou: false, intencao: intencao.valor, intencaoOrigem: intencao.origem } } }).catch(() => undefined);
    return { replies: [mensagem], sessionId: session.id, userId: user.id, knowledgeFailure: error.code, intencao, cota: { cobrou: false, motivo: `retida: ${motivo}` } };
  }

  if (!result.text.trim()) throw new Error("A IA retornou uma resposta vazia");

  // Documento redigido pronto: PDF com logo e a mensagem de entrega como legenda. Se o cliente pediu
  // em texto (pra copiar e colar) ou o PDF falhar, o texto vai como mensagem e a entrega vai em seguida:
  // é ela que avisa do uso de IA e de quando passar por um advogado, então sai nos dois casos.
  let documento: DocumentoPronto | undefined;
  let entregaEmTexto = false;
  let mensagemEntregaTexto: string | undefined;
  let pdfDeRespostaAnterior = false;
  let documentoSalvo: DocumentoSalvo | undefined;
  if (route.funcao === "redacao") {
    // O documento é separado do texto de conversa em volta (extrairDocumento). Se a resposta não traz
    // documento mas o cliente pediu o PDF ("manda o PDF"), vale o último documento que a JUDITH escreveu
    // nesta sessão. Em 24/11 o modelo respondeu "Claro! O PDF está pronto" e nada chegou.
    let extraido = extrairDocumento(result.text);
    if (extraido) documentoSalvo = { titulo: extraido.titulo, texto: extraido.documento };
    result = { ...result, text: semMarcas(result.text) };
    if (!extraido && /\bpdf\b/i.test(texto) && !pediuEmTexto(texto)) {
      // Pedido de documento novo não reaproveita o anterior: sairia o PDF do contrato errado.
      const anterior = plano?.novoDocumento || pedidoNovo ? null : await ultimoDocumento(user.id, session.id, historyDoc);
      if (anterior) { extraido = anterior; pdfDeRespostaAnterior = true; }
    }
    if (extraido) {
      const mensagemEntrega = entregaDocumento;
      const emTexto = !pdfDeRespostaAnterior && (pediuEmTexto(texto) || history.filter(h => h.role === "user").slice(-3).some(h => pediuEmTexto(h.content)));
      if (emTexto) {
        entregaEmTexto = true;
      } else {
        try {
          const pdf = await gerarPdf(extraido.documento, { titulo: extraido.titulo, rodape: textos.rodapePdf });
          // Reaproveitando o documento: se o modelo disse que "não consegue gerar PDF", esse texto não sai; o PDF sai.
          const negouPdf = /n[ãa]o (?:consigo|tenho como|posso|consegue)[^.\n]{0,60}(?:pdf|arquivo)|(?:pdf|arquivo)[^.\n]{0,40}n[ãa]o (?:consigo|tenho como)/i.test(result.text);
          const textoAntes = pdfDeRespostaAnterior ? (negouPdf ? "" : result.text.trim()) : [extraido.antes, extraido.depois].filter(Boolean).join("\n\n");
          documento = { pdf, fileName: nomeDoArquivo(extraido.titulo), titulo: extraido.titulo, mensagemEntrega, texto: extraido.documento, ...(textoAntes ? { textoAntes } : {}) };
        } catch (error) {
          entregaEmTexto = true;
          console.warn(JSON.stringify({ msg: "redacao.pdf.falhou", erro: error instanceof Error ? error.message : String(error) }));
        }
      }
      if (entregaEmTexto) { documento = undefined; mensagemEntregaTexto = mensagemEntrega; }
    }
  }

  // Nunca dizer que o PDF foi enviado sem arquivo nenhum saindo.
  if (!documento && !entregaEmTexto && /\bpdf\b/i.test(texto) && DIZ_QUE_MANDOU_PDF.test(result.text) && result.text.length < 1200) {
    result = { ...result, text: MENSAGEM_SEM_PDF };
    if (cobrar && "fluxoCobrado" in proximoEstadoFluxo) proximoEstadoFluxo.fluxoCobrado = false;
    cobrar = false;
  }

  const estadoDuvida = route.funcao === "duvida" && cobrar ? { duvidaTema: texto.slice(0, 1000), duvidaCobradaEm: new Date() } : {};

  await prisma.$transaction(async (db) => {
    if (cobrar) await registrarUso(db, user.id, route.funcao);
    await db.message.create({
      data: {
        sessionId: session.id,
        role: MessageRole.ASSISTANT,
        content: result.text,
        model: route.tier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cacheReadTokens: result.cacheReadTokens,
        cacheWriteTokens: result.cacheWriteTokens,
        // Dados técnicos do turno, visíveis no painel sem abrir o conteúdo.
        meta: {
          funcao: route.funcao,
          modelo: result.model,
          cobrou: cobrar,
          cotaMotivo,
          ...(documentoNovo ? { novoDocumento: true } : {}),
          ...(abriuDocumento ? { abriuDocumento: true } : {}),
          ...(documentoSalvo ? { documento: documentoSalvo } : {}),
          intencao: intencao.valor,
          intencaoOrigem: intencao.origem,
          ...(result.tentativas ? { tentativas: result.tentativas } : {}),
          ...(result.raciocinio ? { raciocinio: result.raciocinio } : {}),
          ...(result.fallback ? { fallback: result.fallback } : {}),
          ...(result.clarify ? { clarify: true } : {}),
          ...(result.citacoesRemovidas?.length ? { citacoesRemovidas: result.citacoesRemovidas.map(c => c.citacao) } : {}),
          ...(result.citacoesConferidas !== undefined ? { citacoesConferidas: result.citacoesConferidas } : {}),
          ...(documento ? { pdf: documento.fileName, entrega: "pdf", ...(pdfDeRespostaAnterior ? { pdfDe: "resposta anterior" } : {}) } : {}),
          ...(entregaEmTexto ? { entrega: "texto" } : {}),
          ...(plano && plano.funcao !== "duvida"
            ? { tipo: plano.tipo, regras: plano.pacote?.usadas.map(u => `${u.papel}:${u.codigo} · ${u.titulo}`) ?? [], trocouDeFluxo: plano.trocouDeFluxo, ...(blocosBase ? { blocosBase } : {}) }
            : {}),
        },
      },
    });
    await db.session.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date(), ...proximoEstadoFluxo, ...estadoDuvida },
    });
  }, { isolationLevel: "ReadCommitted" });

  return {
    replies: [...(resultado.mensagensExtras ?? []), ...(documento ? (documento.textoAntes ? [documento.textoAntes] : []) : [result.text]), ...(mensagemEntregaTexto ? [mensagemEntregaTexto] : [])],
    sessionId: session.id,
    userId: user.id,
    modelUsed: result.model,
    cota: { cobrou: cobrar, motivo: cotaMotivo },
    intencao,
    ...(documento ? { documento } : {}),
    ...(entregaEmTexto ? { entregaEmTexto } : {}),
    ...(route.funcao === "duvida" && persistedIncomingId ? { feedbackInteractionId: persistedIncomingId } : {}),
    ...(plano && plano.funcao !== "duvida"
      ? {
          regras: {
            funcao: plano.funcao, tipo: plano.tipo, desvio: false, cobrou: cobrar, motivo: plano.motivo,
            trocouDeFluxo: plano.trocouDeFluxo,
            usadas: plano.pacote?.usadas.map(u => `${u.papel}:${u.codigo}`) ?? [],
            ausentes: plano.pacote?.ausentes, cortadas: plano.pacote?.cortadas,
          },
        }
      : {}),
  };
}
