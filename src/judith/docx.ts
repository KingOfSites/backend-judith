// Leitura de .docx preservando a numeração automática das cláusulas. O mammoth (extractRawText) descarta a
// numeração de lista do Word: num contrato com numeração automática, a 4.6 virava "2." e a 4.2 virava "1.",
// e a JUDITH não conseguia seguir "conforme Cláusula 4.1" (teste do fundador, 27/11/2026). Aqui o
// document.xml é lido em ordem, e cada parágrafo numerado recebe o rótulo calculado a partir do
// numbering.xml (níveis, formato e lvlText, como "%1.%2."), do jeito que o Word mostra na tela.

import JSZip from "jszip";

type Nivel = { start: number; numFmt: string; lvlText: string };
type AbstractNum = Record<number, Nivel>;
type Num = { abstractNumId: string; overrides: Record<number, { start?: number; nivel?: Nivel }> };

const attr = (xml: string, nome: string): string | undefined => xml.match(new RegExp(`\\b${nome}="([^"]*)"`))?.[1];
const desescapar = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, "&");

function lerNivel(xml: string): Nivel {
  const start = Number(xml.match(/<w:start\b[^>]*w:val="(\d+)"/)?.[1] ?? "1");
  const numFmt = xml.match(/<w:numFmt\b[^>]*w:val="([^"]*)"/)?.[1] ?? "decimal";
  const lvlText = desescapar(xml.match(/<w:lvlText\b[^>]*w:val="([^"]*)"/)?.[1] ?? "%1.");
  return { start, numFmt, lvlText };
}

function lerNumbering(xml: string): { abstratos: Record<string, AbstractNum>; nums: Record<string, Num> } {
  const abstratos: Record<string, AbstractNum> = {};
  for (const m of xml.matchAll(/<w:abstractNum\b([^>]*)>([\s\S]*?)<\/w:abstractNum>/g)) {
    const id = attr(m[1]!, "w:abstractNumId");
    if (!id) continue;
    const niveis: AbstractNum = {};
    for (const l of m[2]!.matchAll(/<w:lvl\b([^>]*)>([\s\S]*?)<\/w:lvl>/g)) {
      const ilvl = Number(attr(l[1]!, "w:ilvl") ?? "0");
      niveis[ilvl] = lerNivel(l[2]!);
    }
    abstratos[id] = niveis;
  }
  const nums: Record<string, Num> = {};
  for (const m of xml.matchAll(/<w:num\b([^>]*)>([\s\S]*?)<\/w:num>/g)) {
    const id = attr(m[1]!, "w:numId");
    const abstractNumId = m[2]!.match(/<w:abstractNumId\b[^>]*w:val="([^"]*)"/)?.[1];
    if (!id || abstractNumId === undefined) continue;
    const overrides: Num["overrides"] = {};
    for (const o of m[2]!.matchAll(/<w:lvlOverride\b([^>]*)>([\s\S]*?)<\/w:lvlOverride>/g)) {
      const ilvl = Number(attr(o[1]!, "w:ilvl") ?? "0");
      const start = o[2]!.match(/<w:startOverride\b[^>]*w:val="(\d+)"/)?.[1];
      const nivelXml = o[2]!.match(/<w:lvl\b[^>]*>([\s\S]*?)<\/w:lvl>/)?.[1];
      overrides[ilvl] = { ...(start ? { start: Number(start) } : {}), ...(nivelXml ? { nivel: lerNivel(nivelXml) } : {}) };
    }
    nums[id] = { abstractNumId, overrides };
  }
  return { abstratos, nums };
}

// Numeração que vem do estilo do parágrafo (ex.: "Título 2" numerado), seguindo basedOn.
function lerEstilos(xml: string): Record<string, { numId?: string; ilvl?: number; basedOn?: string }> {
  const estilos: Record<string, { numId?: string; ilvl?: number; basedOn?: string }> = {};
  for (const m of xml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = attr(m[1]!, "w:styleId");
    if (!id) continue;
    const corpo = m[2]!;
    estilos[id] = {
      numId: corpo.match(/<w:numId\b[^>]*w:val="([^"]*)"/)?.[1],
      ilvl: corpo.match(/<w:ilvl\b[^>]*w:val="(\d+)"/) ? Number(corpo.match(/<w:ilvl\b[^>]*w:val="(\d+)"/)![1]) : undefined,
      basedOn: corpo.match(/<w:basedOn\b[^>]*w:val="([^"]*)"/)?.[1],
    };
  }
  return estilos;
}

const romano = (n: number): string => {
  const tabela: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let r = ""; let v = n;
  for (const [valor, letra] of tabela) while (v >= valor) { r += letra; v -= valor; }
  return r;
};
const letra = (n: number): string => { let r = ""; let v = n; while (v > 0) { v--; r = String.fromCharCode(97 + (v % 26)) + r; v = Math.floor(v / 26); } return r; };

export function formatarNumero(n: number, numFmt: string): string {
  switch (numFmt) {
    case "lowerLetter": return letra(n);
    case "upperLetter": return letra(n).toUpperCase();
    case "lowerRoman": return romano(n);
    case "upperRoman": return romano(n).toUpperCase();
    case "decimalZero": return String(n).padStart(2, "0");
    case "ordinal": return `${n}º`;
    case "bullet": return "•";
    case "none": return "";
    default: return String(n);
  }
}

function textoDoParagrafo(xml: string): string {
  const semDeletados = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, "").replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, "");
  let t = "";
  for (const m of semDeletados.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g)) {
    if (m[0].startsWith("<w:tab")) t += "\t";
    else if (m[0].startsWith("<w:br") || m[0].startsWith("<w:cr")) t += "\n";
    else t += desescapar(m[1] ?? "");
  }
  return t.replace(/\t+/g, " ").replace(/[ ]{2,}/g, " ").trim();
}

export async function lerDocx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const documento = await zip.file("word/document.xml")?.async("string");
  if (!documento) throw new Error("document.xml ausente");
  const numbering = await zip.file("word/numbering.xml")?.async("string");
  const styles = await zip.file("word/styles.xml")?.async("string");
  const { abstratos, nums } = numbering ? lerNumbering(numbering) : { abstratos: {}, nums: {} };
  const estilos = styles ? lerEstilos(styles) : {};

  const contadores = new Map<string, number[]>();
  const nivelDe = (num: Num, ilvl: number): Nivel | undefined => num.overrides[ilvl]?.nivel ?? abstratos[num.abstractNumId]?.[ilvl];
  const rotulo = (numId: string, ilvl: number): string => {
    const num = nums[numId];
    if (!num || numId === "0") return "";
    const nivel = nivelDe(num, ilvl);
    if (!nivel) return "";
    const c = contadores.get(numId) ?? [];
    const inicio = (l: number) => (num.overrides[l]?.start ?? nivelDe(num, l)?.start ?? 1) - 1;
    c[ilvl] = (c[ilvl] ?? inicio(ilvl)) + 1;
    for (let l = ilvl + 1; l < 9; l++) delete c[l];
    contadores.set(numId, c);
    if (nivel.numFmt === "bullet") return "•";
    const texto = nivel.lvlText.replace(/%(\d)/g, (_, k: string) => {
      const l = Number(k) - 1;
      const valor = c[l] ?? inicio(l) + 1;
      return formatarNumero(valor, nivelDe(num, l)?.numFmt ?? "decimal");
    });
    return texto;
  };

  const corpo = documento.match(/<w:body\b[^>]*>([\s\S]*)<\/w:body>/)?.[1] ?? documento;
  const linhas: string[] = [];
  for (const p of corpo.matchAll(/<w:p\b[^>]*\/>|<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const xml = p[1] ?? "";
    const pPr = xml.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] ?? "";
    let numId = pPr.match(/<w:numId\b[^>]*w:val="([^"]*)"/)?.[1];
    let ilvl = Number(pPr.match(/<w:ilvl\b[^>]*w:val="(\d+)"/)?.[1] ?? "0");
    if (numId === undefined) {
      let estilo = pPr.match(/<w:pStyle\b[^>]*w:val="([^"]*)"/)?.[1];
      for (let i = 0; estilo && i < 6; i++) {
        const e = estilos[estilo];
        if (!e) break;
        if (e.numId !== undefined) { numId = e.numId; ilvl = e.ilvl ?? 0; break; }
        estilo = e.basedOn;
      }
    }
    const texto = textoDoParagrafo(xml);
    const numero = numId !== undefined ? rotulo(numId, ilvl) : "";
    if (!texto && !numero) { linhas.push(""); continue; }
    linhas.push(numero ? `${numero} ${texto}`.trim() : texto);
  }
  return linhas.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
