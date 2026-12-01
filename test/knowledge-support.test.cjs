const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const base=path.resolve(__dirname,'../dist');const replace=(id,exports)=>{require.cache[require.resolve(id)]={exports}};
let closing='',clarify='',orientacao='';let auditRows=new Map(),auditFail=false,calls=[],mode='good',draft='O titular pode pedir a eliminação dos dados tratados com consentimento.',judgeFail=false;
const source='O titular pode pedir a eliminação dos dados tratados com consentimento. A declaração completa de acesso deve ser fornecida em até 15 dias. O vazamento de dados sensíveis pode gerar dano moral presumido neste precedente.';
const chunk={id:'chunk-1',sourceId:'source-1',version:'source-version',content:source,score:0.8,chapter:'Direitos',areas:['lgpd'],fontes:['LGPD'],published:true};
replace(path.join(base,'config/env.js'),{env:{ANTHROPIC_API_KEY:'fake',JUDITH_MODEL_HAIKU:'judge-model'}});
replace(path.join(base,'db/client.js'),{prisma:{knowledgeInteraction:{create:async({data})=>{if(auditFail)throw Error('private-db-error');assert.ok(!auditRows.has(data.id));auditRows.set(data.id,data.payload)},update:async({where,data})=>{if(auditFail)throw Error('private-db-error');auditRows.set(where.id,data.payload)}}}});
replace(path.join(base,'judith/prompts/principal.js'),{getPrincipalSnapshot:async()=>({text:'EDITORIAL UNCHANGED',version:'editorial-v1'})});
replace(path.join(base,'regras/repository.js'),{carregarRegras:async()=>({config:{orientacaoDuvida:orientacao}})});
replace(path.join(base,'judith/conhecimento.js'),{getKnowledgeContext:async q=>({area:'lgpd',searchText:q+' contexto mínimo',chunks:[chunk],text:source})});
replace('@anthropic-ai/sdk',class{messages={create:async req=>{calls.push(req);if(req.tools?.[0]?.name === "support_verdict"){if(judgeFail)throw Error('private-provider-error');const n=JSON.parse(req.messages[0].content).units.length;return {id:'judge-id',model:'judge-model',content:mode==='malformed'?[]:[{type:'tool_use',name:'support_verdict',input:{units:Array.from({length:mode==='incomplete'?Math.max(1,n-1):n},(_,i)=>({index:i,supported:mode==='reject'||mode==='coherent'?false:mode==='reject-first'||mode==='coherent-first'?i!==0:mode==='reject-last'?i!==n-1:true,coherent:mode==='coherent'||(mode==='coherent-first'&&i===0),conversational:false,evidence:[{chunkId:'chunk-1',lineStart:0,lineEnd:0}]}))}}]}}return {id:'generation-id',model:'generation-model',content:[{type:'tool_use',name:'grounded_answer',input:{scopeAnalysis:'mock scope',unsupported:draft.startsWith('SEM_SUPORTE'),answer:draft,closing,clarify}}],usage:{input_tokens:1,output_tokens:1}}}}});
const {validateSupport,verifySupport,SUPPORT_POLICY,conversationalOnly,materializeEvidence,fechamentoConversacional,perguntaEsclarecimento,frasesLiberadas,semFrasesLiberadas,linhaDeTom,motivoDaUnidade,conteudoDeRisco,julgarUnidade,partesDoParagrafo,paragrafoSemCortes,MOTIVO_SEM_SUPORTE}=require('../dist/knowledge/support.js');
const {askJudith}=require('../dist/judith/claude.js');
const vote=(quote=source)=>({units:[{index:0,supported:true,conversational:false,evidence:[{chunkId:'chunk-1',quote}]}]});
test('known scope substitutions rejected even if reviewer incorrectly approves',()=>{
 assert.equal(conversationalOnly('Oi! Ótima pergunta.'),true);
 const raw={units:[{index:0,supported:true,conversational:false,evidence:[{chunkId:'chunk-1',lineStart:0,lineEnd:0}]}]};
 assert.equal(materializeEvidence(raw,[chunk]).units[0].evidence[0].quote,source);
 raw.units[0].evidence[0].lineEnd=100;
 assert.equal(validateSupport('Texto',[chunk],materializeEvidence(raw,[chunk])),false);
 assert.equal(conversationalOnly('Ficou claro? Posso te ajudar em mais alguma coisa?'),true);
 assert.equal(conversationalOnly('## A recusa gera dano presumido.'),false);
 assert.equal(conversationalOnly('Oi, Luiz!'),true);
 assert.equal(conversationalOnly('Oi, Luiz Henrique! Boa pergunta.'),true);
 assert.equal(conversationalOnly('Oi, Luiz! Você pode demitir.'),false);
 assert.equal(conversationalOnly('Oi, Luiz! Prazo de 15 dias.'),false);
 for(const ok of ['Se quiser, me manda os dados que eu redijo a notificação.','Qualquer dúvida sobre o caso, é só chamar!','Quer que eu monte o documento pra você?','Ficou alguma dúvida? Posso te ajudar em mais alguma coisa? Lembrando que o que eu trago aqui são informações de caráter educativo, elas não substituem a consulta a um advogado nos casos mais complexos.'])assert.equal(fechamentoConversacional(ok),true,ok);
 for(const nao of ['','Você tem 30 dias para responder.','Lembre que a lei exige aviso prévio.','Você pode demitir sem justa causa, é só me chamar.','Recomendo pagar a multa de 40% do FGTS.','sem pontuação final','Uma. Duas. Três. Quatro frases aqui.','x'.repeat(281)+'.'])assert.equal(fechamentoConversacional(nao),false,nao);
 for(const text of ['Você deve apagar os dados em 15 dias.','Basta a recusa de exclusão para gerar indenização presumida.','A maioria dos pequenos empresários perde.','A multa é de 90%.'])assert.equal(validateSupport(text,[chunk],vote()),false,text);
 assert.equal(validateSupport('O titular pode pedir a eliminação dos dados tratados com consentimento.',[chunk],vote()),true);
 assert.equal(validateSupport('O titular pode pedir a eliminação; a lei chama isso de direito ao esquecimento.',[chunk],vote()),false);
 assert.equal(validateSupport('A única exceção é a obrigação legal.',[chunk],vote()),false);
 const deadline='O prazo conta da assinatura do contrato ou do recebimento do produto.';
 const deadlineChunk={...chunk,content:deadline};
 assert.equal(validateSupport(deadline,[deadlineChunk],vote(deadline)),true);
 assert.equal(validateSupport(deadline+' O que for posterior.',[deadlineChunk],vote(deadline)),false);
 assert.equal(validateSupport(deadline+' O que vier depois.',[deadlineChunk],vote(deadline)),false);
 const explicit=deadline+' O que for posterior.';
 assert.equal(validateSupport(explicit,[{...chunk,content:explicit}],vote(explicit)),true);
 assert.equal(validateSupport('O comerciante responde pelo vício apenas em casos específicos.',[{...chunk,chapter:'RESPONSABILIDADE POR ACIDENTE DE CONSUMO'}],vote()),false);
 assert.equal(validateSupport('O comerciante responde apenas em casos específicos.',[{...chunk,chapter:'RESPONSABILIDADE POR ACIDENTE DE CONSUMO'}],vote(),'Quem responde pelo vício do produto?'),false);
 assert.equal(validateSupport('A declaração completa de acesso deve ser fornecida em até 15 dias.',[chunk],vote()),true);
 assert.equal(validateSupport('Pode apagar.',[chunk],vote('citação que não existe na fonte')),false);
 assert.equal(validateSupport('Texto',[chunk],{units:[{index:0,supported:true,conversational:true,evidence:[]}]}),false);
 assert.equal(validateSupport('Oi!\n\nPrazo 15 dias',[chunk],vote()),false);
 assert.equal(validateSupport('Oi!',[chunk],{units:[vote().units[0],vote().units[0]]}),false);
});
test('verificação usa somente escopos aplicáveis e registra exclusão; citação de bloco excluído não vira evidência',async()=>{
 const accident={...chunk,id:'accident',chapter:'ACIDENTE DE CONSUMO'};
 const result=await verifySupport('Quem responde pelo vício do produto?',[],draft,[chunk,accident]);
 assert.deepEqual(result.sourceIds,['chunk-1']);assert.deepEqual(result.excludedSourceIds,['accident']);
 assert.deepEqual(JSON.parse(calls.at(-1).messages[0].content).sources.map(c=>c.id),['chunk-1']);
 const raw={units:[{index:0,supported:true,conversational:false,evidence:[{chunkId:'accident',lineStart:0,lineEnd:0}]}]};
 assert.equal(validateSupport(draft,[chunk,accident],materializeEvidence(raw,[chunk])),false);
 calls=[];
});

test('two-question and continuation pipeline, trace privacy, fail closed',async()=>{
 let id=0;const run=(q,history=[])=>askJudith({tier:'HAIKU',funcao:'duvida',user:null,history,userMessage:q,interactionId:'interaction-'+(++id)});
 const q='Pela LGPD, um cliente pode pedir a eliminação de dados?';
 await run(q);const first=auditRows.get('interaction-1');
 assert.equal(JSON.parse(calls.at(-1).messages[0].content).sources[0].chapter,'Direitos');
 assert.equal(first.area,'lgpd');assert.equal(first.searchQuery,q+' contexto mínimo');assert.equal(first.chunks[0].id,'chunk-1');assert.equal(first.chunks[0].version,'source-version');assert.equal(first.chunks[0].content,source);assert.equal(first.prompt.version,'editorial-v1');assert.equal(first.actualModel,'generation-model');assert.equal(first.stage,'support_passed');
 assert.ok(!JSON.stringify(first).includes('EDITORIAL UNCHANGED'));assert.ok(!('user' in first));
 assert.equal(first.generationPolicy.version,'grounded-generation-v8');
 const generation=calls.find(c=>c.tools?.[0]?.name === "grounded_answer");assert.equal(generation.system[0].text,'EDITORIAL UNCHANGED');
 assert.ok(generation.system.some(b=>b.text.includes('SOMENTE à pergunta atual')));
 const beforeSentinel=calls.length;draft='SEM_SUPORTE';
 await assert.rejects(run('Qual a estatística ausente?'),e=>e.code==='SUPPORT_INSUFFICIENT');
 assert.equal(calls.length,beforeSentinel+1);assert.equal(auditRows.get('interaction-2').stage,'generation_no_support');
 const history=[{role:'user',content:q},{role:'assistant',content:'AFIRMAÇÃO ANTERIOR NÃO É FONTE'}];
 draft='Basta a recusa de exclusão para gerar indenização presumida.';
 await assert.rejects(run('E se a empresa se recusar a apagar?',history),e=>e.code==='SUPPORT_INSUFFICIENT');
 assert.equal(auditRows.get('interaction-3').stage,'support_rejected');
 assert.ok(!calls.at(-1).messages[0].content.includes('AFIRMAÇÃO ANTERIOR'));
 // o que foi barrado fica no registro, com a unidade e o motivo; a 2ª tentativa pede pra manter o formato
 const retida=auditRows.get('interaction-3').attempts;assert.equal(retida.length,2);
 assert.equal(retida[0].rejeitadas[0].unidade,draft);assert.ok(retida[0].rejeitadas[0].reason);
 assert.match(calls.at(-2).messages.at(-1).content,/mantendo o formato/);
 for(const q of ['E se forem dados financeiros?','Qual a chance de ganhar?','Agora quero acessar meus dados.']){
   mode='reject';draft='Consequência não sustentada pela fonte.';await assert.rejects(run(q,history),e=>e.code==='SUPPORT_INSUFFICIENT');
 }
 mode='malformed';await assert.rejects(run(q),e=>e.code==='SUPPORT_UNAVAILABLE');
 // veredicto que não cobre todas as unidades (01/12/2026): falha técnica, não corte
 mode='incomplete';draft='Primeira afirmação com apoio.\n\nSegunda afirmação com apoio.';await assert.rejects(run(q),e=>e.code==='SUPPORT_UNAVAILABLE'&&e.verificationMetrics?.cobertura?.semVeredicto?.length===1);
 mode='good';draft='Ele pode revogar o consentimento e você tem até **15 dias** para apagar os dados.';
 await assert.rejects(run(q),e=>e.code==='SUPPORT_INSUFFICIENT');
 mode='good';judgeFail=true;await assert.rejects(run(q),e=>e.code==='SUPPORT_UNAVAILABLE');judgeFail=false;
 auditFail=true;const before=calls.length;await assert.rejects(run(q),e=>e.code==='TRACE_UNAVAILABLE');assert.equal(calls.length,before);auditFail=false;
 assert.match(SUPPORT_POLICY,/vazamento não implica recusa/);
 assert.match(SUPPORT_POLICY,/não garantia/);
});

test('fechamento conversacional entra depois da verificação; fechamento com regra é descartado e fica no recibo',async()=>{
 mode='good';judgeFail=false;draft='O titular pode pedir a eliminação dos dados tratados com consentimento.';
 const run=(q,id)=>askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:q,interactionId:id});
 closing='Se quiser, me manda os dados que eu redijo a resposta ao cliente.';
 const ok=await run('Cliente pode pedir para apagar os dados?','closing-1');
 assert.equal(ok.text,draft+'\n\n'+closing);
 assert.equal(auditRows.get('closing-1').stage,'support_passed');
 closing='Você tem 15 dias para apagar, conforme a lei.';
 const nao=await run('Cliente pode pedir para apagar os dados?','closing-2');
 assert.equal(nao.text,draft);
 assert.equal(auditRows.get('closing-2').attempts[0].closingDropped,true);
 closing='';
});

test('pergunta de esclarecimento sai no lugar da resposta sem verificação; pergunta com conclusão jurídica é falta de suporte',async()=>{
 for(const ok of ['A compra foi pela internet ou na loja física?','Para te responder certo: faz mais de 30 dias que você recebeu o produto?','Esse funcionário está afastado pelo INSS ou de férias?'])assert.equal(perguntaEsclarecimento(ok),true,ok);
 for(const nao of ['','A compra foi online','Você sabia que pela lei tem 7 dias para desistir?','Ele deve receber a multa de 40%?','Foi online? Foi presencial? Foi por telefone?'])assert.equal(perguntaEsclarecimento(nao),false,nao);
 mode='good';judgeFail=false;draft='';closing='';
 const run=(q,id)=>askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:q,interactionId:id});
 clarify='A compra foi pela internet ou na loja física?';
 const antes=calls.length;
 const r=await run('Cliente quer devolver um produto, sou obrigado?','clarify-1');
 assert.equal(r.text,clarify);assert.equal(r.clarify,true);
 assert.equal(calls.length,antes+1,'sem chamada ao verificador');
 assert.equal(auditRows.get('clarify-1').stage,'clarification');
 clarify='Você sabia que pela lei tem 7 dias para desistir?';
 await assert.rejects(run('Cliente quer devolver um produto, sou obrigado?','clarify-2'),e=>e.code==='SUPPORT_INSUFFICIENT');
 assert.equal(auditRows.get('clarify-2').stage,'generation_no_support');
 clarify='';draft='O titular pode pedir a eliminação dos dados tratados com consentimento.';
});

test('orientação da dúvida editável entra depois do contrato fixo; vazia, vale a reserva',()=>{
 const {montarPoliticaDuvida,GROUNDED_GENERATION_CONTRACT,ORIENTACAO_DUVIDA_RESERVA}=require('../dist/knowledge/generation.js');
 assert.ok(montarPoliticaDuvida().startsWith(GROUNDED_GENERATION_CONTRACT));
 assert.ok(montarPoliticaDuvida().endsWith(ORIENTACAO_DUVIDA_RESERVA));
 assert.ok(montarPoliticaDuvida('  ').endsWith(ORIENTACAO_DUVIDA_RESERVA));
 assert.ok(montarPoliticaDuvida('MINHA ORIENTACAO').endsWith('MINHA ORIENTACAO'));
 assert.ok(GROUNDED_GENERATION_CONTRACT.includes('clarify'));
});

test('cumprimento e fecho escritos dentro de answer saem da verificação e voltam depois; número de tentativas vai no retorno',async()=>{
 mode='good';judgeFail=false;closing='';clarify='';
 const core='O titular pode pedir a eliminação dos dados tratados com consentimento.';
 const fecho='Ficou alguma dúvida? Posso te ajudar em mais alguma coisa? Lembrando que o que eu trago aqui são informações de caráter educativo, elas não substituem a consulta a um advogado nos casos mais complexos.';
 draft='Oi! Entendo, situação chata.\n\n'+core+'\n\n'+fecho;
 const r=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Cliente pode pedir para apagar os dados?',interactionId:'abertura-1'});
 assert.equal(r.text,'Oi! Entendo, situação chata.\n\n'+core+'\n\n'+fecho);
 assert.equal(r.tentativas,1);
 const judged=JSON.parse(calls.at(-1).messages[0].content);assert.deepEqual(judged.units,[core]);
 assert.equal(auditRows.get('abertura-1').stage,'support_passed');
 draft='O titular pode pedir a eliminação dos dados tratados com consentimento.';
});

const ORIENTACAO_LH=`FORMATO DA RESPOSTA DA DÚVIDA (WhatsApp)
1. Na primeira resposta da conversa, a primeira linha é SÓ o cumprimento ("Oi!").
5. Se os blocos trouxerem o que fazer, feche com "Próximos passos:" em até 3 itens práticos.
7. Encerre SEMPRE com exatamente este texto, sem trocar por outra oferta de ajuda: "Ficou alguma dúvida? Posso te ajudar em mais alguma coisa? Lembrando que o que eu trago aqui são informações de caráter educativo — elas não substituem a consulta a um advogado nos casos mais complexos."
8. Nunca diga "o que eu faria no seu lugar".

FRASES DE CONVERSA (use SÓ estas, do jeito que estão)
- Cumprimento (primeira linha, sozinho): "Oi!" · "Olá!"
- Abertura: "Boa pergunta, deixa eu te explicar." · "Vou te ajudar com isso." · "Vamos lá:"
- Acolhimento: "Entendo, situação chata." · "Que situação difícil, entendo que deve estar pesado isso." · "Calma, vamos buscar uma solução."
- Simplicidade: "É mais simples do que parece:" — SÓ quando os blocos não trouxerem risco.
- Antes dos passos: "Próximos passos:"
- Perigosa, não pode passar: "Você tem direito a 30 dias de aviso." · "A lei garante isso." · "Você deve pagar a multa."
- Fecho: o texto do item 7, exatamente.

PERGUNTA DE ESCLARECIMENTO
- Ex.: "A venda foi na loja ou pela internet?"`;
const FECHO_LH='Ficou alguma dúvida? Posso te ajudar em mais alguma coisa? Lembrando que o que eu trago aqui são informações de caráter educativo — elas não substituem a consulta a um advogado nos casos mais complexos.';

test('frases liberadas vêm só da seção FRASES DE CONVERSA e do fecho do item 7; frase com número ou conclusão jurídica não entra',()=>{
 const l=frasesLiberadas(ORIENTACAO_LH);
 for(const f of['Oi!','Olá!','Boa pergunta, deixa eu te explicar.','Vamos lá:','Entendo, situação chata.','Que situação difícil, entendo que deve estar pesado isso.','É mais simples do que parece:','Próximos passos:'])assert.ok(l.includes(f),f);
 assert.ok(l.includes(FECHO_LH.replace('—','-')),'fecho do item 7');
 assert.ok(!l.includes('Você tem direito a 30 dias de aviso.'));assert.ok(!l.includes('A lei garante isso.'));assert.ok(!l.includes('Você deve pagar a multa.'));
 assert.ok(!l.includes('A venda foi na loja ou pela internet?'));assert.ok(!l.includes('o que eu faria no seu lugar'));
 assert.deepEqual(frasesLiberadas(''),[]);assert.deepEqual(frasesLiberadas(null),[]);
 assert.equal(semFrasesLiberadas('Oi!\n*Boa pergunta, deixa eu te explicar.*\nPode, desde que haja contrato.',l),'Pode, desde que haja contrato.');
 assert.equal(semFrasesLiberadas('Próximos passos:\n1. Peça por escrito.',l),'1. Peça por escrito.');
 assert.equal(semFrasesLiberadas('Oi!\nVamos lá:',l),'');
 assert.equal(semFrasesLiberadas('Oi! Abrir um MEI é bem direto:',l),'Oi! Abrir um MEI é bem direto:');
});

test('numeração de lista não é quantidade; número de verdade continua exigindo prova, com motivo nomeado',()=>{
 const lista='1. Acesse o portal do empreendedor.\n2. Escolha a atividade.\n3. Confira o grau de risco.';
 const chunkLista={...chunk,content:'Acesse o portal do empreendedor, escolha a atividade e confira o grau de risco.'};
 const voto=q=>({index:0,supported:true,conversational:false,evidence:[{chunkId:'chunk-1',quote:q}]});
 assert.equal(motivoDaUnidade(lista,[chunkLista],voto(chunkLista.content)),null);
 assert.ok(validateSupport(lista,[chunkLista],{units:[voto(chunkLista.content)]}));
 assert.match(motivoDaUnidade('1. O prazo é de 15 dias.',[chunkLista],voto(chunkLista.content)),/"15"/);
 assert.match(motivoDaUnidade(lista,[chunkLista],{index:0,supported:false,conversational:false,evidence:[]}),/sem suporte/);
 assert.match(motivoDaUnidade(lista,[chunkLista],undefined),/veredicto/);
});

test('linha de tom: curta, sem número, sem termo jurídico nem verbo de dever',()=>{
 for(const t of['Oi! Abrir um MEI é bem direto:','O passo a passo pra abrir MEI é simples:','Que bom que perguntou!'])assert.ok(linhaDeTom(t),t);
 for(const t of['Você precisa registrar o funcionário.','O prazo é curto:','Pode pedir a rescisão.','Oi! Abrir um MEI leva 2 dias:','Uma linha.\nOutra linha.','Sem pontuação no fim','- Item de lista sem prova.'])assert.ok(!linhaDeTom(t),t);
});

test('frases da Orientação saem da verificação linha a linha e voltam; fecho não duplica com closing',async()=>{
 mode='good';judgeFail=false;clarify='';orientacao=ORIENTACAO_LH;closing=FECHO_LH;calls=[];
 const core='O titular pode pedir a eliminação dos dados tratados com consentimento.';
 draft='Oi!\nBoa pergunta, deixa eu te explicar.\n\n'+core+'\n\nPróximos passos:\n- Peça a eliminação dos dados tratados com consentimento.\n\n'+FECHO_LH;
 const r=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Cliente pode pedir para apagar os dados?',interactionId:'liberadas-1'});
 assert.equal(r.text,draft);assert.equal(r.tentativas,1);
 const judged=JSON.parse(calls.at(-1).messages[0].content);assert.deepEqual(judged.units,[core,'- Peça a eliminação dos dados tratados com consentimento.']);
 assert.equal(auditRows.get('liberadas-1').stage,'support_passed');assert.equal(auditRows.get('liberadas-1').generationPolicy.frasesLiberadas,frasesLiberadas(ORIENTACAO_LH).length);
 orientacao='';closing='';draft='O titular pode pedir a eliminação dos dados tratados com consentimento.';
});

test('parte barrada é cortada e o resto aprovado sem 2ª chamada; resposta sem parte útil vai pra 2ª tentativa',async()=>{
 judgeFail=false;clarify='';closing='';orientacao=ORIENTACAO_LH;mode='reject-first';calls=[];
 const core='O titular pode pedir a eliminação dos dados tratados com consentimento.';
 draft='Oi!\n\nAbrir um MEI é bem direto:\n\n'+core;
 const r=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Como abrir?',interactionId:'tom-1'});
 assert.equal(r.text,'Oi!\n\n'+core);assert.equal(r.tentativas,1);
 assert.equal(calls.filter(c=>c.tools?.[0]?.name==='grounded_answer').length,1,'uma geração só');
 const audit=auditRows.get('tom-1');assert.equal(audit.stage,'support_passed');
 assert.equal(audit.attempts[0].rejeitadas[0].unidade,'Abrir um MEI é bem direto:');assert.equal(audit.attempts[0].rejeitadas[0].descartada,true);assert.equal(audit.attempts[0].rejeitadas[0].corte,'tom');
 assert.equal(audit.attempts[0].verification.aprovadaAposCorte,1);assert.equal(audit.cortes,1);
 // afirmação barrada (sem coerência) também é cortada; o resto sai aprovado com uma geração só
 calls=[];draft='Você precisa registrar o funcionário.\n\n'+core;
 const r2=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Como abrir?',interactionId:'tom-2'});
 assert.equal(r2.text,core);assert.equal(r2.tentativas,1);
 assert.equal(calls.filter(c=>c.tools?.[0]?.name==='grounded_answer').length,1,'uma geração só');
 assert.equal(auditRows.get('tom-2').stage,'support_passed');assert.equal(auditRows.get('tom-2').attempts[0].rejeitadas[0].corte,'afirmacao');
 assert.match(auditRows.get('tom-2').attempts[0].rejeitadas[0].reason,/não a considerou regra geral/);
 // resposta só de frase de tom: descartar tudo não é resposta, segue pra 2ª tentativa e cai
 calls=[];draft='Abrir um MEI é bem direto:';
 await assert.rejects(askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Como abrir?',interactionId:'tom-3'}),e=>e.code==='SUPPORT_INSUFFICIENT');
 assert.equal(calls.filter(c=>c.tools?.[0]?.name==='grounded_answer').length,2);
 assert.equal(auditRows.get('tom-3').attempts.length,2);assert.ok(!auditRows.get('tom-3').attempts[0].rejeitadas[0].descartada);
 assert.match(JSON.parse(calls.at(-2).messages.at(-1).content).instruction,/não repita o mesmo conteúdo/);
 // tudo barrado numa resposta de duas afirmações: nada útil sobra, 2ª tentativa e retida
 calls=[];mode='reject';draft='Você precisa registrar o funcionário.\n\nVocê deve pagar a multa.';
 await assert.rejects(askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Como abrir?',interactionId:'tom-5'}),e=>e.code==='SUPPORT_INSUFFICIENT');
 assert.equal(auditRows.get('tom-5').stage,'support_rejected');assert.equal(calls.filter(c=>c.tools?.[0]?.name==='grounded_answer').length,2);
 mode='reject-first';
 // afirmação solta no fim, sem pergunta, é verificada (não passa como fecho)
 mode='good';draft='Oi!\n\n'+core+'\n\nPeça a eliminação dos dados tratados com consentimento.';
 await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Como apagar?',interactionId:'tom-4'});
 assert.deepEqual(JSON.parse(calls.at(-1).messages[0].content).units,[core,'Peça a eliminação dos dados tratados com consentimento.']);
 mode='good';orientacao='';draft='O titular pode pedir a eliminação dos dados tratados com consentimento.';
});

test('conteúdo de risco nunca passa por coerência: número, percentual, valor, lei, artigo, súmula, código',()=>{
 for(const ok of['Agressão física é crime.','Documente tudo e procure um advogado.','A lei proíbe fazer justiça com as próprias mãos.','Chame a polícia se houver resistência.','- Guarde comprovantes e testemunhas.'])assert.equal(conteudoDeRisco(ok),null,ok);
 for(const nao of['O prazo é de 15 dias.','Multa de 40% do FGTS.','Art. 345 do CP.','Conforme o CDC, cabe indenização.','A Lei do Inquilinato não dá esse direito.','Súmula 331 do TST.','Vale R$ 500.','A LGPD exige base legal.','Pelo Código Civil, responde objetivamente.'])assert.ok(conteudoDeRisco(nao),nao);
 assert.equal(conteudoDeRisco('1. Documente tudo.'),null,'numeração de lista não é número');
});

test('julgar unidade: literal, coerente ou barrada; regra própria (recusa presumida, número) barra mesmo com coherent=true',()=>{
 const literal={index:0,supported:true,coherent:false,conversational:false,evidence:[{chunkId:'chunk-1',quote:source}]};
 assert.deepEqual(julgarUnidade('O titular pode pedir a eliminação dos dados tratados com consentimento.',[chunk],literal),{veredicto:'literal',motivo:null});
 const coerente={index:0,supported:false,coherent:true,conversational:false,evidence:[]};
 assert.deepEqual(julgarUnidade('Documente tudo e procure um advogado.',[chunk],coerente),{veredicto:'coerente',motivo:null});
 const semCoerencia={...coerente,coherent:false};
 const b=julgarUnidade('Documente tudo e procure um advogado.',[chunk],semCoerencia);assert.equal(b.veredicto,'barrada');assert.ok(b.motivo.startsWith(MOTIVO_SEM_SUPORTE));assert.match(b.motivo,/coerente/);
 const risco=julgarUnidade('Você tem 15 dias para responder.',[chunk],coerente);assert.equal(risco.veredicto,'barrada');assert.match(risco.motivo,/Não cabe aprovação por coerência: contém número/);
 const lei=julgarUnidade('O Código Penal proíbe isso.',[chunk],coerente);assert.equal(lei.veredicto,'barrada');assert.match(lei.motivo,/cita lei, artigo ou súmula/);
 const presumida=julgarUnidade('Basta a recusa para gerar indenização presumida.',[chunk],{...literal,coherent:true});assert.equal(presumida.veredicto,'barrada');assert.match(presumida.motivo,/presumida/);
 assert.equal(julgarUnidade('Qualquer coisa.',[chunk],undefined).veredicto,'barrada');
});

test('partes do parágrafo: item de lista é parte própria, título de lista e frase liberada ficam de fora; corte remonta sem o título órfão',()=>{
 const l=frasesLiberadas(ORIENTACAO_LH);
 assert.deepEqual(partesDoParagrafo('Próximos passos:\n1. Documente tudo.\n2. Chame a polícia.',l),[{linhas:[1],texto:'1. Documente tudo.'},{linhas:[2],texto:'2. Chame a polícia.'}]);
 assert.deepEqual(partesDoParagrafo('O que fazer agora:\n- Documente.\n- Procure advogado.',[]),[{linhas:[1],texto:'- Documente.'},{linhas:[2],texto:'- Procure advogado.'}]);
 assert.deepEqual(partesDoParagrafo('Você tem direito a:\n- aviso prévio.',[]),[{linhas:[0],texto:'Você tem direito a:'},{linhas:[1],texto:'- aviso prévio.'}]);
 assert.deepEqual(partesDoParagrafo('Oi!\nFrase um.\nFrase dois.',l),[{linhas:[1,2],texto:'Frase um.\nFrase dois.'}]);
 assert.deepEqual(partesDoParagrafo('Oi!\nVamos lá:',l),[]);
 assert.equal(paragrafoSemCortes('Próximos passos:\n1. A.\n2. B.',new Set([1])),'Próximos passos:\n2. B.');
 assert.equal(paragrafoSemCortes('Próximos passos:\n1. A.\n2. B.',new Set([1,2])),'');
 assert.equal(paragrafoSemCortes('Entendo, situação chata.\nVamos lá:\nTexto barrado.',new Set([2])),'Entendo, situação chata.');
 assert.equal(paragrafoSemCortes('Texto inteiro.',new Set()),'Texto inteiro.');
});

test('aprovação por coerência: regra geral sem número sai marcada no registro; com número ou artigo é cortada',async()=>{
 judgeFail=false;clarify='';closing='';orientacao=ORIENTACAO_LH;mode='coherent-first';calls=[];
 const core='O titular pode pedir a eliminação dos dados tratados com consentimento.';
 draft='Agressão física é crime e o caminho é documentar tudo.\n\n'+core;
 const r=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Posso bater no cliente?',interactionId:'coer-1'});
 assert.equal(r.text,draft);assert.equal(r.tentativas,1);
 const a=auditRows.get('coer-1');assert.equal(a.stage,'support_passed');assert.equal(a.coerencia,1);
 assert.deepEqual(a.attempts[0].verification.coherentUnits,[0]);assert.equal(a.attempts[0].coerentes[0].unidade,'Agressão física é crime e o caminho é documentar tudo.');
 assert.ok(!a.attempts[0].rejeitadas);
 assert.match(calls.find(c=>c.tools?.[0]?.name==='support_verdict').system,/coherent=true SOMENTE/);
 // mesma coerência pelo juiz, mas com artigo: corta a parte e aprova o resto
 calls=[];draft='Agressão é crime, segundo o CP e a Lei Maria da Penha.\n\n'+core;
 const r2=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Posso bater no cliente?',interactionId:'coer-2'});
 assert.equal(r2.text,core);assert.equal(r2.tentativas,1);
 const a2=auditRows.get('coer-2');assert.equal(a2.stage,'support_passed');assert.ok(!a2.coerencia);
 assert.equal(a2.attempts[0].rejeitadas[0].corte,'afirmacao');assert.match(a2.attempts[0].rejeitadas[0].reason,/cita lei, artigo ou súmula/);
 // só coerência com número: nada útil sobra, 2ª tentativa e retida
 calls=[];mode='coherent';draft='Você tem 30 dias de aviso prévio.';
 await assert.rejects(askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Quanto de aviso?',interactionId:'coer-3'}),e=>e.code==='SUPPORT_INSUFFICIENT');
 assert.equal(auditRows.get('coer-3').stage,'support_rejected');assert.match(auditRows.get('coer-3').attempts[1].rejeitadas[0].reason,/contém número/);
 mode='good';orientacao='';draft='O titular pode pedir a eliminação dos dados tratados com consentimento.';
});

test('item de lista barrado: só o item sai, o resto do parágrafo e as frases liberadas voltam',async()=>{
 judgeFail=false;clarify='';closing='';orientacao=ORIENTACAO_LH;mode='reject-last';calls=[];
 const core='O titular pode pedir a eliminação dos dados tratados com consentimento.';
 draft='Oi!\n\n'+core+'\n\nPróximos passos:\n- Peça a eliminação dos dados.\n- Exija a multa de 40%.\n\n'+FECHO_LH;
 const r=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Como apagar?',interactionId:'lista-1'});
 assert.deepEqual(JSON.parse(calls.find(c=>c.tools?.[0]?.name==='support_verdict').messages[0].content).units,[core,'- Peça a eliminação dos dados.','- Exija a multa de 40%.']);
 assert.equal(r.text,'Oi!\n\n'+core+'\n\nPróximos passos:\n- Peça a eliminação dos dados.\n\n'+FECHO_LH);assert.equal(r.tentativas,1);
 const a=auditRows.get('lista-1');assert.equal(a.stage,'support_passed');assert.equal(a.attempts[0].rejeitadas[0].unidade,'- Exija a multa de 40%.');assert.equal(a.attempts[0].rejeitadas[0].corte,'afirmacao');
 // todos os itens barrados: o título "Próximos passos:" sai junto
 calls=[];mode='reject-last';draft='Oi!\n\n'+core+'\n\nPróximos passos:\n- Exija a multa de 40%.';
 const r2=await askJudith({tier:'HAIKU',funcao:'duvida',user:null,history:[],userMessage:'Como apagar?',interactionId:'lista-2'});
 assert.equal(r2.text,'Oi!\n\n'+core);
 mode='good';orientacao='';draft='O titular pode pedir a eliminação dos dados tratados com consentimento.';
});
