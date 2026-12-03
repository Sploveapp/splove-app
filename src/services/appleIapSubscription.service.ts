import { isCommerceSuspended } from "../constants/suspendedCommerce";
import { fetchCommerceSuspensionFlags } from "../lib/suspendedCommerceAccess";
import { supabase } from "../lib/supabase";
import {
  purchaseSploveDestinationMonthly,
  purchaseSplovePlayMonthly,
  purchaseSplovePlusMonthly,
  restoreAppleSubscriptionPurchases,
} from "./appleIap.service";

export type AppleSubscriptionVerifyResponse = {
  ok: boolean;
  splovePlusActive?: boolean;
  playActive?: boolean;
  destinationActive?: boolean;
  error?: string;
};

export type PurchaseAndVerifyOutcome =
  | { ok: true; splovePlusActive: boolean; playActive: boolean; destinationActive: boolean }
  | { ok: false; error: string; userCancelled?: boolean };

export type RestoreAndVerifyOutcome = {
  ok: true;
  splovePlusActive: boolean;
  playActive: boolean;
  destinationActive: boolean;
  restoredCount: number;
};

/**
 * Envoie le JWS StoreKit au serveur — seule source d'entitlement après achat Apple.
 * Ne fait confiance à aucun champ productId / expiration côté client.
 */
export async function verifyAppleSubscriptionOnServer(
  jwsRepresentation: string,
): Promise<AppleSubscriptionVerifyResponse> {
  const trimmed = jwsRepresentation?.trim();
  if (!trimmed) {
    return { ok: false, error: "missing_jws" };
  }

  try {
    const { data, error } = await supabase.functions.invoke<{
      ok?: boolean;
      splovePlusActive?: boolean;
      playActive?: boolean;
      destinationActive?: boolean;
      error?: string;
    }>("verify-apple-subscription", {
      body: { jwsRepresentation: trimmed },
    });

    if (error) {
      return { ok: false, error: error.message || "verify_failed" };
    }
    if (!data?.ok) {
      return { ok: false, error: typeof data?.error === "string" ? data.error : "verify_failed" };
    }

    return {
      ok: true,
      splovePlusActive: data.splovePlusActive === true,
      playActive: data.playActive === true,
      destinationActive: data.destinationActive === true,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "verify_failed";
    return { ok: false, error: message };
  }
}

async function purchaseAndVerifySubscription(
  userId: string,
  purchase: typeof purchaseSplovePlusMonthly,
): Promise<PurchaseAndVerifyOutcome> {
  const result = await purchase({ appAccountToken: userId });
  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      userCancelled: result.userCancelled,
    };
  }

  const jws = result.transaction.jwsRepresentation;
  if (!jws) {
    return { ok: false, error: "missing_jws" };
  }

  const verify = await verifyAppleSubscriptionOnServer(jws);
  if (!verify.ok) {
    return { ok: false, error: verify.error || "verify_failed" };
  }

  if (import.meta.env.VITE_APPLE_UNDO_SANDBOX === "1") {
    try {
      const { NativePurchases } = await import("@capgo/native-purchases");
      await NativePurchases.acknowledgePurchase({
        purchaseToken: result.transaction.transactionId,
      });
    } catch (error) {
      // Supabase a déjà confirmé l’abonnement. Garder son statut actif.
      console.warn("[appleIap] Subscription finalization failed", error);
    }
  }

  return {
    ok: true,
    splovePlusActive: verify.splovePlusActive === true,
    playActive: verify.playActive === true,
    destinationActive: verify.destinationActive === true,
  };
}

/** Achète splove_plus_monthly puis valide côté serveur (appAccountToken = userId). */
export async function purchaseAndVerifySplovePlus(
  userId: string,
): Promise<PurchaseAndVerifyOutcome> {
  return purchaseAndVerifySubscription(userId, purchaseSplovePlusMonthly);
}

/** Achète splove_play_monthly puis valide côté serveur (appAccountToken = userId). */
export async function purchaseAndVerifySplovePlay(
  userId: string,
): Promise<PurchaseAndVerifyOutcome> {
  return purchaseAndVerifySubscription(userId, purchaseSplovePlayMonthly);
}

/** Achète splove_destination_monthly puis valide côté serveur (appAccountToken = userId). */
export async function purchaseAndVerifySploveDestination(
  userId: string,
): Promise<PurchaseAndVerifyOutcome> {
  const flags = await fetchCommerceSuspensionFlags();
  if (isCommerceSuspended("destination", flags)) {
    return { ok: false, error: "commerce_suspended" };
  }
  return purchaseAndVerifySubscription(userId, purchaseSploveDestinationMonthly);
}

/** Restaure les achats Apple puis valide chaque JWS pertinent côté serveur. */
export async function restoreAndVerifySplovePlus(): Promise<RestoreAndVerifyOutcome> {
  const transactions = await restoreAppleSubscriptionPurchases();
  if (transactions.length === 0) {
    return {
      ok: true,
      splovePlusActive: false,
      playActive: false,
      destinationActive: false,
      restoredCount: 0,
    };
  }

  let splovePlusActive = false;
  let playActive = false;
  let destinationActive = false;
  for (const tx of transactions) {
    const jws = tx.jwsRepresentation;
    if (!jws) continue;
    const verify = await verifyAppleSubscriptionOnServer(jws);
    if (!verify.ok) continue;
    if (verify.splovePlusActive) splovePlusActive = true;
    if (verify.playActive) playActive = true;
    if (verify.destinationActive) destinationActive = true;
  }

  return {
    ok: true,
    splovePlusActive,
    playActive,
    destinationActive,
    restoredCount: transactions.length,
  };
}
