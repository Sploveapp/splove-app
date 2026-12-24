import { describe, expect, it } from "vitest";
import {
  buildDiscoverSearchViewer,
  resolveEffectiveDiscoverSearchLocation,
} from "../constants/discoverGeo";
import {
  selectDiscoverFeedLimitThenRadius,
  selectDiscoverFeedWithinViewerRadius,
} from "./discoverFeedGeo";

/** GPS réel Marseille — jamais écrasé par Destination. */
const MARSEILLE = { latitude: 43.2965, longitude: 5.3698 };
const LYON = { latitude: 45.764, longitude: 4.8357 };
const PARIS = { latitude: 48.8566, longitude: 2.3522 };

const viewerMarseille = {
  city: "Marseille",
  ...MARSEILLE,
  discovery_radius_km: 50 as const,
  travel_location_enabled: false,
  travel_latitude: null as number | null,
  travel_longitude: null as number | null,
  travel_radius_km: null as number | null,
  travel_city: null as string | null,
};

const viewerMarseilleDestLyon = {
  ...viewerMarseille,
  travel_location_enabled: true,
  travel_latitude: LYON.latitude,
  travel_longitude: LYON.longitude,
  travel_radius_km: 50 as const,
  travel_city: "Lyon",
};

function candidate(
  id: string,
  coords: { latitude: number; longitude: number },
  lastActive: string,
  extra?: { travel_latitude?: number; travel_longitude?: number },
) {
  return {
    id,
    ...coords,
    last_active_at: lastActive,
    updated_at: lastActive,
    ...extra,
  };
}

describe("resolveEffectiveDiscoverSearchLocation — entitlement Destination", () => {
  it("Cas A — Destination OFF → centre Marseille (GPS réel)", () => {
    const effective = resolveEffectiveDiscoverSearchLocation(viewerMarseille, {
      destinationEntitled: true,
    });
    expect(effective).toEqual({
      latitude: MARSEILLE.latitude,
      longitude: MARSEILLE.longitude,
      radius_km: 50,
      source: "current",
    });
  });

  it("Cas B — Destination Lyon ON + entitlement → centre Lyon", () => {
    const effective = resolveEffectiveDiscoverSearchLocation(viewerMarseilleDestLyon, {
      destinationEntitled: true,
    });
    expect(effective).toEqual({
      latitude: LYON.latitude,
      longitude: LYON.longitude,
      radius_km: 50,
      source: "destination",
    });
  });

  it("Cas C — Destination Lyon ON sans entitlement → centre Marseille", () => {
    const effective = resolveEffectiveDiscoverSearchLocation(viewerMarseilleDestLyon, {
      destinationEntitled: false,
    });
    expect(effective?.source).toBe("current");
    expect(effective?.latitude).toBe(MARSEILLE.latitude);
    expect(effective?.longitude).toBe(MARSEILLE.longitude);
  });

  it("Cas D — Destination Lyon ON → city du viewer reste Marseille", () => {
    const viewer = buildDiscoverSearchViewer(viewerMarseilleDestLyon, {
      destinationEntitled: true,
    });
    expect(viewer?.city).toBe("Marseille");
    expect(viewerMarseilleDestLyon.city).toBe("Marseille");
    expect(viewerMarseilleDestLyon.latitude).toBe(MARSEILLE.latitude);
    expect(viewerMarseilleDestLyon.longitude).toBe(MARSEILLE.longitude);
  });

  it("sans opts.destinationEntitled, travel_* est ignoré (sécurité)", () => {
    const effective = resolveEffectiveDiscoverSearchLocation(viewerMarseilleDestLyon);
    expect(effective?.source).toBe("current");
    expect(effective?.latitude).toBe(MARSEILLE.latitude);
  });
});

describe("selectDiscoverFeedWithinViewerRadius — filtre géo avant LIMIT", () => {
  const nearMarseille = candidate("m-near", { latitude: 43.3, longitude: 5.38 }, "2026-09-01T10:00:00Z");
  const nearLyon = candidate("l-near", { latitude: 45.76, longitude: 4.84 }, "2026-09-01T09:00:00Z");
  const parisRecent = (i: number) =>
    candidate(`p-${i}`, PARIS, `2026-09-10T${String(10 + (i % 10)).padStart(2, "0")}:00:00Z`);

  it("Cas A — Destination OFF → profils autour de Marseille, pas Lyon", () => {
    const ids = selectDiscoverFeedWithinViewerRadius(
      viewerMarseille,
      [nearLyon, nearMarseille, parisRecent(0)],
      { destinationEntitled: false, limit: 12 },
    ).map((p) => p.id);
    expect(ids).toContain("m-near");
    expect(ids).not.toContain("l-near");
    expect(ids).not.toContain("p-0");
  });

  it("Cas B — Destination Lyon + entitlement → profils autour de Lyon, pas Marseille", () => {
    const ids = selectDiscoverFeedWithinViewerRadius(
      viewerMarseilleDestLyon,
      [nearLyon, nearMarseille, parisRecent(0)],
      { destinationEntitled: true, limit: 12 },
    ).map((p) => p.id);
    expect(ids).toContain("l-near");
    expect(ids).not.toContain("m-near");
    expect(ids).not.toContain("p-0");
  });

  it("Cas C — Destination Lyon sans entitlement → autour de Marseille", () => {
    const ids = selectDiscoverFeedWithinViewerRadius(
      viewerMarseilleDestLyon,
      [nearLyon, nearMarseille, parisRecent(0)],
      { destinationEntitled: false, limit: 12 },
    ).map((p) => p.id);
    expect(ids).toContain("m-near");
    expect(ids).not.toContain("l-near");
  });

  it("Cas E — >12 profils hors Lyon + 1 à Lyon → le Lyonnais est retourné", () => {
    const farRecent = Array.from({ length: 15 }, (_, i) => parisRecent(i));
    const pool = [...farRecent, nearLyon];
    const oldBug = selectDiscoverFeedLimitThenRadius(viewerMarseilleDestLyon, pool, {
      destinationEntitled: true,
      limit: 12,
    });
    expect(oldBug.map((p) => p.id)).not.toContain("l-near");

    const fixed = selectDiscoverFeedWithinViewerRadius(viewerMarseilleDestLyon, pool, {
      destinationEntitled: true,
      limit: 12,
    });
    expect(fixed.map((p) => p.id)).toContain("l-near");
    expect(fixed.length).toBeLessThanOrEqual(12);
    expect(fixed.every((p) => p.id === "l-near")).toBe(true);
  });

  it("ne filtre jamais les candidats via leurs travel_* (GPS réel seulement)", () => {
    const parisWithTravelLyon = candidate(
      "paris-fake-lyon",
      PARIS,
      "2026-09-01T12:00:00Z",
      { travel_latitude: LYON.latitude, travel_longitude: LYON.longitude },
    );
    const ids = selectDiscoverFeedWithinViewerRadius(
      viewerMarseilleDestLyon,
      [parisWithTravelLyon, nearLyon],
      { destinationEntitled: true, limit: 12 },
    ).map((p) => p.id);
    expect(ids).toEqual(["l-near"]);
  });
});
