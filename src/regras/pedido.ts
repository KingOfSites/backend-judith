// Leitura fixa (sem modelo) de dois pedidos que não podem depender de classificador:
// documento novo ("faz um contrato de...") e PDF do documento já escrito ("consegue gerar o PDF?").

const normalizar = (texto: string) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[ \t]+/g, " ").trim();

const ARTIGO = "(?:um novo|uma nova|um outro|uma outra|mais um|mais uma|outro|outra|novo|nova|um|uma)";
const DOCUMENTO = "(?:modelo de )?(?:contrato|recibo|notificacao|declaracao|procuracao|termo|distrato|acordo|aditivo|peticao|carta|advertencia|requerimento|minuta|instrumento|contranotificacao|modelo)s?\\b";
const ALVO = `${ARTIGO} (?!analise|revisao|resumo|favor|pergunta|duvida|copia|clausula)(?:[a-z-]+ )?${DOCUMENTO}`;
// O pedido começa a mensagem, a frase ou a linha; "meu cliente faz um contrato..." não é pedido à JUDITH.
const INICIO = "(?:^|[.!?;:,\\n] ?)(?:(?:oi|ola|opa|bom dia|boa tarde|boa noite|judith|agora|entao|tambem|por favor|pf|pfv|ok|certo|beleza|obrigad[oa]|e)[,!. ]+)*";
const IMPERATIVO = "(?:faz|faca|cria|crie|elabora|elabore|monta|monte|redige|redija|escreve|escreva|gera|gere|prepara|prepare|manda|mande)";
const INFINITIVO = "(?:fazer|criar|elaborar|montar|redigir|escrever|gerar|preparar)";
const PRA_MIM = "(?: (?:pra|para) mim| ai| agora| tambem)*";

const ORDEM = new RegExp(`${INICIO}(?:(?:quero|preciso) que (?:voce |vc )?|voce |vc )?(?:me |ja )?${IMPERATIVO}${PRA_MIM} ${ALVO}`);
const ORDEM_EDUCADA = new RegExp(`${INICIO}(?:(?:voce|vc) )?(?:consegue|poderia|pode me|(?:voce|vc) pode) (?:me )?${INFINITIVO}${PRA_MIM} ${ALVO}`);
// Sem interrogação: "preciso de um contrato pra contratar diarista?" é dúvida.
const VONTADE = new RegExp(`${INICIO}(?:eu )?(?:(?:quero|queria|preciso|gostaria)(?: de)?(?: agora| tambem)? )(?:${INFINITIVO} )?${ALVO}`);
// Mexer no documento que já está na conversa não é documento novo.
const MESMO_DOCUMENTO = /\b(?:desse|dessa|deste|desta|nesse|nessa|igual a (?:esse|essa)|com (?:esses|essas|estes|estas|os) (?:dados|informac\w+)|corrigi\w*|corrij\w*|ajust\w+|alter\w+|mudando|mudanca)\b/;

export function pedidoDocumentoNovo(texto: string): boolean {
  const t = normalizar(texto);
  if (MESMO_DOCUMENTO.test(t)) return false;
  if (ORDEM.test(t) || ORDEM_EDUCADA.test(t)) return true;
  return !t.includes("?") && VONTADE.test(t);
}

// "outro contrato", "agora quero um": o cliente diz que é mais um, mesmo que seja do mesmo tipo.
export function dizQueEOutro(texto: string): boolean {
  return new RegExp(`\\b(?:agora|outr[oa]|nov[oa]|mais um|mais uma)\\b`).test(normalizar(texto));
}

// "com os mesmos dados do locador": o documento é novo, mas depende da conversa anterior.
export function reaproveitaDados(texto: string): boolean {
  return /\bmesm[oa]s? (?:dados|partes|informac\w+|pessoas?|clientes?|locador\w*|locatari\w*|valor\w*|endereco\w*)\b/.test(normalizar(texto));
}

// Só o arquivo, sem mudança no texto: a mensagem inteira precisa ser o pedido. Qualquer palavra a mais
// ("muda o valor e manda o pdf", "o pdf veio em branco") segue para o modelo.
const PALAVRAS_PDF = new Set(("consegue consgue consegui conseguiria pode poderia podia da tem como quero queria preciso gostaria por favor pfv pf voce vc me mim pra para " +
  "gerar gera gere mandar manda mande enviar envia envie reenviar reenvia reenvie fazer faz criar cria montar transformar passar baixar ver receber ter " +
  "o a os as um uma em no na de do da isso ele ela ai aqui agora tambem so entao e ok sim judith oi pdf arquivo formato versao documento contrato recibo novo novamente vez outra " +
  "ja nao veio chegou recebi apareceu abriu").split(" "));

export function pedidoSoDoPdf(texto: string): boolean {
  const t = normalizar(texto).replace(/[^a-z0-9 \n]/g, " ");
  if (!/\bpdf\b/.test(t) || t.length > 120) return false;
  const palavras = t.split(/\s+/).filter(Boolean);
  // "faz um contrato em pdf" é documento novo; "não quero em pdf" é o contrário do pedido.
  if (/\b(?:um|uma|outro|novo) (?:contrato|recibo|documento)\b/.test(t) || /\bnao (?:quero|precisa|preciso|manda|mande|gera|gere|consegui|consegue|pode)\b/.test(t)) return false;
  return palavras.every(p => PALAVRAS_PDF.has(p));
}
