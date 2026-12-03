import { describe, expect, it } from "vitest";
import {
  buildDiscoverSearchViewer,
  normalizeDiscoveryRadiusKm,
  resolveEffectiveDiscoverSearchLocation,
  viewerHasDiscoverSearchCoords,
} from "../constants/discoverGeo";

describe("resolveEffectiveDiscoverSearchLocation", () => {
  it("Cas A — Destination désactivée → position réelle", () => {
    const effective = resolveEffectiveDiscoverSearchLocation({
      latitude: 48.8566,
      longitude: 2.3522,
      discovery_radius_km: 25,
      travel_location_enabled: false,
    });
    expect(effective).toEqual({
      latitude: 48.8566,
      longitude: 2.3522,
      radius_km: 25,
      source: "current",
    });
  });

  it("Cas B — Destination Lausanne activée + entitlement → centre Lausanne", () => {
    const effective = resolveEffectiveDiscoverSearchLocation(
      {
        latitude: 48.8566,
        longitude: 2.3522,
        discovery_radius_km: 25,
        travel_location_enabled: true,
        travel_latitude: 46.5197,
        travel_longitude: 6.6323,
        travel_radius_km: 50,
      },
      { destinationEntitled: true },
    );
    expect(effective).toEqual({
      latitude: 46.5197,
      longitude: 6.6323,
      radius_km: 50,
      source: "destination",
    });
  });

  it("Cas C — Destination Lausanne ON sans entitlement → position réelle", () => {
    const effective = resolveEffectiveDiscoverSearchLocation(
      {
        latitude: 48.8566,
        longitude: 2.3522,
        discovery_radius_km: 25,
        travel_location_enabled: true,
        travel_latitude: 46.5197,
        travel_longitude: 6.6323,
        travel_radius_km: 50,
      },
      { destinationEntitled: false },
    );
    expect(effective?.source).toBe("current");
    expect(effective?.latitude).toBe(48.8566);
  });

  it("Cas D — Destination désactivée avec travel_* conservés → position réelle", () => {
    const effective = resolveEffectiveDiscoverSearchLocation({
      latitude: 48.8566,
      longitude: 2.3522,
      discovery_radius_km: 25,
      travel_location_enabled: false,
      travel_latitude: 46.5197,
      travel_longitude: 6.6323,
      travel_radius_km: 50,
    });
    expect(effective?.source).toBe("current");
    expect(effective?.latitude).toBe(48.8566);
  });

  it("buildDiscoverSearchViewer n'écrase pas les champs non-géo du profil", () => {
    const viewer = buildDiscoverSearchViewer(
      {
        id: "u1",
        city: "Paris",
        latitude: 48.8566,
        longitude: 2.3522,
        discovery_radius_km: 25,
        travel_location_enabled: true,
        travel_latitude: 46.5197,
        travel_longitude: 6.6323,
        travel_radius_km: 50,
      },
      { destinationEntitled: true },
    );
    expect(viewer?.city).toBe("Paris");
    expect(viewer?.latitude).toBe(46.5197);
    expect(viewer?.discovery_radius_km).toBe(50);
  });

  it("viewerHasDiscoverSearchCoords — travel valide sans GPS réel + entitlement", () => {
    expect(
      viewerHasDiscoverSearchCoords(
        {
          latitude: null,
          longitude: null,
          discovery_radius_km: null,
          travel_location_enabled: true,
          travel_latitude: 46.5197,
          travel_longitude: 6.6323,
          travel_radius_km: 25,
        },
        { destinationEntitled: true },
      ),
    ).toBe(true);
  });

  it("un rayon Destination stocké en chaîne « 100 » reste 100, sans repli à 25", () => {
    expect(normalizeDiscoveryRadiusKm("100")).toBe(100);
    expect(normalizeDiscoveryRadiusKm(100)).toBe(100);
    const effective = resolveEffectiveDiscoverSearchLocation(
      {
        latitude: 48.85,
        longitude: 2.35,
        discovery_radius_km: 25,
        travel_location_enabled: true,
        travel_latitude: 45.764,
        travel_longitude: 4.835,
        travel_radius_km: "100" as unknown as number,
      },
      { destinationEntitled: true },
    );
    expect(effective).toEqual({
      latitude: 45.764,
      longitude: 4.835,
      radius_km: 100,
      source: "destination",
    });
  });

  it("viewerHasDiscoverSearchCoords — travel sans entitlement et sans GPS → false", () => {
    expect(
      viewerHasDiscoverSearchCoords(
        {
          latitude: null,
          longitude: null,
          discovery_radius_km: null,
          travel_location_enabled: true,
          travel_latitude: 46.5197,
          travel_longitude: 6.6323,
          travel_radius_km: 25,
        },
        { destinationEntitled: false },
      ),
    ).toBe(false);
  });
});
