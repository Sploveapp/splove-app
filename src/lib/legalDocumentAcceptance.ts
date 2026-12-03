import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  legalDocuments,
  legalNoticeDevForceShow,
} from "../constants/legalDocuments";

export type LegalAcceptanceState = {
  acceptedTermsVersion?: string | null;
  acceptedPrivacyVersion?: string | null;
};

export type LegalAcceptancePayload = {
  accepted_terms_at: string;
  accepted_privacy_at: string;
  accepted_terms_version: string;
  accepted_privacy_version: string;
};

export type ShouldShowLegalNoticeOptions = {
  userId?: string | null;
  forceShow?: boolean;
  currentTermsVersion?: string;
  currentPrivacyVersion?: string;
};

export type PersistLegalAcceptanceResult =
  | { ok: true; row: Record<string, unknown> }
  | { ok: false; error: "missing_user_id" | "storage_failed"; message?: string };

export function buildLegalAcceptancePayload(nowIso: string = new Date().toISOString()): LegalAcceptancePayload {
  return {
    accepted_terms_at: nowIso,
    accepted_privacy_at: nowIso,
    accepted_terms_version: CURRENT_TERMS_VERSION,
    accepted_privacy_version: CURRENT_PRIVACY_VERSION,
  };
}

export function readLegalAcceptanceFromProfile(
  profile: Record<string, unknown> | null | undefined,
): LegalAcceptanceState | null {
  if (!profile) return null;
  return {
    acceptedTermsVersion:
      typeof profile.accepted_terms_version === "string" ? profile.accepted_terms_version : null,
    acceptedPrivacyVersion:
      typeof profile.accepted_privacy_version === "string" ? profile.accepted_privacy_version : null,
  };
}

export function needsLegalNoticeUpdate(
  acceptance: LegalAcceptanceState | null | undefined,
  options?: Pick<ShouldShowLegalNoticeOptions, "currentTermsVersion" | "currentPrivacyVersion">,
): boolean {
  const currentTerms = options?.currentTermsVersion ?? CURRENT_TERMS_VERSION;
  const currentPrivacy = options?.currentPrivacyVersion ?? CURRENT_PRIVACY_VERSION;
  const termsVersion = acceptance?.acceptedTermsVersion?.trim() || null;
  const privacyVersion = acceptance?.acceptedPrivacyVersion?.trim() || null;
  return termsVersion !== currentTerms || privacyVersion !== currentPrivacy;
}

export function shouldShowLegalNoticeModal(
  acceptance: LegalAcceptanceState | null | undefined,
  options?: ShouldShowLegalNoticeOptions,
): boolean {
  const userId = options?.userId?.trim();
  if (!userId) return false;

  const forceShow = options?.forceShow ?? legalNoticeDevForceShow;
  if (forceShow) return true;

  return needsLegalNoticeUpdate(acceptance, options);
}

export async function persistLegalDocumentAcceptance(
  client: SupabaseClient,
  userId: string | null | undefined,
  nowIso: string = new Date().toISOString(),
): Promise<PersistLegalAcceptanceResult> {
  const id = userId?.trim();
  if (!id) {
    return { ok: false, error: "missing_user_id" };
  }

  console.error("[LEGAL_RESUME_DEBUG]", "acknowledge.before_supabase", {
    userId: id.slice(0, 8),
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
    payloadVersions: {
      accepted_terms_version: CURRENT_TERMS_VERSION,
      accepted_privacy_version: CURRENT_PRIVACY_VERSION,
    },
  });

  const acceptance = buildLegalAcceptancePayload(nowIso);
  const payload: Record<string, unknown> = {
    ...acceptance,
    updated_at: nowIso,
  };

  const { data, error } = await client
    .from("profiles")
    .update(payload)
    .eq("id", id)
    .select(
      "id, accepted_terms_at, accepted_privacy_at, accepted_terms_version, accepted_privacy_version",
    )
    .maybeSingle();

  if (error) {
    console.error("[LEGAL_RESUME_DEBUG]", "acknowledge.after_supabase_error", {
      userId: id.slice(0, 8),
      message: error.message,
      code: error.code ?? null,
    });
    return { ok: false, error: "storage_failed", message: error.message };
  }

  const row = (data ?? { id, ...payload }) as Record<string, unknown>;
  console.error("[LEGAL_RESUME_DEBUG]", "acknowledge.after_supabase", {
    userId: id.slice(0, 8),
    accepted_terms_version: row.accepted_terms_version ?? null,
    accepted_privacy_version: row.accepted_privacy_version ?? null,
    accepted_terms_at: row.accepted_terms_at ?? null,
    accepted_privacy_at: row.accepted_privacy_at ?? null,
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
  });

  return { ok: true, row };
}

/** Alias historique — version combinée pour affichage modale uniquement. */
export const currentLegalNoticeVersion = legalDocuments.currentLegalNoticeVersion;
