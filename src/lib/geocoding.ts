/**
 * Géocodage léger V1 — pas d’API clé requise.
 * Reverse : OpenStreetMap Nominatim (usage raisonnable ; repli manuel si échec réseau / CORS).
 */

import { formatCityDisplay, normalizePrimaryLocalityLabel } from "./formatCityDisplay";

const NOMINATIM_REVERSE = "https://nominatim.openstreetmap.org/reverse";
const NOMINATIM_SEARCH = "https://nominatim.openstreetmap.org/search";

/** Identifiant requis par la politique d’usage Nominatim. */
const NOMINATIM_USER_AGENT = "SPLove/1.0 (profile-location)";

/** Extrait la localité principale depuis `address` Nominatim (sans `county`). */
function pickCityFromNominatimAddress(addr: Record<string, unknown> | null): string | null {
  if (!addr) return null;
  const pick = (k: string) => {
    const v = addr[k];
    if (typeof v !== "string") return null;
    const n = normalizePrimaryLocalityLabel(v);
    return n.length > 0 ? n : null;
  };
  return (
    pick("city") ||
    pick("town") ||
    pick("village") ||
    pick("municipality") ||
    null
  );
}

/**
 * Reverse geocode → nom de ville affichable (FR).
 * Retourne null si indisponible (timeout, blocage, etc.).
 */
export async function reverseGeocodeCity(lat: number, lng: number): Promise<string | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  try {
    const url = `${NOMINATIM_REVERSE}?format=json&addressdetails=1&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&accept-language=fr`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": NOMINATIM_USER_AGENT,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { address?: Record<string, unknown> };
    const city = pickCityFromNominatimAddress(data.address ?? null);
    return city;
  } catch {
    return null;
  }
}

/** Localités habitables. Les États, comtés et régions sont exclus. */
export const NOMINATIM_SETTLEMENT_TYPES = ["city", "town", "village", "municipality"] as const;

export function isNominatimSettlement(row: Record<string, unknown>): boolean {
  const raw = row.addresstype ?? row.type;
  const kind = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (NOMINATIM_SETTLEMENT_TYPES as readonly string[]).includes(kind);
}

export type CitySearchSuggestion = {
  /** Libellé Nominatim complet — coordonnées et logique métier uniquement ; pas pour l’UI liste. */
  label: string;
  lat: number;
  lng: number;
  /** Pays lisible pour dédoublonner même nom de commune (UX). */
  country: string | null;
  /** Localité OSM (`address`) — à persister dans `profiles.city` / `travel_city`. */
  locality: string | null;
  /** `settlement` pour une commune ; sinon le type Nominatim (adresse, code postal). */
  kind?: "settlement" | "postcode" | "address";
  /** Numéro et rue, ou code postal — affiché seulement dans Destination. */
  detail?: string | null;
};

function nominatimKind(row: Record<string, unknown>): string {
  const raw = row.addresstype ?? row.type;
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

const DESTINATION_ADDRESS_KINDS = new Set([
  "place",
  "house",
  "building",
  "address",
  "road",
  "pedestrian",
  "suburb",
  "neighbourhood",
  "neighborhood",
  "hamlet",
  "quarter",
  "city_block",
]);

function addressDetail(addr: Record<string, unknown> | null, kind: string): string {
  if (!addr) return "";
  const str = (key: string) => (typeof addr[key] === "string" ? addr[key].trim() : "");
  if (kind === "postcode") return str("postcode");
  return [str("house_number"), str("road") || str("pedestrian")].filter(Boolean).join(" ");
}

function nominatimRowToSuggestion(row: Record<string, unknown>): CitySearchSuggestion | null {
  const latRaw = row.lat;
  const lonRaw = row.lon;
  const lat = typeof latRaw === "string" ? Number(latRaw) : typeof latRaw === "number" ? latRaw : NaN;
  const lng = typeof lonRaw === "string" ? Number(lonRaw) : typeof lonRaw === "number" ? lonRaw : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const addr = (row.address as Record<string, unknown>) ?? null;
  const country =
    addr && typeof addr.country === "string" && addr.country.trim() ? addr.country.trim() : null;
  const locality = pickCityFromNominatimAddress(addr);
  const display =
    typeof row.display_name === "string" && row.display_name.trim()
      ? row.display_name.trim()
      : locality ?? "";
  const label = display || `${lat},${lng}`;
  const rawKind = nominatimKind(row);
  const kind: CitySearchSuggestion["kind"] = isNominatimSettlement(row)
    ? "settlement"
    : rawKind === "postcode"
      ? "postcode"
      : "address";
  const detail = kind === "settlement" ? null : addressDetail(addr, rawKind) || null;
  return { label, lat, lng, country, locality, kind, detail };
}

/** Ville, adresse ou code postal utilisable pour Destination : localité + coordonnées. */
export function isUsableDestinationNominatimRow(row: Record<string, unknown>): boolean {
  if (isNominatimSettlement(row)) return true;
  const kind = nominatimKind(row);
  if (kind !== "postcode" && !DESTINATION_ADDRESS_KINDS.has(kind)) return false;
  const addr = (row.address as Record<string, unknown>) ?? null;
  return pickCityFromNominatimAddress(addr) != null;
}

/**
 * Libellé liste onboarding : commune courte ; « Ville, Pays » si plusieurs hits partagent la même commune affichée.
 */
export function formatCitySuggestionListLabel(
  rows: readonly CitySearchSuggestion[],
  index: number,
): string {
  const sug = rows[index];
  if (!sug) return "";
  const fromLocality = sug.locality?.trim() || "";
  const fromLabel = formatCityDisplay(sug.label).trim();
  const base = fromLocality || fromLabel || sug.label.split(",")[0]?.trim() || sug.label.trim();
  const country = sug.country?.trim();
  if (country) return `${base}, ${country}`;
  return base;
}

/** Libellé Destination : commune, ou « rue / code, commune, pays ». */
export function formatDestinationSuggestionLabel(sug: CitySearchSuggestion): string {
  const country = sug.country?.trim() ?? "";
  const locality = (sug.locality?.trim() || formatCityDisplay(sug.label)).trim();
  const detail = sug.detail?.trim() ?? "";
  if (!detail || sug.kind === "settlement" || !sug.kind) {
    return country && locality ? `${locality}, ${country}` : locality || country;
  }
  const parts = [detail];
  if (locality && locality.toLowerCase() !== detail.toLowerCase()) parts.push(locality);
  if (country) parts.push(country);
  return parts.join(", ");
}

/**
 * Autocomplete villes — Nominatim search (limité ; usage raisonnable).
 * @returns suggestions { label, lat, lng } pour préremplir city + coords.
 */
export async function searchCitiesApprox(
  query: string,
  language: "fr" | "en" = "fr",
): Promise<CitySearchSuggestion[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  try {
    const url =
      `${NOMINATIM_SEARCH}?format=json&q=${encodeURIComponent(q)}` +
      `&limit=8&addressdetails=1&featuretype=city&accept-language=${language}`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": NOMINATIM_USER_AGENT,
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) return [];
    const out: CitySearchSuggestion[] = [];
    for (const row of data) {
      if (!row || typeof row !== "object") continue;
      const record = row as Record<string, unknown>;
      if (!isNominatimSettlement(record)) continue;
      const m = nominatimRowToSuggestion(record);
      if (m) out.push(m);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Autocomplete Destination : communes, adresses et codes postaux avec une localité.
 * N'est pas utilisé par le profil ni l'onboarding.
 */
export async function searchDestinationPlaces(
  query: string,
  language: "fr" | "en" = "fr",
  signal?: AbortSignal,
): Promise<CitySearchSuggestion[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  try {
    const url =
      `${NOMINATIM_SEARCH}?format=json&q=${encodeURIComponent(q)}` +
      `&limit=8&addressdetails=1&accept-language=${language}`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": NOMINATIM_USER_AGENT,
      },
      signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) return [];
    const out: CitySearchSuggestion[] = [];
    for (const row of data) {
      if (!row || typeof row !== "object") continue;
      const record = row as Record<string, unknown>;
      if (!isUsableDestinationNominatimRow(record)) continue;
      const m = nominatimRowToSuggestion(record);
      if (m) out.push(m);
    }
    return out;
  } catch {
    return [];
  }
}

/** Nom lisible à persister (`travel_city`) — localité OSM, sinon premier segment du libellé. */
export function readableCityFromSuggestion(
  sug: Pick<CitySearchSuggestion, "locality" | "label">,
): string {
  const loc = sug.locality?.trim();
  if (loc) return loc;
  const fromLabel = normalizePrimaryLocalityLabel(sug.label);
  if (fromLabel) return fromLabel;
  return sug.label.split(",")[0]?.trim() || sug.label.trim();
}

/** Premier résultat de recherche — appel tiers uniquement si le flux métier autorise encore l’approximation. */
export async function forwardGeocodeFirst(
  query: string,
  language: "fr" | "en" = "fr",
): Promise<CitySearchSuggestion | null> {
  const list = await searchCitiesApprox(query, language);
  return list[0] ?? null;
}
