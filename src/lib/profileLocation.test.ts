import { describe, expect, it } from "vitest";
import { resolveProfileLocationSave } from "./profileLocation";

describe("resolveProfileLocationSave", () => {
  it("conserve les coordonnées déjà enregistrées tant qu'une nouvelle ville n'est pas confirmée", () => {
    const decision = resolveProfileLocationSave({
      typedCity: "Lyon",
      savedCity: "Lyon",
      savedLatitude: "45.764",
      savedLongitude: "4.835",
      radiusKm: "100",
      confirmed: null,
    });
    expect(decision).toEqual({ ok: true, patch: { discovery_radius_km: 100 } });
  });

  it("refuse un texte de ville libre qui remplacerait une position GPS", () => {
    const decision = resolveProfileLocationSave({
      typedCity: "Paris",
      savedCity: "Lyon",
      savedLatitude: 45.764,
      savedLongitude: 4.835,
      radiusKm: 25,
      confirmed: null,
    });
    expect(decision).toEqual({ ok: false, reason: "city_not_confirmed" });
  });

  it("accepte une ville confirmée dans la liste et la marque comme manuelle", () => {
    const decision = resolveProfileLocationSave({
      typedCity: "Paris",
      savedCity: "Lyon",
      savedLatitude: 45.764,
      savedLongitude: 4.835,
      radiusKm: 50,
      confirmed: { city: "Paris", latitude: 48.8566, longitude: 2.3522 },
    });
    expect(decision).toEqual({
      ok: true,
      patch: {
        discovery_radius_km: 50,
        coordinates: {
          city: "Paris",
          latitude: 48.8566,
          longitude: 2.3522,
          source: "manual",
        },
      },
    });
  });
});
