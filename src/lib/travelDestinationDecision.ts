import { normalizeDiscoveryRadiusKm, parseFiniteCoordinate } from "../constants/discoverGeo";

export type TravelPlaceSelection = {
  lat: number;
  lng: number;
  city: string;
};

export type TravelActivationDecision =
  | { ok: true; latitude: number; longitude: number; city: string }
  | { ok: false; error: "invalid_city" | "geocode_failed" };

export function isValidTravelCoords(lat: number | null, lng: number | null): lat is number {
  return (
    lat != null &&
    lng != null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Destination n'est affichée et utilisée par Move que si le droit, le drapeau
 * et un centre valide sont réunis. Une ville conservée après désactivation
 * ne suffit pas.
 */
export function isDestinationSearchActive(input: {
  entitled: boolean;
  enabled: boolean;
  city: string;
  latitude: number | null;
  longitude: number | null;
  radiusKm: unknown;
}): boolean {
  return (
    input.entitled &&
    input.enabled === true &&
    input.city.trim().length >= 2 &&
    isValidTravelCoords(input.latitude, input.longitude) &&
    normalizeDiscoveryRadiusKm(input.radiusKm) != null
  );
}

/**
 * La dernière ville reste affichée après désactivation.
 * Le drapeau actif ne l'efface pas : seul un droit valide peut la réutiliser.
 */
export function destinationDraftCityAfterLoad(storedCity: string): string {
  return storedCity.trim();
}

/** Rayon mémorisé, ou 25 km si la valeur stockée n'est pas dans la liste autorisée. */
export function rememberedDestinationRadius(storedRadiusKm: unknown): 10 | 25 | 50 | 100 {
  return normalizeDiscoveryRadiusKm(storedRadiusKm) ?? 25;
}

/**
 * Une suggestion de cette session, ou la destination déjà mémorisée
 * (réactivation immédiate, ou changement de rayon). Un texte sans coordonnées ne suffit pas.
 * Le droit est contrôlé avant l'appel et par `splove_set_travel_location`.
 */
export function decideTravelActivation(input: {
  draftCity: string;
  enabled: boolean;
  storedCity: string;
  storedLatitude: number | null;
  storedLongitude: number | null;
  selectedPlace: TravelPlaceSelection | null;
}): TravelActivationDecision {
  const cityTrim = input.draftCity.trim();
  if (cityTrim.length < 2) return { ok: false, error: "invalid_city" };

  const selected = input.selectedPlace;
  if (
    selected &&
    selected.city.trim() === cityTrim &&
    isValidTravelCoords(selected.lat, selected.lng)
  ) {
    return {
      ok: true,
      latitude: selected.lat,
      longitude: selected.lng,
      city: selected.city.trim(),
    };
  }

  const storedLatitude = input.storedLatitude;
  const storedLongitude = input.storedLongitude;
  if (
    input.storedCity.trim() === cityTrim &&
    isValidTravelCoords(storedLatitude, storedLongitude) &&
    storedLongitude != null
  ) {
    return {
      ok: true,
      latitude: storedLatitude,
      longitude: storedLongitude,
      city: input.storedCity.trim() || cityTrim,
    };
  }

  return { ok: false, error: "geocode_failed" };
}

export type DestinationSheetMode = "editor" | "deactivate_only" | "locked";

/** L'éditeur n'est ouvert qu'avec un droit. La désactivation reste accessible si le drapeau est encore vrai. */
export function destinationSheetMode(input: {
  entitled: boolean;
  enabled: boolean;
}): DestinationSheetMode {
  if (input.entitled) return "editor";
  if (input.enabled) return "deactivate_only";
  return "locked";
}

/**
 * Entrée Move. Après expiration, elle reste visible seulement pour désactiver.
 * Sans droit et sans drapeau, la suspension commerciale la cache.
 */
export function shouldOfferDestinationEntry(input: {
  commerciallySuspended: boolean;
  entitled: boolean;
  enabled: boolean;
}): boolean {
  if (input.entitled || input.enabled) return true;
  return !input.commerciallySuspended;
}

/**
 * Arguments de `splove_set_travel_location`.
 * La désactivation n'envoie que le drapeau : elle ne résilie pas l'abonnement
 * et ne demande pas l'effacement de la ville, des coordonnées ou du rayon.
 */
export function buildTravelLocationRpcArgs(input: {
  enabled: boolean;
  latitude?: number | null;
  longitude?: number | null;
  city?: string | null;
  radiusKm?: number | null;
}): {
  p_enabled: boolean;
  p_latitude: number | null;
  p_longitude: number | null;
  p_city: string | null;
  p_radius_km: number | null;
} {
  if (!input.enabled) {
    return {
      p_enabled: false,
      p_latitude: null,
      p_longitude: null,
      p_city: null,
      p_radius_km: null,
    };
  }
  return {
    p_enabled: true,
    p_latitude: input.latitude ?? null,
    p_longitude: input.longitude ?? null,
    p_city: input.city ?? null,
    p_radius_km: input.radiusKm ?? null,
  };
}

type ViewerTravelRow = {
  travel_location_enabled?: unknown;
  travel_latitude?: unknown;
  travel_longitude?: unknown;
  travel_city?: unknown;
  travel_radius_km?: unknown;
};

/** Écrase un cache profil (ouverture d'app) avec les colonnes Destination lues en base. */
export function withViewerTravelFields<T extends object>(viewer: T, travel: ViewerTravelRow | null): T {
  if (!travel) return viewer;
  return {
    ...viewer,
    travel_location_enabled: travel.travel_location_enabled === true,
    travel_latitude: parseFiniteCoordinate(travel.travel_latitude),
    travel_longitude: parseFiniteCoordinate(travel.travel_longitude),
    travel_city: typeof travel.travel_city === "string" ? travel.travel_city : null,
    travel_radius_km: travel.travel_radius_km ?? null,
  };
}
