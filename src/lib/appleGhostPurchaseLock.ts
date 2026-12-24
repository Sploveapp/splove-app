const inFlight = new Set<string>();

/** Empêche un second achat Mode discret tant que le premier n’est pas terminé. */
export function beginAppleGhostPurchase(userId: string): boolean {
  if (inFlight.has(userId)) return false;
  inFlight.add(userId);
  return true;
}

export function endAppleGhostPurchase(userId: string): void {
  inFlight.delete(userId);
}
