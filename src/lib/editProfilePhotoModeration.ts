import { omitClientPhotoModerationFields } from "./onboardingPhotoModeration";
import { profilePhotoObjectPathFromStoredValue } from "./profilePhotoSignedUrl";
import type { ModeratePhotoResponse, PhotoModerationStatus } from "../types/photoModeration.types";

export type MandatoryPhotoSlot = 1 | 2;

export type EditProfileModerationOutcome =
  | { kind: "approved" }
  | { kind: "pending"; status: "pending" | "pending_review" }
  | { kind: "rejected"; uiReasonCode: string | null }
  | { kind: "api_error" };

const SLOT1_PUBLICATION_KEYS = [
  "portrait_url",
  "main_photo_url",
  "avatar_url",
  "portrait_path",
] as const;

const SLOT2_PUBLICATION_KEYS = [
  "fullbody_url",
  "fullbody_path",
  "photo2_path",
  "activity_photo_path",
] as const;

function trimRef(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Identité stable d'une photo : chemin Storage si disponible, sinon la ref brute. */
export function mandatoryPhotoIdentity(storedRef: string | null | undefined): string {
  const raw = trimRef(storedRef);
  if (!raw) return "";
  return profilePhotoObjectPathFromStoredValue(raw) ?? raw.split("?")[0]?.split("#")[0] ?? raw;
}

export function mandatoryPhotoRefChanged(
  savedRef: string | null | undefined,
  draftRef: string | null | undefined,
): boolean {
  const draft = trimRef(draftRef);
  if (!draft) return false;
  return mandatoryPhotoIdentity(savedRef) !== mandatoryPhotoIdentity(draft);
}

/** Slots obligatoires dont la photo a réellement changé. Les extras 3–5 sont ignorés. */
export function mandatoryPhotoSlotsNeedingModeration(
  savedGallery: readonly string[],
  draftGallery: readonly string[],
): MandatoryPhotoSlot[] {
  const slots: MandatoryPhotoSlot[] = [];
  if (mandatoryPhotoRefChanged(savedGallery[0], draftGallery[0])) slots.push(1);
  if (mandatoryPhotoRefChanged(savedGallery[1], draftGallery[1])) slots.push(2);
  return slots;
}

export function storagePathForMandatoryPhoto(storedRef: string | null | undefined): string | null {
  const path = profilePhotoObjectPathFromStoredValue(trimRef(storedRef));
  return path && path.length > 0 ? path : null;
}

/**
 * Le client ne publie jamais une nouvelle photo obligatoire.
 * Les URLs déjà approuvées restent en place jusqu'à l'approbation serveur.
 */
export function omitChangedMandatoryPhotoPublicationFields(
  payload: Record<string, unknown>,
  changedSlots: readonly MandatoryPhotoSlot[],
): Record<string, unknown> {
  const next = omitClientPhotoModerationFields(payload);
  if (changedSlots.includes(1)) {
    for (const key of SLOT1_PUBLICATION_KEYS) delete next[key];
  }
  if (changedSlots.includes(2)) {
    for (const key of SLOT2_PUBLICATION_KEYS) delete next[key];
  }
  return next;
}

function isKnownStatus(value: unknown): value is PhotoModerationStatus | "pending" {
  return value === "approved" || value === "pending_review" || value === "rejected" || value === "pending";
}

/** Aucun statut absent, inconnu ou erreur API n'est traité comme approved. */
export function interpretEditProfileModerationResult(result: {
  data: ModeratePhotoResponse | null;
  error: Error | null;
}): EditProfileModerationOutcome {
  if (result.error || !result.data || !isKnownStatus(result.data.status)) {
    return { kind: "api_error" };
  }
  if (result.data.status === "approved") return { kind: "approved" };
  if (result.data.status === "rejected") {
    return { kind: "rejected", uiReasonCode: result.data.ui_reason_code ?? null };
  }
  return { kind: "pending", status: result.data.status };
}

export function combineEditProfileModerationOutcomes(
  outcomes: readonly EditProfileModerationOutcome[],
): EditProfileModerationOutcome {
  if (outcomes.some((outcome) => outcome.kind === "api_error")) return { kind: "api_error" };
  const rejected = outcomes.find((outcome) => outcome.kind === "rejected");
  if (rejected) return rejected;
  const pending = outcomes.find((outcome) => outcome.kind === "pending");
  if (pending) return pending;
  return { kind: "approved" };
}

/** Ne jamais supprimer un objet encore référencé par la photo approuvée visible. */
export function galleryStorageRefsSafeToDelete(
  removedRefs: readonly string[],
  liveProfileRefs: readonly string[],
): string[] {
  const live = new Set(liveProfileRefs.map((ref) => mandatoryPhotoIdentity(ref)).filter(Boolean));
  return removedRefs.filter((ref) => {
    const id = mandatoryPhotoIdentity(ref);
    return Boolean(id) && !live.has(id);
  });
}
