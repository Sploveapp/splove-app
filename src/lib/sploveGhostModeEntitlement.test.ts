import { describe, expect, it } from "vitest";
import {
  ghostActivationActive,
  isGhostModeEntitlementActive,
  isFeatureActivationRowActive,
  resolveFeatureActivationEndMs,
} from "./sploveGhostModeEntitlement";

describe("resolveFeatureActivationEndMs", () => {
  it("prefers ends_at then expires_at", () => {
    expect(
      resolveFeatureActivationEndMs({
        ends_at: "2026-08-23T14:00:00.000Z",
        expires_at: "2026-08-23T10:00:00.000Z",
      }),
    ).toBe(Date.parse("2026-08-23T14:00:00.000Z"));
    expect(
      resolveFeatureActivationEndMs({
        expires_at: "2026-08-23T14:00:00.000Z",
      }),
    ).toBe(Date.parse("2026-08-23T14:00:00.000Z"));
  });
});

describe("isGhostModeEntitlementActive", () => {
  const now = Date.parse("2026-08-23T12:00:00.000Z");

  it("returns true when ghost_mode row uses ends_at", () => {
    expect(
      isGhostModeEntitlementActive(
        [{ feature_type: "ghost_mode", ends_at: "2026-08-23T14:00:00.000Z", status: "active" }],
        now,
      ),
    ).toBe(true);
  });

  it("returns true when ghost_mode row uses legacy expires_at only", () => {
    expect(
      isGhostModeEntitlementActive(
        [{ feature_type: "ghost_mode", expires_at: "2026-08-23T14:00:00.000Z" }],
        now,
      ),
    ).toBe(true);
  });

  it("returns false when ghost_mode expired or inactive", () => {
    expect(
      isGhostModeEntitlementActive(
        [{ feature_type: "ghost_mode", ends_at: "2026-08-23T10:00:00.000Z", status: "active" }],
        now,
      ),
    ).toBe(false);
    expect(
      isGhostModeEntitlementActive(
        [{ feature_type: "ghost_mode", ends_at: "2026-08-23T14:00:00.000Z", status: "expired" }],
        now,
      ),
    ).toBe(false);
  });
});

describe("ghostActivationActive alias", () => {
  it("matches isGhostModeEntitlementActive", () => {
    const now = Date.parse("2026-08-23T12:00:00.000Z");
    const rows = [{ feature_type: "ghost_mode", ends_at: "2026-08-23T14:00:00.000Z", status: "active" }];
    expect(ghostActivationActive(rows, now)).toBe(isGhostModeEntitlementActive(rows, now));
  });
});

describe("isFeatureActivationRowActive", () => {
  it("treats null status as active (COALESCE prod)", () => {
    const now = Date.parse("2026-08-23T12:00:00.000Z");
    expect(
      isFeatureActivationRowActive(
        { feature_type: "ghost_mode", expires_at: "2026-08-23T14:00:00.000Z", status: null },
        "ghost_mode",
        now,
      ),
    ).toBe(true);
  });
});

describe("ghost feed visibility rule (documented)", () => {
  /** Aligné feed SQL : profil exclu si ghost actif ET pas visible dans Move. */
  function isExcludedFromOthersFeed(ghostActive: boolean, ghostMoveVisible: boolean): boolean {
    return ghostActive && !ghostMoveVisible;
  }

  it("candidate hidden only when ghost active AND move visible false", () => {
    expect(isExcludedFromOthersFeed(true, false)).toBe(true);
    expect(isExcludedFromOthersFeed(true, true)).toBe(false);
    expect(isExcludedFromOthersFeed(false, false)).toBe(false);
  });
});
