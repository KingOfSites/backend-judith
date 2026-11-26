export type KnowledgeFailureCode = "CLASSIFICATION_INVALID" | "KNOWLEDGE_UNAVAILABLE" | "KNOWLEDGE_NO_CONTEXT" | "KNOWLEDGE_OUT_OF_SCOPE" | "SUPPORT_UNAVAILABLE" | "SUPPORT_INSUFFICIENT" | "TRACE_UNAVAILABLE";

export class KnowledgeSearchError extends Error {
  constructor(public code: KnowledgeFailureCode) { super(code); }
}

// Resposta retida: três textos, todos editáveis em Regras → Classificadores (o fundador escreve os dele).
//   sem_suporte    → a verificação não achou apoio nas fichas (mensagemSemSuporte)
//   base_nao_cobre → a base não cobre o assunto ou ele não foi identificado (mensagemBaseNaoCobre)
//   falha_tecnica  → busca, geração ou verificação não concluíram (mensagemFalhaTecnica)
// As reservas valem enquanto ele não salvar as dele e não falam em "base de conhecimento" nem em
// "orientação jurídica" (OAB; pedido de 26/11/2026).
export type MotivoRetida = "sem_suporte" | "base_nao_cobre" | "falha_tecnica";

export const CHAVE_RETIDA: Record<MotivoRetida, string> = { sem_suporte: "mensagemSemSuporte", base_nao_cobre: "mensagemBaseNaoCobre", falha_tecnica: "mensagemFalhaTecnica" };

// Texto pedido pelo fundador em 27/10/2026.
export const MENSAGEM_SEM_SUPORTE_RESERVA =
  "Esse ponto eu não consigo te responder com segurança, e prefiro não arriscar um prazo ou uma consequência errada. Se puder, me conta mais detalhes do caso que eu tento de novo. Se for urgente, sugiro você buscar um advogado na área ou a Defensoria Pública. Nenhum crédito foi consumido.";
export const MENSAGEM_BASE_NAO_COBRE_RESERVA =
  "Esse assunto eu ainda não consigo te responder por aqui. Se for uma dúvida do seu negócio, me conta o que aconteceu com um pouco mais de detalhe que eu tento de novo. Nenhum crédito foi consumido.";
export const MENSAGEM_FALHA_TECNICA_RESERVA =
  "Deu uma travadinha aqui do meu lado e não consegui concluir sua resposta. Pode mandar de novo em instantes? Nenhum crédito foi consumido.";

export const RESERVA_RETIDA: Record<MotivoRetida, string> = { sem_suporte: MENSAGEM_SEM_SUPORTE_RESERVA, base_nao_cobre: MENSAGEM_BASE_NAO_COBRE_RESERVA, falha_tecnica: MENSAGEM_FALHA_TECNICA_RESERVA };

// Nome antigo, mantido para quem ainda importa.
export const KNOWLEDGE_UNAVAILABLE_MESSAGE = MENSAGEM_FALHA_TECNICA_RESERVA;

export function motivoRetida(code: KnowledgeFailureCode): MotivoRetida {
  if (code === "SUPPORT_INSUFFICIENT") return "sem_suporte";
  if (code === "KNOWLEDGE_NO_CONTEXT" || code === "KNOWLEDGE_OUT_OF_SCOPE" || code === "CLASSIFICATION_INVALID") return "base_nao_cobre";
  return "falha_tecnica";
}

// Texto que vai ao cliente: o do painel, se preenchido, senão a reserva.
export function knowledgeMessage(code: KnowledgeFailureCode, config: Record<string, string | undefined> = {}): string {
  const motivo = motivoRetida(code);
  return config[CHAVE_RETIDA[motivo]]?.trim() || RESERVA_RETIDA[motivo];
}
