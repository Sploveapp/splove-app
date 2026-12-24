import { describe, expect, it } from "vitest";
import {
  buildOnboardingGalleryUpsertPayload,
  countPersistedGalleryPhotos,
  createEmptyOnboardingPhotoGallery,
  hasDuplicateGalleryPhotos,
  findRemovedGalleryPhotos,
  onboardingGalleryFullyPersisted,
  orderedPhotoRefsFromProfileRow,
  reorderOnboardingPhotoGallery,
  removeOnboardingPhotoAtIndex,
  setGalleryPhotoAsPrimary,
} from "./onboardingPhotoGallery";

const PORTRAIT =
  "https://cdn.example.co/storage/v1/object/public/profile-photos/u1/portrait.jpg";
const FULLBODY =
  "https://cdn.example.co/storage/v1/object/public/profile-photos/u1/activity.jpg";
const PHOTO3 =
  "https://cdn.example.co/storage/v1/object/public/profile-photos/u1/photo_3.jpg";

describe("onboardingPhotoGallery", () => {
  it("exige au minimum 2 photos persistées", () => {
    expect(onboardingGalleryFullyPersisted(["", ""])).toBe(false);
    expect(onboardingGalleryFullyPersisted([PORTRAIT, ""])).toBe(false);
    expect(onboardingGalleryFullyPersisted([PORTRAIT, FULLBODY])).toBe(true);
    expect(onboardingGalleryFullyPersisted([PORTRAIT, FULLBODY, PHOTO3])).toBe(true);
  });

  it("détecte les doublons", () => {
    expect(hasDuplicateGalleryPhotos([PORTRAIT, PORTRAIT])).toBe(true);
    expect(hasDuplicateGalleryPhotos([PORTRAIT, FULLBODY])).toBe(false);
  });

  it("réordonne sans perdre les refs", () => {
    const gallery = [PORTRAIT, FULLBODY, PHOTO3, "", ""];
    expect(reorderOnboardingPhotoGallery(gallery, 2, 0)).toEqual([
      PHOTO3,
      PORTRAIT,
      FULLBODY,
      "",
      "",
    ]);
  });

  it("supprime une photo à l'index", () => {
    const gallery = [PORTRAIT, FULLBODY, PHOTO3, "", ""];
    expect(removeOnboardingPhotoAtIndex(gallery, 1)).toEqual([PORTRAIT, "", PHOTO3, "", ""]);
  });

  it("mappe la galerie vers le payload upsert", () => {
    const payload = buildOnboardingGalleryUpsertPayload("user-1", [
      PORTRAIT,
      FULLBODY,
      PHOTO3,
      "",
      "",
    ]);
    expect(payload?.portrait_url).toContain("portrait.jpg");
    expect(payload?.fullbody_url).toContain("activity.jpg");
    expect(payload?.photo_3_url).toContain("photo_3.jpg");
    expect(payload?.main_photo_url).toContain("portrait.jpg");
    expect(payload?.avatar_url).toContain("portrait.jpg");
  });

  it("1re photo seule : n'inclut pas photo_3_url null (évite erreur schéma partiel)", () => {
    const payload = buildOnboardingGalleryUpsertPayload("user-1", [PORTRAIT, "", "", "", ""]);
    expect(payload?.portrait_url).toContain("portrait.jpg");
    expect(payload).not.toHaveProperty("photo_3_url");
    expect(payload).not.toHaveProperty("photo_4_url");
    expect(payload).not.toHaveProperty("photo_5_url");
  });

  it("suppression extra : syncExtraGalleryColumns met null", () => {
    const payload = buildOnboardingGalleryUpsertPayload(
      "user-1",
      [PORTRAIT, FULLBODY, "", "", ""],
      undefined,
      { syncExtraGalleryColumns: true },
    );
    expect(payload?.photo_3_url).toBeNull();
  });

  it("hydrate depuis une row profil legacy (portrait + fullbody)", () => {
    const refs = orderedPhotoRefsFromProfileRow({
      portrait_url: PORTRAIT,
      fullbody_url: FULLBODY,
    });
    expect(countPersistedGalleryPhotos(refs)).toBe(2);
    expect(refs[0]).toBe(PORTRAIT);
    expect(refs[1]).toBe(FULLBODY);
  });

  it("hydrate un profil ancien avec une seule photo", () => {
    const refs = orderedPhotoRefsFromProfileRow({ portrait_url: PORTRAIT });
    expect(countPersistedGalleryPhotos(refs)).toBe(1);
    expect(onboardingGalleryFullyPersisted(refs)).toBe(false);
  });

  it("crée une galerie vide de 5 slots", () => {
    expect(createEmptyOnboardingPhotoGallery()).toEqual(["", "", "", "", ""]);
  });

  it("détecte les photos retirées entre baseline et draft", () => {
    const removed = findRemovedGalleryPhotos(
      [PORTRAIT, FULLBODY, PHOTO3],
      [PORTRAIT, FULLBODY, ""],
    );
    expect(removed).toEqual([PHOTO3]);
  });
  it("conserve une photo lorsque son URL change de format", () => {
    const path = "user-test/photo.jpg";
    const publicUrl =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/user-test/photo.jpg";

    expect(
      findRemovedGalleryPhotos([publicUrl], [path])
    ).toEqual([]);

    expect(
      findRemovedGalleryPhotos([path], [publicUrl])
    ).toEqual([]);
  });
  it("définit une photo comme principale", () => {
    expect(setGalleryPhotoAsPrimary([PORTRAIT, FULLBODY, PHOTO3, "", ""], 2)).toEqual([
      PHOTO3,
      PORTRAIT,
      FULLBODY,
      "",
      "",
    ]);
  });
});
