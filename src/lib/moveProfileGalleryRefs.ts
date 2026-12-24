import { isSealedOptionalPhotoRef, type OptionalPhotoSlot } from "./optionalPhotoModeration";
import type { ProfilePhotoUrlFields } from "./profilePhotoDisplayUrl";
import { pickPortraitFirstProfilePhotoStoredRef } from "./profilePhotoDisplayUrl";
import { resolvePortraitStoredRefFromRow } from "./onboardingProfilePhotos";
import { supabase } from "./supabase";
import { isKnownBrokenProfilePhotoUrl } from "./profilePhotoStorageHealth";
import { registerMoveProfilePhotoRowForDiag } from "./iosPhotoDiag";

/** Galerie Move ordonnée — slots 1 à 5 (sans doublons main/avatar). */
export const MOVE_GALLERY_PHOTO_FIELDS = [
  "portrait_url",
  "fullbody_url",
  "photo_3_url",
  "photo_4_url",
  "photo_5_url",
] as const;

export const MAX_MOVE_GALLERY_PHOTOS = 5;

function trimUsableMovePhotoRef(value: unknown): string | null {
  const t = typeof value === "string" ? value.trim() : "";
  if (!t || isKnownBrokenProfilePhotoUrl(t)) return null;
  return t;
}

/** Toutes les photos distinctes pour la galerie Move (2 à 5 selon profil). */
export function buildMoveGalleryPhotoRefs(
  profile: ProfilePhotoUrlFields | null | undefined,
): { refs: string[]; fieldByRef: Record<string, string> } {
  registerMoveProfilePhotoRowForDiag(profile as Parameters<typeof registerMoveProfilePhotoRowForDiag>[0]);
  const refs: string[] = [];
  const fieldByRef: Record<string, string> = {};
  const seen = new Set<string>();
  for (const key of MOVE_GALLERY_PHOTO_FIELDS) {
    const t = trimUsableMovePhotoRef(profile?.[key]);
    if (!t || seen.has(t)) continue;
    if (key.startsWith("photo_") && !isSealedOptionalPhotoRef(t, Number(key[6]) as OptionalPhotoSlot)) continue;
    seen.add(t);
    refs.push(t);
    fieldByRef[t] = key;
    if (refs.length >= MAX_MOVE_GALLERY_PHOTOS) break;
  }
  if (refs.length === 0 && profile && typeof profile === "object") {
    const legacy = trimUsableMovePhotoRef(
      resolvePortraitStoredRefFromRow(profile as Record<string, unknown>, supabase),
    );
    if (legacy && !seen.has(legacy)) {
      refs.push(legacy);
      fieldByRef[legacy] = "portrait_path";
    }
  }
  if (refs.length > 0) return { refs, fieldByRef };
  const fallback = trimUsableMovePhotoRef(pickPortraitFirstProfilePhotoStoredRef(profile));
  if (fallback) {
    return { refs: [fallback], fieldByRef: { [fallback]: "portrait_url" } };
  }
  return { refs: [], fieldByRef: {} };
}
