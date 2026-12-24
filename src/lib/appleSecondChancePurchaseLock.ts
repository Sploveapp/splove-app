const inFlight = new Set<string>();

/** Empêche un second achat Coup franc tant que le premier n’est pas terminé. */
export function beginAppleSecondChancePurchase(userId: string): boolean {
  if (inFlight.has(userId)) return false;
  inFlight.add(userId);
  return true;
}

export function endAppleSecondChancePurchase(userId: string): void {
  inFlight.delete(userId);
}