export type PhotoSlot = 1 | 2 | 3 | 4 | 5;
export type OptionalPhotoSlot = 3 | 4 | 5;
export function isPhotoSlot(value: unknown): value is PhotoSlot {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}
export function isOptionalPhotoSlot(value: PhotoSlot): value is OptionalPhotoSlot {
  return value === 3 || value === 4 || value === 5;
}

export type PhotoDecisionBand = "approved" | "pending_review" | "rejected";

export type SlotPublication =
  | { kind: "keep"; retryable: boolean }
  | { kind: "status"; status: PhotoDecisionBand; retryable: false }
  | { kind: "publish"; status: "approved"; retryable: false };

/**
 * Décide ce que le serveur peut écrire sur le slot.
 * Une photo déjà approuvée reste en place tant que le candidat n'est pas lui-même approuvé.
 * Une erreur fournisseur ou une empreinte instable n'écrit rien et reste rejouable.
 */
export function decideSlotPublication(input: {
  decision: PhotoDecisionBand;
  providerComplete: boolean;
  hashMatches: boolean;
  liveStatus: string | null;
  livePath: string | null;
  candidatePath: string;
}): SlotPublication {
  const retryable = !input.providerComplete || !input.hashMatches;
  if (retryable) return { kind: "keep", retryable: true };

  if (
    input.decision === "approved" &&
    input.liveStatus === "approved" &&
    input.livePath === input.candidatePath
  ) {
    return { kind: "status", status: "approved", retryable: false };
  }

  if (input.decision !== "approved") {
    // Un refus ou une revue ne retire pas une autre photo, approuvée ou encore en attente.
    if (input.livePath && input.livePath !== input.candidatePath) {
      return { kind: "keep", retryable: false };
    }
    return { kind: "status", status: input.decision, retryable: false };
  }

  if (input.livePath === input.candidatePath) {
    return { kind: "status", status: "approved", retryable: false };
  }
  return { kind: "publish", status: "approved", retryable: false };
}

export type SlotSnapshot = {
  status: string | null;
  portrait_url: string | null;
  main_photo_url: string | null;
  avatar_url: string | null;
  portrait_path: string | null;
  fullbody_url: string | null;
  fullbody_path: string | null;
  photo2_path: string | null;
  activity_photo_path: string | null;
  portrait_rejection_code: string | null;
  body_rejection_code: string | null;
  moderation_strikes_count: number;
};

/** Écriture de profil autorisée. `null` signifie : ne pas toucher la photo déjà visible. */
export function slotWritePatch(input: {
  publication: SlotPublication;
  photoSlot: 1 | 2;
  storedRef: string;
  rejectionCode: string | null;
  previousStrikes: number;
}): Record<string, unknown> | null {
  if (input.publication.kind === "keep") return null;

  if (input.publication.kind === "status") {
    const rejected = input.publication.status === "rejected";
    if (input.photoSlot === 1) {
      return {
        photo1_status: input.publication.status,
        portrait_rejection_code: rejected ? input.rejectionCode : null,
        ...(rejected ? { moderation_strikes_count: input.previousStrikes + 1 } : {}),
      };
    }
    return {
      photo2_status: input.publication.status,
      body_rejection_code: rejected ? input.rejectionCode : null,
      ...(rejected ? { moderation_strikes_count: input.previousStrikes + 1 } : {}),
    };
  }

  if (input.photoSlot === 1) {
    return {
      photo1_status: "approved",
      portrait_url: input.storedRef,
      main_photo_url: input.storedRef,
      avatar_url: input.storedRef,
      portrait_path: input.storedRef,
      portrait_rejection_code: null,
    };
  }
  return {
    photo2_status: "approved",
    fullbody_url: input.storedRef,
    fullbody_path: input.storedRef,
    photo2_path: input.storedRef,
    activity_photo_path: input.storedRef,
    body_rejection_code: null,
  };
}

/**
 * Annule notre écriture si les octets ont changé avant le commit.
 * Un remplacement approuvé revient à l'ancienne photo. Un statut posé sur le même chemin repasse en revue.
 */
export function slotRevertPatch(input: {
  photoSlot: 1 | 2;
  publication: Exclude<SlotPublication, { kind: "keep" }>;
  previous: SlotSnapshot;
}): Record<string, unknown> {
  if (input.publication.kind === "publish") {
    if (input.photoSlot === 1) {
      return {
        photo1_status: input.previous.status,
        portrait_url: input.previous.portrait_url,
        main_photo_url: input.previous.main_photo_url,
        avatar_url: input.previous.avatar_url,
        portrait_path: input.previous.portrait_path,
        portrait_rejection_code: input.previous.portrait_rejection_code,
      };
    }
    return {
      photo2_status: input.previous.status,
      fullbody_url: input.previous.fullbody_url,
      fullbody_path: input.previous.fullbody_path,
      photo2_path: input.previous.photo2_path,
      activity_photo_path: input.previous.activity_photo_path,
      body_rejection_code: input.previous.body_rejection_code,
    };
  }
  if (input.photoSlot === 1) {
    return { photo1_status: "pending_review", portrait_rejection_code: null };
  }
  return { photo2_status: "pending_review", body_rejection_code: null };
}

/** True uniquement si ce résultat est encore la dernière soumission du slot. */
export function isLatestSlotSubmission(input: {
  resultId: string;
  latestResultId: string | null;
}): boolean {
  const resultId = input.resultId.trim();
  const latestResultId = typeof input.latestResultId === "string" ? input.latestResultId.trim() : "";
  return Boolean(resultId) && resultId === latestResultId;
}

/**
 * Une approbation humaine ne publie jamais une ancienne photo
 * lorsqu'une soumission plus récente existe pour le même slot.
 * Un refus d'une ancienne ligne peut clôturer le résultat sans toucher le profil.
 */
export function humanReviewPublicationGate(input: {
  decision: "approved" | "rejected";
  resultId: string;
  latestResultId: string | null;
}): { allow: true; writeProfile: boolean } | { allow: false; error: "stale_submission" } {
  const latest = isLatestSlotSubmission(input);
  if (input.decision === "approved" && !latest) {
    return { allow: false, error: "stale_submission" };
  }
  return { allow: true, writeProfile: latest };
}

export function contentHashesMatch(expected: string, actual: string | null): boolean {
  return Boolean(expected) && Boolean(actual) && actual === expected;
}

/** Chemin scellé publié : octets contrôlés, non réinscriptible par le titulaire. */
export function sealedPublicationPath(
  userId: string,
  photoSlot: PhotoSlot,
  resultId: string,
  sha256: string,
): string {
  const compactId = resultId.trim().toLowerCase().replace(/-/g, "");
  const digest = sha256.trim().toLowerCase().slice(0, 16);
  return `${userId.trim()}/seal_s${photoSlot}_${compactId}_${digest}`;
}

export function isSealedPublicationPath(
  userId: string,
  photoSlot: PhotoSlot,
  resultId: string,
  sha256: string,
  storagePath: string,
): boolean {
  return storagePath === sealedPublicationPath(userId, photoSlot, resultId, sha256);
}

export function objectPathFromStoredUrl(stored: string | null | undefined): string | null {
  if (typeof stored !== "string") return null;
  const bare = stored.trim().split("#")[0]?.split("?")[0] ?? "";
  if (!bare) return null;
  const marker = "/profile-photos/";
  const at = bare.indexOf(marker);
  const raw = at >= 0 ? bare.slice(at + marker.length) : bare;
  if (!raw || raw.includes("://")) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
