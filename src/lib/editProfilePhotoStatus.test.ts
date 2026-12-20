import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mandatoryPhotoSlotsNeedingModeration } from "./editProfilePhotoModeration";
import {
  countEditProfileGalleryPhotos,
  isEditProfilePhotoAwaitingReview,
  omitUnpublishedMandatoryPhotoFields,
  pickLatestSlotStoragePath,
  resolveSubmittedSlotRef,
} from "./editProfilePhotoStatus";

const USER = "1fad553c-10d5-4c52-9dcb-53fa10bb88a4";
const PENDING_ACTIVITY = `${USER}/activity_1797784990841_f014aae015e8.jpg`;
const OLD_ACTIVITY = `${USER}/activity_1797782065579_d0ffc275e327.jpg`;

describe("resolveSubmittedSlotRef", () => {
  it("réaffiche la photo pending même si l'URL publiée est vide", () => {
    expect(
      resolveSubmittedSlotRef({
        status: "pending_review",
        publishedRef: "",
        latestStorageRef: PENDING_ACTIVITY,
      }),
    ).toBe(PENDING_ACTIVITY);
  });

  it("garde la photo approuvée publiée", () => {
    expect(
      resolveSubmittedSlotRef({
        status: "approved",
        publishedRef: "published-portrait",
        latestStorageRef: "newer-orphan",
      }),
    ).toBe("published-portrait");
  });
});

describe("pickLatestSlotStoragePath", () => {
  it("prend le dernier fichier activity du titulaire", () => {
    expect(
      pickLatestSlotStoragePath(USER, 2, [PENDING_ACTIVITY, OLD_ACTIVITY, `${USER}/portrait_1.jpg`]),
    ).toBe(PENDING_ACTIVITY);
  });
});

describe("countEditProfileGalleryPhotos", () => {
  it("distingue photos transmises et photos approuvées", () => {
    expect(
      countEditProfileGalleryPhotos({
        gallery: ["portrait", PENDING_ACTIVITY, "", "", ""],
        slot1Status: "approved",
        slot2Status: "pending_review",
      }),
    ).toEqual({ submittedCount: 2, approvedCount: 1 });
  });
});

describe("pending save does not remoderate", () => {
  it("un enregistrement sans changement de photo pending ne relance rien", () => {
    const gallery = ["portrait", PENDING_ACTIVITY, "", "", ""];
    expect(mandatoryPhotoSlotsNeedingModeration(gallery, gallery)).toEqual([]);
  });
});

describe("omitUnpublishedMandatoryPhotoFields", () => {
  it("empêche le client de publier une photo pending", () => {
    const cleaned = omitUnpublishedMandatoryPhotoFields({
      sport_phrase: "bio",
      portrait_url: "portrait",
      fullbody_url: PENDING_ACTIVITY,
      photo2_status: "approved",
    });
    expect(cleaned.portrait_url).toBeUndefined();
    expect(cleaned.fullbody_url).toBeUndefined();
    expect(cleaned.photo2_status).toBeUndefined();
    expect(cleaned.sport_phrase).toBe("bio");
  });
});

describe("EditProfile pending UX wiring", () => {
  it("affiche le statut et n'appelle pas moderate-photo à l'affichage", () => {
    const page = readFileSync(resolve("src/pages/EditProfile.tsx"), "utf8");
    const gallery = readFileSync(resolve("src/components/profile/EditProfilePhotoGallery.tsx"), "utf8");
    expect(page).toContain("hydrateEditProfilePhotoStatus");
    expect(page).toContain("edit_profile_moderation_pending_banner");
    expect(page).not.toContain("onboarding_moderation_pending_banner");
    expect(gallery).toContain("edit_profile_photo_pending_unpublished");
    expect(gallery).toContain("edit_profile_photos_count");
    expect(gallery).not.toContain("invokeModeratePhoto");
    expect(isEditProfilePhotoAwaitingReview("pending_review")).toBe(true);
  });
});
