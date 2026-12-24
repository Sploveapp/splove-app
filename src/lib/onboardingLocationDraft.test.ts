import { describe, expect, it } from "vitest";
import { buildConfirmedLocationPatch } from "./onboardingLocationDraft";

describe("buildConfirmedLocationPatch", () => {
  it("n'écrit aucune clé de localisation si la ville n'a pas de coordonnées", () => {
    expect(
      buildConfirmedLocationPatch({
        city: "Lyon",
        latitude: null,
        longitude: null,
        radiusKm: 25,
        source: null,
      }),
    ).toBeNull();
  });

  it("enregistre le centre de ville choisi et le distingue du GPS", () => {
    const patch = buildConfirmedLocationPatch({
      city: "Lyon",
      latitude: 45.764,
      longitude: 4.835,
      radiusKm: 100,
      source: "manual",
    });
    expect(patch).toMatchObject({
      city: "Lyon",
      latitude: 45.764,
      longitude: 4.835,
      discovery_radius_km: 100,
      location_source: "manual",
    });
  });
});
