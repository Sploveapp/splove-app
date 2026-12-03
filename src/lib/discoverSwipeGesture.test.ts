import { describe, expect, it } from "vitest";
import {
  DISCOVER_SWIPE_COMMIT_PX,
  DISCOVER_SWIPE_FLICK_MIN_PX,
  DISCOVER_SWIPE_FLICK_VELOCITY_PX_MS,
  DISCOVER_TAP_MAX_PX,
  resolveDiscoverSwipeAxis,
  resolveDiscoverSwipeGesture,
} from "./discoverSwipeGesture";

describe("resolveDiscoverSwipeGesture", () => {
  it("drag gauche dépasse le seuil → Pass", () => {
    expect(resolveDiscoverSwipeGesture(-DISCOVER_SWIPE_COMMIT_PX, 0)).toEqual({
      kind: "pass",
    });
    expect(resolveDiscoverSwipeGesture(-120, 4)).toEqual({ kind: "pass" });
  });

  it("drag droite dépasse le seuil → Like classique (pas Play)", () => {
    expect(resolveDiscoverSwipeGesture(DISCOVER_SWIPE_COMMIT_PX, 0)).toEqual({
      kind: "like_classic",
    });
    expect(resolveDiscoverSwipeGesture(140, -3)).toEqual({ kind: "like_classic" });
  });

  it("petit mouvement → tap détail (distinction tap/drag)", () => {
    expect(resolveDiscoverSwipeGesture(0, 0)).toEqual({ kind: "tap" });
    expect(resolveDiscoverSwipeGesture(DISCOVER_TAP_MAX_PX, DISCOVER_TAP_MAX_PX)).toEqual({
      kind: "tap",
    });
  });

  it("mouvement insuffisant → reset sans action", () => {
    expect(resolveDiscoverSwipeGesture(40, 0)).toEqual({ kind: "reset" });
    expect(resolveDiscoverSwipeGesture(-40, 20)).toEqual({ kind: "reset" });
  });

  it("swipe rapide court avec vélocité → commit", () => {
    const dx = DISCOVER_SWIPE_FLICK_MIN_PX + 4;
    expect(resolveDiscoverSwipeGesture(-dx, 2, -DISCOVER_SWIPE_FLICK_VELOCITY_PX_MS)).toEqual({
      kind: "pass",
    });
    expect(resolveDiscoverSwipeGesture(dx, -2, DISCOVER_SWIPE_FLICK_VELOCITY_PX_MS)).toEqual({
      kind: "like_classic",
    });
  });

  it("mouvement principalement vertical → reset (pas de swipe)", () => {
    expect(resolveDiscoverSwipeGesture(20, 90)).toEqual({ kind: "reset" });
    expect(resolveDiscoverSwipeGesture(-30, 120)).toEqual({ kind: "reset" });
  });

  it("swipe actif sans abonnement Play — droite reste like_classic", () => {
    expect(resolveDiscoverSwipeGesture(90, 0).kind).toBe("like_classic");
  });
});

describe("resolveDiscoverSwipeAxis", () => {
  it("verrouille horizontal quand deltaX domine", () => {
    expect(resolveDiscoverSwipeAxis(24, 6)).toBe("horizontal");
    expect(resolveDiscoverSwipeAxis(-30, 8)).toBe("horizontal");
  });

  it("verrouille vertical quand deltaY domine", () => {
    expect(resolveDiscoverSwipeAxis(6, 24)).toBe("vertical");
    expect(resolveDiscoverSwipeAxis(8, -40)).toBe("vertical");
  });

  it("reste indécis sur micro-mouvement", () => {
    expect(resolveDiscoverSwipeAxis(4, 3)).toBeNull();
  });
});
