import { SPLOVE_IAP_PRODUCT_IDS, type SploveIapProductId } from "../types/sploveCommerce.types";
import {
  SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID,
  SPLOVE_PLAY_MONTHLY_PRODUCT_ID,
} from "./appleIapProducts";
import type { Language } from "../i18n";

/** Source unique de vérité — les 9 tarifs SPLove+ (pack + 8 options à l'unité). */
export const SPLOVE_PLUS_PACK_PRICE = {
  fr: "14,99 €/mois",
  en: "€14.99/month",
} as const;

export const SPLOVE_PLUS_PACK_SUBTITLE = {
  fr: "Play, Coup franc, Retour et Mode discret inclus",
  en: "Includes Play, Free kick, Undo, and Discreet mode",
} as const;

export type SploveIndividualOptionKey =
  | "play"
  | "boost"
  | "second_chance"
  | "undo"
  | "ghost_mode"
  | "priority"
  | "destination"
  | "common_places"
  | "smart_reminder";

export type SploveLocalizedPrice = {
  fr: string;
  en: string;
};

export type SploveIndividualOption = {
  key: SploveIndividualOptionKey;
  title: SploveLocalizedPrice;
  description: SploveLocalizedPrice;
  price: SploveLocalizedPrice;
  iapProductId?: SploveIapProductId;
  /** Abonnement StoreKit (Play mensuel) — distinct des consumables. */
  subscriptionProductId?: string;
  /** Produit branché côté backend IAP (migration consumables). */
  storeConfigured: boolean;
};

/** Produits consumables réellement mappés en base (092_splove_consumables_wallet). */
const WIRED_IAP_PRODUCT_IDS = new Set<SploveIapProductId>([
  SPLOVE_IAP_PRODUCT_IDS.boost30m,
  SPLOVE_IAP_PRODUCT_IDS.ghost24h,
  SPLOVE_IAP_PRODUCT_IDS.undo1,
  SPLOVE_IAP_PRODUCT_IDS.secondChance1,
  SPLOVE_IAP_PRODUCT_IDS.priorityMeet24h,
]);

export function isSploveStoreProductConfigured(productId?: SploveIapProductId): boolean {
  return productId != null && WIRED_IAP_PRODUCT_IDS.has(productId);
}

/**
 * Produit StoreKit pack : `splove_plus_monthly` (voir appleIapProducts.ts).
 * Ce flag n’est plus le gate UI — ne pas le confondre avec « Bientôt disponible ».
 */
export const SPLOVE_PLUS_PACK_STORE_CONFIGURED = true;

export const SPLOVE_INDIVIDUAL_OPTIONS: readonly SploveIndividualOption[] = [
  {
    key: "play",
    title: { fr: "Play", en: "Play" },
    description: {
      fr: "Exprime ton intention avant même les premiers mots.",
      en: "Express your intention before the first words.",
    },
    price: { fr: "2,99 €/mois", en: "€2.99/month" },
    subscriptionProductId: SPLOVE_PLAY_MONTHLY_PRODUCT_ID,
    storeConfigured: true,
  },
  {
    key: "boost",
    title: { fr: "Boost", en: "Boost" },
    description: {
      fr: "Passe devant tout le monde pendant 30 min.",
      en: "Move to the top for 30 minutes.",
    },
    price: { fr: "1,99 €", en: "€1.99" },
    iapProductId: SPLOVE_IAP_PRODUCT_IDS.boost30m,
    storeConfigured: isSploveStoreProductConfigured(SPLOVE_IAP_PRODUCT_IDS.boost30m),
  },
  {
    key: "second_chance",
    title: { fr: "Coup franc", en: "Free kick" },
    description: {
      fr: "Message direct sans match",
      en: "Direct message without match",
    },
    price: { fr: "1,49 €", en: "€1.49" },
    iapProductId: SPLOVE_IAP_PRODUCT_IDS.secondChance1,
    storeConfigured: isSploveStoreProductConfigured(SPLOVE_IAP_PRODUCT_IDS.secondChance1),
  },
  {
    key: "undo",
    title: { fr: "Retour", en: "Undo" },
    description: {
      fr: "Revois un profil passé trop vite",
      en: "Bring back a profile you passed too quickly",
    },
    price: { fr: "0,99 €", en: "€0.99" },
    iapProductId: SPLOVE_IAP_PRODUCT_IDS.undo1,
    storeConfigured: isSploveStoreProductConfigured(SPLOVE_IAP_PRODUCT_IDS.undo1),
  },
  {
    key: "ghost_mode",
    title: { fr: "Mode discret", en: "Discreet mode" },
    description: {
      fr: "Explore sans être vu(e).",
      en: "Browse without being seen.",
    },
    price: { fr: "2,99 €", en: "€2.99" },
    iapProductId: SPLOVE_IAP_PRODUCT_IDS.ghost24h,
    storeConfigured: isSploveStoreProductConfigured(SPLOVE_IAP_PRODUCT_IDS.ghost24h),
  },
  {
    key: "priority",
    title: { fr: "Priorité", en: "Priority" },
    description: {
      fr: "Passe en haut des propositions.",
      en: "Jump to the top of proposals.",
    },
    price: { fr: "3,99 €", en: "€3.99" },
    iapProductId: SPLOVE_IAP_PRODUCT_IDS.priorityMeet24h,
    storeConfigured: isSploveStoreProductConfigured(SPLOVE_IAP_PRODUCT_IDS.priorityMeet24h),
  },
  {
    key: "destination",
    title: { fr: "Destination", en: "Destination" },
    description: {
      fr: "Prépare tes rencontres avant d'arriver.",
      en: "Plan meetups before you arrive.",
    },
    price: { fr: "2,99 €/mois", en: "€2.99/month" },
    subscriptionProductId: SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID,
    storeConfigured: true,
  },
  {
    key: "common_places",
    title: { fr: "Lieux communs", en: "Common places" },
    description: {
      fr: "Repère où vos trajets peuvent se croiser.",
      en: "Spot where paths can realistically cross.",
    },
    price: { fr: "2,99 €", en: "€2.99" },
    storeConfigured: false,
  },
  {
    key: "smart_reminder",
    title: { fr: "Rappel intelligent", en: "Smart reminder" },
    description: {
      fr: "Une petite relance au bon moment.",
      en: "A timely nudge when it counts.",
    },
    price: { fr: "1,99 €", en: "€1.99" },
    storeConfigured: false,
  },
] as const;

/** Options individuelles incluses dans l'abonnement SPLove+ (catalogue tarifs). */
export const SPLOVE_PLUS_INCLUDED_OPTION_KEYS: readonly SploveIndividualOptionKey[] = [
  "play",
  "boost",
  "second_chance",
  "undo",
  "ghost_mode",
  "priority",
  "destination",
] as const;

export function isSplovePlusIncludedOption(key: SploveIndividualOptionKey): boolean {
  return SPLOVE_PLUS_INCLUDED_OPTION_KEYS.includes(key);
}

/** Entitlement SPLove+ actif (discover_user_has_splove_plus) — pas la simple appartenance au catalogue. */
export function userHasSplovePlusIncludedOption(
  splovePlusActive: boolean,
  key: SploveIndividualOptionKey,
): boolean {
  return splovePlusActive && isSplovePlusIncludedOption(key);
}

export type SploveIndividualOptionCardUi = {
  /** Utilisateur abonné SPLove+ et option incluse dans le pack. */
  includedForUser: boolean;
  showIncludedBadge: boolean;
  showActivateCta: boolean;
  showBuyCta: boolean;
  /**
   * Ancien CTA pack pour options sans IAP unitaire — plus utilisé (Play/Destination ont leur abo).
   */
  showPackSubscribeCta: boolean;
  /** Abonnement mensuel individuel (Play / Destination). */
  showSubscribeCta: boolean;
  /** Play individuel actif, sans SPLove+. */
  showPlayActiveBadge: boolean;
  /** Destination individuelle active, sans SPLove+. */
  showDestinationActiveBadge: boolean;
  disabled: boolean;
};

/** Inclus au pack, sans produit StoreKit unitaire (Lieux communs / Rappel). */
export function isSplovePackGatedIndividualOption(_key: SploveIndividualOptionKey): boolean {
  void _key;
  return false;
}

function isMonthlySubscriptionOption(key: SploveIndividualOptionKey): boolean {
  return key === "play" || key === "destination";
}

/**
 * Résout l’affichage CTA d’une carte option individuelle.
 * Ne confond pas « option listée dans le pack » et « utilisateur a SPLove+ ».
 */
export function resolveSploveIndividualOptionCardUi(input: {
  optionKey: SploveIndividualOptionKey;
  splovePlusActive: boolean;
  purchasable: boolean;
  timedSurface: boolean;
  timedActive: boolean;
  timedBlocking: boolean;
  hasFeatureUi: boolean;
  playEntitlementActive?: boolean;
  destinationEntitlementActive?: boolean;
}): SploveIndividualOptionCardUi {
  const includedForUser = userHasSplovePlusIncludedOption(input.splovePlusActive, input.optionKey);
  const packGated = isSplovePackGatedIndividualOption(input.optionKey);
  const isPlay = input.optionKey === "play";
  const isDestination = input.optionKey === "destination";
  const monthlySub = isMonthlySubscriptionOption(input.optionKey);
  const playActive = input.playEntitlementActive === true;
  const destinationActive = input.destinationEntitlementActive === true;
  const monthlyActive = isPlay ? playActive : isDestination ? destinationActive : false;
  const showIncludedBadge =
    includedForUser && !input.timedSurface && (input.hasFeatureUi || packGated || monthlySub);
  const showPlayActiveBadge = isPlay && playActive && !includedForUser;
  const showDestinationActiveBadge = isDestination && destinationActive && !includedForUser;
  const showActivateCta = includedForUser && input.hasFeatureUi && input.timedSurface && !input.timedActive;
  const showBuyCta = !monthlySub && input.purchasable && !includedForUser && !input.timedActive;
  const showSubscribeCta = monthlySub && !includedForUser && !monthlyActive;
  const showPackSubscribeCta = packGated && !includedForUser && !showBuyCta;
  const disabled =
    showPackSubscribeCta || showSubscribeCta
      ? false
      : !input.purchasable || (input.hasFeatureUi && input.timedBlocking && !includedForUser);

  return {
    includedForUser,
    showIncludedBadge,
    showActivateCta,
    showBuyCta,
    showPackSubscribeCta,
    showSubscribeCta,
    showPlayActiveBadge,
    showDestinationActiveBadge,
    disabled,
  };
}

export function formatSplovePrice(price: SploveLocalizedPrice, language: Language): string {
  return price[language];
}
