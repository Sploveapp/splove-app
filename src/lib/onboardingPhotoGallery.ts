/**
 * Galerie photos onboarding — 2 à 5 photos ordonnées.
 * Slot 0 → portrait_url (+ main_photo_url, avatar_url)
 * Slot 1 → fullbody_url (+ legacy fullbody paths)
 * Slots 2–4 → photo_3_url, photo_4_url, photo_5_url
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeProfilePhotoStoredRef } from "./profilePhotoUpload";

export const ONBOARDING_MIN_PHOTOS = 2;
export const ONBOARDING_MAX_PHOTOS = 5;

/** Colonnes ordonnées pour la galerie (slot index → colonne DB). */
export const ONBOARDING_GALLERY_DB_COLUMNS = [
  "portrait_url",
  "fullbody_url",
  "photo_3_url",
  "photo_4_url",
  "photo_5_url",
] as const;

export type OnboardingGalleryDbColumn = (typeof ONBOARDING_GALLERY_DB_COLUMNS)[number];

export const ONBOARDING_EXTRA_GALLERY_DB_COLUMNS = [
  "photo_3_url",
  "photo_4_url",
  "photo_5_url",
] as const;

export function createEmptyOnboardingPhotoGallery(): string[] {
  return ["", "", "", "", ""];
}

function trimRef(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Extrait la galerie ordonnée depuis une ligne profil (compatible anciens comptes). */
export function orderedPhotoRefsFromProfileRow(
  row: Record<string, unknown> | null | undefined,
): string[] {
  if (!row) return createEmptyOnboardingPhotoGallery();
  return ONBOARDING_GALLERY_DB_COLUMNS.map((col) => trimRef(row[col]));
}

/** Compte les URLs persistées non vides et sans doublon accidentel. */
export function countPersistedGalleryPhotos(savedUrls: readonly string[]): number {
  const seen = new Set<string>();
  let count = 0;
  for (const url of savedUrls) {
    const t = trimRef(url);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    count += 1;
  }
  return count;
}

export function hasDuplicateGalleryPhotos(savedUrls: readonly string[]): boolean {
  const seen = new Set<string>();
  for (const url of savedUrls) {
    const t = trimRef(url);
    if (!t) continue;
    if (seen.has(t)) return true;
    seen.add(t);
  }
  return false;
}

export function onboardingGalleryFullyPersisted(savedUrls: readonly string[]): boolean {
  return countPersistedGalleryPhotos(savedUrls) >= ONBOARDING_MIN_PHOTOS;
}

export function onboardingGalleryWithinMax(savedUrls: readonly string[]): boolean {
  return countPersistedGalleryPhotos(savedUrls) <= ONBOARDING_MAX_PHOTOS;
}

/** Réordonne sans perdre les refs — longueur fixe 5. */
export function reorderOnboardingPhotoGallery(
  savedUrls: readonly string[],
  fromIndex: number,
  toIndex: number,
): string[] {
  const next = [...savedUrls];
  while (next.length < ONBOARDING_MAX_PHOTOS) next.push("");
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved ?? "");
  return next.slice(0, ONBOARDING_MAX_PHOTOS);
}

/** Supprime une photo à l'index donné. */
export function removeOnboardingPhotoAtIndex(
  savedUrls: readonly string[],
  index: number,
): string[] {
  const next = [...savedUrls];
  while (next.length < ONBOARDING_MAX_PHOTOS) next.push("");
  if (index >= 0 && index < next.length) next[index] = "";
  return next.slice(0, ONBOARDING_MAX_PHOTOS);
}

/** Mappe la galerie ordonnée vers le payload upsert profil (sans écraser les slots vides). */
export function buildOnboardingGalleryUpsertPayload(
  userId: string,
  orderedSavedUrls: readonly string[],
  supabase?: SupabaseClient,
  options?: { syncExtraGalleryColumns?: boolean },
): Record<string, unknown> | null {
  const normalized = orderedSavedUrls.map((u) =>
    normalizeProfilePhotoStoredRef(trimRef(u), supabase).trim(),
  );
  while (normalized.length < ONBOARDING_MAX_PHOTOS) normalized.push("");

  const portrait = normalized[0] ?? "";
  const fullbody = normalized[1] ?? "";
  const photo3 = normalized[2] ?? "";
  const photo4 = normalized[3] ?? "";
  const photo5 = normalized[4] ?? "";

  if (!portrait && !fullbody && !photo3 && !photo4 && !photo5) return null;

  const payload: Record<string, unknown> = {
    id: userId,
    updated_at: new Date().toISOString(),
  };

  if (portrait) {
    payload.portrait_url = portrait;
    payload.avatar_url = portrait;
    payload.main_photo_url = portrait;
    payload.portrait_path = portrait;
  }
  if (fullbody) {
    payload.fullbody_url = fullbody;
    payload.photo2_path = fullbody;
    payload.activity_photo_path = fullbody;
    payload.fullbody_path = fullbody;
  }

  const syncExtras = options?.syncExtraGalleryColumns === true;
  const hasExtraValues = Boolean(photo3 || photo4 || photo5);

  if (syncExtras || hasExtraValues) {
    payload.photo_3_url = photo3 || null;
    payload.photo_4_url = photo4 || null;
    payload.photo_5_url = photo5 || null;
  }

  if (portrait) {
    payload.main_photo_url = portrait;
  } else if (fullbody) {
    payload.main_photo_url = fullbody;
  }

  return payload;
}

const GALLERY_PROFILE_MERGE_KEYS = [
  "portrait_url",
  "fullbody_url",
  "main_photo_url",
  "avatar_url",
  "photo_3_url",
  "photo_4_url",
  "photo_5_url",
  "portrait_path",
  "photo2_path",
  "activity_photo_path",
  "fullbody_path",
] as const;

/** Fusionne les champs galerie (jusqu'à 5 photos) dans un payload profil existant. */
export function mergeOnboardingGalleryPayloadIntoProfilePayload(
  target: Record<string, unknown>,
  userId: string,
  orderedSavedUrls: readonly string[],
  supabase?: SupabaseClient,
): void {
  const galleryPayload = buildOnboardingGalleryUpsertPayload(userId, orderedSavedUrls, supabase, {
    syncExtraGalleryColumns: true,
  });
  if (!galleryPayload) return;
  for (const key of GALLERY_PROFILE_MERGE_KEYS) {
    if (key in galleryPayload) target[key] = galleryPayload[key];
  }
}

/** SELECT readback incluant les colonnes galerie. */
export const ONBOARDING_GALLERY_READBACK_SELECT =
  "id, portrait_url, fullbody_url, main_photo_url, avatar_url, photo_3_url, photo_4_url, photo_5_url, portrait_path, fullbody_path, activity_photo_path, photo2_path";

export function profileRowHasGalleryPhotos(row: Record<string, unknown> | null | undefined): boolean {
  return countPersistedGalleryPhotos(orderedPhotoRefsFromProfileRow(row)) > 0;
}

/** Refs présentes dans baseline mais absentes du draft (à supprimer du Storage après save). */
export function findRemovedGalleryPhotos(
  baselineUrls: readonly string[],
  draftUrls: readonly string[],
): string[] {
  const draftSeen = new Set(
    draftUrls.map((url) =>
      normalizeProfilePhotoStoredRef(trimRef(url))
    ).filter(Boolean)
  );

  const removed: string[] = [];
  const baselineSeen = new Set<string>();

  for (const url of baselineUrls) {
    const ref = trimRef(url);
    const key = normalizeProfilePhotoStoredRef(ref);

    if (!key || baselineSeen.has(key)) continue;

    baselineSeen.add(key);

    if (!draftSeen.has(key)) removed.push(ref);
  }

  return removed;
}

/** Déplace une photo à l'index 0 (photo principale). */
export function setGalleryPhotoAsPrimary(urls: readonly string[], index: number): string[] {
  if (index <= 0) return [...urls].slice(0, ONBOARDING_MAX_PHOTOS);
  return reorderOnboardingPhotoGallery(urls, index, 0);
}

export function normalizeGalleryUrls(urls: readonly string[]): string[] {
  const next = [...urls];
  while (next.length < ONBOARDING_MAX_PHOTOS) next.push("");
  return next.slice(0, ONBOARDING_MAX_PHOTOS);
}

/** Index du prochain slot vide (0–4), ou -1 si galerie pleine. */
export function nextEmptyGallerySlotIndex(savedUrls: readonly string[]): number {
  for (let i = 0; i < ONBOARDING_MAX_PHOTOS; i++) {
    if (!trimRef(savedUrls[i])) return i;
  }
  return -1;
}

/** Slot upload Storage : portrait / activity pour 0–1, photo_N pour 2–4. */
export function gallerySlotToUploadKind(index: number): "portrait" | "activity" | "extra" {
  if (index === 0) return "portrait";
  if (index === 1) return "activity";
  return "extra";
}

export function galleryIndexToProfilePhotoSlot(
  index: number,
): "portrait" | "activity" | "photo_3" | "photo_4" | "photo_5" {
  if (index === 0) return "portrait";
  if (index === 1) return "activity";
  if (index === 2) return "photo_3";
  if (index === 3) return "photo_4";
  return "photo_5";
}
