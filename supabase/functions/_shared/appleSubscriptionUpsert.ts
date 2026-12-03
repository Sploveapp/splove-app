import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  assertAppAccountTokenMatchesUser,
  subscriptionStatusFromVerifiedTransaction,
  type AppleVerifiedTransaction,
} from "./appleJwsVerify.ts";

export type AppleSubscriptionUpsertResult = {
  subscriptionId: string;
  status: "active" | "expired" | "canceled" | "past_due";
  endsAt: string | null;
  splovePlusActive: boolean;
  playActive: boolean;
  destinationActive: boolean;
};

export type AppleFeatureEntitlementUpsertResult = {
  entitlementId: string;
  featureKey: string;
  status: "active" | "expired" | "canceled";
  endsAt: string | null;
  splovePlusActive: boolean;
  playActive: boolean;
  destinationActive: boolean;
};

/** @deprecated Alias — Play utilise AppleFeatureEntitlementUpsertResult. */
export type ApplePlayEntitlementUpsertResult = AppleFeatureEntitlementUpsertResult;

const PLAY_FEATURE_KEY = "play";
const DESTINATION_FEATURE_KEY = "destination";
const PLAY_PRODUCT_ID = "splove_play_monthly";
const DESTINATION_PRODUCT_ID = "splove_destination_monthly";
const PLUS_PRODUCT_ID = "splove_plus_monthly";

function msToIso(ms?: number): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString();
}

/**
 * UPSERT idempotent dans public.subscriptions (service_role).
 * external_id = originalTransactionId Apple.
 */
export async function upsertAppleSplovePlusSubscription(
  admin: SupabaseClient,
  userId: string,
  tx: AppleVerifiedTransaction,
): Promise<AppleSubscriptionUpsertResult> {
  assertAppAccountTokenMatchesUser(tx, userId);
  if (tx.productId !== PLUS_PRODUCT_ID) {
    throw new Error("invalid_product_id");
  }

  const status = subscriptionStatusFromVerifiedTransaction(tx);
  const endsAt = msToIso(tx.expiresDate);
  const startedAt =
    msToIso(tx.originalPurchaseDate ?? tx.purchaseDate) ?? new Date().toISOString();
  const nowIso = new Date().toISOString();
  const externalId = tx.originalTransactionId;

  const rowPayload = {
    profile_id: userId,
    plan: "plus" as const,
    status,
    provider: "apple",
    external_id: externalId,
    started_at: startedAt,
    ends_at: endsAt,
    updated_at: nowIso,
  };

  const { data: byExternal, error: externalLookupError } = await admin
    .from("subscriptions")
    .select("id, profile_id")
    .eq("provider", "apple")
    .eq("external_id", externalId)
    .maybeSingle();

  if (externalLookupError) {
    throw new Error(externalLookupError.message);
  }

  if (byExternal) {
    // profile_id NULL = compte supprimé (SET NULL). Ne jamais réattacher l’OTID.
    // Garder en sync avec src/lib/appleSubscriptionBindPolicy.ts
    if (typeof byExternal.profile_id !== "string" || byExternal.profile_id !== userId) {
      throw new Error("subscription_owned_by_other_account");
    }
    const { data: updated, error: updateError } = await admin
      .from("subscriptions")
      .update(rowPayload)
      .eq("id", byExternal.id)
      .select("id, status, ends_at")
      .single();
    if (updateError) throw new Error(updateError.message);
    return finalizeResult(updated, userId, admin);
  }

  const { data: activeRow, error: activeLookupError } = await admin
    .from("subscriptions")
    .select("id")
    .eq("profile_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (activeLookupError) {
    throw new Error(activeLookupError.message);
  }

  if (activeRow) {
    const { data: updated, error: updateError } = await admin
      .from("subscriptions")
      .update(rowPayload)
      .eq("id", activeRow.id)
      .select("id, status, ends_at")
      .single();
    if (updateError) throw new Error(updateError.message);
    return finalizeResult(updated, userId, admin);
  }

  if (status !== "active") {
    const { data: inserted, error: insertError } = await admin
      .from("subscriptions")
      .insert(rowPayload)
      .select("id, status, ends_at")
      .single();
    if (insertError) throw new Error(insertError.message);
    return finalizeResult(inserted, userId, admin);
  }

  const { data: inserted, error: insertError } = await admin
    .from("subscriptions")
    .insert(rowPayload)
    .select("id, status, ends_at")
    .single();
  if (insertError) throw new Error(insertError.message);
  return finalizeResult(inserted, userId, admin);
}

async function readAccessFlags(
  admin: SupabaseClient,
  userId: string,
): Promise<{ splovePlusActive: boolean; playActive: boolean; destinationActive: boolean }> {
  const { data: plus, error: plusError } = await admin.rpc("discover_user_has_splove_plus", {
    p_uid: userId,
  });
  if (plusError) {
    throw new Error(plusError.message);
  }

  const nowIso = new Date().toISOString();
  const { data: entitlementRows, error: entitlementError } = await admin
    .from("user_entitlements")
    .select("feature_key, expires_at")
    .eq("user_id", userId)
    .in("feature_key", [PLAY_FEATURE_KEY, DESTINATION_FEATURE_KEY]);
  if (entitlementError) {
    throw new Error(entitlementError.message);
  }

  const isActive = (featureKey: string): boolean => {
    const row = (entitlementRows ?? []).find((r) => r.feature_key === featureKey);
    return row != null && (row.expires_at == null || row.expires_at > nowIso);
  };

  return {
    splovePlusActive: plus === true,
    playActive: plus === true || isActive(PLAY_FEATURE_KEY),
    destinationActive: plus === true || isActive(DESTINATION_FEATURE_KEY),
  };
}

async function upsertAppleFeatureEntitlement(
  admin: SupabaseClient,
  userId: string,
  tx: AppleVerifiedTransaction,
  featureKey: string,
  expectedProductId: string,
): Promise<AppleFeatureEntitlementUpsertResult> {
  assertAppAccountTokenMatchesUser(tx, userId);
  if (tx.productId !== expectedProductId) {
    throw new Error("invalid_product_id");
  }

  const status = subscriptionStatusFromVerifiedTransaction(tx);
  const nowIso = new Date().toISOString();
  let endsAt = msToIso(tx.expiresDate);
  if (status !== "active") {
    endsAt = msToIso(tx.revocationDate) ?? endsAt ?? nowIso;
  } else if (!endsAt) {
    endsAt = nowIso;
  }

  const metadata = {
    productId: tx.productId,
    originalTransactionId: tx.originalTransactionId,
    transactionId: tx.transactionId,
    environment: tx.environment ?? null,
    provider: "apple",
  };

  const { data: row, error } = await admin
    .from("user_entitlements")
    .upsert(
      {
        user_id: userId,
        feature_key: featureKey,
        source: "subscription",
        expires_at: endsAt,
        metadata,
        updated_at: nowIso,
      },
      { onConflict: "user_id,feature_key" },
    )
    .select("id, expires_at")
    .single();

  if (error) throw new Error(error.message);

  const flags = await readAccessFlags(admin, userId);
  return {
    entitlementId: row.id,
    featureKey,
    status,
    endsAt: row.expires_at,
    splovePlusActive: flags.splovePlusActive,
    playActive: flags.playActive,
    destinationActive: flags.destinationActive,
  };
}

/**
 * UPSERT idempotent de l'entitlement `play` (abonnement splove_play_monthly).
 * N'écrit PAS dans public.subscriptions — ne pas activer SPLove+.
 */
export async function upsertApplePlayEntitlement(
  admin: SupabaseClient,
  userId: string,
  tx: AppleVerifiedTransaction,
): Promise<AppleFeatureEntitlementUpsertResult> {
  return upsertAppleFeatureEntitlement(admin, userId, tx, PLAY_FEATURE_KEY, PLAY_PRODUCT_ID);
}

/**
 * UPSERT idempotent de l'entitlement `destination` (abonnement splove_destination_monthly).
 * N'écrit PAS dans public.subscriptions — ne pas activer SPLove+.
 */
export async function upsertAppleDestinationEntitlement(
  admin: SupabaseClient,
  userId: string,
  tx: AppleVerifiedTransaction,
): Promise<AppleFeatureEntitlementUpsertResult> {
  return upsertAppleFeatureEntitlement(
    admin,
    userId,
    tx,
    DESTINATION_FEATURE_KEY,
    DESTINATION_PRODUCT_ID,
  );
}

async function finalizeResult(
  row: { id: string; status: string; ends_at: string | null },
  userId: string,
  admin: SupabaseClient,
): Promise<AppleSubscriptionUpsertResult> {
  const flags = await readAccessFlags(admin, userId);

  return {
    subscriptionId: row.id,
    status: row.status as AppleSubscriptionUpsertResult["status"],
    endsAt: row.ends_at,
    splovePlusActive: flags.splovePlusActive,
    playActive: flags.playActive,
    destinationActive: flags.destinationActive,
  };
}
