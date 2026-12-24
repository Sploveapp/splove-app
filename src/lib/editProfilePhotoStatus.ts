import { isSealedOptionalPhotoRef, type OptionalPhotoSlot } from "./optionalPhotoModeration";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createEmptyOnboardingPhotoGallery } from "./onboardingPhotoGallery";
import { omitChangedMandatoryPhotoPublicationFields } from "./editProfilePhotoModeration";
import { profilePhotoObjectPathFromStoredValue, PROFILE_PHOTOS_BUCKET } from "./profilePhotoSignedUrl";
import { buildProfilePhotoPublicUrl } from "./profilePhotoUpload";

export type EditProfileMandatoryStatus = "approved" | "pending_review" | "rejected" | "pending";

export type EditProfileSlotModeration = {
  status: EditProfileMandatoryStatus | null;
  publishedRef: string;
  submittedRef: string;
  rejectionCode: string | null;
};

export type OptionalPhotoStatusBySlot = Partial<Record<OptionalPhotoSlot, { ref: string; status: EditProfileMandatoryStatus }>>;

export type EditProfilePhotoStatusSnapshot = {
  optionalStatusBySlot: OptionalPhotoStatusBySlot;
  slot1: EditProfileSlotModeration;
  slot2: EditProfileSlotModeration;
  gallery: string[];
  submittedCount: number;
  approvedCount: number;
};

const PENDING_CACHE_PREFIX = "splove_edit_profile_submitted_photos:";

function trimRef(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeEditProfileMandatoryStatus(
  value: unknown,
): EditProfileMandatoryStatus | null {
  const status = trimRef(value).toLowerCase();
  if (status === "approved" || status === "pending_review" || status === "rejected" || status === "pending") {
    return status;
  }
  return null;
}

export function isEditProfilePhotoAwaitingReview(
  status: EditProfileMandatoryStatus | null | undefined,
): boolean {
  return status === "pending_review" || status === "pending";
}

export function slotStoragePrefix(slot: 1 | 2): "portrait_" | "activity_" {
  return slot === 1 ? "portrait_" : "activity_";
}

export function pickLatestSlotStoragePath(
  userId: string,
  slot: 1 | 2,
  objectNames: readonly string[],
): string | null {
  const prefix = `${userId}/${slotStoragePrefix(slot)}`;
  const matches = objectNames
    .map((name) => name.trim())
    .filter((name) => name.startsWith(prefix) || name.startsWith(slotStoragePrefix(slot)));
  return matches[0] ?? null;
}

export function storedRefForObjectPath(
  supabase: SupabaseClient,
  objectPath: string,
): string {
  return buildProfilePhotoPublicUrl(supabase, objectPath);
}

export function readSubmittedPhotoCache(userId: string): { slot1?: string; slot2?: string } {
  try {
    const raw = localStorage.getItem(`${PENDING_CACHE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { slot1?: unknown; slot2?: unknown };
    return {
      slot1: trimRef(parsed.slot1) || undefined,
      slot2: trimRef(parsed.slot2) || undefined,
    };
  } catch {
    return {};
  }
}

export function writeSubmittedPhotoCache(
  userId: string,
  refs: { slot1?: string | null; slot2?: string | null },
): void {
  try {
    localStorage.setItem(
      `${PENDING_CACHE_PREFIX}${userId}`,
      JSON.stringify({
        slot1: trimRef(refs.slot1) || null,
        slot2: trimRef(refs.slot2) || null,
      }),
    );
  } catch {
    /* ignore quota / private mode */
  }
}

export function resolveSubmittedSlotRef(input: {
  status: EditProfileMandatoryStatus | null;
  publishedRef: string;
  cachedRef?: string | null;
  latestStorageRef?: string | null;
}): string {
  const published = trimRef(input.publishedRef);
  if (input.status === "approved") return published;
  if (isEditProfilePhotoAwaitingReview(input.status) || input.status === "rejected") {
    return trimRef(input.cachedRef) || trimRef(input.latestStorageRef) || published;
  }
  return published;
}

export function countEditProfileGalleryPhotos(input: {
  gallery: readonly string[];
  slot1Status: EditProfileMandatoryStatus | null;
  slot2Status: EditProfileMandatoryStatus | null;
}): { submittedCount: number; approvedCount: number } {
  const gallery = [...input.gallery];
  while (gallery.length < 5) gallery.push("");
  let submittedCount = 0;
  let approvedCount = 0;
  const seen = new Set<string>();

  for (let i = 0; i < gallery.length; i += 1) {
    const ref = trimRef(gallery[i]);
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    submittedCount += 1;
    if (i === 0) {
      if (input.slot1Status === "approved") approvedCount += 1;
    } else if (i === 1) {
      if (input.slot2Status === "approved") approvedCount += 1;
    } else if (isSealedOptionalPhotoRef(ref, (i + 1) as OptionalPhotoSlot)) {
      approvedCount += 1;
    }
  }

  return { submittedCount, approvedCount };
}

export function omitUnpublishedMandatoryPhotoFields(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return omitChangedMandatoryPhotoPublicationFields(payload, [1, 2]);
}

export async function listOwnProfilePhotoObjectNames(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[]> {
  const { data, error } = await supabase.storage.from(PROFILE_PHOTOS_BUCKET).list(userId, {
    limit: 100,
    sortBy: { column: "created_at", order: "desc" },
  });
  if (error || !data) return [];
  return data
    .map((entry) => trimRef(entry.name))
    .filter(Boolean)
    .map((name) => (name.includes("/") ? name : `${userId}/${name}`));
}

export async function fetchEditProfilePhotoModerationRow(
  supabase: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "portrait_url, fullbody_url, photo_3_url, photo_4_url, photo_5_url, photo1_status, photo2_status, portrait_rejection_code, body_rejection_code",
    )
    .eq("id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return data as Record<string, unknown>;
}

export async function hydrateEditProfilePhotoStatus(
  supabase: SupabaseClient,
  userId: string,
  publishedGallery: readonly string[],
): Promise<EditProfilePhotoStatusSnapshot> {
  const row = await fetchEditProfilePhotoModerationRow(supabase, userId);
  const published = [...publishedGallery];
  while (published.length < 5) published.push("");

  const slot1Status = normalizeEditProfileMandatoryStatus(row?.photo1_status);
  const slot2Status = normalizeEditProfileMandatoryStatus(row?.photo2_status);
  const cache = readSubmittedPhotoCache(userId);
  const objectNames = await listOwnProfilePhotoObjectNames(supabase, userId);

  const latest1 = pickLatestSlotStoragePath(userId, 1, objectNames);
  const latest2 = pickLatestSlotStoragePath(userId, 2, objectNames);
  const latest1Ref = latest1 ? storedRefForObjectPath(supabase, latest1) : null;
  const latest2Ref = latest2 ? storedRefForObjectPath(supabase, latest2) : null;

  const published1 = trimRef(row?.portrait_url) || trimRef(published[0]);
  const published2 = trimRef(row?.fullbody_url) || trimRef(published[1]);

  const cached1Path = objectPathFromGalleryRef(cache.slot1);
  const cached2Path = objectPathFromGalleryRef(cache.slot2);
  const cached1 =
    cached1Path && objectNames.includes(cached1Path) ? storedRefForObjectPath(supabase, cached1Path) : null;
  const cached2 =
    cached2Path && objectNames.includes(cached2Path) ? storedRefForObjectPath(supabase, cached2Path) : null;

  const submitted1 = resolveSubmittedSlotRef({
    status: slot1Status,
    publishedRef: published1,
    cachedRef: cached1,
    latestStorageRef: latest1Ref,
  });
  const submitted2 = resolveSubmittedSlotRef({
    status: slot2Status,
    publishedRef: published2,
    cachedRef: cached2,
    latestStorageRef: latest2Ref,
  });

  const gallery = createEmptyOnboardingPhotoGallery();
  gallery[0] = submitted1;
  gallery[1] = submitted2;
  gallery[2] = row ? trimRef(row.photo_3_url) : trimRef(published[2]);
  gallery[3] = row ? trimRef(row.photo_4_url) : trimRef(published[3]);
  gallery[4] = row ? trimRef(row.photo_5_url) : trimRef(published[4]);

  const optionalStatusBySlot: OptionalPhotoStatusBySlot = {};
  const { data: optionalSubmissions } = await supabase.rpc("get_own_optional_photo_submissions");
  for (const submission of Array.isArray(optionalSubmissions) ? optionalSubmissions : []) {
    const slot = submission.photo_slot;
    if (slot !== 3 && slot !== 4 && slot !== 5) continue;
    if ((submission.status === "pending_review" || submission.status === "rejected") && typeof submission.storage_path === "string") {
      const ref = storedRefForObjectPath(supabase, submission.storage_path);
      gallery[slot - 1] = ref;
      optionalStatusBySlot[slot as OptionalPhotoSlot] = { ref, status: submission.status };
    }
  }

  writeSubmittedPhotoCache(userId, { slot1: submitted1, slot2: submitted2 });

  const counts = countEditProfileGalleryPhotos({
    gallery,
    slot1Status,
    slot2Status,
  });

  return {
    optionalStatusBySlot,
    slot1: {
      status: slot1Status,
      publishedRef: published1,
      submittedRef: submitted1,
      rejectionCode: trimRef(row?.portrait_rejection_code) || null,
    },
    slot2: {
      status: slot2Status,
      publishedRef: published2,
      submittedRef: submitted2,
      rejectionCode: trimRef(row?.body_rejection_code) || null,
    },
    gallery,
    submittedCount: counts.submittedCount,
    approvedCount: counts.approvedCount,
  };
}

export function objectPathFromGalleryRef(storedRef: string | null | undefined): string | null {
  return profilePhotoObjectPathFromStoredValue(trimRef(storedRef));
}
