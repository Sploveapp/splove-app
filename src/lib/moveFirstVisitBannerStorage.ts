const MOVE_FIRST_VISIT_BANNER_DISMISSED_PREFIX = "splove_move_first_visit_banner_dismissed_";

export function moveFirstVisitBannerStorageKey(userId: string): string {
  return `${MOVE_FIRST_VISIT_BANNER_DISMISSED_PREFIX}${userId}`;
}

export function hasDismissedMoveFirstVisitBanner(userId: string | null | undefined): boolean {
  if (!userId?.trim()) return true;
  try {
    return localStorage.getItem(moveFirstVisitBannerStorageKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function markMoveFirstVisitBannerDismissed(userId: string | null | undefined): void {
  if (!userId?.trim()) return;
  try {
    localStorage.setItem(moveFirstVisitBannerStorageKey(userId), "1");
  } catch {
    /* quota / private mode */
  }
}
