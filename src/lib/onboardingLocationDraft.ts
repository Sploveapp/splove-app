import { isValidDiscoveryRadiusKm } from "../constants/discoverGeo";
import { normalizeProfileCityForStorage } from "./formatCityDisplay";

export type OnboardingLocationSource = "manual" | "device";

/**
 * Coordonnées à écrire seulement si une ville et un centre ont été confirmés.
 * `null` : ne pas toucher la localisation déjà enregistrée.
 */
export function buildConfirmedLocationPatch(input: {
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusKm: number;
  source: OnboardingLocationSource | null;
}): Record<string, unknown> | null {
  const city = normalizeProfileCityForStorage(input.city);
  if (!city) return null;
  if (input.latitude == null || input.longitude == null) return null;
  if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude)) return null;
  if (!isValidDiscoveryRadiusKm(input.radiusKm)) return null;
  return {
    city,
    latitude: input.latitude,
    longitude: input.longitude,
    discovery_radius_km: input.radiusKm,
    location_source: input.source === "device" ? "device" : "manual",
    location_updated_at: new Date().toISOString(),
  };
}
