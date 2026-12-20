import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  combineEditProfileModerationOutcomes,
  galleryStorageRefsSafeToDelete,
  interpretEditProfileModerationResult,
  mandatoryPhotoSlotsNeedingModeration,
  omitChangedMandatoryPhotoPublicationFields,
  storagePathForMandatoryPhoto,
} from "./editProfilePhotoModeration";

const PORTRAIT_A =
  "https://example.supabase.co/storage/v1/object/public/profile-photos/user-1/portrait_a.jpg";
const PORTRAIT_B =
  "https://example.supabase.co/storage/v1/object/public/profile-photos/user-1/portrait_b.jpg";
const ACTIVITY_A =
  "https://example.supabase.co/storage/v1/object/public/profile-photos/user-1/activity_a.jpg";
const ACTIVITY_B =
  "https://example.supabase.co/storage/v1/object/public/profile-photos/user-1/activity_b.jpg";
const EXTRA =
  "https://example.supabase.co/storage/v1/object/public/profile-photos/user-1/photo_3_a.jpg";

describe("mandatoryPhotoSlotsNeedingModeration", () => {
  it("ne relance rien si les photos obligatoires sont inchangées", () => {
    expect(
      mandatoryPhotoSlotsNeedingModeration(
        [PORTRAIT_A, ACTIVITY_A, EXTRA, "", ""],
        [`${PORTRAIT_A}?v=2`, ACTIVITY_A, EXTRA, "", ""],
      ),
    ).toEqual([]);
  });

  it("cible uniquement le slot obligatoire modifié", () => {
    expect(
      mandatoryPhotoSlotsNeedingModeration(
        [PORTRAIT_A, ACTIVITY_A, "", "", ""],
        [PORTRAIT_B, ACTIVITY_A, "", "", ""],
      ),
    ).toEqual([1]);
    expect(
      mandatoryPhotoSlotsNeedingModeration(
        [PORTRAIT_A, ACTIVITY_A, "", "", ""],
        [PORTRAIT_A, ACTIVITY_B, "", "", ""],
      ),
    ).toEqual([2]);
  });

  it("ignore un changement limité aux photos extra", () => {
    expect(
      mandatoryPhotoSlotsNeedingModeration(
        [PORTRAIT_A, ACTIVITY_A, "", "", ""],
        [PORTRAIT_A, ACTIVITY_A, EXTRA, "", ""],
      ),
    ).toEqual([]);
  });
});

describe("omitChangedMandatoryPhotoPublicationFields", () => {
  it("empêche le client de publier une nouvelle photo et d'écrire les statuts", () => {
    const cleaned = omitChangedMandatoryPhotoPublicationFields(
      {
        sport_phrase: "bio",
        portrait_url: PORTRAIT_B,
        main_photo_url: PORTRAIT_B,
        avatar_url: PORTRAIT_B,
        portrait_path: PORTRAIT_B,
        fullbody_url: ACTIVITY_A,
        photo1_status: "approved",
        photo2_status: "approved",
        photo_moderation_overall: "approved",
      },
      [1],
    );
    expect(cleaned.portrait_url).toBeUndefined();
    expect(cleaned.main_photo_url).toBeUndefined();
    expect(cleaned.avatar_url).toBeUndefined();
    expect(cleaned.portrait_path).toBeUndefined();
    expect(cleaned.fullbody_url).toBe(ACTIVITY_A);
    expect(cleaned.photo1_status).toBeUndefined();
    expect(cleaned.photo2_status).toBeUndefined();
    expect(cleaned.photo_moderation_overall).toBeUndefined();
    expect(cleaned.sport_phrase).toBe("bio");
  });
});

describe("interpretEditProfileModerationResult", () => {
  it("n'auto-approuve jamais une erreur API ou un statut absent", () => {
    expect(interpretEditProfileModerationResult({ data: null, error: new Error("network") })).toEqual({
      kind: "api_error",
    });
    expect(
      interpretEditProfileModerationResult({
        data: { status: undefined as never },
        error: null,
      }),
    ).toEqual({ kind: "api_error" });
  });

  it("conserve pending, pending_review et rejected", () => {
    expect(
      interpretEditProfileModerationResult({ data: { status: "pending" as never }, error: null }),
    ).toEqual({ kind: "pending", status: "pending" });
    expect(
      interpretEditProfileModerationResult({ data: { status: "pending_review" }, error: null }),
    ).toEqual({ kind: "pending", status: "pending_review" });
    expect(
      interpretEditProfileModerationResult({
        data: { status: "rejected", ui_reason_code: "safety_rules" },
        error: null,
      }),
    ).toEqual({ kind: "rejected", uiReasonCode: "safety_rules" });
    expect(
      interpretEditProfileModerationResult({ data: { status: "approved" }, error: null }),
    ).toEqual({ kind: "approved" });
  });
});

describe("combineEditProfileModerationOutcomes", () => {
  it("priorise erreur, puis refus, puis revue", () => {
    expect(
      combineEditProfileModerationOutcomes([
        { kind: "approved" },
        { kind: "pending", status: "pending_review" },
      ]),
    ).toEqual({ kind: "pending", status: "pending_review" });
    expect(
      combineEditProfileModerationOutcomes([
        { kind: "rejected", uiReasonCode: null },
        { kind: "api_error" },
      ]),
    ).toEqual({ kind: "api_error" });
  });
});

describe("galleryStorageRefsSafeToDelete", () => {
  it("conserve l'ancienne photo encore visible", () => {
    expect(galleryStorageRefsSafeToDelete([PORTRAIT_A, EXTRA], [PORTRAIT_A, ACTIVITY_A])).toEqual([
      EXTRA,
    ]);
  });
});

describe("storagePathForMandatoryPhoto", () => {
  it("extrait le chemin attendu par moderate-photo", () => {
    expect(storagePathForMandatoryPhoto(PORTRAIT_B)).toBe("user-1/portrait_b.jpg");
  });
});

describe("EditProfile moderation wiring", () => {
  it("appelle invokeModeratePhoto et n'écrit aucun statut approved côté client", () => {
    const source = readFileSync(resolve("src/pages/EditProfile.tsx"), "utf8");
    expect(source).toContain('from "../services/photoModeration.service"');
    expect(source).toContain("invokeModeratePhoto");
    expect(source).toContain("mandatoryPhotoSlotsNeedingModeration");
    expect(source).toContain("omitUnpublishedMandatoryPhotoFields");
    expect(source).toContain("galleryStorageRefsSafeToDelete");
    expect(source).not.toMatch(/photo1_status:\s*["']approved["']/);
    expect(source).not.toMatch(/photo2_status:\s*["']approved["']/);
  });
});
