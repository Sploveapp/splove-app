import { createClient } from "jsr:@supabase/supabase-js@2";

const GHOST_PRODUCT_ID = "splove_ghost_24h";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) {
    return Response.json({ error: "server_misconfigured" }, { status: 500 });
  }

  const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) {
    return Response.json({ error: "auth_required" }, { status: 401 });
  }

  const { data, error: authError } = await createClient(url, anonKey).auth.getUser(token);
  const userId = data.user?.id;
  if (authError || !userId) {
    return Response.json({ error: "invalid_session" }, { status: 401 });
  }

  const testerId = Deno.env.get("APPLE_UNDO_SANDBOX_TEST_USER_ID");
  if (!testerId || userId !== testerId) {
    return Response.json({ error: "sandbox_not_enabled" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const verifierUrl = Deno.env.get("APPLE_GHOST_VERIFIER_URL")?.trim();
  const verifierSecret = Deno.env.get("APPLE_UNDO_VERIFIER_SECRET")?.trim();
  if (!verifierUrl || !verifierSecret) {
    return Response.json({ error: "ghost_verifier_not_ready" }, { status: 503 });
  }

  if (body?.action === "preflight") {
    try {
      const probe = await fetch(verifierUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${verifierSecret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ probe: true }),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      const probed = await probe.json().catch(() => null);
      if (!probe.ok || probed?.productId !== GHOST_PRODUCT_ID) {
        return Response.json({ error: "ghost_verifier_not_ready" }, { status: 503 });
      }
    } catch {
      return Response.json({ error: "ghost_verifier_not_ready" }, { status: 503 });
    }

    const { data: status, error: statusError } = await createClient(url, serviceKey)
      .rpc("splove_apple_ghost_sandbox_preflight", { p_user_id: userId });
    const ready = status as { ok?: boolean; grant_ready?: boolean; already_active?: boolean } | null;
    if (statusError || ready?.ok !== true || ready.grant_ready !== true) {
      return Response.json({ error: "ghost_activation_not_ready" }, { status: 503 });
    }
    return Response.json({ ok: true, alreadyActive: ready.already_active === true });
  }

  const jws = body?.jwsRepresentation;
  if (typeof jws !== "string" || !jws.trim()) {
    return Response.json({ error: "missing_jws" }, { status: 400 });
  }

  let transactionId: string;
  try {
    const verification = await fetch(verifierUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${verifierSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jwsRepresentation: jws.trim(), userId }),
      redirect: "error",
      signal: AbortSignal.timeout(75_000),
    });

    if (!verification.ok) {
      console.warn("[apple-ghost] verifier HTTP status", verification.status);
      if (verification.status === 422) {
        return Response.json({ error: "apple_verification_failed" }, { status: 422 });
      }
      return Response.json({ error: "apple_verifier_unavailable" }, { status: 502 });
    }

    const verified = await verification.json();
    if (
      verified?.productId !== GHOST_PRODUCT_ID ||
      typeof verified?.transactionId !== "string" ||
      !verified.transactionId.trim()
    ) {
      return Response.json({ error: "invalid_verifier_response" }, { status: 502 });
    }
    transactionId = verified.transactionId;
  } catch (error) {
    console.warn("[apple-ghost] verification rejected", {
      name: error instanceof Error ? error.name : "unknown",
    });
    return Response.json({ error: "apple_verification_failed" }, { status: 422 });
  }

  const { data: granted, error } = await createClient(url, serviceKey)
    .rpc("splove_grant_apple_ghost_sandbox", {
      p_user_id: userId,
      p_transaction_id: transactionId,
    });

  if (error || (granted !== "activated" && granted !== "replayed" && granted !== "credited")) {
    return Response.json({ error: "activation_failed" }, { status: 500 });
  }

  return Response.json({
    ok: true,
    outcome: granted,
    alreadyActivated: granted !== "activated",
  });
});
