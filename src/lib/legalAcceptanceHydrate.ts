import { supabase } from "./supabase";
import {
  readLegalAcceptanceFromProfile,
  type LegalAcceptanceState,
} from "./legalDocumentAcceptance";
import { mergeProfileScreenRowPreservingPhotos } from "./profileScreenHydrate";
import { snapshotLegalFieldsFromProfile } from "./legalNoticeDebug";

const LEGAL_ACCEPTANCE_SELECT =
  "accepted_terms_at, accepted_privacy_at, accepted_terms_version, accepted_privacy_version";

/** Vrai si le SELECT inclut les deux colonnes de version juridique. */
export function profileSelectIncludesLegalVersions(select: string): boolean {
  return (
    select.includes("accepted_terms_version") && select.includes("accepted_privacy_version")
  );
}

function acceptanceComplete(acceptance: LegalAcceptanceState | null): boolean {
  return Boolean(
    acceptance?.acceptedTermsVersion?.trim() && acceptance?.acceptedPrivacyVersion?.trim(),
  );
}

/**
 * Si le profil en cache / partiel omet les versions juridiques, relit uniquement
 * ces colonnes en base (source de vérité) et fusionne sans écraser le reste.
 */
export async function hydrateLegalAcceptanceFromDbIfMissing(
  userId: string,
  profile: Record<string, unknown> | null | undefined,
  source: string,
): Promise<Record<string, unknown>> {
  const base = profile ?? {};
  const before = readLegalAcceptanceFromProfile(base);
  if (acceptanceComplete(before)) {
    return base;
  }

  console.error("[LEGAL_RESUME_DEBUG]", "legal_hydrate_db_fetch", {
    source,
    userId: userId.slice(0, 8),
    before: snapshotLegalFieldsFromProfile(base),
    reason: "accepted_versions_missing_in_profile",
  });

  const { data, error } = await supabase
    .from("profiles")
    .select(LEGAL_ACCEPTANCE_SELECT)
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error("[LEGAL_RESUME_DEBUG]", "legal_hydrate_db_fetch_error", {
      source,
      userId: userId.slice(0, 8),
      message: error.message,
      code: error.code ?? null,
    });
    return base;
  }

  if (!data || typeof data !== "object") {
    console.error("[LEGAL_RESUME_DEBUG]", "legal_hydrate_db_fetch_empty", {
      source,
      userId: userId.slice(0, 8),
    });
    return base;
  }

  const merged = mergeProfileScreenRowPreservingPhotos(base, {
    id: userId,
    ...(data as Record<string, unknown>),
  });
  const after = readLegalAcceptanceFromProfile(merged);

  console.error("[LEGAL_RESUME_DEBUG]", "legal_hydrate_db_fetch_done", {
    source,
    userId: userId.slice(0, 8),
    dbRow: snapshotLegalFieldsFromProfile(data as Record<string, unknown>),
    before: snapshotLegalFieldsFromProfile(base),
    after: snapshotLegalFieldsFromProfile(merged),
    acceptedTermsVersion: after?.acceptedTermsVersion ?? null,
    acceptedPrivacyVersion: after?.acceptedPrivacyVersion ?? null,
  });

  return merged;
}
