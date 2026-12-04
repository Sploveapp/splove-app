import { supabase } from "../lib/supabase";
import { SPLOVE_IAP_PRODUCT_IDS } from "../types/sploveCommerce.types";
import {
  acknowledgeApplePurchase,
  listUnfinishedApplePurchases,
  purchaseAppleConsumable,
} from "./appleIap.service";

export const SPLOVE_SECOND_CHANCE_PRODUCT_ID = SPLOVE_IAP_PRODUCT_IDS.secondChance1;

export type AppleSecondChancePurchaseOutcome =
  | {
      ok: true;
      acknowledged: boolean;
      alreadyFulfilled: boolean;
    }
  | { ok: false; error: string; userCancelled?: boolean; pending?: boolean };

type VerifyResponse = {
  ok?: boolean;
  alreadyFulfilled?: boolean;
  productId?: string;
  error?: string;
};

async function readInvokeFailure(error: unknown, data: VerifyResponse | null): Promise<string> {
  if (typeof data?.error === "string" && data.error) return data.error;
  const context =
    error != null && typeof error === "object" && "context" in error
      ? (error as { context?: unknown }).context
      : null;
  if (context != null && typeof context === "object" && "json" in context) {
    const readJson = (context as { json?: () => Promise<unknown> }).json;
    if (typeof readJson === "function") {
      try {
        const body = (await readJson.call(context)) as { error?: unknown };
        if (typeof body?.error === "string" && body.error) return body.error;
      } catch {
        // Corps déjà consommé ou non JSON.
      }
    }
  }
  if (error != null && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return "verify_failed";
}

async function verifySecondChanceConsumableOnServer(
  jwsRepresentation: string,
): Promise<{ ok: true; alreadyFulfilled: boolean } | { ok: false; error: string }> {
  const trimmed = jwsRepresentation.trim();
  if (!trimmed) return { ok: false, error: "missing_jws" };

  const { data, error } = await supabase.functions.invoke<VerifyResponse>(
    "verify-apple-consumable",
    { body: { jwsRepresentation: trimmed } },
  );

  if (error || !data?.ok) {
    return { ok: false, error: await readInvokeFailure(error, data) };
  }

  if (data.productId != null && data.productId !== SPLOVE_SECOND_CHANCE_PRODUCT_ID) {
    return { ok: false, error: "wrong_product" };
  }

  return { ok: true, alreadyFulfilled: data.alreadyFulfilled === true };
}

async function fulfillVerifiedSecondChanceJws(
  jwsRepresentation: string,
  transactionId: string,
): Promise<AppleSecondChancePurchaseOutcome> {
  const verify = await verifySecondChanceConsumableOnServer(jwsRepresentation);
  if (!verify.ok) return { ok: false, error: verify.error };

  try {
    await acknowledgeApplePurchase(transactionId);
    return {
      ok: true,
      acknowledged: true,
      alreadyFulfilled: verify.alreadyFulfilled,
    };
  } catch (err) {
    console.warn("[appleIapSecondChance] acknowledge failed after fulfillment", err);
    return {
      ok: true,
      acknowledged: false,
      alreadyFulfilled: verify.alreadyFulfilled,
    };
  }
}

const resumeInFlight = new Set<string>();

/** Rejoue une transaction Coup franc non finalisée (idempotence serveur via transaction_id). */
async function resumeOneSecondChance(
  transactionId: string,
  jws: string,
): Promise<AppleSecondChancePurchaseOutcome> {
  const id = transactionId.trim();
  const signed = jws.trim();
  if (!id || !signed) return { ok: false, error: "missing_transaction" };
  if (resumeInFlight.has(id)) return { ok: false, error: "resume_in_flight" };
  resumeInFlight.add(id);
  try {
    return await fulfillVerifiedSecondChanceJws(signed, id);
  } finally {
    resumeInFlight.delete(id);
  }
}

/**
 * Achats Coup franc encore ouverts pour ce compte (appAccountToken = userId).
 */
export async function resumeUnfinishedAppleSecondChance(
  userId: string,
): Promise<AppleSecondChancePurchaseOutcome | null> {
  let pending;
  try {
    pending = await listUnfinishedApplePurchases();
  } catch (err) {
    console.warn("[appleIapSecondChance] unfinished list failed", err);
    return null;
  }

  const uid = userId.toLowerCase();
  const mine = pending.filter(
    (tx) =>
      tx.productId === SPLOVE_SECOND_CHANCE_PRODUCT_ID &&
      tx.appAccountToken?.toLowerCase() === uid &&
      (tx.jwsRepresentation?.trim() ?? "") !== "",
  );

  if (mine.length === 0) return null;

  let last: AppleSecondChancePurchaseOutcome = { ok: false, error: "no_resume" };
  for (const tx of mine) {
    last = await resumeOneSecondChance(
      tx.transactionId,
      tx.jwsRepresentation!.trim(),
    );
    if (!last.ok) {
      console.warn("[appleIapSecondChance] unfinished transaction left open", last.error);
    }
  }
  return last;
}

/**
 * Feuille Apple → verify-apple-consumable → +1 crédit second_chance → acquittement StoreKit.
 */
export async function purchaseAndVerifyAppleSecondChance(
  userId: string,
): Promise<AppleSecondChancePurchaseOutcome> {
  const recovered = await resumeUnfinishedAppleSecondChance(userId);
  if (recovered?.ok === true) {
    return recovered;
  }

  const purchase = await purchaseAppleConsumable(SPLOVE_SECOND_CHANCE_PRODUCT_ID, {
    appAccountToken: userId,
  });
  if (!purchase.ok) {
    return {
      ok: false,
      error: purchase.error,
      userCancelled: purchase.userCancelled,
      pending: purchase.pending,
    };
  }

  const jws = purchase.transaction.jwsRepresentation?.trim() ?? "";
  if (!jws) return { ok: false, error: "missing_jws" };

  if (purchase.transaction.productId !== SPLOVE_SECOND_CHANCE_PRODUCT_ID) {
    return { ok: false, error: "wrong_product" };
  }

  return fulfillVerifiedSecondChanceJws(jws, purchase.transaction.transactionId);
}