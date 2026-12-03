import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeDiscoveryRadiusKm, parseFiniteCoordinate } from "../constants/discoverGeo";
import { normalizeProfileCityForStorage } from "./formatCityDisplay";

export type ProfileLocationSource = "manual" | "device";

export type ProfileLocationCoordinates = {
  city: string;
  latitude: number;
  longitude: number;
  source: ProfileLocationSource;
};

export type ProfileLocationUpdate = {
  discovery_radius_km: number;
  /** Absent : le rayon seul est mis à jour, les coordonnées déjà enregistrées restent. */
  coordinates?: ProfileLocationCoordinates;
};

export type ProfileLocationSaveResult =
  | { ok: true; patch: ProfileLocationUpdate }
  | { ok: false; reason: "invalid_radius" | "city_not_confirmed" };

/**
 * Rayon seul si la ville affichée est inchangée et qu'une position existe déjà.
 * Nouvelles coordonnées seulement après choix confirmé d'une suggestion.
 * Un texte libre sans suggestion ne remplace pas une position GPS.
 */
export function resolveProfileLocationSave(input: {
  typedCity: string;
  savedCity: string | null;
  savedLatitude: unknown;
  savedLongitude: unknown;
  radiusKm: unknown;
  confirmed: { city: string; latitude: number; longitude: number } | null;
}): ProfileLocationSaveResult {
  const radius = normalizeDiscoveryRadiusKm(input.radiusKm);
  if (radius == null) return { ok: false, reason: "invalid_radius" };

  const typed = normalizeProfileCityForStorage(input.typedCity) ?? "";
  const saved = normalizeProfileCityForStorage(input.savedCity) ?? "";
  const savedLat = parseFiniteCoordinate(input.savedLatitude);
  const savedLng = parseFiniteCoordinate(input.savedLongitude);

  if (input.confirmed) {
    const confirmedCity = normalizeProfileCityForStorage(input.confirmed.city) ?? "";
    const lat = input.confirmed.latitude;
    const lng = input.confirmed.longitude;
    if (
      typed.length >= 2 &&
      typed === confirmedCity &&
      Number.isFinite(lat) &&
      Number.isFinite(lng)
    ) {
      return {
        ok: true,
        patch: {
          discovery_radius_km: radius,
          coordinates: {
            city: confirmedCity,
            latitude: lat,
            longitude: lng,
            source: "manual",
          },
        },
      };
    }
  }

  if (typed.length >= 2 && typed === saved && savedLat != null && savedLng != null) {
    return { ok: true, patch: { discovery_radius_km: radius } };
  }

  return { ok: false, reason: "city_not_confirmed" };
}

/**
 * Met à jour la zone Discover dans `public.profiles`.
 * Sans `coordinates`, latitude, longitude, ville et source ne sont pas réécrites.
 */
export async function updateProfileLocation(
  supabase: SupabaseClient,
  userId: string,
  patch: ProfileLocationUpdate,
): Promise<{ error: { message: string } | null }> {
  const payload: Record<string, unknown> = {
    discovery_radius_km: patch.discovery_radius_km,
    location_updated_at: new Date().toISOString(),
  };
  if (patch.coordinates) {
    payload.city = normalizeProfileCityForStorage(patch.coordinates.city);
    payload.latitude = patch.coordinates.latitude;
    payload.longitude = patch.coordinates.longitude;
    payload.location_source = patch.coordinates.source;
  }
  console.log("[PROFILE_QUERY_SAFE]", payload);
  const { error } = await supabase.from("profiles").update(payload).eq("id", userId);
  return { error };
}
