import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { verifyAppleTransactionJws } from "../_shared/appleJwsVerify.ts";
import {
  upsertAppleDestinationEntitlement,
  upsertApplePlayEntitlement,
  upsertAppleSplovePlusSubscription,
} from "../_shared/appleSubscriptionUpsert.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type RequestBody = {
  jwsRepresentation?: string;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "auth_required" }, 401);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user?.id) {
    return jsonResponse({ ok: false, error: "auth_invalid" }, 401);
  }

  const userId = authData.user.id;

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return jsonResponse({ ok: false, error: "invalid_json" }, 400);
  }

  const jwsRepresentation =
    typeof body.jwsRepresentation === "string" ? body.jwsRepresentation.trim() : "";
  if (!jwsRepresentation) {
    return jsonResponse({ ok: false, error: "missing_jws" }, 400);
  }

  let verifiedTx;
  try {
    verifiedTx = await verifyAppleTransactionJws(jwsRepresentation);
  } catch (err) {
    const message = err instanceof Error ? err.message : "jws_verification_failed";
    console.warn("[verify-apple-subscription] jws verify failed", message);
    return jsonResponse({ ok: false, error: message }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);

  try {
    if (verifiedTx.productId === "splove_play_monthly") {
      const result = await upsertApplePlayEntitlement(admin, userId, verifiedTx);
      return jsonResponse({
        ok: true,
        splovePlusActive: result.splovePlusActive,
        playActive: result.playActive,
        destinationActive: result.destinationActive,
        entitlement: {
          id: result.entitlementId,
          feature_key: "play",
          status: result.status,
          ends_at: result.endsAt,
          provider: "apple",
          external_id: verifiedTx.originalTransactionId,
          transaction_id: verifiedTx.transactionId,
          environment: verifiedTx.environment ?? null,
        },
      });
    }

    if (verifiedTx.productId === "splove_destination_monthly") {
      if (await newDestinationPurchaseIsSuspended(admin, userId)) {
        return jsonResponse({ ok: false, error: "commerce_suspended" }, 403);
      }
      const result = await upsertAppleDestinationEntitlement(admin, userId, verifiedTx);
      return jsonResponse({
        ok: true,
        splovePlusActive: result.splovePlusActive,
        playActive: result.playActive,
        destinationActive: result.destinationActive,
        entitlement: {
          id: result.entitlementId,
          feature_key: "destination",
          status: result.status,
          ends_at: result.endsAt,
          provider: "apple",
          external_id: verifiedTx.originalTransactionId,
          transaction_id: verifiedTx.transactionId,
          environment: verifiedTx.environment ?? null,
        },
      });
    }

    const result = await upsertAppleSplovePlusSubscription(admin, userId, verifiedTx);
    return jsonResponse({
      ok: true,
      splovePlusActive: result.splovePlusActive,
      playActive: result.playActive,
      destinationActive: result.destinationActive,
      subscription: {
        id: result.subscriptionId,
        status: result.status,
        ends_at: result.endsAt,
        provider: "apple",
        external_id: verifiedTx.originalTransactionId,
        transaction_id: verifiedTx.transactionId,
        environment: verifiedTx.environment ?? null,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "subscription_upsert_failed";
    console.warn("[verify-apple-subscription] upsert failed", message);
    return jsonResponse({ ok: false, error: message }, 400);
  }
});

/** Nouvel achat Destination refusé pendant la suspension. Un entitlement déjà enregistré peut être renouvelé. */
async function newDestinationPurchaseIsSuspended(
  admin: ReturnType<typeof createClient>,
  userId: string,
): Promise<boolean> {
  const suspension = await admin
    .from("commerce_suspensions")
    .select("suspended")
    .eq("feature_key", "destination")
    .maybeSingle();
  if (suspension.error || suspension.data?.suspended !== true) return false;

  const existing = await admin
    .from("user_entitlements")
    .select("expires_at")
    .eq("user_id", userId)
    .eq("feature_key", "destination")
    .maybeSingle();
  if (existing.error || !existing.data) return true;
  const expiresAt = existing.data.expires_at;
  if (typeof expiresAt !== "string" || expiresAt.length === 0) return false;
  return new Date(expiresAt).getTime() <= Date.now();
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
