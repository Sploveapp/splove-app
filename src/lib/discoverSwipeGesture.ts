/** Seuils alignés sur `DiscoverSwipeCard` dans `Discover.tsx`. */
export const DISCOVER_SWIPE_COMMIT_PX = 56;
export const DISCOVER_SWIPE_FLICK_MIN_PX = 22;
export const DISCOVER_SWIPE_FLICK_VELOCITY_PX_MS = 0.42;
export const DISCOVER_TAP_MAX_PX = 15;
export const DISCOVER_SWIPE_AXIS_LOCK_PX = 8;
export const DISCOVER_SWIPE_AXIS_DOMINANCE_RATIO = 1.2;

export type DiscoverSwipeGesture =
  | { kind: "tap" }
  | { kind: "pass" }
  | { kind: "like_classic" }
  | { kind: "reset" };

export type DiscoverSwipeAxis = "horizontal" | "vertical" | null;

/** Verrouille l’axe du geste dès qu’une direction domine clairement. */
export function resolveDiscoverSwipeAxis(dx: number, dy: number): DiscoverSwipeAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < DISCOVER_SWIPE_AXIS_LOCK_PX && absY < DISCOVER_SWIPE_AXIS_LOCK_PX) {
    return null;
  }
  if (absX >= absY * DISCOVER_SWIPE_AXIS_DOMINANCE_RATIO) {
    return "horizontal";
  }
  if (absY >= absX * DISCOVER_SWIPE_AXIS_DOMINANCE_RATIO) {
    return "vertical";
  }
  return null;
}

function isHorizontalSwipeIntent(totalDx: number, totalDy: number): boolean {
  const absX = Math.abs(totalDx);
  const absY = Math.abs(totalDy);
  return absX >= DISCOVER_SWIPE_AXIS_LOCK_PX && absX > absY;
}

/** Résout le geste horizontal — swipe droit = Like classique, jamais Play. */
export function resolveDiscoverSwipeGesture(
  totalDx: number,
  totalDy: number,
  velocityXPxMs = 0,
): DiscoverSwipeGesture {
  const absX = Math.abs(totalDx);
  const absY = Math.abs(totalDy);

  if (absX <= DISCOVER_TAP_MAX_PX && absY <= DISCOVER_TAP_MAX_PX) {
    return { kind: "tap" };
  }

  const horizontalIntent = isHorizontalSwipeIntent(totalDx, totalDy);
  const flickCommit =
    horizontalIntent &&
    absX >= DISCOVER_SWIPE_FLICK_MIN_PX &&
    Math.abs(velocityXPxMs) >= DISCOVER_SWIPE_FLICK_VELOCITY_PX_MS;

  if (flickCommit) {
    if (velocityXPxMs < 0) {
      return { kind: "pass" };
    }
    if (velocityXPxMs > 0) {
      return { kind: "like_classic" };
    }
    return totalDx < 0 ? { kind: "pass" } : { kind: "like_classic" };
  }

  if (horizontalIntent && totalDx <= -DISCOVER_SWIPE_COMMIT_PX) {
    return { kind: "pass" };
  }
  if (horizontalIntent && totalDx >= DISCOVER_SWIPE_COMMIT_PX) {
    return { kind: "like_classic" };
  }
  return { kind: "reset" };
}
