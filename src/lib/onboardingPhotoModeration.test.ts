import { describe, expect, it } from "vitest";
import {
  bothPrimaryPhotosApproved,
  decideOnboardingModeration,
  omitClientPhotoModerationFields,
  onboardingSubmitIncompleteFlags,
  profilePhotosAwaitingModeration,
} from "./onboardingPhotoModeration";

describe("bothPrimaryPhotosApproved", () => {
  it("refuse deux statuts nuls ou absents", () => {
    expect(bothPrimaryPhotosApproved({ photo1_status: null, photo2_status: null })).toBe(false);
    expect(bothPrimaryPhotosApproved({})).toBe(false);
    expect(bothPrimaryPhotosApproved(null)).toBe(false);
  });

  it("refuse pending, pending_review et rejected", () => {
    expect(bothPrimaryPhotosApproved({ photo1_status: "pending", photo2_status: "pending" })).toBe(
      false,
    );
    expect(
      bothPrimaryPhotosApproved({ photo1_status: "approved", photo2_status: "pending_review" }),
    ).toBe(false);
    expect(bothPrimaryPhotosApproved({ photo1_status: "rejected", photo2_status: "approved" })).toBe(
      false,
    );
  });

  it("n'accepte que deux slots approved", () => {
    expect(bothPrimaryPhotosApproved({ photo1_status: "approved", photo2_status: "approved" })).toBe(
      true,
    );
  });
});

describe("decideOnboardingModeration", () => {
  it("classe rejected, pending et approved", () => {
    expect(decideOnboardingModeration("rejected", "approved")).toBe("rejected");
    expect(decideOnboardingModeration("approved", "pending_review")).toBe("pending");
    expect(decideOnboardingModeration("pending", "pending")).toBe("pending");
    expect(decideOnboardingModeration(null, "approved")).toBe("pending");
    expect(decideOnboardingModeration("approved", "approved")).toBe("approved");
  });
});

describe("omitClientPhotoModerationFields", () => {
  it("retire toute écriture client des statuts photo", () => {
    const cleaned = omitClientPhotoModerationFields({
      id: "u1",
      first_name: "Ada",
      photo1_status: "approved",
      photo2_status: "approved",
      photo_moderation_overall: "approved",
      profile_completed: false,
    });
    expect(cleaned.photo1_status).toBeUndefined();
    expect(cleaned.photo2_status).toBeUndefined();
    expect(cleaned.photo_moderation_overall).toBeUndefined();
    expect(cleaned.first_name).toBe("Ada");
    expect(cleaned.profile_completed).toBe(false);
  });
});

describe("onboardingSubmitIncompleteFlags", () => {
  it("laisse les trois flags à false", () => {
    expect(onboardingSubmitIncompleteFlags()).toEqual({
      profile_completed: false,
      onboarding_completed: false,
      onboarding_done: false,
    });
  });
});

describe("profilePhotosAwaitingModeration", () => {
  it("ne lance pas de suivi pour deux photos de brouillon non soumises", () => {
    const refs = {
      portrait_url: "portrait.jpg",
      fullbody_url: "sport.jpg",
    };
    expect(profilePhotosAwaitingModeration(refs)).toBe(false);
    expect(profilePhotosAwaitingModeration({
      ...refs, photo1_status: "pending", photo2_status: "pending",
    })).toBe(false);
    expect(profilePhotosAwaitingModeration({
      ...refs, photo1_status: "rejected", photo2_status: "pending_review",
    })).toBe(false);
    expect(bothPrimaryPhotosApproved({
      photo1_status: "pending", photo2_status: "pending",
    })).toBe(false);
  });

  it("détecte une inscription en attente sans exiger de recommencer", () => {
    expect(
      profilePhotosAwaitingModeration({
        portrait_url: "https://cdn.example.co/p.jpg",
        fullbody_url: "https://cdn.example.co/b.jpg",
        photo1_status: "pending_review",
        photo2_status: "approved",
      }),
    ).toBe(true);
    expect(
      profilePhotosAwaitingModeration({
        portrait_url: "https://cdn.example.co/p.jpg",
        fullbody_url: "https://cdn.example.co/b.jpg",
        photo1_status: "approved",
        photo2_status: "approved",
      }),
    ).toBe(false);
  });
});
