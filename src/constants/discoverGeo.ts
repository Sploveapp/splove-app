import { isPrivateDiscoverCandidate } from "../lib/discoverPrivateGps";

/**
 * Rayon Discover SPLove — valeurs fixes produit (km).
 *
 * Destination (SPLove+) : centre de recherche temporaire via `profiles.travel_*`
 * sans altérer `profiles.latitude/longitude` (GPS réel conservé).
 */
export const DISCOVERY_RADIUS_KM_ALLOWED = [10, 25, 50, 100] as const;

export type DiscoveryRadiusKm = (typeof DISCOVERY_RADIUS_KM_ALLOWED)[number];

/** Nombre fini, y compris une chaîne renvoyée par PostgREST (`"100"`). */
export function parseFiniteCoordinate(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseRadiusNumber(n: unknown): number | null {
  return parseFiniteCoordinate(n);
}

export function isValidDiscoveryRadiusKm(n: unknown): boolean {
  const parsed = parseRadiusNumber(n);
  if (parsed == null) return false;
  const r = Math.round(parsed);
  return (DISCOVERY_RADIUS_KM_ALLOWED as readonly number[]).includes(r);
}

export function normalizeDiscoveryRadiusKm(n: unknown): DiscoveryRadiusKm | null {
  const parsed = parseRadiusNumber(n);
  if (parsed == null) return null;
  const r = Math.round(parsed);
  return (DISCOVERY_RADIUS_KM_ALLOWED as readonly number[]).includes(r)
    ? (r as DiscoveryRadiusKm)
    : null;
}

/** Coordonnées GPS utilisables pour Discover (nombre fini ou chaîne numérique PostgREST). */
export function hasFiniteDiscoverCoordinates(p: {
  latitude?: unknown;
  longitude?: unknown;
}): boolean {
  const toNum = (v: unknown): number | null => {
    if (v === null || v === undefined) return null;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string") {
      const t = v.trim();
      if (!t) return null;
      const n = Number(t);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };
  return toNum(p.latitude) != null && toNum(p.longitude) != null;
}

export function hasDiscoverCandidateGps(p: {
  latitude?: unknown;
  longitude?: unknown;
  gps_ready?: unknown;
  distance_approx_km?: unknown;
}): boolean {
  if ("gps_ready" in p || "distance_approx_km" in p) {
    return isPrivateDiscoverCandidate(p);
  }
  return hasFiniteDiscoverCoordinates(p);
}

/**
 * Liste Discover : exclusion absolue des profils sans lat/lng valides (état + rendu).
 * Logs DEV : candidat exclu avec raison.
 */
export function takeDiscoverProfilesWithValidGps<
  T extends { id?: string; first_name?: string | null; latitude?: unknown; longitude?: unknown },
>(list: readonly T[]): T[] {
  const out: T[] = [];
  for (const p of list) {
    if (hasDiscoverCandidateGps(p)) {
      out.push(p);
      continue;
    }
    if (import.meta.env.DEV) {
      console.warn("[Discover GPS] excluded_candidate", {
        candidate_profile_id: p.id ?? null,
        first_name: p.first_name ?? null,
        latitude: p.latitude ?? null,
        longitude: p.longitude ?? null,
        excluded_reason: "missing_or_invalid_candidate_gps",
      });
    }
  }
  return out;
}

export type DiscoverViewerGeoFields = {
  latitude?: number | null;
  longitude?: number | null;
  discovery_radius_km?: number | null;
  travel_location_enabled?: boolean | null;
  travel_latitude?: number | null;
  travel_longitude?: number | null;
  travel_radius_km?: number | null;
};

export type EffectiveDiscoverSearchLocation = {
  latitude: number;
  longitude: number;
  radius_km: DiscoveryRadiusKm;
  source: "current" | "destination";
};

/** Aligné sur `user_has_feature('destination')` côté SQL. Défaut : non habilité. */
export type DiscoverSearchLocationOptions = {
  destinationEntitled?: boolean;
};

function finiteCoord(v: unknown): number | null {
  return parseFiniteCoordinate(v);
}

/** Centre et rayon utilisés par Move pour filtrer / scorer les candidats. */
export function resolveEffectiveDiscoverSearchLocation(
  p: DiscoverViewerGeoFields,
  opts?: DiscoverSearchLocationOptions,
): EffectiveDiscoverSearchLocation | null {
  const destinationEntitled = opts?.destinationEntitled === true;
  if (p.travel_location_enabled === true && destinationEntitled) {
    const tLat = finiteCoord(p.travel_latitude);
    const tLng = finiteCoord(p.travel_longitude);
    const tRadius = normalizeDiscoveryRadiusKm(p.travel_radius_km ?? null);
    if (tLat != null && tLng != null && tRadius != null) {
      return {
        latitude: tLat,
        longitude: tLng,
        radius_km: tRadius,
        source: "destination",
      };
    }
  }

  const lat = finiteCoord(p.latitude);
  const lng = finiteCoord(p.longitude);
  const radius = normalizeDiscoveryRadiusKm(p.discovery_radius_km ?? null);
  if (lat != null && lng != null && radius != null) {
    return {
      latitude: lat,
      longitude: lng,
      radius_km: radius,
      source: "current",
    };
  }
  return null;
}

/** Profil viewer prêt pour le chargement Discover (position réelle ou Destination). */
export function viewerHasDiscoverSearchCoords(
  p: DiscoverViewerGeoFields,
  opts?: DiscoverSearchLocationOptions,
): boolean {
  return resolveEffectiveDiscoverSearchLocation(p, opts) != null;
}

/** Objet viewer avec lat/lng/radius effectifs pour distance + scoring (GPS réel intact en base). */
export function buildDiscoverSearchViewer<T extends DiscoverViewerGeoFields>(
  viewer: T,
  opts?: DiscoverSearchLocationOptions,
): (T & { latitude: number; longitude: number; discovery_radius_km: DiscoveryRadiusKm }) | null {
  const effective = resolveEffectiveDiscoverSearchLocation(viewer, opts);
  if (!effective) return null;
  return {
    ...viewer,
    latitude: effective.latitude,
    longitude: effective.longitude,
    discovery_radius_km: effective.radius_km,
  };
}
