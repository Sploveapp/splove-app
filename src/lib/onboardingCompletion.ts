import type { SupabaseClient } from "@supabase/supabase-js";
import { selectProfilesFirstMatch } from "./profileSelect";
import { OnboardingFlowLog } from "./onboardingFlowLog";
import { profileRowHasCanonicalPhotos } from "./onboardingProfilePhotos";
import { buildLegalAcceptancePayload } from "./legalDocumentAcceptance";
import { collectProfileCriticalDataGaps } from "./onboardingDiscoverReadiness";

const ONBOARDING_COMPLETION_SELECT_TIERS = [
  "id, profile_completed, onboarding_completed, onboarding_done, accepted_terms_at, accepted_privacy_at, accepted_terms_version, accepted_privacy_version, first_name, birth_date, gender, looking_for, portrait_url, fullbody_url, main_photo_url, onboarding_sports_count",
  "id, profile_completed, onboarding_completed, onboarding_done, accepted_terms_at, accepted_privacy_at, accepted_terms_version, accepted_privacy_version, first_name, birth_date, gender, looking_for, portrait_url, fullbody_url, main_photo_url",
  "id, profile_completed, onboarding_completed, onboarding_done, accepted_terms_at, accepted_privacy_at, accepted_terms_version, accepted_privacy_version, first_name",
  "id, profile_completed, onboarding_completed, onboarding_done, accepted_terms_at, accepted_privacy_at, first_name, birth_date, gender, looking_for, portrait_url, fullbody_url, main_photo_url, onboarding_sports_count",
  "id, profile_completed, onboarding_completed, onboarding_done, accepted_terms_at, accepted_privacy_at, first_name, birth_date, gender, looking_for, portrait_url, fullbody_url, main_photo_url",
  "id, profile_completed, onboarding_completed, onboarding_done, accepted_terms_at, accepted_privacy_at, first_name",
];

export type OnboardingCompletionWriteResult = {
  row: Record<string, unknown> | null;
  error: { message?: string } | null;
};

function photosApprovedForCompletion(row: Record<string, unknown>): boolean {
  const slot1 = row.photo1_status;
  const slot2 = row.photo2_status;
  if (slot1 == null && slot2 == null) return true;
  return (
    String(slot1 ?? "").trim().toLowerCase() === "approved" &&
    String(slot2 ?? "").trim().toLowerCase() === "approved"
  );
}

/**
 * Les trois indicateurs ne passent à true que si les champs obligatoires sont là
 * et que les deux photos sont approuvées. N'écrit rien si ce n'est pas le cas.
 */
export function profileReadyForCompletionFlags(row: Record<string, unknown> | null): boolean {
  if (!row) return false;
  if (!profileRowHasCanonicalPhotos(row)) return false;
  if (!photosApprovedForCompletion(row)) return false;
  const sports = Number(row.onboarding_sports_count ?? 0);
  const sportsCount = Number.isFinite(sports) ? sports : 0;
  return collectProfileCriticalDataGaps(row, sportsCount).length === 0;
}

/** Écriture dédiée des drapeaux finaux — indépendante des retries upsert du gros payload. */
export async function ensureOnboardingCompletionInProfile(
  client: SupabaseClient,
  userId: string,
  termsAcceptedAt: string,
  source: string,
  options?: { writeLegalAcceptance?: boolean },
): Promise<OnboardingCompletionWriteResult> {
  const { data: stored, error: readErr } = await client
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (readErr) {
    return { row: null, error: readErr };
  }
  const storedRow = (stored ?? null) as Record<string, unknown> | null;
  if (!profileReadyForCompletionFlags(storedRow)) {
    return { row: null, error: { message: "profile_not_ready_for_completion" } };
  }

  const writeLegalAcceptance = options?.writeLegalAcceptance !== false;
  const payload: Record<string, unknown> = {
    id: userId,
    updated_at: new Date().toISOString(),
    profile_completed: true,
    onboarding_completed: true,
    onboarding_done: true,
    ...(writeLegalAcceptance ? buildLegalAcceptancePayload(termsAcceptedAt) : {}),
  };

  OnboardingFlowLog.finalSubmitPayload({ id: userId, ...payload, onboarding_step: "completed" });

  const { data, error } = await client
    .from("profiles")
    .upsert(payload, { onConflict: "id" })
    .select(
      "id, profile_completed, onboarding_completed, onboarding_done, accepted_terms_at, accepted_privacy_at, accepted_terms_version, accepted_privacy_version",
    )
    .maybeSingle();

  if (error) {
    OnboardingFlowLog.finalSubmitSaved({
      userId,
      source,
      error: error.message,
    });
    return { row: null, error };
  }

  const row = (data ?? { id: userId, ...payload }) as Record<string, unknown>;
  OnboardingFlowLog.finalSubmitSaved({ userId, source, row });
  return { row, error: null };
}

/** Relecture Supabase post-submit (flags + champs garde navigation). */
export async function fetchProfileAfterOnboardingSubmit(
  client: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown> | null> {
  const { data, lastError } = await selectProfilesFirstMatch(
    client,
    userId,
    ONBOARDING_COMPLETION_SELECT_TIERS,
    "[onboarding-completion-reload]",
  );
  OnboardingFlowLog.profileAfterSubmit({
    userId,
    source: "fetchProfileAfterOnboardingSubmit",
    row: data,
    error: lastError?.message ?? null,
  });
  return data;
}

/** Fusionne un patch partiel sans effacer les drapeaux de complétion déjà connus. */
export function mergeProfileRowPreservingCompletion(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base, ...patch };
  for (const key of [
    "profile_completed",
    "onboarding_completed",
    "onboarding_done",
    "accepted_terms_at",
    "accepted_privacy_at",
    "accepted_terms_version",
    "accepted_privacy_version",
  ] as const) {
    const fromPatch = patch[key];
    const fromBase = base[key];
    const patchEmpty = fromPatch !== true && (fromPatch == null || fromPatch === false);
    const baseTruthy =
      fromBase === true ||
      (typeof fromBase === "string" && fromBase.trim().length > 0);
    if (patchEmpty && baseTruthy) merged[key] = fromBase;
  }
  return merged;
}

export function profileRowOnboardingComplete(row: Record<string, unknown> | null | undefined): boolean {
  if (!row) return false;
  return (
    row.profile_completed === true ||
    row.onboarding_completed === true ||
    row.onboarding_done === true
  );
}
