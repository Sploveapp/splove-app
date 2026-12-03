/**
 * Règles miroir de `enforce_message_body_safety` (migration 130) — tests unitaires côté client.
 * La source de vérité reste le trigger PostgreSQL.
 */

export const CHAT_MESSAGE_MAX_LENGTH = 2000;

export type MessageSafetyRejectReason =
  | "empty"
  | "too_long"
  | "forbidden_content"
  | "sender_mismatch";

export function normalizeMessageBody(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function validateOutgoingChatMessage(input: {
  body: string;
  senderId: string;
  authUserId: string;
}): { ok: true; body: string } | { ok: false; reason: MessageSafetyRejectReason } {
  if (input.senderId !== input.authUserId) {
    return { ok: false, reason: "sender_mismatch" };
  }

  const body = normalizeMessageBody(input.body);
  if (body.length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (body.length > CHAT_MESSAGE_MAX_LENGTH) {
    return { ok: false, reason: "too_long" };
  }

  const norm = body.toLowerCase();
  if (/https?:\/\/|www\./i.test(norm)) {
    return { ok: false, reason: "forbidden_content" };
  }
  if (/\b[\w.-]+\.(com|fr|net|io|org|me|gg|ly|co|app|link)\b/i.test(norm)) {
    return { ok: false, reason: "forbidden_content" };
  }
  if (/instagram|whatsapp|telegram|snapchat|onlyfans/i.test(norm)) {
    return { ok: false, reason: "forbidden_content" };
  }
  if (/\d{7,}/.test(body)) {
    return { ok: false, reason: "forbidden_content" };
  }

  return { ok: true, body };
}
