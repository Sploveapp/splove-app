import type { SploveIndividualOptionKey } from "./splovePlusPricing";
import { SPLOVE_IAP_PRODUCT_IDS, type SploveIapProductId } from "../types/sploveCommerce.types";
import { SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID } from "./appleIapProducts";

/**
 * Suspension commerciale du lancement.
 * Passer une clé à false, ici et dans public.commerce_suspensions, réouvre cette offre seule.
 * Le tarif SPLove+ ne dépend pas de ces interrupteurs.
 * Le seuil d'un abonnement déjà souscrit est effective_at, lu sur la ligne
 * au moment où la suspension est réellement activée. Il n'y a pas de date fixe.
 */
export const SUSPENDED_COMMERCE_FEATURES = {
  destination: true,
  boost: true,
  priority: true,
} as const;

export type SuspendedCommerceFeature = keyof typeof SUSPENDED_COMMERCE_FEATURES;

export type CommerceSuspensionFlags = Record<SuspendedCommerceFeature, boolean>;

export const LOCAL_COMMERCE_SUSPENSIONS: CommerceSuspensionFlags = {
  destination: SUSPENDED_COMMERCE_FEATURES.destination,
  boost: SUSPENDED_COMMERCE_FEATURES.boost,
  priority: SUSPENDED_COMMERCE_FEATURES.priority,
};

const FEATURE_ALIASES: Record<string, SuspendedCommerceFeature | null> = {
  destination: "destination",
  splove_destination_monthly: "destination",
  boost: "boost",
  boost_visibility: "boost",
  splove_boost_30m: "boost",
  priority: "priority",
  priority_meet: "priority",
  splove_priority_meet_24h: "priority",
};

export function suspendedCommerceFeatureFromKey(raw: string | null | undefined): SuspendedCommerceFeature | null {
  if (!raw) return null;
  return FEATURE_ALIASES[raw.trim()] ?? null;
}

export function isCommerceSuspended(
  feature: SuspendedCommerceFeature,
  flags: CommerceSuspensionFlags = LOCAL_COMMERCE_SUSPENSIONS,
): boolean {
  return flags[feature] === true;
}

export function isOptionCommerciallySuspended(
  optionKey: SploveIndividualOptionKey,
  flags: CommerceSuspensionFlags = LOCAL_COMMERCE_SUSPENSIONS,
): boolean {
  const feature = suspendedCommerceFeatureFromKey(optionKey);
  return feature != null && isCommerceSuspended(feature, flags);
}

export function suspendedProductFeature(
  productId: string,
): SuspendedCommerceFeature | null {
  return suspendedCommerceFeatureFromKey(productId);
}

export const SUSPENDED_STORE_PRODUCT_IDS = [
  SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID,
  SPLOVE_IAP_PRODUCT_IDS.boost30m,
  SPLOVE_IAP_PRODUCT_IDS.priorityMeet24h,
] as const;

export function isSuspendedStoreProduct(
  productId: string,
  flags: CommerceSuspensionFlags = LOCAL_COMMERCE_SUSPENSIONS,
): boolean {
  const feature = suspendedProductFeature(productId);
  return feature != null && isCommerceSuspended(feature, flags);
}

export type SuspendedAccessFacts = {
  betaUnlocked: boolean;
  referralPlusUntil: string | null;
  subscriptionActive: boolean;
  subscriptionStartedAt: string | null;
  entitlementActive: boolean;
  creditBalance: number;
  activationEndsAt: string | null;
  destinationEnabled: boolean;
};

/**
 * Destination suit SPLove+ déjà acquis : bêta, parrainage encore valable,
 * ou abonnement actif commencé avant effectiveAt.
 * Boost et Priorité suivent un achat propre : entitlement, crédit ou activation.
 * Un abonnement seul ne les conserve pas.
 * effectiveAt null : la suspension n'a pas encore d'instant enregistré ;
 * un abonnement actif avec une date de début conserve alors Destination.
 * Une date de début absente ne prouve pas un droit acquis avant la suspension.
 */
export function keepsSuspendedCommerceAccess(
  feature: SuspendedCommerceFeature,
  facts: SuspendedAccessFacts,
  flags: CommerceSuspensionFlags = LOCAL_COMMERCE_SUSPENSIONS,
  nowMs = Date.now(),
  effectiveAt: string | null = null,
): boolean {
  if (!isCommerceSuspended(feature, flags)) return true;
  if (feature === "destination") {
    if (facts.betaUnlocked) return true;
    if (facts.referralPlusUntil) {
      const until = new Date(facts.referralPlusUntil).getTime();
      if (Number.isFinite(until) && until > nowMs) return true;
    }
    if (facts.subscriptionActive && facts.subscriptionStartedAt) {
      const started = new Date(facts.subscriptionStartedAt).getTime();
      const cutoff = effectiveAt ? new Date(effectiveAt).getTime() : Number.NaN;
      if (Number.isFinite(started) && (!effectiveAt || !Number.isFinite(cutoff) || started < cutoff)) {
        return true;
      }
    }
  }
  if (facts.entitlementActive) return true;
  if ((feature === "boost" || feature === "priority") && facts.creditBalance > 0) return true;
  if ((feature === "boost" || feature === "priority") && facts.activationEndsAt) {
    const ends = new Date(facts.activationEndsAt).getTime();
    if (Number.isFinite(ends) && ends > nowMs) return true;
  }
  return false;
}

export function isKnownSuspendedProductId(productId: string): productId is SploveIapProductId | typeof SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID {
  return (SUSPENDED_STORE_PRODUCT_IDS as readonly string[]).includes(productId);
}
