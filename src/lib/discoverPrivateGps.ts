export type PrivateDiscoverGps = {
  id: string;
  gps_ready: true;
  distance_approx_km: number;
};

const PRIVATE_COORDINATES = [
  "latitude",
  "longitude",
  "travel_latitude",
  "travel_longitude",
] as const;

export function isPrivateDiscoverCandidate(
  value: unknown,
): value is PrivateDiscoverGps {
  if (!value || typeof value !== "object") return false;

  const p = value as Record<string, unknown>;
  const distance = p.distance_approx_km;

  return (
    typeof p.id === "string" &&
    p.id.trim().length > 0 &&
    p.gps_ready === true &&
    typeof distance === "number" &&
    Number.isFinite(distance) &&
    distance >= 5 &&
    distance <= 100 &&
    distance % 5 === 0 &&
    PRIVATE_COORDINATES.every(
      (key) => !Object.prototype.hasOwnProperty.call(p, key),
    )
  );
}

export function buildPrivateDiscoverDistanceById(
  candidates: readonly unknown[],
): Map<string, number | null> {
  const distances = new Map<string, number | null>();

  for (const candidate of candidates) {
    if (!isPrivateDiscoverCandidate(candidate)) {
      throw new Error("Invalid private Discover GPS payload");
    }

    distances.set(candidate.id, candidate.distance_approx_km);
  }

  return distances;
}
