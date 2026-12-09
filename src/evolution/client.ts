import axios, { AxiosInstance } from "axios";
import { env } from "../config/env.js";
import { createHash } from "node:crypto";
import { paraWhatsApp } from "./format.js";

const http: AxiosInstance = axios.create({
  baseURL: env.EVOLUTION_API_URL,
  timeout: 15_000,
  headers: { apikey: env.EVOLUTION_API_KEY },
});

// Doc: POST /message/sendText/{instance}
// Retorna o id da mensagem enviada no WhatsApp (usado para associar reações), ou null.
// Em 01/12/2026 o Evolution devolveu HTTP 500 por alguns minutos (de manhã e de novo às 14:22) e as respostas
// (e o aviso de falha) se perderam. Erro 5xx ou de rede ganha até duas novas tentativas, com pausa crescente;
// 4xx não (não foi enviado por erro nosso, repetir não ajuda).
const ESPERAS_NOVA_TENTATIVA_MS = env.NODE_ENV === "test" ? [10, 10] : [2_500, 7_500];

export async function sendText(toNumber: string, textoOriginal: string, inboundMessageId?: string): Promise<string | null> {
  for (let tentativa = 0; ; tentativa++) {
    try {
      return await enviarTexto(toNumber, textoOriginal, inboundMessageId);
    } catch (error) {
      const status = error instanceof Error && /HTTP (\d{3}|unavailable)/.exec(error.message)?.[1];
      const espera = ESPERAS_NOVA_TENTATIVA_MS[tentativa];
      if (!status || (status !== "unavailable" && Number(status) < 500) || espera === undefined) throw error;
      await new Promise(r => setTimeout(r, espera));
    }
  }
}

async function enviarTexto(toNumber: string, textoOriginal: string, inboundMessageId?: string): Promise<string | null> {
  // Markdown do modelo → marcação do WhatsApp (** vira *). O histórico guarda o original.
  const text = paraWhatsApp(textoOriginal);
  const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");
  const metadata = {
    instance: env.EVOLUTION_INSTANCE, inboundMessageId,
    recipientHash: fingerprint(toNumber), recipientLast4: toNumber.slice(-4),
    textHash: fingerprint(text), linkPreview: false,
  };
  try {
    const response = await http.post(`/message/sendText/${env.EVOLUTION_INSTANCE}`, {
      number: toNumber, text, linkPreview: false,
    });
    const data = response.data;
    const messageId = typeof data?.key?.id === "string" ? data.key.id : null;
    console.info(JSON.stringify({
      event: "evolution.send.receipt", time: new Date().toISOString(), ...metadata,
      httpStatus: response.status,
      messageId,
      instanceId: typeof data?.instanceId === "string" ? data.instanceId : null,
      providerStatus: typeof data?.status === "string" || typeof data?.status === "number" ? data.status : null,
      fromMe: data?.key?.fromMe === true,
      recipientMatches: data?.key?.remoteJid === `${toNumber}@s.whatsapp.net`,
      providerRecipientHash: typeof data?.key?.remoteJid === "string" ? fingerprint(data.key.remoteJid) : null,
    }));
    return messageId;
  } catch (error) {
    // Never propagate Axios config/headers or response bodies into webhook logs.
    const httpStatus = axios.isAxiosError(error) ? error.response?.status ?? null : null;
    console.error(JSON.stringify({event: "evolution.send.failure", time: new Date().toISOString(), ...metadata, httpStatus}));
    throw new Error(`Evolution sendText failed (HTTP ${httpStatus ?? "unavailable"})`);
  }
}

// "Digitando..." enquanto a JUDITH pensa — UX bem mais natural no WhatsApp.
// Doc: POST /chat/sendPresence/{instance}
export async function sendTyping(toNumber: string, durationMs = 2_000): Promise<void> {
  try {
    await http.post(`/chat/sendPresence/${env.EVOLUTION_INSTANCE}`, {
      number: toNumber,
      presence: "composing",
      delay: durationMs,
    });
  } catch {
    // presence é cosmético — não falha o fluxo
  }
}

// Envia um arquivo (PDF do documento redigido). Doc: POST /message/sendMedia/{instance}
// Retorna o id da mensagem no WhatsApp, ou null.
export async function sendDocument(
  toNumber: string,
  arquivo: { base64: string; fileName: string; mimetype?: string; caption?: string }
): Promise<string | null> {
  // Mesma nova tentativa do texto, só em 5xx: depois de um tempo esgotado o arquivo pode ter saído, e repetir
  // mandaria o contrato duas vezes.
  for (let tentativa = 0; ; tentativa++) {
    try {
      return await enviarDocumento(toNumber, arquivo);
    } catch (error) {
      const espera = ESPERAS_NOVA_TENTATIVA_MS[tentativa];
      if (espera === undefined || !(error instanceof Error) || !/HTTP 5\d\d/.test(error.message)) throw error;
      await new Promise(r => setTimeout(r, espera));
    }
  }
}

async function enviarDocumento(
  toNumber: string,
  arquivo: { base64: string; fileName: string; mimetype?: string; caption?: string }
): Promise<string | null> {
  const metadata = { instance: env.EVOLUTION_INSTANCE, recipientLast4: toNumber.slice(-4), fileName: arquivo.fileName, bytes: Math.floor(arquivo.base64.length * 0.75) };
  try {
    const response = await http.post(`/message/sendMedia/${env.EVOLUTION_INSTANCE}`, {
      number: toNumber,
      mediatype: "document",
      mimetype: arquivo.mimetype ?? "application/pdf",
      fileName: arquivo.fileName,
      media: arquivo.base64,
      ...(arquivo.caption ? { caption: paraWhatsApp(arquivo.caption) } : {}),
    }, { timeout: 60_000 });
    const data = response.data;
    const messageId = typeof data?.key?.id === "string" ? data.key.id : null;
    console.info(JSON.stringify({ event: "evolution.sendDocument.receipt", time: new Date().toISOString(), ...metadata, httpStatus: response.status, messageId }));
    return messageId;
  } catch (error) {
    const httpStatus = axios.isAxiosError(error) ? error.response?.status ?? null : null;
    console.error(JSON.stringify({ event: "evolution.sendDocument.failure", time: new Date().toISOString(), ...metadata, httpStatus }));
    throw new Error(`Evolution sendMedia failed (HTTP ${httpStatus ?? "unavailable"})`);
  }
}


// ---- Conexão da instância da JUDITH (usada pelo painel para ler o QR code e trocar o número) ----

export type EstadoConexao = { state: string; numero: string | null; nome: string | null };

// Doc: GET /instance/connectionState/{instance} e GET /instance/fetchInstances?instanceName=
export async function estadoConexao(): Promise<EstadoConexao> {
  const estado = await http.get(`/instance/connectionState/${env.EVOLUTION_INSTANCE}`);
  const state: string = estado.data?.instance?.state ?? "unknown";
  let numero: string | null = null;
  let nome: string | null = null;
  try {
    const lista = await http.get(`/instance/fetchInstances`, { params: { instanceName: env.EVOLUTION_INSTANCE } });
    const item = Array.isArray(lista.data) ? lista.data[0] : lista.data;
    const owner: string | undefined = item?.ownerJid ?? item?.instance?.owner;
    numero = typeof owner === "string" ? owner.split("@")[0] ?? null : null;
    nome = typeof item?.profileName === "string" ? item.profileName : typeof item?.instance?.profileName === "string" ? item.instance.profileName : null;
  } catch {
    // Só enriquece a resposta; o estado já foi lido.
  }
  return { state, numero, nome };
}

// QR code (base64 data URL) e código de pareamento. Com a instância conectada, vem só o estado.
// Doc: GET /instance/connect/{instance}
export async function qrCodeConexao(): Promise<{ state: string; base64: string | null; pairingCode: string | null }> {
  const r = await http.get(`/instance/connect/${env.EVOLUTION_INSTANCE}`);
  const base64: string = r.data?.base64 ?? r.data?.qrcode?.base64 ?? "";
  const pairingCode: string | null = r.data?.pairingCode ?? r.data?.qrcode?.pairingCode ?? null;
  const state: string = r.data?.instance?.state ?? (base64 ? "connecting" : "unknown");
  return { state, base64: base64 || null, pairingCode };
}

// Desconecta o número atual (logout) para parear outro. Doc: DELETE /instance/logout/{instance}
export async function desconectarInstancia(): Promise<void> {
  await http.delete(`/instance/logout/${env.EVOLUTION_INSTANCE}`);
}
