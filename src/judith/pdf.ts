// PDF do documento redigido: logo, texto do documento e rodapé com a data. Enviado como arquivo
// no WhatsApp junto da mensagem de encerramento (orientação da OAB: passar por um advogado).

import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import path from "node:path";

// dist/judith/pdf.js → ../../assets (a pasta é copiada na imagem Docker). A marca do manual (lockup de
// rodapé, 440x80) fica no rodapé de todas as páginas; o cabeçalho com a foto e o slogan saiu (fundador, 27/11/2026).
const LOGO_RODAPE = path.join(__dirname, "../../assets/judith-logo-rodape.png");

// Heurística de "documento pronto": a redação entregou o texto final, não uma pergunta de coleta.
// Só um documento vira PDF. A versão anterior aceitava qualquer texto longo com a palavra
// "contrato" em algum lugar: em 09/11/2026 explicações em tom de conversa ("Oi, Luiz! Entendo
// sua dúvida...") foram entregues como PDF, inclusive a resposta a "por que você mandou um PDF?".
const TITULO_DOCUMENTO = /(CL[ÁA]USULA|CONTRATO|NOTIFICA[ÇC][ÃA]O|DECLARA[ÇC][ÃA]O|PROCURA[ÇC][ÃA]O|EXCELENT[ÍI]SSIMO|TERMO DE|ACORDO|DISTRATO|RECIBO|REQUERIMENTO|PETI[ÇC][ÃA]O|ADVERT[ÊE]NCIA|CARTA DE|INSTRUMENTO PARTICULAR|PELO PRESENTE)/i;
const ABERTURA_DE_CONVERSA = /^(oi|ol[áa]|opa|e a[íi]|bom dia|boa tarde|boa noite|entend[oi]|obrigad[ao]|claro|perfeito|[óo]tim[ao]|importante|sim\b|n[ãa]o\b|desculp|voc[êe] tem raz[ãa]o|pode deixar|beleza|certo|vamos l[áa]|que bom|fico feliz|poxa|calma)/i;

const EMOJI = /[☀-➿\u{1F300}-\u{1FAFF}]/u;
const limparMarcas = (linha: string) => linha.replace(/[#*_`>]/g, "").trim();

const FECHO_CONVERSA = /\b(?:me avis[ae]|me fala|me diz|qualquer (?:ajuste|d[úu]vida|coisa)|se (?:voc[êe] )?quiser|posso (?:ajustar|mudar|incluir|gerar|montar|preparar)|quer que eu|[ée] s[óo] (?:revisar|preencher|me))\b/i;

// Linha de título de documento: curta, com cara de documento e em destaque (maiúsculas, negrito ou título).
function linhaDeTitulo(bruta: string): boolean {
  const t = limparMarcas(bruta);
  if (t.length < 4 || t.length > 90 || /[?!]/.test(t)) return false;
  if (!TITULO_DOCUMENTO.test(t)) return false;
  const destaque = /^\s*(#{1,3}\s|\*\S)/.test(bruta) || t === t.toUpperCase();
  return destaque && !/^(pelo presente|importante)/i.test(t) || /^(CL[ÁA]USULA|CONTRATO|RECIBO|NOTIFICA|DECLARA|PROCURA|TERMO DE|DISTRATO|REQUERIMENTO|PETI|ADVERT|CARTA DE|INSTRUMENTO|EXCELENT)/.test(t);
}

// Bloco de fim com cara de conversa ("Qualquer ajuste, me avisa", "Quer que eu mude algo?").
function pareceFecho(bloco: string): boolean {
  const t = bloco.trim();
  if (!t || t.length > 1500 || ASSINATURA.test(t) || /^\W*CL[ÁA]USULA/im.test(t)) return false;
  return /\?/.test(t) || EMOJI.test(t) || OBSERVACAO.test(inicioLimpo(t)) || QUER_MUDAR.test(t) || ABERTURA_DE_CONVERSA.test(limparMarcas(t.split("\n")[0] ?? "")) || /\b(me avisa|me fala|qualquer (ajuste|dúvida|duvida|coisa)|se quiser|posso (ajustar|mudar|incluir)|quer que eu)\b/i.test(t);
}

export type DocumentoExtraido = { documento: string; titulo: string; antes: string; depois: string };

// Marcas que o modelo põe em volta do documento (REGRA_MARCAS_DOCUMENTO): dizem onde ele começa e acaba sem
// adivinhação. Nunca chegam ao cliente.
const MARCA_INICIO = /^[ \t*_`]*\[\[\s*DOCUMENTO\s*\]\][ \t*_`]*$/im;
const MARCA_FIM = /^[ \t*_`]*\[\[\s*(?:\/|FIM(?:\s+DO)?\s+)\s*DOCUMENTO\s*\]\][ \t*_`]*$/im;
const MARCA_QUALQUER = /\[\[\s*(?:\/|FIM(?:\s+DO)?\s+)?\s*DOCUMENTO\s*\]\]/gi;

export const REGRA_MARCAS_DOCUMENTO = `# Entrega do documento (regra técnica fixa)
Sempre que escrever o documento, escreva-o INTEIRO (inclusive depois de um ajuste, nunca só o trecho mudado) entre duas linhas com estas marcas, sozinhas na linha:
[[DOCUMENTO]]
(título na primeira linha e o texto completo, até as assinaturas)
[[/DOCUMENTO]]
Entre as marcas vai só o que as partes assinam. Observação, aviso, dica, explicação ou pergunta ao cliente ("Quer ajustar alguma coisa?") fica fora das marcas.
Enquanto ainda faltar dado e você só estiver perguntando, não use as marcas.
O sistema transforma em PDF o que está entre as marcas e envia sozinho: não pergunte se o cliente quer o PDF e não diga que não consegue gerar.`;

export function semMarcas(texto: string): string {
  return texto.replace(MARCA_QUALQUER, "").replace(/\n{3,}/g, "\n\n").trim();
}

const ASSINATURA = /_{4,}/;
const OBSERVACAO = /^(?:observa[çc](?:[ãa]o|[õo]es)|obs\b|importante|aten[çc][ãa]o|aviso|lembrete|lembre|dica|nota\b|antes de assinar|pontos? (?:de aten|importante))/i;
const FALA_COM_CLIENTE = /\b(?:voc[êe]|pra voc[êe]|te (?:recomendo|sugiro|aviso)|deixei|coloquei|inclu[íi]|usei)\b/i;
const QUER_MUDAR = /\b(?:quer|deseja|gostaria de|precisa) (?:que eu )?(?:ajust|mud|alter|inclu|acrescent|revis|troc)/i;
const inicioLimpo = (t: string) => limparMarcas(t).replace(/^[^\p{L}\d]+/u, "");

function linhaDeConversa(linha: string): boolean {
  const t = inicioLimpo(linha);
  if (!t) return EMOJI.test(linha);
  return /\?\s*$/.test(t) || EMOJI.test(linha) || OBSERVACAO.test(t) || ABERTURA_DE_CONVERSA.test(t) || FECHO_CONVERSA.test(t) || QUER_MUDAR.test(t);
}

// Tira do fim do documento o que é conversa com o cliente. Em 09/12/2026 a observação e o "Quer ajustar
// alguma coisa?" foram parar dentro do contrato em PDF.
function separarFecho(corpo: string): { corpo: string; depois: string } {
  const fecho: string[] = [];
  // Depois da linha de assinatura, a primeira linha de conversa encerra o documento.
  const linhas = corpo.split("\n");
  let assinatura = -1;
  linhas.forEach((l, i) => { if (ASSINATURA.test(l) && !/cl[áa]usula/i.test(l) && i > linhas.length / 2) assinatura = i; });
  if (assinatura >= 0) {
    const corte = linhas.findIndex((l, i) => i > assinatura && linhaDeConversa(l));
    if (corte > 0) { fecho.push(linhas.slice(corte).join("\n").trim()); corpo = linhas.slice(0, corte).join("\n"); }
  }
  for (;;) {
    const separador = /\n\s*-{3,}\s*\n(?![\s\S]*\n\s*-{3,}\s*\n)([\s\S]*)$/.exec(corpo);
    if (separador && pareceFecho(separador[1]!)) {
      fecho.unshift(separador[1]!.trim());
      corpo = corpo.slice(0, separador.index);
      continue;
    }
    const blocos = corpo.replace(/\n\s*-{3,}\s*$/, "").trimEnd().split(/\n\s*\n/);
    const ultimo = blocos[blocos.length - 1]!;
    const inicio = inicioLimpo(ultimo);
    const conversa = ultimo.length <= 900 && !ASSINATURA.test(ultimo) && !/^CL[ÁA]USULA/i.test(inicio) && (
      EMOJI.test(ultimo) || FECHO_CONVERSA.test(ultimo) || QUER_MUDAR.test(ultimo) || /\?\s*$/.test(ultimo) && !/^\d+[.)]/.test(inicio) ||
      // "Observação" pode ser do próprio documento (recibo): só sai se fala com o cliente ou se já havia conversa depois.
      OBSERVACAO.test(inicio) && (fecho.length > 0 || FALA_COM_CLIENTE.test(ultimo)));
    if (blocos.length < 2 || !conversa) break;
    fecho.unshift(blocos.pop()!.trim());
    corpo = blocos.join("\n\n");
  }
  return { corpo, depois: fecho.filter(Boolean).join("\n\n") };
}

const CLAUSULA = /CL[ÁA]USULA\s+(?:\d|PRIMEIRA|SEGUNDA|TERCEIRA|QUARTA|QUINTA|SEXTA|S[ÉE]TIMA|OITAVA|NONA|D[ÉE]CIMA)|^[\s*#]*(?:\d+\s*[.ºª)]|[IVX]+\s*[-–.])\s*[-–.]?\s*(?:DO|DA|DAS|DOS|DE)\s+[A-ZÀ-Ú]/gim;
const contarClausulas = (t: string) => (t.match(CLAUSULA) ?? []).length;
// Título sem destaque nenhum ("Contrato de compra e venda de veículo"): só vale se vierem cláusulas depois.
const TITULO_SIMPLES = /^(?:contrato|termo|recibo|distrato|acordo|declara[çc][ãa]o|notifica[çc][ãa]o|procura[çc][ãa]o|instrumento|promessa|aditivo) (?:de|da|do|particular|extrajudicial)\b[^.,:;?!]*$/i;

// Separa, na resposta da redação, o documento em si do texto de conversa em volta ("Segue o recibo em
// PDF. Aqui está o texto:" antes; "Qualquer ajuste, me avisa" depois). Com as marcas, o documento é o que está
// entre elas; sem marcas (mensagens antigas ou modelo que esqueceu), começa no título.
export function extrairDocumento(texto: string): DocumentoExtraido | null {
  const t = texto.replace(/\r/g, "");
  const inicio = MARCA_INICIO.exec(t);
  if (inicio) {
    const resto = t.slice(inicio.index + inicio[0].length);
    const fim = MARCA_FIM.exec(resto);
    const { corpo, depois } = separarFecho((fim ? resto.slice(0, fim.index) : resto).trim());
    const documento = limparDocumento(semMarcas(corpo));
    if (documento.length >= 150) {
      const antes = semMarcas(t.slice(0, inicio.index)).replace(/^\s*-{3,}\s*$/gm, "").trim();
      const fora = fim ? semMarcas(resto.slice(fim.index + fim[0].length)).replace(/^\s*-{3,}\s*$/gm, "").trim() : "";
      return { documento, titulo: limparMarcas(tituloDoDocumento(documento)), antes, depois: [depois, fora].filter(Boolean).join("\n\n") };
    }
  }
  return extrairPeloTitulo(semMarcas(t));
}

const limparDocumento = (t: string) => t.replace(/^\s*-{3,}\s*$/gm, "").replace(new RegExp(`${EMOJI.source}\\uFE0F?`, "gu"), "").trim();

function extrairPeloTitulo(texto: string): DocumentoExtraido | null {
  const linhas = texto.split("\n");
  let inicio = linhas.findIndex(linhaDeTitulo);
  const simples = linhas.findIndex(l => l.length <= 90 && TITULO_SIMPLES.test(inicioLimpo(l)));
  if (simples >= 0 && (inicio < 0 || simples < inicio) && contarClausulas(linhas.slice(simples).join("\n")) >= 2) inicio = simples;
  if (inicio < 0) return null;
  const antes = linhas.slice(0, inicio).filter(l => !/^\s*-{3,}\s*$/.test(l)).join("\n").trim();
  const { corpo, depois } = separarFecho(linhas.slice(inicio).join("\n"));
  const clausulas = contarClausulas(corpo);
  // Emoji solto num contrato com cláusulas (⚠️, ☐) só sai do texto; sem cláusulas, é conversa.
  if (EMOJI.test(corpo) && clausulas < 2) return null;
  const documento = limparDocumento(corpo);
  if (documento.length < 300) return null;
  // Documento curto (recibo, declaração) precisa terminar sem pergunta; com cláusulas, vale sempre.
  if (clausulas < 2 && /\?/.test(documento.slice(-200))) return null;
  return { documento, titulo: inicioLimpo(linhas[inicio]!), antes, depois };
}

// Resposta com cara de contrato inteiro que a extração não conseguiu separar.
export function contratoNaoSeparado(texto: string): boolean {
  return texto.length >= 1000 && contarClausulas(texto) >= 3 && TITULO_DOCUMENTO.test(texto) && extrairDocumento(texto) === null;
}

export function pareceDocumentoPronto(texto: string): boolean {
  return extrairDocumento(texto) !== null;
}

export function tituloDoDocumento(texto: string): string {
  const linha = texto.split("\n").map(l => l.replace(/[#*_`]/g, "").trim()).find(l => l.length >= 4 && l.length <= 90);
  return linha ?? "Documento";
}

export function nomeDoArquivo(titulo: string): string {
  const base = titulo.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 48) || "documento";
  return `${base}-judith.pdf`;
}

// As fontes padrão do PDF (Helvetica) só cobrem Latin-1: emoji e símbolos fora disso saem.
function latin1(texto: string): string {
  return texto.replace(/[^\u0000-ÿ–—‘’“”•…]/g, "");
}

type Trecho = { texto: string; negrito: boolean };
function trechos(linha: string): Trecho[] {
  const partes = linha.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  return partes.map(p => (p.startsWith("**") && p.endsWith("**") ? { texto: p.slice(2, -2), negrito: true } : { texto: p, negrito: false }));
}

// rodape: texto editável no painel (Onboarding → rodapePdf), com {data}. Sem ele, só a marca e a página.
export async function gerarPdf(texto: string, opts: { titulo?: string; geradoEm?: Date; rodape?: string } = {}): Promise<Buffer> {
  const titulo = latin1(opts.titulo ?? tituloDoDocumento(texto));
  const geradoEm = opts.geradoEm ?? new Date();
  const doc = new PDFDocument({ size: "A4", margins: { top: 64, bottom: 80, left: 64, right: 64 }, bufferPages: true, info: { Title: titulo, Author: "JUDITH" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const pronto = new Promise<Buffer>((resolve, reject) => { doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });

  doc.font("Helvetica-Bold").fontSize(15).fillColor("#134D3B").text(titulo.toUpperCase(), { align: "center" });
  doc.moveDown(0.8);
  doc.fillColor("#1F2937");

  const linhas = texto.split("\n");
  let primeiraLinhaPulada = false;
  for (const bruta of linhas) {
    const linha = latin1(bruta.replace(/\t/g, "  ")).trimEnd();
    if (!primeiraLinhaPulada && linha.replace(/[#*_`]/g, "").trim() === titulo.trim()) { primeiraLinhaPulada = true; continue; }
    if (!linha.trim()) { doc.moveDown(0.6); continue; }
    if (/^#{1,3}\s/.test(linha)) {
      doc.font("Helvetica-Bold").fontSize(12).text(linha.replace(/^#{1,3}\s+/, ""), { align: "left" });
      doc.moveDown(0.3);
      continue;
    }
    const semMarcas = linha.replace(/\*\*/g, "").trim();
    // Linha de assinatura: no centro, em cima do nome de quem assina.
    if (/^_{8,}$/.test(semMarcas)) { doc.font("Helvetica").fontSize(10.5).text(semMarcas, { align: "center" }); continue; }
    if (semMarcas.length <= 80 && semMarcas === semMarcas.toUpperCase() && /[A-ZÀ-Ú]{3}/.test(semMarcas)) {
      doc.font("Helvetica-Bold").fontSize(11).text(semMarcas, { align: "center" });
      doc.moveDown(0.3);
      continue;
    }
    const item = /^\s*([-*•]|\d+[.)])\s+/.exec(linha);
    const corpo = item ? linha.slice(item[0].length) : linha;
    const prefixo = item ? (/^\d/.test(item[1] ?? "") ? `${item[1]} ` : "• ") : "";
    const partes = trechos(corpo);
    doc.fontSize(10.5);
    if (prefixo) doc.font("Helvetica").text(prefixo, { continued: true, indent: 12 });
    partes.forEach((p, i) => {
      doc.font(p.negrito ? "Helvetica-Bold" : "Helvetica").text(p.texto, { continued: i < partes.length - 1, align: "justify", lineGap: 2 });
    });
    doc.moveDown(0.25);
  }

  // Rodapé em todas as páginas: marca à esquerda, texto editável no meio, numeração à direita.
  const total = doc.bufferedPageRange().count;
  const data = geradoEm.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const rodape = latin1((opts.rodape ?? "").replace(/\{data\}/g, data).trim());
  const temLogo = existsSync(LOGO_RODAPE);
  for (let i = 0; i < total; i++) {
    doc.switchToPage(i);
    // O rodapé fica abaixo da margem inferior; sem zerar a margem, o pdfkit abriria página nova.
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 58;
    doc.moveTo(64, y - 10).lineTo(doc.page.width - 64, y - 10).lineWidth(0.4).strokeColor("#D1D5DB").stroke();
    let xTexto = 64;
    if (temLogo) { try { doc.image(LOGO_RODAPE, 64, y - 1, { height: 16 }); xTexto = 64 + 88 + 14; } catch { /* sem marca */ } }
    doc.font("Helvetica").fontSize(7.5).fillColor("#6B7280");
    if (rodape) doc.text(rodape, xTexto, y, { width: doc.page.width - xTexto - 64 - 66, lineGap: 1 });
    doc.text(`Página ${i + 1} de ${total}`, doc.page.width - 64 - 60, y, { width: 60, align: "right", lineBreak: false });
  }
  doc.end();
  return pronto;
}
