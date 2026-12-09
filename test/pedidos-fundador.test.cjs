// Pedidos do fundador de 19/10/2026: classificador de intenção editável (fora do escopo), saudação
// de quem volta, avulso sem plano, entrega em texto, pergunta de funcionário no onboarding,
// autoatendimento (cota, lembretes) e calendário com avisos, feriado, dia útil e ano. Sem rede e sem banco.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const base = path.resolve(process.env.JUDITH_TEST_DIST || path.join(__dirname, '../dist')) + path.sep;
const replace = (id, exports) => { require.cache[require.resolve(id)] = { id: require.resolve(id), filename: require.resolve(id), loaded: true, exports }; };

const deny = () => { throw new Error('External network blocked by test'); };
require('node:net').Socket.prototype.connect = deny;
global.fetch = deny;

replace(base + 'config/env.js', { env: { NODE_ENV: 'test', JUDITH_MODEL_HAIKU: 'mock', JUDITH_MODEL_SONNET: 'mock', JUDITH_MODEL_LEITURA: 'mock', ALERTA_WHATSAPP: '5541999999999', JUDITH_DOMAIN: 'judith.invalid', WEB_JUDITH_URL: 'https://site.invalid', INTERNAL_API_KEY: 'k', EVOLUTION_INSTANCE: 'judith', EVOLUTION_API_URL: 'http://evo.invalid', EVOLUTION_API_KEY: 'x' } });
replace(base + 'db/client.js', { get prisma() { return prisma; } });
replace(base + 'evolution/client.js', { sendText: async (numero, texto) => { state.envios.push({ numero, texto }); return 'id'; }, sendTyping: async () => {}, sendDocument: async () => 'doc' });

let state;
function reset(extra = {}) {
  state = {
    user: { id: 'u1', whatsappNumber: '5541000000000', nome: 'Maria Souza', plano: 'ESSENCIAL', onboarding: 'CONCLUIDO', tipoEmpresa: 'MEI', temFuncionarios: false, aceitouTermos: true, trialFimEm: null, duvidaPendente: null, cancelamentoPendenteEm: null, exclusaoSolicitadaEm: null },
    session: { id: 's1', fluxo: null, fluxoTipo: null, fluxoOcioso: 0, fluxoCobrado: false, duvidaTema: null, duvidaCobradaEm: null },
    sub: null, messages: [], asks: [], envios: [], updates: [], config: [], textos: [], tipos: [], usos: [], lembretes: [], usageEvents: [], intencao: null, reply: 'RESPOSTA', podeLembrete: true,
    ...extra,
  };
}
reset();
const prisma = {
  user: {
    findUnique: async () => state.user,
    create: async ({ data }) => { state.user = { ...state.user, ...data }; return state.user; },
    update: async ({ data }) => { state.updates.push(data); Object.assign(state.user, data); return state.user; },
    findUniqueOrThrow: async () => state.user,
  },
  session: { findFirst: async () => state.session, create: async () => state.session, update: async ({ data }) => { Object.assign(state.session, data); return state.session; } },
  message: { findMany: async () => state.messages.slice(-16).map(m => ({ ...m })), create: async ({ data }) => { state.messages.push(data); return { id: data.id ?? 'm' + state.messages.length, ...data }; }, findFirst: async () => null },
  adminAlert: { create: async ({ data }) => data },
  subscription: { findFirst: async () => state.sub },
  usageEvent: { groupBy: async () => [{ kind: 'DUVIDA', _count: { _all: 3 } }, { kind: 'REDACAO', _count: { _all: 1 } }], count: async () => 0, create: async ({ data }) => { state.usageEvents.push(data); } },
  planCatalog: { findUnique: async ({ where }) => where.codigo === 'ESSENCIAL' ? { codigo: 'ESSENCIAL', nome: 'Essencial', duvidasMes: 30, analisesMes: 2, redacoesMes: 1, lembretesMes: 30 } : null },
  creditoCortesia: { findMany: async () => [{ servico: 'DUVIDA', saldo: 2 }] },
  avulsoCompra: { findMany: async () => [] },
  reminder: { findMany: async () => state.lembretes, create: async ({ data }) => { state.lembretes.push(data); return data; } },
  regraDocumento: { findMany: async () => [] },
  tipoDocumento: { findMany: async () => state.tipos },
  regraConfig: { findMany: async () => state.config },
  onboardingTexto: { findMany: async () => state.textos },
  tipDicaOnboarding: { count: async () => 1, findMany: async () => [{ id: 'd1', texto: 'DICA', usadoPor: [] }], update: async () => ({}) },
  knowledgeSetting: { findUnique: async () => null },
  knowledgeInteraction: { findMany: async () => [] },
  $transaction: async (arg) => Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
};
replace(base + 'judith/quota.js', {
  checarCota: async () => state.semPlano ? { allowed: false, motivo: 'sem_assinatura_ativa' } : { allowed: true },
  registrarUso: async (db, userId, funcao) => { state.usos.push({ userId, funcao }); }, temAcessoAtivo: async () => true,
  linkAvulso: async () => 'https://pay.invalid/avulso', SERVICO_LABEL: { duvida: 'dúvida', analise: 'análise de documento', redacao: 'redação de documento' },
  trialVencido: (u) => u.plano === 'TRIAL' && Boolean(u.trialFimEm) && u.trialFimEm <= new Date(), podeCriarLembrete: async () => state.podeLembrete,
});
replace(base + 'judith/claude.js', { askJudith: async (input) => { state.asks.push(input); if (state.askErro) throw state.askErro; return { text: state.reply, model: 'mock', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }; } });
replace(base + 'judith/conhecimento.js', { getKnowledgeContext: async () => { throw new Error('nao usado'); } });
replace(base + 'regras/classificador.js', { classificarTipo: async () => ({ tipo: 'outro', origem: 'classificador' }), classificarTurno: async () => 'continua' });
replace(base + 'judith/cota-duvida.js', { ehMesmaDuvida: async () => state.mesma ?? { mesma: false, origem: 'classificador' } });
replace(base + 'judith/intencao.js', { classificarIntencao: async (config, texto) => { state.intencaoChamadas = (state.intencaoChamadas ?? 0) + 1; state.intencaoPrompt = config.classificadorIntencao; return state.intencao ? { intencao: state.intencao, origem: 'classificador' } : { intencao: 'duvida', origem: 'falha' }; }, MENSAGEM_FORA_DO_ESCOPO_RESERVA: 'FORA DO ESCOPO RESERVA' });

const { handleInbound } = require(base + 'judith/conversation.js');
const { limparCacheRegras } = require(base + 'regras/repository.js');
const { limparCacheTextos } = require(base + 'judith/onboarding/textos.js');
let seq = 0;
const enviar = (text, extra = {}) => { limparCacheRegras(); limparCacheTextos(); return handleInbound({ whatsappNumber: '5541000000000', text, hasAttachment: false, messageId: 'p' + seq++, ...extra }); };

test('classificador de intenção: fora do escopo responde a mensagem editável sem modelo; redação lida pelo classificador vira redação', async () => {
  reset({ intencao: 'fora_do_escopo', config: [{ chave: 'mensagemForaDoEscopo', valor: 'SÓ NEGÓCIO' }, { chave: 'classificadorIntencao', valor: 'PROMPT DO FUNDADOR {"intencao"}' }] });
  const r = await enviar('me passa uma receita de bolo de cenoura');
  assert.deepEqual(r.replies, ['SÓ NEGÓCIO']);
  assert.equal(r.autoatendimento, 'fora_do_escopo');
  assert.equal(state.asks.length, 0);
  assert.equal(state.usos.length, 0);
  assert.equal(state.intencaoPrompt, 'PROMPT DO FUNDADOR {"intencao"}', 'o prompt salvo no painel chega ao classificador');

  reset({ intencao: 'fora_do_escopo' });
  const g = await enviar('qual o resultado do jogo de ontem?');
  assert.deepEqual(g.replies, ['FORA DO ESCOPO RESERVA']);

  reset({ intencao: 'redacao' });
  const d = await enviar('preciso de um documento pro meu cliente assinar sobre a entrega');
  assert.equal(state.asks[0].funcao, 'redacao');
  assert.equal(d.intencao.origem, 'classificador');

  reset({ intencao: 'duvida' });
  await enviar('cliente reclamando do serviço, o que eu faço?');
  assert.equal(state.asks[0].funcao, 'duvida');

  reset();
  const f = await enviar('posso demitir na experiência?');
  assert.equal(f.intencao.origem, 'palavras-chave', 'classificador falhou: valem as palavras-chave');
  assert.equal(state.asks.length, 1);
});

test('saudação de quem volta é editável e usa o primeiro nome', async () => {
  reset();
  const r = await enviar('bom dia');
  assert.match(r.replies[0], /^Oi, Maria! 👋 Que bom te ver de novo/);
  assert.equal(state.asks.length, 0);

  reset({ textos: [{ chave: 'saudacaoRetorno', valor: 'E AÍ{nome}, TUDO CERTO?' }] });
  const e = await enviar('oi');
  assert.deepEqual(e.replies, ['E AÍ, Maria, TUDO CERTO?']);

  reset(); state.user.nome = null;
  const s = await enviar('olá');
  assert.match(s.replies[0], /^Oi! 👋/);
});

test('avulso: quem pergunta por avulso recebe o texto editável com o link; sem plano a dúvida recebe o mesmo caminho', async () => {
  reset({ textos: [{ chave: 'avulsoSemPlano', valor: 'AVULSO {servico}: {avulso} | planos {planos}' }] });
  const r = await enviar('dá pra comprar avulso sem assinar?');
  assert.deepEqual(r.replies, ['AVULSO dúvida: https://pay.invalid/avulso | planos https://site.invalid/planos']);
  assert.equal(r.autoatendimento, 'avulso');
  assert.equal(state.asks.length, 0);

  reset({ semPlano: true });
  const d = await enviar('quero redigir um contrato de prestação de serviços');
  assert.equal(d.autoatendimento, 'sem_plano');
  assert.match(d.replies[0], /ainda não tem um plano ativo/);
  assert.match(d.replies[0], /Pra redação de documento é só pagar/);
  assert.match(d.replies[0], /pay\.invalid\/avulso/);
  assert.equal(state.asks.length, 0);

  reset();
  await enviar('o trabalhador avulso do porto tem direito a FGTS?');
  assert.equal(state.asks.length, 1, 'avulso em contexto jurídico é dúvida');
});

const contrato = '# CONTRATO DE PRESTAÇÃO DE SERVIÇOS\n\n## CLÁUSULA 1 – DO OBJETO\n\n' + 'O presente contrato tem por objeto a prestação de serviços de manutenção. '.repeat(30) + '\n\nCuritiba, 19 de outubro de 2026.';

test('entrega do documento: em PDF leva a mensagem editável como legenda; pedido em texto manda o texto e a mensagem em seguida', async () => {
  reset({ reply: contrato, textos: [{ chave: 'entregaDocumento', valor: 'ENTREGA IA' }] });
  const pdf = await enviar('redige um contrato de prestação de serviços');
  assert.ok(pdf.documento);
  assert.equal(pdf.documento.mensagemEntrega, 'ENTREGA IA');
  assert.deepEqual(pdf.replies, []);
  assert.equal(state.messages.at(-1).meta.entrega, 'pdf');

  reset({ reply: contrato });
  const txt = await enviar('redige um contrato de prestação de serviços em texto, pra eu copiar e colar');
  assert.equal(txt.documento, undefined);
  assert.equal(txt.entregaEmTexto, true);
  assert.equal(txt.replies.length, 2);
  assert.equal(txt.replies[0], contrato);
  assert.match(txt.replies[1], /^Pronto, seu documento está aqui! Ele foi preparado com auxílio de inteligência artificial/);
  assert.equal(state.messages.at(-1).meta.entrega, 'texto');

  // pedido de texto feito antes, na coleta, continua valendo
  reset({ reply: contrato, intencao: 'redacao', messages: [{ role: 'USER', content: 'quero um contrato, pode ser aqui na conversa mesmo, sem pdf' }, { role: 'ASSISTANT', content: 'Qual o valor?' }] });
  const antes = await enviar('R$ 2.000 por mês, 12 meses');
  assert.equal(antes.entregaEmTexto, true);

  // a chave antiga de Regras ainda vale quando nada foi salvo em Onboarding
  reset({ reply: contrato, config: [{ chave: 'mensagemEntregaDocumento', valor: 'LEGADO OAB' }] });
  const legado = await enviar('redige um contrato de prestação de serviços');
  assert.equal(legado.documento.mensagemEntrega, 'LEGADO OAB');
});

test('autoatendimento: cota do mês e lembretes (ver e criar) sem modelo e sem cota', async () => {
  reset();
  const c = await enviar('quantas dúvidas ainda tenho?');
  assert.equal(c.autoatendimento, 'cota');
  assert.match(c.replies[0], /Dúvidas: 3 de 30 \(restam 27\)/);
  assert.match(c.replies[0], /Redações: 1 de 1 \(restam 0\)/);
  assert.match(c.replies[0], /2 dúvidas de cortesia/);
  assert.equal(state.asks.length, 0);

  const vazio = await enviar('meus lembretes');
  assert.equal(vazio.autoatendimento, 'lembretes');
  assert.match(vazio.replies[0], /não tem lembretes marcados/);

  const novo = await enviar('me lembra dia 15/11 de pagar o aluguel');
  assert.equal(novo.autoatendimento, 'lembrete_criado');
  assert.match(novo.replies[0], /Te lembro de \*Pagar o aluguel\* em 15\/11\/\d{4}/);
  assert.equal(state.lembretes.length, 1);
  assert.deepEqual(state.lembretes[0].antecedencias, [1, 0]);
  assert.equal(state.usageEvents.at(-1).kind, 'LEMBRETE', 'lembrete criado pelo cliente conta na cota de lembretes');

  state.lembretes[0].dataAlvo = new Date(Date.now() + 5 * 86400000); state.lembretes[0].obrigacaoId = null;
  const lista = await enviar('quais são meus lembretes?');
  assert.match(lista.replies[0], /Pagar o aluguel \(seu\)/);

  state.podeLembrete = false;
  const cheio = await enviar('me lembra dia 20/12 do 13º');
  assert.match(cheio.replies[0], /já usou os lembretes incluídos/);
  assert.equal(state.lembretes.length, 1);

  reset();
  await enviar('quantas horas extras meu funcionário pode fazer?');
  assert.equal(state.asks.length, 1, '"quantas" em pergunta jurídica não é pedido de cota');
});

test('onboarding: depois do perfil pergunta se tem funcionário; SIM/NÃO conclui; dúvida longa não trava', async () => {
  reset(); Object.assign(state.user, { onboarding: 'AGUARDANDO_PERFIL', tipoEmpresa: null, temFuncionarios: null, duvidaPendente: null });
  const p = await enviar('sou MEI');
  assert.match(p.replies[0], /funcionário registrado/);
  assert.equal(state.user.onboarding, 'AGUARDANDO_FUNCIONARIOS');
  const x = await enviar('talvez');
  assert.match(x.replies[0], /Responde SIM ou NÃO/);
  const s = await enviar('tenho sim, dois');
  assert.equal(state.user.temFuncionarios, true);
  // Depois do funcionário: ramo e cidade (pedido do fundador, 27/10), antes da dica.
  assert.equal(state.user.onboarding, 'AGUARDANDO_RAMO');
  assert.match(s.replies[0], /ramo do seu negócio/);
  const r = await enviar('sou salão de beleza');
  assert.equal(state.user.ramo, 'Salão de Beleza');
  assert.equal(state.user.onboarding, 'AGUARDANDO_CIDADE');
  assert.match(r.replies[0], /cidade/);
  const c0 = await enviar('moro em curitiba - pr');
  assert.equal(state.user.cidade, 'Curitiba/PR');
  assert.equal(state.user.onboarding, 'CONCLUIDO');
  assert.match(c0.replies[0], /DICA/);

  // Pergunta no lugar do ramo segue como dúvida, sem travar; "não sei" na cidade pula.
  reset(); Object.assign(state.user, { onboarding: 'AGUARDANDO_RAMO', ramo: null, cidade: null, duvidaPendente: null });
  const q = await enviar('posso demitir meu funcionário que está há 8 meses comigo?');
  assert.equal(state.user.onboarding, 'CONCLUIDO');
  assert.equal(state.asks[0].userMessage, 'posso demitir meu funcionário que está há 8 meses comigo?');
  assert.equal(q.replies.at(-1), 'RESPOSTA');
  reset(); Object.assign(state.user, { onboarding: 'AGUARDANDO_CIDADE', ramo: 'Pintura', cidade: null, duvidaPendente: null });
  await enviar('não sei');
  assert.equal(state.user.cidade, null);
  assert.equal(state.user.onboarding, 'CONCLUIDO');

  // Com dúvida guardada (cenário B), ramo e cidade não entram na frente da resposta.
  reset(); Object.assign(state.user, { onboarding: 'AGUARDANDO_FUNCIONARIOS', temFuncionarios: null, duvidaPendente: 'posso demitir na experiência?' });
  const n = await enviar('não');
  assert.equal(state.user.temFuncionarios, false);
  assert.equal(n.replies.at(-1), 'RESPOSTA', 'a dúvida guardada é respondida em seguida');
  assert.equal(state.asks[0].userMessage, 'posso demitir na experiência?');

  reset(); Object.assign(state.user, { onboarding: 'AGUARDANDO_FUNCIONARIOS', temFuncionarios: null, duvidaPendente: null });
  const d = await enviar('meu cliente não pagou a nota de setembro e sumiu, o que eu posso fazer agora?');
  assert.equal(state.user.onboarding, 'CONCLUIDO');
  assert.equal(state.user.temFuncionarios, null);
  assert.equal(state.asks[0].userMessage, 'meu cliente não pagou a nota de setembro e sumiu, o que eu posso fazer agora?');
  assert.equal(d.replies.at(-1), 'RESPOSTA');

  // cadastro pelo painel já com funcionário, ramo e cidade: só pergunta o perfil
  reset(); Object.assign(state.user, { onboarding: 'CONCLUIDO', tipoEmpresa: null, temFuncionarios: true, ramo: 'Loja', cidade: 'Curitiba/PR' });
  await enviar('oi');
  assert.equal(state.user.onboarding, 'AGUARDANDO_PERFIL');
  const c = await enviar('empresa no simples');
  assert.equal(state.user.onboarding, 'CONCLUIDO');
  assert.match(c.replies[0], /DICA/);
});

// ---- pedidos do fundador de 26/11/2026 ----
const { KnowledgeSearchError } = require(base + 'knowledge/errors.js');

test('cumprimento com variações, agradecimento e despedida: resposta fixa, sem modelo e sem cota', async () => {
  for (const t of ['fala judith beleza?', 'Oi Ju\nbom dia', 'bom dia judith, tudo bem?', 'oiii', 'e aí, tudo certo?', 'Boa tarde! Voltei 😊']) {
    reset();
    const r = await enviar(t);
    assert.match(r.replies[0], /^Oi, Maria! 👋 Que bom te ver de novo/, t);
    assert.equal(state.asks.length, 0, t);
    assert.equal(state.usos.length, 0, t);
  }
  reset();
  const o = await enviar('obrigado judith, ajudou muito!');
  assert.deepEqual(o.replies, ['Por nada! Estou por aqui.']);
  reset();
  const d = await enviar('tchau, até mais');
  assert.match(d.replies[0], /^Até mais!/);
  // Cumprimento seguido de pergunta segue pro modelo.
  reset();
  await enviar('bom dia, posso demitir na experiência?');
  assert.equal(state.asks.length, 1);
});

test('classificador devolvendo saudacao ou conta responde sem modelo e sem cota', async () => {
  reset({ intencao: 'saudacao' });
  const s = await enviar('e aí minha amiga, firmeza total?');
  assert.match(s.replies[0], /^Oi, Maria!/);
  assert.equal(s.autoatendimento, 'saudacao');
  assert.equal(state.asks.length, 0);
  reset({ intencao: 'conta' });
  const c = await enviar('me diz aí quanto ainda dá pra perguntar esse mês');
  assert.equal(c.autoatendimento, 'cota');
  assert.match(c.replies[0], /Seu uso neste mês/);
  assert.equal(state.asks.length, 0);
});

test('análise cobra pelo documento, não pelo pedido', async () => {
  reset({ intencao: 'analise', reply: 'Claro! Pode me enviar o contrato.' });
  const pedido = await enviar('analisa esse contrato pra mim, por favor');
  assert.equal(state.asks[0].funcao, 'analise');
  assert.deepEqual(state.usos, [], 'pedido sem documento não cobra');
  assert.match(pedido.cota.motivo, /sem documento/);

  const leitura = { texto: 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS. ' + 'Cláusula. '.repeat(20), paginas: 3, caracteres: 300, modelo: 'mock', mimetype: 'application/pdf' };
  const doc = await enviar('', { hasAttachment: true, anexo: { leitura, fileName: 'minuta.docx' } });
  assert.deepEqual(state.usos.map(u => u.funcao), ['analise'], 'o documento cobra uma análise');
  assert.equal(doc.cota.cobrou, true);

  reset({ intencao: 'analise' });
  await enviar('analisa esse contrato: ' + 'O CONTRATANTE pagará mensalmente o valor ajustado. '.repeat(12));
  assert.deepEqual(state.usos.map(u => u.funcao), ['analise'], 'texto colado com corpo de documento cobra');
});

test('resposta retida usa os três textos editáveis e fica registrada na conversa, sem cota', async () => {
  reset({ askErro: new KnowledgeSearchError('CLASSIFICATION_INVALID'), config: [{ chave: 'mensagemBaseNaoCobre', valor: 'NAO COBRE' }] });
  const r = await enviar('qual a capital da frança mesmo?');
  assert.deepEqual(r.replies, ['NAO COBRE']);
  assert.equal(r.knowledgeFailure, 'CLASSIFICATION_INVALID');
  assert.deepEqual(state.usos, []);
  const registro = state.messages.at(-1);
  assert.equal(registro.role, 'ASSISTANT');
  assert.equal(registro.content, 'NAO COBRE');
  assert.equal(registro.meta.retida, 'base_nao_cobre');
  assert.equal(registro.meta.cobrou, false);

  reset({ askErro: new KnowledgeSearchError('SUPPORT_INSUFFICIENT'), config: [{ chave: 'mensagemSemSuporte', valor: 'SEM SUPORTE' }] });
  assert.deepEqual((await enviar('posso cobrar multa de 50%?')).replies, ['SEM SUPORTE']);
  assert.equal(state.messages.at(-1).meta.retida, 'sem_suporte');

  reset({ askErro: new KnowledgeSearchError('KNOWLEDGE_UNAVAILABLE') });
  const f = await enviar('posso cobrar multa?');
  assert.match(f.replies[0], /travadinha/);
  assert.doesNotMatch(f.replies[0], /base de conhecimento|orientação jurídica/);
  assert.equal(state.messages.at(-1).meta.retida, 'falha_tecnica');

  // O aviso retido não entra no histórico que vai pro modelo.
  reset({ messages: [{ role: 'USER', content: 'pergunta 1' }, { role: 'ASSISTANT', content: 'NAO COBRE', meta: { retida: 'base_nao_cobre' } }], mesma: { mesma: true, origem: 'classificador' } });
  state.session.duvidaTema = 'pergunta 1'; state.session.duvidaCobradaEm = new Date();
  await enviar('e agora?');
  assert.ok(state.asks[0].history.every(h => h.content !== 'NAO COBRE'));
});

const recibo = 'Segue o recibo em PDF. Aqui está o texto para conferência:\n\n---\n\n**RECIBO**\n\nRecebi de **João Silva**, CPF 000.000.000-00, a quantia de **R$ 500,00** (quinhentos reais), referente ao conserto de uma geladeira, realizado nesta data, via Pix. ' + 'Para clareza, firmo o presente recibo. '.repeat(4) + '\n\nCuritiba, 24 de novembro de 2026.\n\n**Luiz Henrique**\nCNPJ 00.000.000/0001-00\n\n---\n\nQualquer ajuste, me avisa! 😊';
const contratoComConversa = 'Perfeito! Contrato pronto, Luiz. Aqui está o texto:\n\n---\n\n**CONTRATO DE PRESTAÇÃO DE SERVIÇO DE PINTURA RESIDENCIAL**\n\n**CONTRATANTE:** Luiz Henrique\n\n' + Array.from({ length: 8 }, (_, i) => `**CLÁUSULA ${i + 1} – DO OBJETO**\nO presente contrato tem por objeto a pintura residencial descrita, com material e mão de obra do CONTRATADO.`).join('\n\n') + '\n\nCuritiba, 24 de novembro de 2026.';

test('PDF: recibo curto e contrato com frase de conversa antes viram PDF; o texto em volta vai como mensagem', async () => {
  reset({ reply: recibo, intencao: 'redacao' });
  const r = await enviar('faz um recibo: recebi de João Silva R$ 500 pelo conserto de uma geladeira, hoje');
  assert.ok(r.documento, 'recibo vira PDF');
  assert.equal(r.documento.titulo, 'RECIBO');
  assert.equal(r.documento.fileName, 'recibo-judith.pdf');
  assert.deepEqual(r.replies, ['Segue o recibo em PDF. Aqui está o texto para conferência:\n\nQualquer ajuste, me avisa! 😊']);
  assert.equal(state.messages.at(-1).meta.entrega, 'pdf');

  reset({ reply: contratoComConversa, intencao: 'redacao' });
  const c = await enviar('agora o contrato de pintura');
  assert.ok(c.documento, 'contrato com "Perfeito! Contrato pronto" antes vira PDF');
  assert.match(c.documento.titulo, /^CONTRATO DE PRESTAÇÃO DE SERVIÇO/);
  assert.deepEqual(c.replies, ['Perfeito! Contrato pronto, Luiz. Aqui está o texto:']);
});

test('"manda o PDF": a resposta sem documento reaproveita o último documento escrito na sessão', async () => {
  reset({ reply: 'Claro! O PDF está pronto. Deixei o endereço do Carlos como [A PREENCHER].', intencao: 'redacao', messages: [{ role: 'USER', content: 'faz um recibo' }, { role: 'ASSISTANT', content: recibo }] });
  const r = await enviar('manda o PDF também');
  assert.ok(r.documento, 'PDF do recibo anterior');
  assert.equal(r.documento.titulo, 'RECIBO');
  assert.deepEqual(r.replies, [], 'só o arquivo: desde 09/12/2026 o pedido de PDF não passa pelo modelo');
  assert.equal(state.asks.length, 0);
  assert.equal(state.usos.length, 0);
  assert.equal(state.messages.at(-1).meta.pdfDe, 'resposta anterior');

  // Sem pedido de PDF, resposta sem documento segue em texto.
  reset({ reply: 'Qual o valor do serviço?', intencao: 'redacao', messages: [{ role: 'USER', content: 'faz um recibo' }, { role: 'ASSISTANT', content: recibo }] });
  const q = await enviar('e o contrato?');
  assert.equal(q.documento, undefined);
});

test('mensagem citada vai junto pro modelo', async () => {
  reset();
  await enviar('os dados são cpf 159.000.000-00 e cidade curitiba', { citacao: { id: 'x', texto: 'Pra eu montar o recibo certinho, me confirma seu CPF e a cidade', propria: false } });
  assert.match(state.asks[0].userMessage, /\(Em resposta a esta mensagem da JUDITH: "Pra eu montar o recibo certinho/);
  assert.match(state.messages[0].content, /Em resposta a esta mensagem da JUDITH/);
});

test('histórico por assunto: continuação da dúvida leva a conversa desde o início dela; dúvida nova vai limpa', async () => {
  const agora = Date.now();
  const sessao = () => ({ id: 's1', fluxo: null, fluxoTipo: null, fluxoOcioso: 0, fluxoCobrado: false, duvidaTema: 'meu cliente quer devolver um produto que comprou', duvidaCobradaEm: new Date(agora - 60_000) });
  const mensagens = () => [
    { role: 'USER', content: 'posso demitir na experiência?', createdAt: new Date(agora - 300_000) },
    { role: 'ASSISTANT', content: 'Pode, sem aviso prévio.', createdAt: new Date(agora - 290_000) },
    { role: 'USER', content: 'meu cliente quer devolver um produto que comprou', createdAt: new Date(agora - 120_000) },
    { role: 'ASSISTANT', content: 'A compra foi na sua loja física ou pela internet?', createdAt: new Date(agora - 50_000) },
  ];
  reset({ mesma: { mesma: true, origem: 'classificador' }, session: sessao(), messages: mensagens() });
  const r = await enviar('foi pela internet, faz 5 dias');
  assert.deepEqual(state.asks[0].history, [
    { role: 'user', content: 'meu cliente quer devolver um produto que comprou' },
    { role: 'assistant', content: 'A compra foi na sua loja física ou pela internet?' },
  ], 'só o assunto atual, sem a dúvida da demissão');
  assert.deepEqual(state.usos, [], 'continuação não cobra');
  assert.equal(r.cota.cobrou, false);

  reset({ mesma: { mesma: false, origem: 'classificador' }, session: sessao(), messages: mensagens() });
  await enviar('recebi uma notificação da prefeitura, o que faço?');
  assert.deepEqual(state.asks[0].history, [], 'dúvida nova começa sem histórico');
  assert.deepEqual(state.usos.map(u => u.funcao), ['duvida']);
});

const { sessaoAberta, temDocumentoParaAnalise } = require(base + 'judith/conversation.js');
test('sessão: pendência mantém a sessão aberta por 2 h (dúvida) e 72 h (documento)', () => {
  const min = (n) => new Date(Date.now() - n * 60_000);
  assert.equal(sessaoAberta({ lastSeenAt: min(10), fluxo: null, duvidaCobradaEm: null }), true);
  assert.equal(sessaoAberta({ lastSeenAt: min(47), fluxo: null, duvidaCobradaEm: null }), false, 'sem pendência, 30 min');
  assert.equal(sessaoAberta({ lastSeenAt: min(47), fluxo: null, duvidaCobradaEm: min(48) }), true, 'dúvida em aberto: 2 h');
  assert.equal(sessaoAberta({ lastSeenAt: min(130), fluxo: null, duvidaCobradaEm: min(131) }), false);
  assert.equal(sessaoAberta({ lastSeenAt: min(48 * 60), fluxo: 'redacao', duvidaCobradaEm: null }), true, 'documento em aberto: 72 h');
  assert.equal(sessaoAberta({ lastSeenAt: min(80 * 60), fluxo: 'analise', duvidaCobradaEm: null }), false);
  assert.equal(temDocumentoParaAnalise('analisa esse contrato pra mim', null), false);
  assert.equal(temDocumentoParaAnalise('x', { caracteres: 2000 }), true);
  assert.equal(temDocumentoParaAnalise('x', { caracteres: 186 }), false, 'print de conversa não é documento');
});

const { tipoSmalltalk } = require(base + 'judith/smalltalk.js');
const { linhaDeUso } = require(base + 'judith/autoatendimento.js');
const { extrairDocumento } = require(base + 'judith/pdf.js');
const { parseInbound } = require(base + 'evolution/types.js');
const { normalizarMime } = require(base + 'judith/leitura.js');
test('detectores de 26/11: cumprimento, saldo, documento na resposta, Word e citação', () => {
  for (const t of ['fala judith beleza?', 'Oi Ju, bom dia', 'oi', 'bom dia', 'boa noite judith!', 'e aí, tudo bem?', 'opa, tudo certo por aí?', 'oiiii 👋'])
    assert.equal(tipoSmalltalk(t), 'saudacao', t);
  for (const t of ['obrigado', 'valeu ju!', 'muito obrigada pela ajuda', 'brigadão, ajudou demais', 'obg'])
    assert.equal(tipoSmalltalk(t), 'agradecimento', t);
  for (const t of ['tchau', 'até mais judith', 'falou, até amanhã'])
    assert.equal(tipoSmalltalk(t), 'despedida', t);
  for (const t of ['bom dia, posso demitir?', 'oi, quero um contrato', 'obrigado, e o aviso prévio?', 'beleza, e agora?', 'fala do aviso prévio', 'tudo bem demitir gestante?'])
    assert.equal(tipoSmalltalk(t), null, t);

  for (const t of ['quanto em tenho de uso ainda? qual minha quota?', 'qual minha quota?', 'quanto tenho?', 'quanto falta?', 'veja se tenho agora', 'ver minha cota', 'me mostra meu saldo', 'ainda tenho cota?', 'tenho crédito ainda?', 'meu uso do mês', 'quanto ainda posso usar?', 'quantas quotas eu tenho'])
    assert.equal(isPedidoCota(t), true, t);
  for (const t of ['quanto tenho que pagar de multa?', 'quanto eu tenho de prazo pra responder?', 'meu limite de crédito no banco estourou, e agora?', 'tenho direito a férias?', 'quanto falta pra prescrever a dívida?', 'veja se tenho razão nesse caso'])
    assert.equal(isPedidoCota(t), false, t);

  assert.equal(linhaDeUso(6, 4, 0, 'redação'), '4 de 4 + 2 da cortesia');
  assert.equal(linhaDeUso(6, 4, 1, 'redação'), '4 de 4 + 1 da cortesia + 1 redação avulsa');
  assert.equal(linhaDeUso(2, 4, 0, 'redação'), '2 de 4 (restam 2)');
  assert.equal(linhaDeUso(7, null, 0, 'dúvida'), '7 (sem limite)');

  const d = extrairDocumento(recibo);
  assert.equal(d.titulo, 'RECIBO');
  assert.match(d.documento, /^\*\*RECIBO\*\*/);
  assert.doesNotMatch(d.documento, /Qualquer ajuste|Segue o recibo/);
  assert.equal(d.antes, 'Segue o recibo em PDF. Aqui está o texto para conferência:');
  assert.equal(d.depois, 'Qualquer ajuste, me avisa! 😊');
  assert.equal(extrairDocumento('Oi! Pra eu montar o recibo certinho, me confirma rapidinho: seu CPF e o do João?'), null);
  assert.equal(extrairDocumento('Entendo. ' + 'O contrato de experiência pode durar até 90 dias e a rescisão nele é mais barata. '.repeat(10) + ' Quer que eu explique as verbas?'), null, 'explicação longa não é documento');

  assert.equal(normalizarMime('application/octet-stream', 'minuta.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(normalizarMime('application/vnd.ms-word', 'minuta.doc'), 'application/msword');
  assert.equal(normalizarMime(undefined, 'minuta.doc'), 'application/msword');

  const parsed = parseInbound({ event: 'messages.upsert', instance: 'judith', data: { key: { remoteJid: '5541000000000@s.whatsapp.net', fromMe: false, id: 'm1' }, message: { extendedTextMessage: { text: 'os dados são: cpf 1', contextInfo: { stanzaId: 'q1', participant: '5541999999999@s.whatsapp.net', quotedMessage: { conversation: 'me confirma seu CPF' } } } } } });
  assert.deepEqual(parsed.citacao, { id: 'q1', texto: 'me confirma seu CPF', propria: false });
  const propria = parseInbound({ event: 'messages.upsert', instance: 'judith', data: { key: { remoteJid: '5541000000000@s.whatsapp.net', fromMe: false, id: 'm2' }, message: { extendedTextMessage: { text: 'isso', contextInfo: { participant: '5541000000000@s.whatsapp.net', quotedMessage: { conversation: 'faz um recibo' } } } } } });
  assert.equal(propria.citacao.propria, true);
  assert.equal(parseInbound({ event: 'messages.upsert', instance: 'judith', data: { key: { remoteJid: '5541000000000@s.whatsapp.net', fromMe: false, id: 'm3' }, message: { conversation: 'oi' } } }).citacao, undefined);
});

// ---- pedidos do fundador de 27/11/2026 ----
const { removerCitacoesSemFonte } = require(base + 'knowledge/citacoes.js');
test('citação sem fonte no material sai da análise/redação, só ela', () => {
  const material = 'Ficha A04: a renovação compulsória está na Lei nº 8.245/91, art. 51. O art. 45 da Lei do Inquilinato declara nulas as cláusulas que afastam o direito à renovação. Súmula 482 do STJ.';
  const r = removerCitacoesSemFonte('A cláusula é nula. O STJ já decidiu (Súmula 410) que a renúncia não vale, conforme o art. 45 da Lei 8.245/91. Veja também o art. 90 da Lei 8.245.', material);
  assert.equal(r.texto, 'A cláusula é nula. O STJ já decidiu que a renúncia não vale, conforme o art. 45 da Lei 8.245/91. Veja também.');
  assert.deepEqual(r.removidas.map(x => x.citacao), ['Súmula 410', 'art. 90 da Lei 8.245']);
  const ok = removerCitacoesSemFonte('Vale a Súmula 482 do STJ e a Lei 8.245/91.', material);
  assert.deepEqual(ok.removidas, []);
  assert.equal(ok.texto, 'Vale a Súmula 482 do STJ e a Lei 8.245/91.');
  const lei = removerCitacoesSemFonte('Segundo a Lei 13.709/2018, os dados pessoais devem ser protegidos.', 'A LGPD (Lei nº 13.709, de 2018) trata de dados pessoais.');
  assert.deepEqual(lei.removidas, [], 'número com ponto de milhar é o mesmo número');
  const nada = removerCitacoesSemFonte('O prazo é de 30 dias e o valor é R$ 1.500.', '');
  assert.deepEqual(nada.removidas, [], 'número solto não é citação');
});

const { lerDocx } = require(base + 'judith/docx.js');
const { lerDocumento } = require(base + 'judith/leitura.js');
test('Word .docx mantém a numeração automática das cláusulas (4.6 continua 4.6)', async () => {
  const buffer = require('node:fs').readFileSync(path.join(__dirname, 'fixtures/contrato-numerado.docx'));
  const texto = await lerDocx(buffer);
  const linhas = texto.split('\n');
  assert.ok(linhas.includes('CLÁUSULA 4 - DAS OBRIGAÇÕES'), texto);
  assert.ok(linhas.includes('4.6. Observar a Cláusula 4.1 em caso de atraso.'), texto);
  assert.ok(linhas.includes('4.1. Pagar o aluguel até o dia 5.'), texto);
  assert.ok(linhas.includes('3.2. O reajuste é anual pelo IPCA.'), texto);
  assert.ok(linhas.includes('VII - Primeiro item com estilo numerado'), 'numeração pelo estilo do parágrafo');
  assert.ok(linhas.includes('• Item com marcador'), texto);
  const lido = await lerDocumento(buffer.toString('base64'), 'application/octet-stream', 'contrato.docx');
  assert.equal(lido.modelo, 'docx-numerado');
  assert.match(lido.texto, /4\.6\. Observar/);
});

const { conteudoDeRisco, motivoDaUnidade, numerosEm } = require(base + 'knowledge/support.js');
test('número que o cliente contou não precisa de prova na base', () => {
  const unidade = 'Como faz só 5 dias, ele ainda está dentro do prazo de 7 dias.';
  assert.deepEqual(numerosEm('foi pela internet, faz 5 dias'), ['5']);
  assert.equal(conteudoDeRisco('Como faz só 5 dias, ele ainda está dentro do prazo.', ['5']), null);
  assert.equal(conteudoDeRisco('Como faz só 5 dias, ele ainda está dentro do prazo.'), 'contém número, prazo, valor ou percentual');
  const chunks = [{ id: 'c1', content: 'Venda pela internet: o cliente tem 7 dias para desistir.' }];
  const voto = { index: 0, supported: true, evidence: [{ chunkId: 'c1', quote: 'o cliente tem 7 dias para desistir' }] };
  assert.match(motivoDaUnidade(unidade, chunks, voto, 'pergunta'), /Número "5"/);
  assert.equal(motivoDaUnidade(unidade, chunks, voto, 'pergunta', ['5']), null);
  assert.match(motivoDaUnidade(unidade, chunks, voto, 'pergunta', ['9']), /Número "5"/, 'o 7 precisa de prova mesmo assim quando o cliente não o disse? não: o 7 está na prova; o 5 não veio do cliente');
});

test('pergunta em aberto: resposta curta à pergunta de esclarecimento continua a dúvida sem cobrar', async () => {
  const agora = Date.now();
  reset({
    session: { id: 's1', fluxo: null, fluxoTipo: null, fluxoOcioso: 0, fluxoCobrado: false, duvidaTema: 'meu cliente quer devolver um produto', duvidaCobradaEm: new Date(agora - 50 * 60_000) },
    messages: [
      { role: 'USER', content: 'meu cliente quer devolver um produto', createdAt: new Date(agora - 51 * 60_000) },
      { role: 'ASSISTANT', content: 'A compra foi na sua loja física ou pela internet/WhatsApp?', createdAt: new Date(agora - 50 * 60_000), meta: { funcao: 'duvida', clarify: true } },
    ],
  });
  // O classificador de tema está mockado como "nova": a regra da pergunta em aberto decide antes dele.
  const r = await enviar('foi pela internet, faz 5 dias');
  assert.equal(r.cota.cobrou, false);
  assert.equal(r.cota.motivo, 'resposta à pergunta em aberto');
  assert.deepEqual(state.usos, []);
  assert.deepEqual(state.asks[0].history.map(h => h.role), ['user', 'assistant']);

  // Pergunta nova (com "?") não entra na regra: vai pro classificador, que aqui diz "nova".
  reset({ session: { id: 's1', fluxo: null, fluxoTipo: null, fluxoOcioso: 0, fluxoCobrado: false, duvidaTema: 'devolução', duvidaCobradaEm: new Date(agora - 50 * 60_000) }, messages: [{ role: 'ASSISTANT', content: 'Foi pela internet?', meta: { funcao: 'duvida', clarify: true } }] });
  const n = await enviar('posso demitir um funcionário em experiência?');
  assert.equal(n.cota.cobrou, true);
});

test('cumprimento com documento em andamento: só o cumprimento forte sai do fluxo', () => {
  assert.equal(tipoSmalltalk('oi', { fluxoAberto: true }), 'saudacao');
  assert.equal(tipoSmalltalk('fala judith, bom dia\nbeleza?', { fluxoAberto: true }), 'saudacao');
  assert.equal(tipoSmalltalk('beleza', { fluxoAberto: true }), null, 'pode ser resposta à coleta');
  assert.equal(tipoSmalltalk('tudo bem', { fluxoAberto: true }), null);
  assert.equal(tipoSmalltalk('beleza', {}), 'saudacao');
  assert.equal(temDocumentoParaAnalise('analisa esse contrato, eu sou o inquilino: Cláusula 1 - prazo de 60 meses. Cláusula 2 - O LOCATÁRIO renuncia ao direito de renovação.', null), true, 'cláusulas coladas são documento');
});

const { gerarPdf } = require(base + 'judith/pdf.js');
test('PDF: marca no rodapé e texto do rodapé editável com {data}', async () => {
  const pdf = await gerarPdf('RECIBO\n\n' + 'Recebi de João Silva a quantia de R$ 500,00 pelo conserto da geladeira. '.repeat(40), { titulo: 'RECIBO', rodape: 'Gerado em {data}. Confira antes de assinar.' });
  assert.ok(pdf.length > 5000);
  assert.match(pdf.toString('latin1'), /\/Subtype ?\/Image/, 'a marca entra como imagem');
  assert.ok(require('node:fs').existsSync(path.join(base, '../assets/judith-logo-rodape.png')));
});

// ---- pedidos do fundador de 01/12/2026 ----
const TIPO_TESTE = { etiqueta: 'prestacao_servico', nome: 'Prestação', composicao: [], analise: [], composicaoExtras: [], analiseExtras: [], desviaRedacao: false, mensagemDesvio: null, consultaBase: false, ativo: true, ordem: 0 };
test('saldo, lembretes e atendente valem com documento em andamento', async () => {
  reset({ tipos: [TIPO_TESTE], session: { id: 's1', fluxo: 'analise', fluxoTipo: 'prestacao_servico', fluxoOcioso: 0, fluxoCobrado: true, duvidaTema: null, duvidaCobradaEm: null } });
  const c = await enviar('quantas dúvidas restam?');
  assert.equal(c.autoatendimento, 'cota');
  assert.match(c.replies[0], /Seu uso neste mês/);
  assert.equal(state.asks.length, 0);
  reset({ tipos: [TIPO_TESTE], session: { id: 's1', fluxo: 'redacao', fluxoTipo: 'prestacao_servico', fluxoOcioso: 0, fluxoCobrado: true, duvidaTema: null, duvidaCobradaEm: null } });
  const h = await enviar('quero falar com um atendente');
  assert.equal(h.pedidoHumano, true);
  assert.equal(state.asks.length, 0);
});

test('print de conversa enviado como imagem não cobra análise; "manda em pdf" acha o documento fora da janela e não repete o "não consigo"', async () => {
  reset({ intencao: 'analise', reply: 'Isso é só um aviso do sistema.' });
  const leitura = { texto: 'quantas dúvidas restam? 14:21\n\nOpa, deu uma travadinha aqui do meu lado.', paginas: null, caracteres: 80, modelo: 'mock', mimetype: 'image/jpeg' };
  const r = await enviar('', { hasAttachment: true, anexo: { leitura } });
  assert.deepEqual(state.usos, [], 'imagem com pouco texto não é documento');
  assert.match(r.cota.motivo, /sem documento/);

  reset({ reply: 'Luiz, aqui no chat eu não consigo gerar o arquivo em PDF diretamente. Posso te mandar o texto.', intencao: 'redacao', messages: Array.from({ length: 18 }, (_, i) => ({ role: i % 2 ? 'ASSISTANT' : 'USER', content: `turno ${i}` })) });
  prisma.message.findMany = async ({ where, take }) => where?.role === 'ASSISTANT' ? [{ content: recibo }] : state.messages.slice(-take).map(m => ({ ...m }));
  const p = await enviar('consegue me mandar em pdf?');
  assert.ok(p.documento, 'PDF do recibo gravado antes da janela');
  assert.deepEqual(p.replies, [], 'o "não consigo gerar PDF" do modelo não sai');
  prisma.message.findMany = async () => state.messages.slice(-16).map(m => ({ ...m }));
});

// ---- módulos puros ----
const { pascoa, feriadosNacionais, ehDiaUtil, ajustarDiaUtil, enesimoDiaUtil } = require(base + 'jobs/feriados.js');
test('feriados nacionais e dias úteis', () => {
  assert.deepEqual(pascoa(2026), { ano: 2026, mes: 4, dia: 5 });
  assert.deepEqual(pascoa(2027), { ano: 2027, mes: 3, dia: 28 });
  const f = feriadosNacionais(2026);
  for (const d of ['2026-02-16', '2026-02-17', '2026-04-03', '2026-06-04', '2026-11-20', '2026-12-25']) assert.ok(f.has(d), d);
  assert.equal(ehDiaUtil({ ano: 2026, mes: 11, dia: 20 }), false, 'Consciência Negra');
  assert.equal(ehDiaUtil({ ano: 2026, mes: 11, dia: 21 }), false, 'sábado');
  assert.equal(ehDiaUtil({ ano: 2026, mes: 11, dia: 21 }, { sabadoConta: true }), true);
  assert.deepEqual(ajustarDiaUtil({ ano: 2026, mes: 12, dia: 20 }, 'POSTERIOR'), { ano: 2026, mes: 12, dia: 21 }, 'domingo 20/12 → segunda 21/12 (DAS)');
  assert.deepEqual(ajustarDiaUtil({ ano: 2026, mes: 12, dia: 20 }, 'ANTERIOR'), { ano: 2026, mes: 12, dia: 18 }, 'domingo 20/12 → sexta 18/12 (FGTS)');
  assert.deepEqual(ajustarDiaUtil({ ano: 2026, mes: 11, dia: 20 }, 'ANTERIOR'), { ano: 2026, mes: 11, dia: 19 }, 'feriado 20/11 → quinta 19/11');
  assert.deepEqual(ajustarDiaUtil({ ano: 2026, mes: 10, dia: 20 }, 'POSTERIOR'), { ano: 2026, mes: 10, dia: 20 }, 'terça fica');
  assert.deepEqual(enesimoDiaUtil(2026, 11, 5), { ano: 2026, mes: 11, dia: 7 }, '5º dia útil de nov/2026: 2/11 é Finados; 3,4,5,6 e sábado 7');
  assert.deepEqual(enesimoDiaUtil(2027, 1, 5), { ano: 2027, mes: 1, dia: 7 }, 'jan/2027: 1º é feriado; 2 sáb, 4, 5, 6, 7');
});

const { ocorrencias, textoLembrete, antecedenciasDe, dataDaObrigacao } = require(base + 'jobs/lembretes.js');
test('calendário: avisos configuráveis, ajuste de dia útil, N-ésimo dia útil, só um ano', () => {
  assert.deepEqual(antecedenciasDe([0, 1, 1, 3, 99]), [3, 1, 0]);
  assert.deepEqual(antecedenciasDe(null), [3, 1, 0]);
  assert.deepEqual(antecedenciasDe([1]), [1]);
  // DAS dia 20, só 1 aviso (D-1): aparece no horizonte só a partir de 1 dia antes
  assert.deepEqual(ocorrencias({ dia: 20, mes: null, antecedencias: [1] }, { ano: 2026, mes: 10, dia: 17 }), []);
  assert.deepEqual(ocorrencias({ dia: 20, mes: null, antecedencias: [1] }, { ano: 2026, mes: 10, dia: 19 }), [{ ano: 2026, mes: 10, dia: 20 }]);
  // dez/2026: dia 20 é domingo → DAS vai pra 21, FGTS vem pra 18
  assert.deepEqual(dataDaObrigacao({ dia: 20, mes: null, ajusteDiaUtil: 'POSTERIOR' }, 2026, 12), { ano: 2026, mes: 12, dia: 21 });
  assert.deepEqual(dataDaObrigacao({ dia: 20, mes: null, ajusteDiaUtil: 'ANTERIOR' }, 2026, 12), { ano: 2026, mes: 12, dia: 18 });
  assert.deepEqual(ocorrencias({ dia: 20, mes: null, ajusteDiaUtil: 'ANTERIOR', antecedencias: [3, 0] }, { ano: 2026, mes: 12, dia: 15 }), [{ ano: 2026, mes: 12, dia: 18 }]);
  // 5º dia útil do salário
  assert.deepEqual(dataDaObrigacao({ dia: 5, mes: null, diaUtil: true }, 2026, 11), { ano: 2026, mes: 11, dia: 7 });
  // aviso de uma vez só: nota fiscal muda em jan/2027
  assert.deepEqual(ocorrencias({ dia: 1, mes: 1, ano: 2027, antecedencias: [15, 1] }, { ano: 2026, mes: 12, dia: 17 }), [{ ano: 2027, mes: 1, dia: 1 }]);
  assert.deepEqual(ocorrencias({ dia: 1, mes: 1, ano: 2027, antecedencias: [15, 1] }, { ano: 2027, mes: 12, dia: 17 }), [], 'não repete em 2028');
  // texto por antecedência
  assert.match(textoLembrete('FGTS', null, { ano: 2026, mes: 12, dia: 18 }, 7), /vence em 7 dias \(18\/12\)/);
  assert.match(textoLembrete('FGTS', null, { ano: 2026, mes: 12, dia: 18 }, 0), /vence hoje/);
  assert.match(textoLembrete('FGTS', null, { ano: 2026, mes: 12, dia: 18 }, 'D1'), /vence amanhã/);
});

const { extrairLembrete, isPedidoCota, isPedidoAvulso, pediuEmTexto } = require(base + 'judith/autoatendimento.js');
test('detectores do autoatendimento', () => {
  const hoje = { ano: 2026, mes: 10, dia: 19 };
  assert.deepEqual(extrairLembrete('me lembra dia 15/11 de pagar o aluguel', hoje), { titulo: 'Pagar o aluguel', alvo: { ano: 2026, mes: 11, dia: 15 } });
  assert.deepEqual(extrairLembrete('lembrete: 05/01 renovar o alvará', hoje), { titulo: 'Renovar o alvará', alvo: { ano: 2027, mes: 1, dia: 5 } });
  assert.deepEqual(extrairLembrete('me avisa dia 5 de dezembro do 13º', hoje), { titulo: '13º', alvo: { ano: 2026, mes: 12, dia: 5 } });
  assert.deepEqual(extrairLembrete('me lembra amanhã de ligar pro contador', hoje), { titulo: 'Ligar pro contador', alvo: { ano: 2026, mes: 10, dia: 20 } });
  assert.deepEqual(extrairLembrete('anota dia 10 reunião com o fornecedor', hoje), { titulo: 'Reunião com o fornecedor', alvo: { ano: 2026, mes: 11, dia: 10 } });
  assert.equal(extrairLembrete('me lembra de pagar o aluguel', hoje), null, 'sem data não é lembrete');
  assert.equal(extrairLembrete('o que acontece se eu lembrar de pagar só dia 31/02?', hoje), null);
  assert.equal(isPedidoCota('minha cota'), true);
  assert.equal(isPedidoCota('qual é o meu plano?'), true);
  assert.equal(isPedidoCota('quanto tempo tenho pra responder uma notificação?'), false);
  assert.equal(isPedidoAvulso('quanto custa uma dúvida avulsa?'), true);
  assert.equal(isPedidoAvulso('posso contratar um serviço avulso de um autônomo sem contrato?'), false);
  assert.equal(pediuEmTexto('manda em texto mesmo'), true);
  assert.equal(pediuEmTexto('o pdf veio em branco'), false);
});
