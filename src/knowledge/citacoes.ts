// Conferência de citações na análise e na redação (pedido do fundador em 27/11/2026): toda súmula, artigo,
// lei, decreto, medida provisória ou ato normativo citado na resposta precisa aparecer no material que o
// modelo recebeu (prompt, regras, fichas, documento e mensagens do cliente). Citação sem fonte sai do texto,
// só ela, e a resposta segue. O motivo: numa análise de locação a JUDITH escreveu "o STJ já decidiu (Súmula
// 410)", que não trata de locação, e repetiu a invenção na análise seguinte porque a anterior ficou no histórico.
//
// A dúvida não passa por aqui: lá a verificação de suporte já exige trecho literal para toda citação.

export type CitacaoRemovida = { citacao: string; tipo: string };

const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const digitos = (n: string) => n.replace(/\D/g, "");

type Padrao = { tipo: string; regex: RegExp; presente: (numero: string, material: string) => boolean };

const NUM = "(?:n[º°o.]{0,2}\\s*)?";
const perto = (prefixo: string, numero: string) => new RegExp(`${prefixo}[^\\n]{0,24}?\\b${numero}\\b`, "u");

// Material normalizado: sem acento, minúsculo e com os pontos de milhar dos números removidos ("8.245" → "8245").
export function normalizarMaterial(material: string): string {
  return normalizar(material).replace(/(\d)\.(?=\d{3}\b)/g, "$1");
}

const PADROES: Padrao[] = [
  { tipo: "súmula", regex: new RegExp(`\\bs[uú]mulas?\\s*(?:vinculantes?\\s*)?${NUM}(\\d{1,4})\\b(?:\\s*(?:d[oa]\\s+)?(?:stj|stf|tst|tse|tnu|tj\\w*|trf\\d?|trt\\d{0,2}))?`, "giu"),
    presente: (n, m) => perto("sumula", n).test(m) },
  { tipo: "artigo", regex: new RegExp(`\\b(?:arts?|artigos?)\\.?\\s*${NUM}(\\d{1,4})(?:[º°]|-[a-z])?(?:\\s*,?\\s*(?:§\\s*\\d+[º°]?|par[aá]grafo\\s+(?:[uú]nico|\\d+[º°]?)|(?:inciso\\s+)?[ivxlc]+\\b|al[ií]nea\\s+[a-z]\\b)){0,3}(?:\\s*,?\\s*d[aoe]s?\\s+(?:clt|cdc|cpc|cp|cc|cf|lgpd|constitui[cç][aã]o(?:\\s+federal)?|c[oó]digo\\s+(?:civil|penal|de\\s+processo\\s+civil|de\\s+defesa\\s+do\\s+consumidor|tribut[aá]rio(?:\\s+nacional)?)|lei\\s+(?:complementar\\s+)?${NUM}\\d+(?:\\.\\d{3})*(?:\\s*\\/\\s*\\d{2,4})?|lei\\s+d[aoe]s?\\s+\\p{L}+))?`, "giu"),
    presente: (n, m) => perto("(?:\\barts?\\b|\\bartigos?\\b)", n).test(m) },
  { tipo: "lei", regex: new RegExp(`\\blei\\s+(?:complementar\\s+|federal\\s+|estadual\\s+|municipal\\s+)?${NUM}(\\d{1,3}(?:\\.\\d{3})+|\\d{3,6})(?:\\s*\\/\\s*\\d{2,4})?\\b`, "giu"),
    presente: (n, m) => new RegExp(`\\b${digitos(n)}\\b`).test(m) },
  { tipo: "decreto", regex: new RegExp(`\\bdecretos?(?:-lei)?\\s+${NUM}(\\d{1,3}(?:\\.\\d{3})+|\\d{2,6})(?:\\s*\\/\\s*\\d{2,4})?\\b`, "giu"),
    presente: (n, m) => new RegExp(`\\b${digitos(n)}\\b`).test(m) },
  { tipo: "medida provisória", regex: new RegExp(`\\b(?:medida\\s+provis[oó]ria|mp)\\s+${NUM}(\\d{1,4})(?:\\s*\\/\\s*\\d{2,4})?\\b`, "giu"),
    presente: (n, m) => perto("(?:medida provisoria|\\bmp\\b)", n).test(m) },
  { tipo: "ato normativo", regex: new RegExp(`\\b(?:resolu[cç][aã]o|portaria|instru[cç][aã]o\\s+normativa)\\s+(?:[A-Za-z]{2,6}\\s+)?${NUM}(\\d{1,5})(?:\\s*\\/\\s*\\d{2,4})?\\b`, "giu"),
    presente: (n, m) => perto("(?:resolucao|portaria|instrucao normativa)", n).test(m) },
];

// Conectivo antes da citação ("conforme", "segundo", "nos termos do") sai junto com ela.
const CONECTIVO = /(?:(?:conforme|segundo|nos\s+termos\s+d[aoe]s?|previst[oa]s?\s+n[aoe]s?|prevê\s+[oa]|com\s+base\s+n[aoe]s?|de\s+acordo\s+com|cf\.|vide|ver|c\/c)\s+)?(?:(?:[aoe]s?|pel[ao]s?|n[ao]s?|d[ao]s?)\s+)?$/iu;

function limpar(texto: string): string {
  return texto
    .replace(/\(\s*(?:[,;]\s*)*\)/g, "")              // parênteses que ficaram vazios
    .replace(/\(\s*[,;]\s*/g, "(").replace(/\s*[,;]\s*\)/g, ")") // separadores soltos dentro dos parênteses
    .replace(/[ \t]+([,;.:!?)])/g, "$1")              // espaço antes de pontuação
    .replace(/\(\s+/g, "(")
    .replace(/,\s*,/g, ",").replace(/;\s*;/g, ";")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\s+([.!?])\s*$/gm, "$1");
}

// Remove da resposta as citações que não aparecem no material. Devolve o texto limpo, o que saiu e quantas
// citações foram conferidas ao todo (o painel mostra "citações conferidas: N", mesmo quando nada foi retirado).
export function removerCitacoesSemFonte(texto: string, material: string): { texto: string; removidas: CitacaoRemovida[]; conferidas: number } {
  const base = normalizarMaterial(material);
  const removidas: CitacaoRemovida[] = [];
  const cortes: { inicio: number; fim: number; citacao: string; tipo: string }[] = [];
  let conferidas = 0;
  for (const padrao of PADROES) {
    for (const m of texto.matchAll(padrao.regex)) {
      const numero = m[1];
      if (!numero) continue;
      conferidas++;
      if (padrao.presente(normalizar(numero), base)) continue;
      let inicio = m.index!;
      const antes = texto.slice(Math.max(0, inicio - 40), inicio);
      const conectivo = antes.match(CONECTIVO);
      if (conectivo && conectivo[0]) inicio -= conectivo[0].length;
      cortes.push({ inicio, fim: m.index! + m[0].length, citacao: m[0].trim(), tipo: padrao.tipo });
    }
  }
  if (!cortes.length) return { texto, removidas, conferidas };
  // Cortes de trás pra frente, sem sobreposição (a citação maior, "art. 45 da Lei 8.245", engloba a menor).
  cortes.sort((a, b) => b.inicio - a.inicio || b.fim - a.fim);
  let saida = texto;
  let limite = Infinity;
  for (const c of cortes) {
    if (c.fim > limite) continue;
    saida = saida.slice(0, c.inicio) + saida.slice(c.fim);
    removidas.unshift({ citacao: c.citacao, tipo: c.tipo });
    limite = c.inicio;
  }
  return { texto: limpar(saida), removidas, conferidas };
}
