import { isPrivateGpsEnabled } from "../lib/privateGpsMode";
import { supabase } from "../lib/supabase";
import { selectProfilesFirstMatch } from "../lib/profileSelect";
import { normalizeDiscoveryRadiusKm } from "../constants/discoverGeo";
import { normalizeProfileCityForStorage } from "../lib/formatCityDisplay";
import { buildTravelLocationRpcArgs } from "../lib/travelDestinationDecision";

export type SetTravelLocationResult =
  | { ok: true; travel_location_enabled: boolean; travel_city?: string; travel_radius_km?: number }
  | { ok: false; error: string };

const VIEWER_TRAVEL_SELECT =
  "travel_location_enabled, travel_latitude, travel_longitude, travel_city, travel_radius_km";

/** Lecture seule des colonnes Destination. N'écrit rien. */
export async function fetchViewerTravelFields(userId: string): Promise<Record<string, unknown> | null> {
  if (!userId) return null;

  if (isPrivateGpsEnabled()) {
    const result = await selectProfilesFirstMatch(
      supabase,
      userId,
      [VIEWER_TRAVEL_SELECT],
      "Destination.privateLocation",
    );
    return result.lastError ? null : result.data;
  }

  const { data, error } = await supabase
    .from("profiles")
    .select(VIEWER_TRAVEL_SELECT)
    .eq("id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return data as Record<string, unknown>;
}

export async function setTravelLocation(input: {
  enabled: boolean;
  latitude?: number | null;
  longitude?: number | null;
  city?: string | null;
  radiusKm?: number | null;
}): Promise<SetTravelLocationResult> {
  const radius = normalizeDiscoveryRadiusKm(input.radiusKm ?? null);
  if (input.enabled && radius == null) {
    return { ok: false, error: "invalid_radius" };
  }

  const { data, error } = await supabase.rpc(
    "splove_set_travel_location",
    buildTravelLocationRpcArgs({
      enabled: input.enabled,
      latitude: input.latitude,
      longitude: input.longitude,
      city: input.enabled ? normalizeProfileCityForStorage(input.city ?? null) : null,
      radiusKm: input.enabled ? radius : null,
    }),
  );

  if (error) {
    return { ok: false, error: error.message || "rpc_error" };
  }

  const row = (data ?? {}) as Record<string, unknown>;
  if (row.ok !== true) {
    const err = typeof row.error === "string" ? row.error : "unknown_error";
    return { ok: false, error: err };
  }

  return {
    ok: true,
    travel_location_enabled: row.travel_location_enabled === true,
    travel_city: typeof row.travel_city === "string" ? row.travel_city : undefined,
    travel_radius_km: normalizeDiscoveryRadiusKm(row.travel_radius_km) ?? undefined,
  };
}
