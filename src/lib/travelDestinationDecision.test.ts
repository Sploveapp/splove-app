import { describe, expect, it } from "vitest";
import { DISCOVERY_RADIUS_KM_ALLOWED, resolveEffectiveDiscoverSearchLocation } from "../constants/discoverGeo";
import {
  buildTravelLocationRpcArgs,
  decideTravelActivation,
  destinationDraftCityAfterLoad,
  destinationSheetMode,
  isDestinationSearchActive,
  rememberedDestinationRadius,
  shouldOfferDestinationEntry,
  withViewerTravelFields,
} from "./travelDestinationDecision";

const LYON = { lat: 45.7578137, lng: 4.8320114 };

describe("désactivation Destination — réouverture", () => {
  it("conserve Lyon et son rayon, et Move revient à la zone habituelle", () => {
    expect(destinationDraftCityAfterLoad("Lyon")).toBe("Lyon");
    expect(rememberedDestinationRadius(100)).toBe(100);
    expect(
      isDestinationSearchActive({
        entitled: true,
        enabled: false,
        city: "Lyon",
        latitude: LYON.lat,
        longitude: LYON.lng,
        radiusKm: 100,
      }),
    ).toBe(false);
    expect(
      decideTravelActivation({
        draftCity: "Lyon",
        enabled: false,
        storedCity: "Lyon",
        storedLatitude: LYON.lat,
        storedLongitude: LYON.lng,
        selectedPlace: null,
      }),
    ).toEqual({ ok: true, latitude: LYON.lat, longitude: LYON.lng, city: "Lyon" });
  });

  it("accepte aussi une suggestion choisie dans la session", () => {
    expect(
      decideTravelActivation({
        draftCity: "Lyon",
        enabled: false,
        storedCity: "Lyon",
        storedLatitude: LYON.lat,
        storedLongitude: LYON.lng,
        selectedPlace: { city: "Lyon", lat: LYON.lat, lng: LYON.lng },
      }),
    ).toEqual({ ok: true, latitude: LYON.lat, longitude: LYON.lng, city: "Lyon" });
  });

  it("autorise un changement de rayon tant que Destination est déjà active", () => {
    expect(
      decideTravelActivation({
        draftCity: "Lyon",
        enabled: true,
        storedCity: "Lyon",
        storedLatitude: LYON.lat,
        storedLongitude: LYON.lng,
        selectedPlace: null,
      }).ok,
    ).toBe(true);
  });

  it("à la réouverture, un cache qui croyait Destination active reprend le drapeau réel", () => {
    const viewer = withViewerTravelFields(
      {
        city: "Marseille",
        latitude: 43.2965,
        longitude: 5.3698,
        discovery_radius_km: 50,
        travel_location_enabled: true,
        travel_city: "Lyon",
        travel_latitude: LYON.lat,
        travel_longitude: LYON.lng,
        travel_radius_km: 25,
      },
      {
        travel_location_enabled: false,
        travel_city: "Lyon",
        travel_latitude: LYON.lat,
        travel_longitude: LYON.lng,
        travel_radius_km: 25,
      },
    );
    expect(viewer.travel_location_enabled).toBe(false);
    expect(
      resolveEffectiveDiscoverSearchLocation(viewer, { destinationEntitled: true })?.source,
    ).toBe("current");
    expect(resolveEffectiveDiscoverSearchLocation(viewer, { destinationEntitled: true })?.latitude).toBe(
      43.2965,
    );
  });
});

describe("rayons Destination", () => {
  it.each(DISCOVERY_RADIUS_KM_ALLOWED)("applique %s km quand Destination est active", (radiusKm) => {
    const effective = resolveEffectiveDiscoverSearchLocation(
      {
        latitude: 43.2965,
        longitude: 5.3698,
        discovery_radius_km: 100,
        travel_location_enabled: true,
        travel_latitude: LYON.lat,
        travel_longitude: LYON.lng,
        travel_radius_km: radiusKm,
      },
      { destinationEntitled: true },
    );
    expect(effective).toMatchObject({
      latitude: LYON.lat,
      longitude: LYON.lng,
      radius_km: radiusKm,
      source: "destination",
    });
    expect(
      isDestinationSearchActive({
        entitled: true,
        enabled: true,
        city: "Lyon",
        latitude: LYON.lat,
        longitude: LYON.lng,
        radiusKm,
      }),
    ).toBe(true);
  });

  it("ignore un rayon hors liste et ne montre pas Destination active", () => {
    expect(
      isDestinationSearchActive({
        entitled: true,
        enabled: true,
        city: "Lyon",
        latitude: LYON.lat,
        longitude: LYON.lng,
        radiusKm: 30,
      }),
    ).toBe(false);
  });
});

describe("affichage Move", () => {
  it("n'affiche pas Destination sans droit, même si le drapeau est resté vrai", () => {
    expect(
      isDestinationSearchActive({
        entitled: false,
        enabled: true,
        city: "Lyon",
        latitude: LYON.lat,
        longitude: LYON.lng,
        radiusKm: 50,
      }),
    ).toBe(false);
  });
});

describe("activations répétées, mémoire et expiration", () => {
  const stored = {
    draftCity: "Lyon",
    storedCity: "Lyon",
    storedLatitude: LYON.lat,
    storedLongitude: LYON.lng,
    selectedPlace: null,
  };

  it("réactive deux fois la même destination sans nouvelle suggestion", () => {
    for (const enabled of [true, false, true, false]) {
      expect(decideTravelActivation({ ...stored, enabled }).ok).toBe(true);
      expect(destinationDraftCityAfterLoad("Lyon")).toBe("Lyon");
      expect(rememberedDestinationRadius(100)).toBe(100);
      expect(
        isDestinationSearchActive({
          entitled: true,
          enabled,
          city: "Lyon",
          latitude: LYON.lat,
          longitude: LYON.lng,
          radiusKm: 100,
        }),
      ).toBe(enabled);
    }
  });

  it("refuse un autre lieu saisi sans suggestion, et accepte une suggestion nouvelle", () => {
    expect(
      decideTravelActivation({
        ...stored,
        draftCity: "Lisbonne",
        enabled: false,
      }),
    ).toEqual({ ok: false, error: "geocode_failed" });
    expect(
      decideTravelActivation({
        ...stored,
        draftCity: "Lisbonne",
        enabled: false,
        selectedPlace: { city: "Lisbonne", lat: 38.7223, lng: -9.1393 },
      }),
    ).toEqual({ ok: true, latitude: 38.7223, longitude: -9.1393, city: "Lisbonne" });
  });

  it("après expiration, Move rentre à la maison et seule la désactivation reste offerte", () => {
    expect(
      isDestinationSearchActive({
        entitled: false,
        enabled: true,
        city: "Lyon",
        latitude: LYON.lat,
        longitude: LYON.lng,
        radiusKm: 100,
      }),
    ).toBe(false);
    expect(destinationSheetMode({ entitled: false, enabled: true })).toBe("deactivate_only");
    expect(destinationSheetMode({ entitled: true, enabled: false })).toBe("editor");
    expect(destinationSheetMode({ entitled: false, enabled: false })).toBe("locked");
    expect(
      shouldOfferDestinationEntry({
        commerciallySuspended: true,
        entitled: false,
        enabled: true,
      }),
    ).toBe(true);
    expect(
      shouldOfferDestinationEntry({
        commerciallySuspended: true,
        entitled: false,
        enabled: false,
      }),
    ).toBe(false);
  });

  it("la désactivation n'envoie que le drapeau et ne porte aucun champ d'abonnement", () => {
    const off = buildTravelLocationRpcArgs({
      enabled: false,
      latitude: LYON.lat,
      longitude: LYON.lng,
      city: "Lyon",
      radiusKm: 100,
    });
    expect(off).toEqual({
      p_enabled: false,
      p_latitude: null,
      p_longitude: null,
      p_city: null,
      p_radius_km: null,
    });
    expect(Object.keys(off).some((key) => /subscription|entitlement|purchase/i.test(key))).toBe(false);

    const on = buildTravelLocationRpcArgs({
      enabled: true,
      latitude: LYON.lat,
      longitude: LYON.lng,
      city: "Lyon",
      radiusKm: 100,
    });
    expect(on).toEqual({
      p_enabled: true,
      p_latitude: LYON.lat,
      p_longitude: LYON.lng,
      p_city: "Lyon",
      p_radius_km: 100,
    });
  });
});
