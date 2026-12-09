// Teste do fundador de 09/12/2026 (venda de carro): o PDF saiu com o contrato antigo, com conversa dentro, e só a pedido.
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

const { extrairDocumento } = require(base + 'judith/pdf.js');
const corpo = (extra = '') => Array.from({ length: 5 }, (_, i) => `**Cláusula ${i + 1}ª – Do objeto**\nO VENDEDOR vende ao COMPRADOR o veículo descrito. ${extra}` + 'As partes ajustam o preço e a entrega. '.repeat(4)).join('\n\n');
const ANTIGO = '**CONTRATO DE COMPRA E VENDA DE VEÍCULO**\n\nVENDEDOR: ____________\n\n' + corpo();
const NOVO = corpo('A transferência no Detran cabe ao COMPRADOR João Silva. ');
const ASSINA = '\n\nCuritiba, 9 de dezembro de 2026.\n\n____________________\nVENDEDOR: Maria Souza\n\n____________________\nCOMPRADOR: João Silva';
const CONVERSA = '\n\n📌 *Observação pra você:* confira o Renavam antes de assinar.\n- Comunique a venda ao Detran em 60 dias.\n\nQuer ajustar alguma coisa?';
const historico = () => [{ id: 'u', role: 'USER', content: 'faz um contrato', createdAt: new Date() }, { id: 'a', role: 'ASSISTANT', content: ANTIGO, meta: { funcao: 'redacao' }, createdAt: new Date() }];
const soContrato = d => { assert.match(d, /Detran cabe ao COMPRADOR/); assert.match(d, /COMPRADOR: João Silva$/); assert.doesNotMatch(d, /Observação|Renavam|60 dias|Quer ajustar|\[\[|📌/); };

const FORMATOS = {
  'com marcas': `Prontinho, Maria!\n\n[[DOCUMENTO]]\n**CONTRATO DE COMPRA E VENDA DE VEÍCULO**\n\n${NOVO}${ASSINA}\n[[/DOCUMENTO]]${CONVERSA}`,
  'marcas com a conversa dentro': `[[DOCUMENTO]]\n**CONTRATO DE COMPRA E VENDA DE VEÍCULO**\n\n${NOVO}${ASSINA}${CONVERSA}\n[[/DOCUMENTO]]`,
  'marca sem fim': `[[DOCUMENTO]]\nContrato de Compra e Venda\n\n${NOVO}${ASSINA}${CONVERSA}`,
  'negrito do WhatsApp': `*Contrato de Compra e Venda de Veículo*\n\n${NOVO}${ASSINA}${CONVERSA}`,
  'título sem destaque': `Prontinho!\n\nContrato de Compra e Venda de Veículo\n\n${NOVO}${ASSINA}${CONVERSA}`,
  'conversa colada na assinatura': `**CONTRATO DE COMPRA E VENDA**\n\n${NOVO}${ASSINA}${CONVERSA.replace(/\n\n/g, '\n')}`,
  'separadores': `**CONTRATO DE COMPRA E VENDA**\n\n${NOVO}${ASSINA}\n\n---${CONVERSA.replace('\n\nQuer', '\n\n---\n\nQuer')}`,
};
for (const [nome, reply] of Object.entries(FORMATOS)) test(`PDF sai sozinho, do contrato novo e sem conversa: ${nome}`, async () => {
  reset({ ...aberta(historico()), reply });
  const r = await enviar('vendedora Maria Souza, comprador João Silva, e põe a cláusula do Detran');
  assert.ok(r.documento, 'PDF sem pedir');
  soContrato(r.documento.texto);
  assert.match(r.documento.titulo, /^contrato de compra e venda/i);
  assert.match(r.replies.join('\n'), /Quer ajustar alguma coisa\?/, 'a conversa vai como mensagem');
  assert.doesNotMatch(r.replies.join('\n') + state.messages.at(-1).content, /\[\[/, 'as marcas não aparecem');
  const p = await enviar('gera o pdf');
  soContrato(p.documento.texto);
  assert.equal(state.asks.length, 1);
});

test('contrato novo que não deu pra separar: nunca manda o antigo, o modelo escreve de novo', async () => {
  const solto = 'Aqui vai o contrato do carro, Maria: ' + NOVO.replace(/\*\*/g, '');
  assert.equal(extrairDocumento(solto), null);
  reset({ ...aberta([...historico(), { id: 'b', role: 'ASSISTANT', content: solto, meta: { funcao: 'redacao' }, createdAt: new Date() }]), reply: FORMATOS['com marcas'] });
  const r = await enviar('manda o pdf');
  assert.equal(state.asks.length, 1);
  soContrato(r.documento.texto);
});

test('documento novo ainda na coleta: "manda o pdf" não manda o anterior', async () => {
  reset({ ...aberta(historico()), tipo: ['veiculo'], reply: 'Qual o nome do comprador?' });
  await enviar('faz um contrato de venda do meu carro');
  const r = await enviar('manda o pdf');
  assert.equal(r.documento, undefined);
});

test('recibo: observação do próprio documento fica; pergunta de coleta não vira PDF', () => {
  const recibo = '**RECIBO**\n\n' + 'Recebi de João Silva a quantia de R$ 500,00 pelo conserto da geladeira. '.repeat(6) + '\n\nObservação: pagamento feito via Pix.';
  assert.match(extrairDocumento(recibo).documento, /pagamento feito via Pix/);
  assert.equal(extrairDocumento('Pra montar o contrato de venda, me diz: qual a placa? E o nome do comprador?'), null);
});
