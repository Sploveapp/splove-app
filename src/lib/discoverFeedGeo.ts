/**
 * Miroir TS du filtre géo SQL de `get_discover_feed_alive` (migration 148) :
 * centre effectif du viewer → Haversine sur le GPS RÉEL des candidats → LIMIT.
 * Ne lit jamais travel_* des candidats.
 */
import {
  resolveEffectiveDiscoverSearchLocation,
  type DiscoverSearchLocationOptions,
  type DiscoverViewerGeoFields,
} from "../constants/discoverGeo";
import { buildClientDiscoverDistanceById } from "./discoverBetaPipeline";

export type DiscoverFeedGeoCandidate = {
  id: string;
  latitude?: number | null;
  longitude?: number | null;
  last_active_at?: string | null;
  updated_at?: string | null;
};

export type SelectDiscoverFeedWithinViewerRadiusOptions = DiscoverSearchLocationOptions & {
  limit?: number;
};

function activityTs(iso: string | null | undefined): number {
  if (typeof iso !== "string" || !iso.trim()) return 0;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Filtre puis limite — équivalent du WHERE géo + ORDER BY + LIMIT serveur.
 * `destinationEntitled` doit refléter `user_has_feature('destination')`.
 */
export function selectDiscoverFeedWithinViewerRadius<T extends DiscoverFeedGeoCandidate>(
  viewer: DiscoverViewerGeoFields,
  candidates: readonly T[],
  opts: SelectDiscoverFeedWithinViewerRadiusOptions = {},
): T[] {
  const effective = resolveEffectiveDiscoverSearchLocation(viewer, {
    destinationEntitled: opts.destinationEntitled === true,
  });
  if (!effective) return [];

  const distById = buildClientDiscoverDistanceById(
    { latitude: effective.latitude, longitude: effective.longitude },
    candidates.map((c) => ({ id: c.id, latitude: c.latitude, longitude: c.longitude })),
  );

  const kept = candidates.filter((c) => {
    const km = distById.get(c.id);
    if (km == null || !Number.isFinite(km)) return false;
    return km <= effective.radius_km;
  });

  kept.sort((a, b) => {
    const activeDelta = activityTs(b.last_active_at) - activityTs(a.last_active_at);
    if (activeDelta !== 0) return activeDelta;
    return activityTs(b.updated_at) - activityTs(a.updated_at);
  });

  const limit = Math.max(1, Math.min(opts.limit ?? 12, 50));
  return kept.slice(0, limit);
}

/** Ancien bug : LIMIT mondial puis filtre rayon — un profil local peut disparaître. */
export function selectDiscoverFeedLimitThenRadius<T extends DiscoverFeedGeoCandidate>(
  viewer: DiscoverViewerGeoFields,
  candidates: readonly T[],
  opts: SelectDiscoverFeedWithinViewerRadiusOptions = {},
): T[] {
  const effective = resolveEffectiveDiscoverSearchLocation(viewer, {
    destinationEntitled: opts.destinationEntitled === true,
  });
  if (!effective) return [];

  const sorted = [...candidates].sort((a, b) => {
    const activeDelta = activityTs(b.last_active_at) - activityTs(a.last_active_at);
    if (activeDelta !== 0) return activeDelta;
    return activityTs(b.updated_at) - activityTs(a.updated_at);
  });
  const limit = Math.max(1, Math.min(opts.limit ?? 12, 50));
  const window = sorted.slice(0, limit);
  const distById = buildClientDiscoverDistanceById(
    { latitude: effective.latitude, longitude: effective.longitude },
    window.map((c) => ({ id: c.id, latitude: c.latitude, longitude: c.longitude })),
  );
  return window.filter((c) => {
    const km = distById.get(c.id);
    if (km == null || !Number.isFinite(km)) return false;
    return km <= effective.radius_km;
  });
}
