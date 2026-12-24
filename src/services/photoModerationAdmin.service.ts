/**
 * File modération photos (staff).
 * Toutes les lectures et écritures passent par review-profile-photo avec le JWT utilisateur.
 * Le serveur vérifie moderation_staff à chaque requête. La clé serveur reste hors du client.
 */
import { FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";

export type PhotoModerationResultRow = {
  id: string;
  user_id: string;
  photo_slot: number;
  status: string;
  provider: string | null;
  provider_labels: unknown;
  risk_score: number | null;
  decision_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type PhotoModerationPreview = {
  resultId: string;
  signedUrl: string;
  expiresIn: number;
  expiresAtMs: number;
};

export type PhotoModerationAdminErrorCode =
  | "session_expired"
  | "unauthorized"
  | "moderator_not_staff"
  | "preview_expired"
  | "stale_submission"
  | "not_pending_review"
  | "hash_mismatch"
  | "result_not_found"
  | "preview_unavailable"
  | "queue_unavailable"
  | "invalid_payload"
  | "reject_reason_required"
  | "review_failed";

export class PhotoModerationAdminError extends Error {
  readonly code: PhotoModerationAdminErrorCode;
  readonly status: number | null;

  constructor(code: PhotoModerationAdminErrorCode, status: number | null = null) {
    super(code);
    this.name = "PhotoModerationAdminError";
    this.code = code;
    this.status = status;
  }
}

type AdminResult<T> = { data: T | null; error: PhotoModerationAdminError | null };

const REVIEW_FUNCTION = "review-profile-photo";
const PREVIEW_SKEW_MS = 1_000;

const ERROR_CODES: PhotoModerationAdminErrorCode[] = [
  "session_expired",
  "unauthorized",
  "moderator_not_staff",
  "preview_expired",
  "stale_submission",
  "not_pending_review",
  "hash_mismatch",
  "result_not_found",
  "preview_unavailable",
  "queue_unavailable",
  "invalid_payload",
  "reject_reason_required",
  "review_failed",
];

function asAdminError(code: PhotoModerationAdminErrorCode, status: number | null = null) {
  return new PhotoModerationAdminError(code, status);
}

function readErrorCode(value: unknown): PhotoModerationAdminErrorCode | null {
  if (typeof value !== "string") return null;
  if (value === "moderator_unverified" || value === "moderator_required") return "session_expired";
  if (value === "concurrent_profile_change") return "stale_submission";
  return ERROR_CODES.includes(value as PhotoModerationAdminErrorCode)
    ? (value as PhotoModerationAdminErrorCode)
    : null;
}

async function readFunctionErrorPayload(error: unknown): Promise<{ status: number | null; code: string | null }> {
  if (error instanceof FunctionsHttpError) {
    const status = typeof error.context?.status === "number" ? error.context.status : null;
    const payload = await error.context.json().catch(() => null) as { error?: unknown } | null;
    return { status, code: typeof payload?.error === "string" ? payload.error : null };
  }
  if (error && typeof error === "object" && "context" in error) {
    const context = (error as { context?: { status?: unknown; json?: () => Promise<unknown> } }).context;
    const status = typeof context?.status === "number" ? context.status : null;
    if (context && typeof context.json === "function") {
      const payload = await context.json().catch(() => null) as { error?: unknown } | null;
      return { status, code: typeof payload?.error === "string" ? payload.error : null };
    }
    return { status, code: null };
  }
  return { status: null, code: null };
}

function mapHttpFailure(status: number | null, rawCode: string | null): PhotoModerationAdminError {
  const mapped = readErrorCode(rawCode);
  if (status === 401 || mapped === "session_expired") return asAdminError("session_expired", status ?? 401);
  if (mapped === "moderator_not_staff" || status === 403) {
    return asAdminError(mapped === "unauthorized" ? "unauthorized" : "moderator_not_staff", status ?? 403);
  }
  if (mapped) return asAdminError(mapped, status);
  if (status === 409) return asAdminError("stale_submission", status);
  return asAdminError("review_failed", status);
}

async function readUserAccessToken(client: SupabaseClient): Promise<string | null> {
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  const token = data.session?.access_token?.trim() ?? "";
  return token || null;
}

async function invokeReviewFunction<T>(
  client: SupabaseClient,
  body: Record<string, unknown>,
): Promise<AdminResult<T>> {
  const accessToken = await readUserAccessToken(client);
  if (!accessToken) return { data: null, error: asAdminError("session_expired", 401) };

  const { data, error } = await client.functions.invoke<T & { error?: string }>(REVIEW_FUNCTION, {
    body,
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (error) {
    const payload = await readFunctionErrorPayload(error);
    const dataCode = data && typeof data === "object" ? (data as { error?: unknown }).error : null;
    return {
      data: null,
      error: mapHttpFailure(payload.status, payload.code ?? (typeof dataCode === "string" ? dataCode : null)),
    };
  }

  if (data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string") {
    return { data: null, error: mapHttpFailure(null, (data as { error: string }).error) };
  }

  return { data: (data ?? null) as T | null, error: null };
}

function asResultRows(value: unknown): PhotoModerationResultRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is PhotoModerationResultRow => {
    return Boolean(row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string");
  });
}

export function isPhotoModerationPreviewExpired(
  preview: PhotoModerationPreview,
  nowMs = Date.now(),
): boolean {
  return nowMs + PREVIEW_SKEW_MS >= preview.expiresAtMs;
}

export async function fetchPendingReviewPhotoResults(
  client: SupabaseClient,
): Promise<AdminResult<PhotoModerationResultRow[]>> {
  const result = await invokeReviewFunction<{ results?: unknown }>(client, { action: "list" });
  if (result.error) return { data: null, error: result.error };
  return { data: asResultRows(result.data?.results), error: null };
}

export async function fetchPendingReviewPhotoCount(
  client: SupabaseClient,
): Promise<AdminResult<number>> {
  const result = await invokeReviewFunction<{ count?: unknown }>(client, { action: "count" });
  if (result.error) return { data: null, error: result.error };
  const count = typeof result.data?.count === "number" ? result.data.count : Number(result.data?.count);
  if (!Number.isFinite(count) || count < 0) {
    return { data: null, error: asAdminError("queue_unavailable") };
  }
  return { data: count, error: null };
}

export async function fetchPhotoModerationHistory(
  client: SupabaseClient,
): Promise<AdminResult<PhotoModerationResultRow[]>> {
  const result = await invokeReviewFunction<{ results?: unknown }>(client, { action: "history" });
  if (result.error) return { data: null, error: result.error };
  return { data: asResultRows(result.data?.results), error: null };
}

export async function previewPendingReviewPhoto(
  client: SupabaseClient,
  resultId: string,
  current?: PhotoModerationPreview | null,
): Promise<AdminResult<PhotoModerationPreview>> {
  const id = resultId.trim();
  if (!id) return { data: null, error: asAdminError("invalid_payload", 400) };
  if (current && current.resultId === id && !isPhotoModerationPreviewExpired(current)) {
    return { data: current, error: null };
  }

  const result = await invokeReviewFunction<{
    result_id?: unknown;
    signed_url?: unknown;
    expires_in?: unknown;
  }>(client, { action: "preview", result_id: id });
  if (result.error) {
    if (result.error.code === "review_failed" && current && isPhotoModerationPreviewExpired(current)) {
      return { data: null, error: asAdminError("preview_expired", result.error.status) };
    }
    return { data: null, error: result.error };
  }

  const signedUrl = typeof result.data?.signed_url === "string" ? result.data.signed_url.trim() : "";
  const expiresIn = typeof result.data?.expires_in === "number" ? result.data.expires_in : Number(result.data?.expires_in);
  if (!signedUrl || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    return { data: null, error: asAdminError("preview_unavailable", 500) };
  }

  return {
    data: {
      resultId: id,
      signedUrl,
      expiresIn,
      expiresAtMs: Date.now() + expiresIn * 1000,
    },
    error: null,
  };
}

export function normalizePhotoRejectReason(reason: string): string | null {
  const cleaned = reason.replace(/\s+/g, " ").trim();
  if (cleaned.length < 3 || cleaned.length > 280) return null;
  return cleaned;
}

async function decidePhotoModerationResult(
  client: SupabaseClient,
  resultId: string,
  decision: "approved" | "rejected",
  rejectReason?: string,
): Promise<AdminResult<{ status: "approved" | "rejected"; reviewed_by: string | null }>> {
  const id = resultId.trim();
  if (!id) return { data: null, error: asAdminError("invalid_payload", 400) };

  const payload: Record<string, unknown> = { result_id: id, decision };
  if (decision === "rejected") {
    const normalized = normalizePhotoRejectReason(rejectReason ?? "");
    if (!normalized) return { data: null, error: asAdminError("invalid_payload", 400) };
    payload.reject_reason = normalized;
  }

  const result = await invokeReviewFunction<{
    status?: unknown;
    reviewed_by?: unknown;
  }>(client, payload);
  if (result.error) return { data: null, error: result.error };

  const status = result.data?.status === "approved" || result.data?.status === "rejected"
    ? result.data.status
    : null;
  if (!status) return { data: null, error: asAdminError("review_failed") };

  return {
    data: {
      status,
      reviewed_by: typeof result.data?.reviewed_by === "string" ? result.data.reviewed_by : null,
    },
    error: null,
  };
}

export async function approvePhotoModerationResult(client: SupabaseClient, resultId: string) {
  return decidePhotoModerationResult(client, resultId, "approved");
}

export async function rejectPhotoModerationResult(
  client: SupabaseClient,
  resultId: string,
  reason: string,
) {
  return decidePhotoModerationResult(client, resultId, "rejected", reason);
}
