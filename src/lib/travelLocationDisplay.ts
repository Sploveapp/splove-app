import { formatCityDisplay } from "./formatCityDisplay";

export type TravelLocationProfileFields = {
  travel_location_enabled?: boolean | null;
  travel_city?: string | null;
  city?: string | null;
};

/**
 * Libellé ville affiché sur les profils tiers.
 * Quand Destination est active : « Bientôt à [Ville] » — jamais la position réelle.
 */
export function formatProfilePublicCityLabel(
  profile: TravelLocationProfileFields,
  labels: { soonIn: (city: string) => string },
): string | null {
  if (profile.travel_location_enabled === true) {
    const travelCity = formatCityDisplay(profile.travel_city);
    if (travelCity) return labels.soonIn(travelCity);
  }
  const home = formatCityDisplay(profile.city);
  return home || null;
}

/** Ville affichée pour le viewer (zone Move) quand Destination est active. */
export function formatViewerDiscoverCityLabel(
  profile: TravelLocationProfileFields,
  labels: { soonIn: (city: string) => string; currentCity: (city: string) => string },
): string | null {
  if (profile.travel_location_enabled === true) {
    const travelCity = formatCityDisplay(profile.travel_city);
    if (travelCity) return labels.soonIn(travelCity);
  }
  const home = formatCityDisplay(profile.city);
  if (home) return labels.currentCity(home);
  return null;
}
