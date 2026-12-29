import { isPrivateGpsEnabled } from "./privateGpsMode";
import type { SupabaseClient } from "@supabase/supabase-js";
import { OnboardingFlowLog } from "./onboardingFlowLog";
import { profileRowHasCanonicalPhotos } from "./onboardingProfilePhotos";
import { buildLegalAcceptancePayload } from "./legalDocumentAcceptance";
import { collectProfileCriticalDataGaps } from "./onboardingDiscoverReadiness";
import { bothPrimaryPhotosApproved } from "./onboardingPhotoModeration";
import {
  PROFILE_UPSERT_ONBOARDING_SELECT_CORE,
  PROFILE_UPSERT_ONBOARDING_SELECT,
  ONBOARDING_PROFILE_HYDRATE_TIERS,
  selectProfilesFirstMatch,
} from "./profileSelect";

export async function readOnboardingProfileForCompletion(
  client: SupabaseClient,
  userId: string,
) {
  if (isPrivateGpsEnabled()) {
    const tiers = ONBOARDING_PROFILE_HYDRATE_TIERS.map(
      (tier) => Array.from(
        new Set(
          (PROFILE_UPSERT_ONBOARDING_SELECT_CORE + ", " + tier)
            .split(",")
            .map((column) => column.trim())
        )
      ).join(", ")
    );

    const result = await selectProfilesFirstMatch(
      client,
      userId,
      [
        ...tiers,
        PROFILE_UPSERT_ONBOARDING_SELECT,
        PROFILE_UPSERT_ONBOARDING_SELECT_CORE,
      ],
      "Onboarding.privateCompletion",
    );

    return { data: result.data, error: result.lastError };
  }

  return client
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
}


export type OnboardingCompletionWriteResult = {
  row: Record<string, unknown> | null;
  error: { message?: string } | null;
};

/**
 * Les trois indicateurs ne passent à true que si les champs obligatoires sont là
 * et que les deux photos sont réellement approuvées côté serveur.
 * Des statuts nuls, absents, pending ou pending_review ne valent pas approbation.
 */
export function profileReadyForCompletionFlags(row: Record<string, unknown> | null): boolean {
  if (!row) return false;
  if (!profileRowHasCanonicalPhotos(row)) return false;
  if (!bothPrimaryPhotosApproved(row)) return false;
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
  const { data: stored, error: readErr } =
    await readOnboardingProfileForCompletion(client, userId);

  if (readErr) {
    return { row: null, error: readErr };
  }
  const storedRow = (stored ?? null) as Record<string, unknown> | null;
  if (!profileReadyForCompletionFlags(storedRow)) {
    return { row: null, error: { message: "profile_not_ready_for_completion" } };
  }

  const writeLegalAcceptance = options?.writeLegalAcceptance !== false;
  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    profile_completed: true,
    onboarding_completed: true,
    onboarding_done: true,
    ...(writeLegalAcceptance ? buildLegalAcceptancePayload(termsAcceptedAt) : {}),
  };

  OnboardingFlowLog.finalSubmitPayload({ id: userId, ...payload, onboarding_step: "completed" });

  const { data, error } = await client
    .from("profiles")
    // Le profil existe déjà : un UPSERT déclenche BEFORE INSERT sans birth_date
    // ni statuts photo, avant même la résolution du conflit sur id.
    .update(payload)
    .eq("id", userId)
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

  // Ne jamais synthétiser un succès si RLS ou une suppression concurrente
  // a empêché l'UPDATE de toucher la ligne, ou si un flag a été refusé.
  const row = (data ?? null) as Record<string, unknown> | null;
  if (!row || row.id !== userId ||
      row.profile_completed !== true ||
      row.onboarding_completed !== true ||
      row.onboarding_done !== true) {
    const confirmationError = { message: "profile_completion_write_not_confirmed" };
    OnboardingFlowLog.finalSubmitSaved({ userId, source, error: confirmationError.message });
    return { row: null, error: confirmationError };
  }
  OnboardingFlowLog.finalSubmitSaved({ userId, source, row });
  return { row, error: null };
}

/** Relecture Supabase post-submit (flags + champs garde navigation). */
export async function fetchProfileAfterOnboardingSubmit(
  client: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown> | null> {
  // L'audit Discover utilise aussi ville, coordonnées, rayon et niveaux sportifs.
  // Une projection partielle produirait de faux champs manquants après la validation.
  const { data, error } =
    await readOnboardingProfileForCompletion(client, userId);
  const row = error ? null : (data ?? null) as Record<string, unknown> | null;
  OnboardingFlowLog.profileAfterSubmit({
    userId,
    source: "fetchProfileAfterOnboardingSubmit",
    row,
    error: error?.message ?? null,
  });
  return row;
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
