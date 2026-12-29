import { describe, expect, it } from "vitest";
import { hasDiscoverCandidateGps } from "../constants/discoverGeo";
import {
  getDiscoverCandidateIntegrityExclusionReasons,
  getDiscoverFeedIntegrityExclusionReasons,
} from "./onboardingDiscoverReadiness";

const candidate = {
  id: "profile-test",
  first_name: "Test",
  birth_date: "1990-01-01",
  gender: "female",
  looking_for: "men",
  city: "Marseille",
  portrait_url: "portrait.jpg",
  fullbody_url: "fullbody.jpg",
  onboarding_sports_count: 2,
  onboarding_sports_with_level_count: 2,
  profile_completed: true,
  onboarding_completed: true,
  onboarding_done: true,
  gps_ready: true,
  distance_approx_km: 15,
};

describe("Move private GPS integration", () => {
  it("accepts a complete private candidate", () => {
    expect(hasDiscoverCandidateGps(candidate)).toBe(true);
    expect(getDiscoverCandidateIntegrityExclusionReasons(candidate))
      .toEqual([]);
  });

  it("preserves strict personal GPS checks", () => {
    expect(getDiscoverFeedIntegrityExclusionReasons(candidate))
      .toContain("missing_latitude");
  });

  it("rejects a private candidate without photos", () => {
    expect(getDiscoverCandidateIntegrityExclusionReasons({
      ...candidate, portrait_url: null,
    })).toContain("missing_portrait_or_main_photo");
  });

  it("rejects a candidate without valid sports levels", () => {
    expect(getDiscoverCandidateIntegrityExclusionReasons({
      ...candidate, onboarding_sports_with_level_count: 0,
    })).toContain("missing_profile_sports_with_level");
  });

  it("rejects an incomplete candidate", () => {
    expect(getDiscoverCandidateIntegrityExclusionReasons({
      ...candidate, profile_completed: false,
    })).toContain("missing_profile_completed");
  });

  it("rejects mixed private and precise GPS", () => {
    expect(hasDiscoverCandidateGps({
      ...candidate, latitude: 43.3, longitude: 5.4,
    })).toBe(false);
  });

  it("preserves the legacy GPS contract", () => {
    expect(hasDiscoverCandidateGps({
      latitude: 43.3, longitude: 5.4,
    })).toBe(true);
  });
});
