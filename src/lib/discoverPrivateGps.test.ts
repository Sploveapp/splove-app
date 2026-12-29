import { describe, expect, it } from "vitest";
import {
  isPrivateDiscoverCandidate,
  buildPrivateDiscoverDistanceById,
} from "./discoverPrivateGps";

const valid = {
  id: "profile-test",
  gps_ready: true,
  distance_approx_km: 15,
};

describe("Private Discover GPS", () => {
  it("accepts a valid private candidate", () => {
    expect(isPrivateDiscoverCandidate(valid)).toBe(true);
  });

  it("rejects all precise GPS fields", () => {
    for (const key of [
      "latitude", "longitude",
      "travel_latitude", "travel_longitude",
    ]) {
      expect(isPrivateDiscoverCandidate({
        ...valid, [key]: null,
      })).toBe(false);
    }
  });

  it("rejects invalid distance buckets", () => {
    for (const distance of [null, 0, 7, 105, NaN, "15"]) {
      expect(isPrivateDiscoverCandidate({
        ...valid, distance_approx_km: distance,
      })).toBe(false);
    }
  });

  it("rejects unavailable GPS", () => {
    expect(isPrivateDiscoverCandidate({
      ...valid, gps_ready: false,
    })).toBe(false);
  });

  it("builds the approximate distance map", () => {
    expect(buildPrivateDiscoverDistanceById([valid])
      .get(valid.id)).toBe(15);
  });

  it("rejects an invalid payload", () => {
    expect(() => buildPrivateDiscoverDistanceById([
      { ...valid, latitude: 43.3 },
    ])).toThrow();
  });

  it("accepts an empty feed", () => {
    expect(buildPrivateDiscoverDistanceById([]).size).toBe(0);
  });
});
