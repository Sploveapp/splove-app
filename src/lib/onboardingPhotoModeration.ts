/**
 * Décision client après modération serveur des deux photos obligatoires.
 * Le client ne peut ni approuver un slot, ni traiter un statut absent comme approved.
 */

export const CLIENT_FORBIDDEN_PHOTO_MODERATION_KEYS = [
  "photo_3_url",
  "photo_4_url",
  "photo_5_url",
  "photo1_status",
  "photo2_status",
  "portrait_photo_status",
  "body_photo_status",
  "photo_verification_status",
  "photo_moderation_overall",
  "is_under_review",
  "moderation_strikes_count",
  "portrait_rejection_code",
  "body_rejection_code",
] as const;

export type OnboardingPhotoSlotStatus = string | null | undefined;

export type OnboardingModerationDecision = "approved" | "pending" | "rejected";

export function normalizePhotoSlotStatus(status: OnboardingPhotoSlotStatus): string {
  return String(status ?? "")
    .trim()
    .toLowerCase();
}

/** Un slot n'est approuvé que si le serveur a écrit exactement `approved`. */
export function isPhotoSlotApproved(status: OnboardingPhotoSlotStatus): boolean {
  return normalizePhotoSlotStatus(status) === "approved";
}

export function bothPrimaryPhotosApproved(row: {
  photo1_status?: OnboardingPhotoSlotStatus;
  photo2_status?: OnboardingPhotoSlotStatus;
} | null | undefined): boolean {
  if (!row) return false;
  return isPhotoSlotApproved(row.photo1_status) && isPhotoSlotApproved(row.photo2_status);
}

export function decideOnboardingModeration(
  slot1: OnboardingPhotoSlotStatus,
  slot2: OnboardingPhotoSlotStatus,
): OnboardingModerationDecision {
  const first = normalizePhotoSlotStatus(slot1);
  const second = normalizePhotoSlotStatus(slot2);
  if (first === "rejected" || second === "rejected") return "rejected";
  if (first === "approved" && second === "approved") return "approved";
  return "pending";
}

export function profilePhotosAwaitingModeration(row: {
  photo1_status?: OnboardingPhotoSlotStatus;
  photo2_status?: OnboardingPhotoSlotStatus;
  portrait_url?: unknown;
  fullbody_url?: unknown;
} | null | undefined): boolean {
  if (!row) return false;
  const hasPortrait = typeof row.portrait_url === "string" && row.portrait_url.trim().length > 0;
  const hasFullbody = typeof row.fullbody_url === "string" && row.fullbody_url.trim().length > 0;
  if (!hasPortrait || !hasFullbody) return false;
  // `pending` est aussi le statut initial d'un brouillon jamais soumis.
  // Seule une mise en revue explicite du serveur justifie le suivi automatique.
  const first = normalizePhotoSlotStatus(row.photo1_status);
  const second = normalizePhotoSlotStatus(row.photo2_status);
  if (first === "rejected" || second === "rejected") return false;
  return first === "pending_review" || second === "pending_review";
}

/** Empêche tout payload client d'écrire les colonnes de modération. */
export function omitClientPhotoModerationFields(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...payload };
  for (const key of CLIENT_FORBIDDEN_PHOTO_MODERATION_KEYS) {
    delete next[key];
  }
  return next;
}

/** Le premier enregistrement d'inscription ne pose jamais les flags de complétion. */
export function onboardingSubmitIncompleteFlags(): {
  profile_completed: false;
  onboarding_completed: false;
  onboarding_done: false;
} {
  return {
    profile_completed: false,
    onboarding_completed: false,
    onboarding_done: false,
  };
}
