/** Invalidation immédiate des caches d'entitlement premium après activation bêta / serveur. */
export const SPLOVE_ENTITLEMENT_CHANGED_EVENT = "splove-entitlement-changed";

export type SploveEntitlementChangedDetail = {
  userId: string;
  featureType?: string;
};

export function dispatchSploveEntitlementChanged(
  userId: string,
  featureType?: string,
): void {
  if (typeof window === "undefined" || !userId) return;
  window.dispatchEvent(
    new CustomEvent<SploveEntitlementChangedDetail>(SPLOVE_ENTITLEMENT_CHANGED_EVENT, {
      detail: { userId, featureType },
    }),
  );
}
