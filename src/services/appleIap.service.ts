import { Capacitor } from "@capacitor/core";
import {
  NativePurchases,
  PURCHASE_TYPE,
  type Product,
  type Transaction,
} from "@capgo/native-purchases";
import {
  APPLE_SUBSCRIPTION_PRODUCT_ID_LIST,
  SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID,
  SPLOVE_PLAY_MONTHLY_PRODUCT_ID,
  SPLOVE_PLUS_MONTHLY_PRODUCT_ID,
  type AppleSubscriptionProductId,
} from "../constants/appleIapProducts";
import {
  SPLOVE_IAP_PRODUCT_IDS,
  type SploveIapProductId,
} from "../types/sploveCommerce.types";
import { isNativeCapacitorApp } from "../lib/authRedirect";

/** Produit App Store chargé via StoreKit (prix localisé Apple). */
export type AppleIapStoreProduct = {
  productId: string;
  title: string;
  description: string;
  /** Prix formaté Apple (ex. « 14,99 € »). */
  priceString: string;
  price: number;
  currencyCode: string;
};

/**
 * Données de transaction à transmettre à la future Edge Function de validation.
 * Ne constitue pas une preuve d'entitlement côté client — validation serveur requise.
 */
export type AppleIapVerificationPayload = {
  productId: string;
  transactionId: string;
  /** Présent dans le JWS décodé côté serveur ; absent du type Transaction Capgo. */
  originalTransactionId?: string;
  purchaseDate: string;
  originalPurchaseDate?: string;
  expirationDate?: string;
  isActive?: boolean;
  environment?: Transaction["environment"];
  subscriptionState?: Transaction["subscriptionState"];
  willCancel?: boolean | null;
  /** StoreKit 2 — recommandé pour App Store Server API v2. */
  jwsRepresentation?: string;
  /** Reçu StoreKit legacy (base64) — repli validation serveur. */
  receipt?: string;
  appAccountToken?: string | null;
};

export type AppleIapPurchaseOutcome =
  | { ok: true; transaction: AppleIapVerificationPayload }
  | { ok: false; error: string; userCancelled?: boolean; pending?: boolean };

const APPLE_CONSUMABLE_PRODUCT_IDS = new Set<string>(Object.values(SPLOVE_IAP_PRODUCT_IDS));

function purchaseErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error != null && "message" in error) {
    return String((error as { message?: unknown }).message ?? "");
  }
  return "";
}

/** Ask to Buy / paiement différé StoreKit — aucun JWS n'est délivré. */
export function isPendingPurchaseError(error: unknown): boolean {
  const normalized = purchaseErrorMessage(error).toLowerCase();
  return (
    normalized.includes("transaction pending") ||
    normalized.includes("payment pending") ||
    normalized.includes("ask to buy")
  );
}

function isIosNativeApp(): boolean {
  return isNativeCapacitorApp() && Capacitor.getPlatform() === "ios";
}

export function isIosAppleIapRuntime(): boolean {
  return isIosNativeApp();
}

function mapStoreProduct(product: Product): AppleIapStoreProduct {
  return {
    productId: product.identifier,
    title: product.title,
    description: product.description,
    priceString: product.priceString,
    price: product.price,
    currencyCode: product.currencyCode,
  };
}

function mapTransaction(transaction: Transaction): AppleIapVerificationPayload {
  return {
    productId: transaction.productIdentifier,
    transactionId: transaction.transactionId,
    purchaseDate: transaction.purchaseDate,
    originalPurchaseDate: transaction.originalPurchaseDate,
    expirationDate: transaction.expirationDate,
    isActive: transaction.isActive,
    environment: transaction.environment,
    subscriptionState: transaction.subscriptionState,
    willCancel: transaction.willCancel,
    jwsRepresentation: transaction.jwsRepresentation,
    receipt: transaction.receipt,
    appAccountToken: transaction.appAccountToken,
  };
}

/** Détecte une annulation utilisateur StoreKit (pas une erreur technique). */
export function isUserCancelledPurchaseError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const normalized = message.toLowerCase();
  return (
    normalized.includes("user cancelled") ||
    normalized.includes("user canceled") ||
    normalized.includes("payment was cancelled") ||
    normalized.includes("payment was canceled") ||
    normalized.includes("skerrorpaymentcancelled")
  );
}

function toPurchaseError(error: unknown): AppleIapPurchaseOutcome {
  if (isUserCancelledPurchaseError(error)) {
    return { ok: false, error: "user_cancelled", userCancelled: true };
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error != null && "message" in error
        ? String((error as { message?: unknown }).message ?? "purchase_failed")
        : "purchase_failed";
  return { ok: false, error: message };
}

/** True uniquement sur l'app iOS native Capacitor (pas web / simulateur sans billing). */
export function isAppleIapPlatform(): boolean {
  return isIosNativeApp();
}

/** Vérifie le support StoreKit / billing sur l'appareil. */
export async function checkAppleBillingSupported(): Promise<boolean> {
  if (!isIosNativeApp()) return false;
  try {
    const { isBillingSupported } = await NativePurchases.isBillingSupported();
    return isBillingSupported;
  } catch (err) {
    console.warn("[appleIap] isBillingSupported failed", err);
    return false;
  }
}

async function fetchAppleSubscriptionProduct(
  productIdentifier: AppleSubscriptionProductId,
): Promise<AppleIapStoreProduct | null> {
  if (!isIosNativeApp()) return null;

  const { product } = await NativePurchases.getProduct({
    productIdentifier,
    productType: PURCHASE_TYPE.SUBS,
  });

  return mapStoreProduct(product);
}

async function purchaseAppleSubscription(
  productIdentifier: AppleSubscriptionProductId,
  options?: { appAccountToken?: string },
): Promise<AppleIapPurchaseOutcome> {
  if (!isIosNativeApp()) {
    return { ok: false, error: "not_ios_native" };
  }

  try {
    const transaction = await NativePurchases.purchaseProduct({
      productIdentifier,
      productType: PURCHASE_TYPE.SUBS,
      quantity: 1,
      appAccountToken: options?.appAccountToken,
    });

    return { ok: true, transaction: mapTransaction(transaction) };
  } catch (err) {
    console.warn("[appleIap] purchaseAppleSubscription failed", productIdentifier, err);
    return toPurchaseError(err);
  }
}

/** Charge le produit d'abonnement `splove_plus_monthly` et son prix localisé Apple. */
export async function fetchSplovePlusMonthlyProduct(): Promise<AppleIapStoreProduct | null> {
  return fetchAppleSubscriptionProduct(SPLOVE_PLUS_MONTHLY_PRODUCT_ID);
}

/** Charge le produit d'abonnement `splove_play_monthly` et son prix localisé Apple. */
export async function fetchSplovePlayMonthlyProduct(): Promise<AppleIapStoreProduct | null> {
  return fetchAppleSubscriptionProduct(SPLOVE_PLAY_MONTHLY_PRODUCT_ID);
}

/** Charge le produit d'abonnement `splove_destination_monthly` et son prix localisé Apple. */
export async function fetchSploveDestinationMonthlyProduct(): Promise<AppleIapStoreProduct | null> {
  return fetchAppleSubscriptionProduct(SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID);
}

/**
 * Lance l'achat de l'abonnement mensuel SPLove+ via la feuille Apple.
 * Ne modifie aucun entitlement Supabase — retourne les données pour validation serveur.
 */
export async function purchaseSplovePlusMonthly(options?: {
  /** UUID StoreKit 2 recommandé (lien achat ↔ compte SPLove). */
  appAccountToken?: string;
}): Promise<AppleIapPurchaseOutcome> {
  return purchaseAppleSubscription(SPLOVE_PLUS_MONTHLY_PRODUCT_ID, options);
}

/**
 * Lance l'achat de l'abonnement mensuel Play (`splove_play_monthly`) via la feuille Apple.
 * Ne modifie aucun entitlement Supabase — validation serveur requise.
 */
export async function purchaseSplovePlayMonthly(options?: {
  appAccountToken?: string;
}): Promise<AppleIapPurchaseOutcome> {
  return purchaseAppleSubscription(SPLOVE_PLAY_MONTHLY_PRODUCT_ID, options);
}

/**
 * Lance l'achat de l'abonnement mensuel Destination (`splove_destination_monthly`).
 * Ne modifie aucun entitlement Supabase — validation serveur requise.
 */
export async function purchaseSploveDestinationMonthly(options?: {
  appAccountToken?: string;
}): Promise<AppleIapPurchaseOutcome> {
  return purchaseAppleSubscription(SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID, options);
}

/**
 * Restaure les achats Apple puis retourne les transactions courantes filtrées
 * sur les abonnements SPLove connus (plus, play, destination).
 */
export async function restoreAppleSubscriptionPurchases(): Promise<AppleIapVerificationPayload[]> {
  return syncAppleSubscriptionEntitlements({ restoreFirst: true });
}

/**
 * Restaure les achats Apple puis retourne les transactions courantes filtrées
 * sur `splove_plus_monthly` (données pour validation serveur).
 */
export async function restoreSplovePlusMonthlyPurchases(): Promise<AppleIapVerificationPayload[]> {
  return syncSplovePlusMonthlyEntitlements({ restoreFirst: true });
}

/**
 * Lit les entitlements StoreKit courants pour les abonnements SPLove connus.
 * Optionnellement appelle `restorePurchases()` avant la lecture.
 */
export async function syncAppleSubscriptionEntitlements(options?: {
  restoreFirst?: boolean;
  productIds?: readonly string[];
}): Promise<AppleIapVerificationPayload[]> {
  if (!isIosNativeApp()) return [];

  if (options?.restoreFirst) {
    await NativePurchases.restorePurchases();
  }

  const { purchases } = await NativePurchases.getPurchases({
    productType: PURCHASE_TYPE.SUBS,
    onlyCurrentEntitlements: true,
  });

  const allowed = new Set(options?.productIds ?? APPLE_SUBSCRIPTION_PRODUCT_ID_LIST);

  return purchases
    .filter((tx) => allowed.has(tx.productIdentifier))
    .map(mapTransaction);
}

/**
 * Lit les entitlements StoreKit courants pour `splove_plus_monthly`.
 * Optionnellement appelle `restorePurchases()` avant la lecture.
 */
export async function syncSplovePlusMonthlyEntitlements(options?: {
  restoreFirst?: boolean;
}): Promise<AppleIapVerificationPayload[]> {
  return syncAppleSubscriptionEntitlements({
    restoreFirst: options?.restoreFirst,
    productIds: [SPLOVE_PLUS_MONTHLY_PRODUCT_ID],
  });
}

/** Extrait le payload de vérification depuis une transaction StoreKit brute. */
export function toAppleIapVerificationPayload(
  transaction: Transaction,
): AppleIapVerificationPayload {
  return mapTransaction(transaction);
}

export async function purchaseAppleUndo(
  appAccountToken: string,
): Promise<AppleIapPurchaseOutcome> {
  if (!isIosNativeApp()) {
    return { ok: false, error: "not_ios_native" };
  }

  try {
    const transaction = await NativePurchases.purchaseProduct({
      productIdentifier: "splove_undo_1",
      productType: PURCHASE_TYPE.INAPP,
      quantity: 1,
      appAccountToken,
      autoAcknowledgePurchases: false,
    });

    return { ok: true, transaction: mapTransaction(transaction) };
  } catch (error) {
    return toPurchaseError(error);
  }
}

export async function verifyAndFinishAppleUndo(
  transaction: AppleIapVerificationPayload,
): Promise<void> {
  const { jwsRepresentation, transactionId } = transaction;
  if (!jwsRepresentation?.trim() || !transactionId) {
    throw new Error("missing_apple_undo_transaction");
  }

  const { supabase } = await import("../lib/supabase");
  const { data, error } = await supabase.functions.invoke<{ ok: boolean }>(
    "verify-apple-undo",
    { body: { jwsRepresentation } },
  );

  if (error || data?.ok !== true) {
    throw error ?? new Error("apple_undo_credit_not_confirmed");
  }

  await NativePurchases.acknowledgePurchase({ purchaseToken: transactionId });
}

export async function purchaseAppleGhost(
  appAccountToken: string,
): Promise<AppleIapPurchaseOutcome> {
  if (!isIosNativeApp()) {
    return { ok: false, error: "not_ios_native" };
  }

  try {
    const transaction = await NativePurchases.purchaseProduct({
      productIdentifier: SPLOVE_IAP_PRODUCT_IDS.ghost24h,
      productType: PURCHASE_TYPE.INAPP,
      quantity: 1,
      appAccountToken,
      autoAcknowledgePurchases: false,
    });

    return { ok: true, transaction: mapTransaction(transaction) };
  } catch (error) {
    return toPurchaseError(error);
  }
}

export async function verifyAndFinishAppleGhost(
  transaction: AppleIapVerificationPayload,
): Promise<{ outcome: "activated" | "credited" | "replayed" }> {
  const { jwsRepresentation, transactionId, productId } = transaction;
  if (
    productId !== SPLOVE_IAP_PRODUCT_IDS.ghost24h ||
    !jwsRepresentation?.trim() ||
    !transactionId
  ) {
    throw new Error("missing_apple_ghost_transaction");
  }

  const { ghostGrantMayFinish } = await import("../lib/ghostModeUnitPurchase");
  const { supabase } = await import("../lib/supabase");
  const { data, error } = await supabase.functions.invoke<{
    ok: boolean;
    outcome?: string;
  }>("verify-apple-ghost", { body: { jwsRepresentation } });

  if (error || data?.ok !== true || !ghostGrantMayFinish(data.outcome)) {
    throw error ?? new Error("apple_ghost_not_confirmed");
  }

  await NativePurchases.acknowledgePurchase({ purchaseToken: transactionId });
  return { outcome: data.outcome };
}

/**
 * Achat unitaire StoreKit. La transaction n'est pas acquittée ici :
 * acknowledgeApplePurchase n'est appelé qu'après validation serveur.
 */
export async function purchaseAppleConsumable(
  productIdentifier: SploveIapProductId,
  options?: { appAccountToken?: string },
): Promise<AppleIapPurchaseOutcome> {
  if (!isIosNativeApp()) {
    return { ok: false, error: "not_ios_native" };
  }
  if (!APPLE_CONSUMABLE_PRODUCT_IDS.has(productIdentifier)) {
    return { ok: false, error: "unknown_product" };
  }

  try {
    const transaction = await NativePurchases.purchaseProduct({
      productIdentifier,
      productType: PURCHASE_TYPE.INAPP,
      quantity: 1,
      appAccountToken: options?.appAccountToken,
      autoAcknowledgePurchases: false,
    });

    return { ok: true, transaction: mapTransaction(transaction) };
  } catch (err) {
    if (isPendingPurchaseError(err)) {
      return { ok: false, error: "purchase_pending", pending: true };
    }
    console.warn("[appleIap] purchaseAppleConsumable failed", productIdentifier, err);
    return toPurchaseError(err);
  }
}

/**
 * Transactions StoreKit encore ouvertes (Transaction.unfinished).
 */
export async function listUnfinishedApplePurchases(): Promise<AppleIapVerificationPayload[]> {
  if (!isIosNativeApp()) return [];
  const { purchases } = await NativePurchases.getPurchases({
    onlyUnfinished: true,
  } as never);
  return purchases.map(mapTransaction);
}

/** Termine la transaction StoreKit locale. Ne constitue pas une preuve d'achat. */
export async function acknowledgeApplePurchase(transactionId: string): Promise<void> {
  const purchaseToken = transactionId.trim();
  if (!purchaseToken) throw new Error("missing_transaction_id");
  await NativePurchases.acknowledgePurchase({ purchaseToken });
}
