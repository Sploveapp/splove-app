import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  decideSlotPublication,
  objectPathFromStoredUrl,
  slotWritePatch,
} from "../moderate-photo/publishDecision.ts";

/**
 * Revue humaine d'une photo laissée en pending_review.
 *
 * Appelable seulement avec la clé service, jamais avec le JWT d'un utilisateur.
 * Avant toute publication : re-téléchargement de l'objet et comparaison SHA-256
 * avec provider_labels.content_sha256. Si l'empreinte diffère, aucune écriture.
 * Une approbation remplace l'URL visible. Un refus ne retire pas une autre photo déjà en ligne.
 *
 * Corps : { "result_id": "<uuid>", "decision": "approved" | "rejected" }
 * Ne pas déployer sans validation explicite.
 */

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BUCKET = "profile-photos";
const MAX_BYTES = 12 * 1024 * 1024;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function serviceTokensMatch(provided: string, expected: string): boolean {
  const enc = new TextEncoder();
  const a = enc.encode(provided);
  const b = enc.encode(expected);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

function asArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", asArrayBufferView(bytes));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function downloadSha(admin: SupabaseClient, storagePath: string): Promise<string | null> {
  const { data, error } = await admin.storage.from(BUCKET).download(storagePath);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
  return sha256Hex(bytes);
}

function storedObjectRef(supabaseUrl: string, storagePath: string): string {
  const base = supabaseUrl.replace(/\/$/, "");
  const encoded = storagePath.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `${base}/storage/v1/object/public/${BUCKET}/${encoded}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceKey) return jsonResponse({ error: "server_misconfigured" }, 500);

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token || !serviceTokensMatch(token, serviceKey)) {
    return jsonResponse({ error: "unauthorized" }, 403);
  }

  let body: { result_id?: unknown; decision?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  const resultId = typeof body.result_id === "string" ? body.result_id.trim() : "";
  const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : null;
  if (!resultId || !decision) return jsonResponse({ error: "invalid_payload" }, 400);

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: result, error: resultErr } = await admin
    .from("photo_moderation_results")
    .select("id, user_id, photo_slot, storage_path, status, provider_labels")
    .eq("id", resultId)
    .maybeSingle();
  if (resultErr || !result) return jsonResponse({ error: "result_not_found" }, 404);
  if (result.status !== "pending_review") return jsonResponse({ error: "not_pending_review" }, 409);

  const photoSlot = result.photo_slot === 1 || result.photo_slot === 2 ? result.photo_slot : null;
  const storagePath = typeof result.storage_path === "string" ? result.storage_path : "";
  const userId = typeof result.user_id === "string" ? result.user_id : "";
  const labels = result.provider_labels as { content_sha256?: unknown } | null;
  const expectedHash = typeof labels?.content_sha256 === "string" ? labels.content_sha256 : "";
  if (!photoSlot || !storagePath || !userId || !expectedHash) {
    return jsonResponse({ error: "result_incomplete" }, 409);
  }

  const actualHash = await downloadSha(admin, storagePath);
  if (!actualHash || actualHash !== expectedHash) {
    return jsonResponse({ error: "hash_mismatch", profile_updated: false }, 409);
  }

  const { data: profile, error: profileErr } = await admin
    .from("profiles")
    .select("portrait_url, fullbody_url, photo1_status, photo2_status, moderation_strikes_count")
    .eq("id", userId)
    .maybeSingle();
  if (profileErr || !profile) return jsonResponse({ error: "profile_read_failed" }, 500);

  const observedUrl = photoSlot === 1 ? profile.portrait_url : profile.fullbody_url;
  const observedStatus = photoSlot === 1 ? profile.photo1_status : profile.photo2_status;
  const publication = decideSlotPublication({
    decision,
    providerComplete: true,
    hashMatches: true,
    liveStatus: typeof observedStatus === "string" ? observedStatus : null,
    livePath: objectPathFromStoredUrl(typeof observedUrl === "string" ? observedUrl : null),
    candidatePath: storagePath,
  });
  const patch = slotWritePatch({
    publication,
    photoSlot,
    storedRef: storedObjectRef(supabaseUrl, storagePath),
    rejectionCode: decision === "rejected" ? "non_compliant" : null,
    previousStrikes: typeof profile.moderation_strikes_count === "number" ? profile.moderation_strikes_count : 0,
  });
  if (!patch || publication.kind === "keep") {
    await admin
      .from("photo_moderation_results")
      .update({ status: decision, decision_reason: "human_review_kept_previous_photo" })
      .eq("id", resultId)
      .eq("status", "pending_review");
    return jsonResponse({
      status: decision,
      profile_updated: false,
      publication: publication.kind,
    });
  }

  const statusColumn = photoSlot === 1 ? "photo1_status" : "photo2_status";
  const urlColumn = photoSlot === 1 ? "portrait_url" : "fullbody_url";
  let update = admin
    .from("profiles")
    .update(patch)
    .eq("id", userId)
    .eq(statusColumn, observedStatus ?? "pending");
  update = observedUrl == null ? update.is(urlColumn, null) : update.eq(urlColumn, observedUrl);
  const { data: updated, error: upErr } = await update.select("id").maybeSingle();
  if (upErr) return jsonResponse({ error: "profile_update_failed", profile_updated: false }, 500);

  await admin
    .from("photo_moderation_results")
    .update({ status: decision, decision_reason: "human_review" })
    .eq("id", resultId)
    .eq("status", "pending_review");

  const profileUpdated = Boolean(updated?.id);
  return jsonResponse({
    status: profileUpdated ? decision : "pending_review",
    profile_updated: profileUpdated && decision === "approved",
    publication: publication.kind,
  });
});
