import { moderateChatComposerText } from "./chatComposerModeration";

/** Limite Coup franc (carte Discover) — alignée sur coup_franc_message_is_valid. */
export const COUP_FRANC_MAX_LEN = 300;

const URLISH = /https?:\/\/|www\./i;

export type CoupFrancMessageValidation =
  | { valid: true }
  | { valid: false; errorKey: "empty" | "too_long" | "url" | "moderation"; message?: string };

export function isCoupFrancMessageLengthValid(text: string): boolean {
  const t = text.trim();
  return t.length >= 1 && t.length <= COUP_FRANC_MAX_LEN;
}

/** Validation format + modération chat (même règles que la messagerie). */
export function validateCoupFrancMessage(text: string): CoupFrancMessageValidation {
  const t = text.trim();
  if (!t) return { valid: false, errorKey: "empty" };
  if (t.length > COUP_FRANC_MAX_LEN) return { valid: false, errorKey: "too_long" };
  if (URLISH.test(t)) return { valid: false, errorKey: "url" };
  const mod = moderateChatComposerText(t);
  if (mod.blocked) {
    return { valid: false, errorKey: "moderation", message: mod.message };
  }
  return { valid: true };
}

export function isCoupFrancMessageSubmittable(
  text: string,
  opts: { busy?: boolean; remainingCredits?: number },
): boolean {
  if (opts.busy) return false;
  if ((opts.remainingCredits ?? 0) < 1) return false;
  return validateCoupFrancMessage(text).valid;
}
