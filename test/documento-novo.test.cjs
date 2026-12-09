// Teste do fundador de 09/12/2026: o tipo ficava preso no primeiro documento da conversa, os seguintes não
// cobravam e "consegue gerar o PDF?" chamava o modelo caro, que dizia "enviado" sem arquivo. Sem rede e sem banco.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const base = path.resolve(process.env.JUDITH_TEST_DIST || path.join(__dirname, '../dist')) + path.sep;
const replace = (id, exports) => { require.cache[require.resolve(id)] = { id: require.resolve(id), filename: require.resolve(id), loaded: true, exports }; };
const deny = () => { throw new Error('External network blocked by test'); };
require('node:net').Socket.prototype.connect = deny; global.fetch = deny;

const tipo = (etiqueta, f) => ({ etiqueta, nome: etiqueta, composicao: [f], analise: [f], composicaoExtras: [], analiseExtras: [], desviaRedacao: false, mensagemDesvio: null, consultaBase: false });
const TIPOS = [tipo('locacao_comercial', '4'), tipo('locacao_residencial', '5'), tipo('veiculo', '10'), tipo('imovel', '24')];
const REGRAS = ['COMPOSICAO', 'ANALISE'].flatMap(conjunto => ['4', '5', '10', '24'].map(codigo => ({ id: conjunto + codigo, conjunto, codigo, titulo: codigo, grupo: 'g', entraSempre: false, conteudo: `FICHA_${codigo}`, ordem: 1, updatedAt: new Date() })));
const CONTRATO = '**CONTRATO DE LOCAÇÃO COMERCIAL**\n\n' + ['PRIMEIRA', 'SEGUNDA', 'TERCEIRA'].map(n => `CLÁUSULA ${n} - DO OBJETO\nLOCADOR: ______________. ` + 'As partes ajustam o uso do imóvel. '.repeat(5)).join('\n\n') + '\n\nÉ só revisar e me avisar! 😊';
let state;
const reset = (extra = {}) => { state = { session: { id: 's1', fluxo: null, fluxoTipo: null, fluxoOcioso: 0, fluxoCobrado: false }, messages: [], asks: [], usos: [], tipo: [], turno: [], reply: 'RESPOSTA', contextos: [], ...extra }; };
const aberta = (messages = []) => ({ session: { id: 's1', fluxo: 'redacao', fluxoTipo: 'locacao_comercial', fluxoOcioso: 0, fluxoCobrado: true }, messages });
reset();
const prisma = {
  regraDocumento: { findMany: async () => REGRAS }, tipoDocumento: { findMany: async () => TIPOS }, regraConfig: { findMany: async () => [] }, onboardingTexto: { findMany: async () => [] },
  session: { findFirst: async () => state.session, create: async () => state.session, update: async ({ data }) => Object.assign(state.session, data) },
  message: { findMany: async ({ where, take }) => state.messages.filter(m => !where.role || typeof where.role !== 'string' || m.role === where.role).slice(-take).reverse(), create: async ({ data }) => { const m = { id: 'm' + state.messages.length, createdAt: new Date(), ...data }; state.messages.push(m); return m; } },
  knowledgeInteraction: { findMany: async () => [] }, $transaction: async fn => fn(prisma),
};
replace(base + 'db/client.js', { prisma });
replace(base + 'config/env.js', { env: { NODE_ENV: 'test', JUDITH_MODEL_HAIKU: 'mock', JUDITH_MODEL_SONNET: 'mock', EVOLUTION_API_URL: 'http://x.invalid', EVOLUTION_API_KEY: 'x', EVOLUTION_INSTANCE: 'judith' } });
replace(base + 'regras/classificador.js', { classificarTipo: async (_s, _t, ctx) => { state.contextos.push(ctx.length); return { tipo: state.tipo.shift() ?? 'outro' }; }, classificarTurno: async () => state.turno.shift() ?? 'continua' });
replace(base + 'judith/intencao.js', { classificarIntencao: async () => ({ intencao: 'duvida', origem: 'classificador' }), MENSAGEM_FORA_DO_ESCOPO_RESERVA: 'x' });
replace(base + 'judith/onboarding/flow.js', { processarOnboarding: async ({ texto }) => ({ user: { id: 'u1', whatsappNumber: '55', plano: 'TEST' }, resultado: { tipo: 'seguir', mensagemParaIA: texto } }) });
replace(base + 'judith/quota.js', { checarCota: async () => ({ allowed: true }), registrarUso: async (_d, _u, f) => { state.usos.push(f); }, trialVencido: () => false });
replace(base + 'judith/claude.js', { askJudith: async i => { state.asks.push(i); return { text: state.reply, model: 'mock', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }; } });
const { handleInbound } = require(base + 'judith/conversation.js');
const { pedidoDocumentoNovo, pedidoSoDoPdf } = require(base + 'regras/pedido.js');
let seq = 0;
const enviar = (text, extra = {}) => handleInbound({ whatsappNumber: '55', text, hasAttachment: false, messageId: 'd' + seq++, ...extra });

test('a conversa de 09/12: cada contrato sobe a ficha dele e cobra', async () => {
  reset({ tipo: ['locacao_comercial', 'locacao_residencial', 'veiculo', 'imovel'], turno: ['continua'] });
  await enviar('faz um contrato de locação comercial');
  assert.match(state.asks[0].regras.doTipo, /FICHA_4/);
  await enviar('faz um contrato de aluguel da minha casa, sou o dono');
  assert.match(state.asks[1].regras.doTipo, /FICHA_5/);
  assert.deepEqual(state.asks[1].history, [], 'o contrato anterior não entra no novo');
  await enviar('faz um contrato de venda do meu carro, sou o vendedor');
  assert.equal(state.asks[2].funcao, 'redacao', 'nunca dúvida');
  assert.match(state.asks[2].regras.doTipo, /FICHA_10/);
  await enviar('placa ABC1D23, comprador João, R$ 30.000');
  assert.match(state.asks[3].regras.doTipo, /FICHA_10/);
  assert.doesNotMatch(state.asks[3].history.map(h => h.content).join(), /aluguel da minha casa/);
  assert.match(state.asks[3].history[0].content, /venda do meu carro/);
  assert.deepEqual(state.usos, ['redacao', 'redacao', 'redacao'], 'os dados do mesmo contrato não cobram');
  const texto = 'PROMESSA DE COMPRA E VENDA DE IMÓVEL. ' + 'Cláusula do imóvel. '.repeat(30);
  await enviar('', { hasAttachment: true, anexo: { leitura: { texto, paginas: 3, caracteres: texto.length, modelo: 'm', mimetype: 'application/pdf' } } });
  assert.equal(state.asks[4].funcao, 'analise');
  assert.match(state.asks[4].regras.doTipo, /FICHA_24/);
  assert.equal(state.session.fluxoTipo, 'imovel');
  assert.deepEqual(state.usos.slice(3), ['analise']);
  assert.equal(state.contextos.slice(1).every(n => n === 0), true, 'classifica sem a conversa anterior');
});

test('classificador de turno diz novo_documento: redação nova com cota', async () => {
  reset({ ...aberta(), tipo: ['veiculo'], turno: ['novo_documento'] });
  await enviar('vou vender meu carro, prepara a papelada');
  assert.match(state.asks[0].regras.doTipo, /FICHA_10/);
  assert.deepEqual(state.usos, ['redacao']);
});

test('mesmo tipo: repetir o pedido sem nada entregue não cobra; depois de entregue ou dizendo "outro", cobra', async () => {
  reset({ ...aberta(), tipo: ['locacao_comercial'] });
  await enviar('faz um contrato de locação comercial da sala');
  assert.deepEqual(state.usos, []);
  reset({ ...aberta(), tipo: ['locacao_comercial'] });
  await enviar('faz outro contrato de locação comercial');
  assert.deepEqual(state.usos, ['redacao']);
  reset({ ...aberta([{ id: 'a', role: 'ASSISTANT', content: CONTRATO, meta: { funcao: 'redacao' } }]), tipo: ['locacao_comercial'] });
  await enviar('faz um contrato de locação comercial da sala 2');
  assert.deepEqual(state.usos, ['redacao']);
});

test('ajuste do mesmo documento não cobra', async () => {
  reset(aberta());
  await enviar('muda o valor da multa pra 10%');
  assert.deepEqual(state.usos, []);
  assert.match(state.asks[0].regras.doTipo, /FICHA_4/);
});

test('"consgue gerar o PDF?": sai o arquivo, sem modelo e sem cota, mesmo com emoji no fim do contrato', async () => {
  reset(aberta([{ id: 'u', role: 'USER', content: 'faz' }, { id: 'a', role: 'ASSISTANT', content: CONTRATO, meta: { funcao: 'redacao' } }]));
  const r = await enviar('consgue gerar o PDF?');
  assert.equal(r.documento.pdf.subarray(0, 4).toString(), '%PDF');
  assert.match(r.documento.texto, /CLÁUSULA TERCEIRA/);
  assert.doesNotMatch(r.documento.texto, /😊/);
  assert.equal(state.asks.length, 0); assert.deepEqual(state.usos, []);
});

test('sem documento nenhum, não diz que mandou o PDF', async () => {
  reset({ ...aberta(), reply: 'Prontinho! O PDF do contrato foi gerado e enviado aqui na conversa.' });
  const r = await enviar('consgue gerar o PDF?');
  assert.equal(r.documento, undefined);
  assert.match(r.replies[0], /Não encontrei um documento pronto/);
  assert.match(state.messages.at(-1).content, /Não encontrei/);
});

test('mudança junto com o pedido de PDF vai pro modelo', async () => {
  reset({ ...aberta([{ id: 'a', role: 'ASSISTANT', content: CONTRATO, meta: { funcao: 'redacao' } }]), reply: CONTRATO });
  await enviar('muda o prazo pra 12 meses e manda o pdf');
  assert.equal(state.asks.length, 1);
});

test('detector de documento novo', () => {
  for (const s of ['faz um contrato de venda do meu carro, sou o vendedor', 'agora quero um recibo', 'Judith, faça uma notificação pro inquilino', 'preciso de um contrato de aluguel', 'quero fazer um contrato de venda', 'consegue fazer um contrato de aluguel pra mim?', 'me faz um distrato', 'boa tarde! monta pra mim um termo de quitação', 'manda um modelo de contrato', 'quero que você redija uma procuração'])
    assert.equal(pedidoDocumentoNovo(s), true, s);
  for (const s of ['como faço um contrato?', 'posso fazer um contrato verbal?', 'preciso de um contrato pra contratar diarista?', 'meu cliente faz um contrato comigo todo mês', 'escreve um contrato desse pra mim', 'faz um contrato com esses dados', 'pode fazer o contrato', 'faz uma análise do contrato', 'faz um favor e analisa o contrato', 'o nome é João', 'quero saber se um contrato vale'])
    assert.equal(pedidoDocumentoNovo(s), false, s);
});

test('detector de só o PDF', () => {
  for (const s of ['consgue gerar o PDF?', 'manda em pdf', 'o pdf não chegou, manda de novo', 'me manda o contrato em PDF por favor']) assert.equal(pedidoSoDoPdf(s), true, s);
  for (const s of ['faz um contrato em pdf', 'não quero em pdf', 'muda o valor e manda o pdf', 'por que você mandou um PDF?', 'o pdf veio em branco']) assert.equal(pedidoSoDoPdf(s), false, s);
});
