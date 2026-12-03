/**
 * Identifiants App Store — abonnements auto-renouvelables (distincts des consumables IAP).
 */
export const APPLE_SUBSCRIPTION_PRODUCT_IDS = {
  /** Product ID App Store Connect : splove_plus_monthly (1 mois). */
  splovePlusMonthly: "splove_plus_monthly",
  /** Product ID App Store Connect : splove_play_monthly (1 mois, groupe SPLove Play). */
  splovePlayMonthly: "splove_play_monthly",
  /** Product ID App Store Connect : splove_destination_monthly (1 mois, groupe SPLove Destination). */
  sploveDestinationMonthly: "splove_destination_monthly",
} as const;

export type AppleSubscriptionProductId =
  (typeof APPLE_SUBSCRIPTION_PRODUCT_IDS)[keyof typeof APPLE_SUBSCRIPTION_PRODUCT_IDS];

/** Abonnement mensuel SPLove+ — raccourci vers le Product ID App Store. */
export const SPLOVE_PLUS_MONTHLY_PRODUCT_ID = APPLE_SUBSCRIPTION_PRODUCT_IDS.splovePlusMonthly;

/** Abonnement mensuel Play individuel — raccourci vers le Product ID App Store. */
export const SPLOVE_PLAY_MONTHLY_PRODUCT_ID = APPLE_SUBSCRIPTION_PRODUCT_IDS.splovePlayMonthly;

/** Abonnement mensuel Destination — raccourci vers le Product ID App Store. */
export const SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID =
  APPLE_SUBSCRIPTION_PRODUCT_IDS.sploveDestinationMonthly;

export const APPLE_SUBSCRIPTION_PRODUCT_ID_LIST: readonly AppleSubscriptionProductId[] = [
  SPLOVE_PLUS_MONTHLY_PRODUCT_ID,
  SPLOVE_PLAY_MONTHLY_PRODUCT_ID,
  SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID,
];

export function isAppleSubscriptionProductId(
  productId: string,
): productId is AppleSubscriptionProductId {
  return (APPLE_SUBSCRIPTION_PRODUCT_ID_LIST as readonly string[]).includes(productId);
}
