// Mensagens fixas, sem modelo e sem cota: cumprimento, agradecimento, despedida e "quem é você".
// Vale para a mensagem inteira: cumprimento seguido de pergunta jurídica segue o fluxo normal.
// A saudação de quem volta é editável no Admin (Onboarding → saudacaoRetorno); as demais são fixas.
//
// Até 25/11/2026 só o "oi"/"bom dia" exato era reconhecido: "fala judith beleza?" e "Oi Ju, bom dia"
// iam pro modelo e descontavam uma dúvida do plano. Agora a mensagem é lida palavra a palavra: se todas
// forem de cumprimento (e houver pelo menos um cumprimento de verdade), é saudação.
export const SAUDACAO_RETORNO_RESERVA = "Olá! Sou a JUDITH. Como posso ajudar?";
export const RESPOSTA_AGRADECIMENTO = "Por nada! Estou por aqui.";
export const RESPOSTA_DESPEDIDA = "Até mais! Qualquer coisa, é só chamar. 👋";

export type TipoSmalltalk = "saudacao" | "agradecimento" | "despedida" | "quem_e_voce";

// Sem acento, minúsculo, só letras e números; "oiiii" vira "oi", "olaaa" vira "ola".
const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9\s]/g, " ").replace(/(.)\1{2,}/g, "$1").replace(/\s+/g, " ").trim();

// Palavras que podem aparecer num cumprimento. Qualquer palavra fora daqui tira a mensagem desta lista.
const VOCAB_SAUDACAO = new Set(("oi oie oii ola olá opa eai e ai fala falae salve hey hi hello bom boa dia tarde noite madrugada tudo " +
  "bem bom certo td blz beleza suave tranquilo tranquila como vai vc voce ta esta de novo novamente voltei cheguei aqui por la " +
  "judith judit ju juju dona dra doutora minha querida amiga assistente gente galera sim firmeza joia joinha ok okay " +
  "e ai ai tu voces ta tudo mesmo").split(" "));
const NUCLEO_SAUDACAO = /\b(oi|oie|oii|ola|opa|eai|e ai|fala|falae|salve|hey|hi|hello|bom dia|boa tarde|boa noite|boa madrugada|tudo bem|tudo bom|tudo certo|td bem|td bom|beleza|blz|como vai|voltei|cheguei)\b/;

const VOCAB_AGRADECIMENTO = new Set(("obrigado obrigada obrigadao brigado brigada brigadao obg vlw valeu valew grato grata agradeco agradecido agradecida " +
  "thanks tks muito mt mto demais mesmo viu judith ju pela pelo pelas pelos ajuda ajudou ajudaram resposta respostas atencao informacao informacoes " +
  "tudo por enquanto de novo mais uma vez ate logo amanha tchau boa noite bom dia tarde bastante me perfeito show top otimo otima excelente " +
  "ok okay beleza blz entendi entendido certo legal boa massa sucesso deus abencoe pai nossa que bom era isso so isso ajudou muito e").split(" "));
const NUCLEO_AGRADECIMENTO = /\b(obrigad[oa]|obrigadao|brigad[oa]|brigadao|obg|vlw|valeu|valew|grat[oa]|agradeco|agradecid[oa]|thanks|tks)\b/;

const VOCAB_DESPEDIDA = new Set(("tchau tchauzinho ate mais logo amanha depois breve a proxima falou flw fui abraco abracos bjs beijo beijos boa noite tarde dia " +
  "bom descanso bons sonhos judith ju ate ok fica com deus fique bem se cuida obrigado obrigada valeu").split(" "));
const NUCLEO_DESPEDIDA = /\b(tchau|tchauzinho|ate mais|ate logo|ate amanha|ate depois|ate breve|ate a proxima|falou|flw|fui|fica com deus|fique bem|se cuida)\b/;

function soComPalavras(n: string, nucleo: RegExp, vocab: Set<string>, maximo: number): boolean {
  if (!n || !nucleo.test(n)) return false;
  const palavras = n.split(" ");
  return palavras.length <= maximo && palavras.every(p => vocab.has(p));
}

// Com documento em andamento (coleta de dados), "beleza" ou "tudo bem" pode ser resposta à JUDITH; só o
// cumprimento forte ("oi", "fala judith", "bom dia") sai do fluxo. Em 27/11/2026 "oi" e "fala judith, bom dia"
// com análise aberta foram respondidos pelo modelo de análise.
const NUCLEO_FORTE = /\b(oi|oie|oii|ola|opa|eai|e ai|fala|falae|salve|hey|hi|hello|bom dia|boa tarde|boa noite|boa madrugada)\b/;

export function tipoSmalltalk(text: string, opts: { fluxoAberto?: boolean } = {}): TipoSmalltalk | null {
  const n = normalizar(text);
  if (!n || n.length > 80) return null;
  if (/^(qual (e )?(o )?seu nome|como voce se chama|quem e voce|voce e quem|quem e vc)$/.test(n)) return "quem_e_voce";
  if (soComPalavras(n, NUCLEO_AGRADECIMENTO, VOCAB_AGRADECIMENTO, 10)) return "agradecimento";
  if (soComPalavras(n, NUCLEO_DESPEDIDA, VOCAB_DESPEDIDA, 8)) return "despedida";
  if (soComPalavras(n, opts.fluxoAberto ? NUCLEO_FORTE : NUCLEO_SAUDACAO, VOCAB_SAUDACAO, 8)) return "saudacao";
  return null;
}

export function respostaSmalltalk(tipo: TipoSmalltalk, textos: { saudacao?: string } = {}): string {
  if (tipo === "saudacao") return textos.saudacao?.trim() || SAUDACAO_RETORNO_RESERVA;
  if (tipo === "agradecimento") return RESPOSTA_AGRADECIMENTO;
  if (tipo === "despedida") return RESPOSTA_DESPEDIDA;
  return "Sou a JUDITH, sua assistente para dúvidas jurídicas.";
}

export function smalltalk(text: string, textos: { saudacao?: string; fluxoAberto?: boolean } = {}): string | null {
  const tipo = tipoSmalltalk(text, { fluxoAberto: textos.fluxoAberto });
  return tipo ? respostaSmalltalk(tipo, textos) : null;
}
