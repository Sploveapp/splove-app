const PROFILE_PATCH_KEYS_SLOT_1 = [
  "photo1_status",
  "portrait_url",
  "main_photo_url",
  "avatar_url",
  "portrait_path",
  "portrait_rejection_code",
  "moderation_strikes_count",
] as const;

const PROFILE_PATCH_KEYS_SLOT_2 = [
  "photo2_status",
  "fullbody_url",
  "fullbody_path",
  "photo2_path",
  "activity_photo_path",
  "body_rejection_code",
  "moderation_strikes_count",
] as const;

export const REVIEW_PREVIEW_TTL_SEC = 60;

export function readBearerToken(authorizationHeader: string | null): string {
  const header = typeof authorizationHeader === "string" ? authorizationHeader.trim() : "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return header;
}

export function readModeratorAccessToken(
  headerValue: string | null,
  bodyToken: unknown,
): string {
  const fromAuth = readBearerToken(headerValue);
  if (fromAuth) return fromAuth;
  return typeof bodyToken === "string" ? bodyToken.trim() : "";
}

export function clampPreviewTtlSec(requested: unknown): number {
  const n = typeof requested === "number" ? requested : Number(requested);
  if (!Number.isFinite(n) || n <= 0) return REVIEW_PREVIEW_TTL_SEC;
  return Math.min(REVIEW_PREVIEW_TTL_SEC, Math.floor(n));
}

export type ReviewAction = "preview" | "review" | "list" | "count" | "history";

export function readReviewAction(body: { action?: unknown; decision?: unknown }): ReviewAction | null {
  if (body.action === "preview") return "preview";
  if (body.action === "list") return "list";
  if (body.action === "count") return "count";
  if (body.action === "history") return "history";
  if (body.decision === "approved" || body.decision === "rejected") return "review";
  return null;
}

export function isAdminReadAction(action: ReviewAction | null): action is "list" | "count" | "history" {
  return action === "list" || action === "count" || action === "history";
}

export function sanitizeRejectReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length < 3 || cleaned.length > 280) return null;
  return cleaned;
}

export function isAllowedProfilePatchKey(photoSlot: 1 | 2, key: string): boolean {
  const allowed = photoSlot === 1 ? PROFILE_PATCH_KEYS_SLOT_1 : PROFILE_PATCH_KEYS_SLOT_2;
  return (allowed as readonly string[]).includes(key);
}

export function sanitizeProfilePatch(
  photoSlot: 1 | 2,
  patch: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!patch) return null;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!isAllowedProfilePatchKey(photoSlot, key)) continue;
    next[key] = value;
  }
  return Object.keys(next).length > 0 ? next : null;
}
