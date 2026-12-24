import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  contentHashesMatch,
  isSealedPublicationPath,
  objectPathFromStoredUrl,
  sealedPublicationPath,
  type PhotoSlot,
  isPhotoSlot,
  isOptionalPhotoSlot,
} from "../moderate-photo/publishDecision.ts";
import {
  clampPreviewTtlSec,
  isAdminReadAction,
  readBearerToken,
  readReviewAction,
  REVIEW_PREVIEW_TTL_SEC,
  sanitizeRejectReason,
} from "./reviewHuman.ts";

/**
 * Revue humaine d'une photo laissée en pending_review.
 *
 * Le frontend envoie uniquement le JWT du modérateur.
 * L'identité et l'appartenance moderation_staff sont vérifiées à chaque requête.
 * service_role reste exclusivement dans l'environnement serveur.
 *
 * Corps preview  : { "action": "preview", "result_id": "<uuid>" }
 * Corps revue    : { "result_id": "<uuid>", "decision": "approved" | "rejected" }
 * Corps file     : { "action": "list" | "count" | "history" }
 * Le chemin photo est lu depuis la soumission, jamais depuis le client.
 * Les lectures admin passent par l'Edge : authenticated n'a pas SELECT sur moderation_staff.
 */

const ADMIN_RESULT_COLUMNS =
  "id, user_id, photo_slot, status, provider, provider_labels, risk_score, decision_reason, reviewed_by, reviewed_at, created_at";
const HISTORY_LIMIT = 50;

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const BUCKET = "profile-photos";
const MAX_BYTES = 12 * 1024 * 1024;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function tokensMatch(provided: string, expected: string): boolean {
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

async function downloadBytes(
  admin: SupabaseClient,
  storagePath: string,
): Promise<{ bytes: Uint8Array; sha256: string } | null> {
  const { data, error } = await admin.storage.from(BUCKET).download(storagePath);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
  return { bytes, sha256: await sha256Hex(bytes) };
}

function storedObjectRef(supabaseUrl: string, storagePath: string): string {
  const base = supabaseUrl.replace(/\/$/, "");
  const encoded = storagePath.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `${base}/storage/v1/object/public/${BUCKET}/${encoded}`;
}

function rpcErrorCode(message: string | undefined): string {
  const raw = (message ?? "").toLowerCase();
  const codes = [
    "stale_submission",
    "not_pending_review",
    "concurrent_profile_change",
    "moderator_not_staff",
    "moderator_mismatch",
    "result_not_found",
    "profile_update_failed",
    "result_update_failed",
    "publish_path_mismatch",
    "checked_path_mismatch",
    "hash_mismatch",
    "newer_decision_present",
    "reject_reason_required",
    "decision_mismatch",
    "sealed_owner_mismatch",
  ];
  return codes.find((code) => raw.includes(code)) ?? "review_commit_failed";
}

async function resolveVerifiedModeratorId(
  supabaseUrl: string,
  anonKey: string,
  admin: SupabaseClient,
  moderatorJwt: string,
): Promise<{ id: string } | { error: string; status: number }> {
  if (!moderatorJwt) return { error: "moderator_required", status: 401 };
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${moderatorJwt}` } },
  });
  const { data, error } = await userClient.auth.getUser();
  const moderatorId = data?.user?.id ?? "";
  if (error || !moderatorId) return { error: "moderator_unverified", status: 401 };

  const { data: staff, error: staffErr } = await admin
    .from("moderation_staff")
    .select("user_id")
    .eq("user_id", moderatorId)
    .maybeSingle();
  if (staffErr) return { error: "moderator_lookup_failed", status: 500 };
  if (!staff?.user_id) return { error: "moderator_not_staff", status: 403 };
  return { id: moderatorId };
}

async function claimSealedOwner(
  admin: SupabaseClient,
  storagePath: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin.rpc("claim_sealed_profile_photo_owner", {
    p_storage_path: storagePath,
    p_user_id: userId,
  });
  return !error && Boolean(data && typeof data === "object" && (data as { ok?: unknown }).ok === true);
}

async function sealCheckedBytes(
  admin: SupabaseClient,
  sealPath: string,
  bytes: Uint8Array,
  expectedHash: string,
  userId: string,
): Promise<boolean> {
  const existing = await downloadBytes(admin, sealPath);
  if (existing) {
    return contentHashesMatch(expectedHash, existing.sha256)
      && (await claimSealedOwner(admin, sealPath, userId));
  }

  const { error } = await admin.storage.from(BUCKET).upload(
    sealPath,
    new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
    {
      contentType: "application/octet-stream",
      upsert: false,
    },
  );
  if (error) {
    const raced = await downloadBytes(admin, sealPath);
    return Boolean(raced && contentHashesMatch(expectedHash, raced.sha256))
      && (await claimSealedOwner(admin, sealPath, userId));
  }
  const sealed = await downloadBytes(admin, sealPath);
  if (!sealed || !contentHashesMatch(expectedHash, sealed.sha256)) return false;
  return claimSealedOwner(admin, sealPath, userId);
}

type PendingSubmission = {
  resultId: string;
  userId: string;
  photoSlot: PhotoSlot;
  storagePath: string;
  expectedHash: string;
};

async function loadPendingSubmission(
  admin: SupabaseClient,
  resultId: string,
): Promise<PendingSubmission | { error: string; status: number }> {
  const { data: result, error: resultErr } = await admin
    .from("photo_moderation_results")
    .select("id, user_id, photo_slot, storage_path, status, provider, provider_labels")
    .eq("id", resultId)
    .maybeSingle();
  if (resultErr || !result) return { error: "result_not_found", status: 404 };
  if (result.status !== "pending_review" || result.provider === "processing") return { error: "not_pending_review", status: 409 };

  const photoSlot = isPhotoSlot(result.photo_slot) ? result.photo_slot : null;
  const storagePath = typeof result.storage_path === "string" ? result.storage_path.trim() : "";
  const userId = typeof result.user_id === "string" ? result.user_id : "";
  const labels = result.provider_labels as { content_sha256?: unknown } | null;
  const expectedHash = typeof labels?.content_sha256 === "string" ? labels.content_sha256 : "";
  if (!photoSlot || !storagePath || !userId || !expectedHash) {
    return { error: "result_incomplete", status: 409 };
  }
  if (!storagePath.startsWith(`${userId}/`) || storagePath.includes("..")) {
    return { error: "checked_path_mismatch", status: 409 };
  }
  return { resultId, userId, photoSlot, storagePath, expectedHash };
}

async function loadCheckedBytes(
  admin: SupabaseClient,
  submission: PendingSubmission,
): Promise<{ bytes: Uint8Array; sha256: string } | { error: string; status: number }> {
  const original = await downloadBytes(admin, submission.storagePath);
  if (!original || !contentHashesMatch(submission.expectedHash, original.sha256)) {
    return { error: "hash_mismatch", status: 409 };
  }
  return original;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!supabaseUrl || !serviceKey || !anonKey) return jsonResponse({ error: "server_misconfigured" }, 500);

  const moderatorJwt = readBearerToken(req.headers.get("Authorization"));
  if (!moderatorJwt) return jsonResponse({ error: "unauthorized" }, 401);
  if (tokensMatch(moderatorJwt, serviceKey) || tokensMatch(moderatorJwt, anonKey)) {
    return jsonResponse({ error: "unauthorized" }, 403);
  }

  let body: {
    action?: unknown;
    result_id?: unknown;
    decision?: unknown;
    storage_path?: unknown;
    expires_in?: unknown;
    reject_reason?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const action = readReviewAction(body);
  const resultId = typeof body.result_id === "string" ? body.result_id.trim() : "";
  const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : null;
  if (!action) return jsonResponse({ error: "invalid_payload" }, 400);
  if (!isAdminReadAction(action) && !resultId) return jsonResponse({ error: "invalid_payload" }, 400);
  if (action === "review" && !decision) return jsonResponse({ error: "invalid_payload" }, 400);
  const rejectReason = decision === "rejected" ? sanitizeRejectReason(body.reject_reason) : null;

  const admin = createClient(supabaseUrl, serviceKey);
  const moderator = await resolveVerifiedModeratorId(supabaseUrl, anonKey, admin, moderatorJwt);
  if ("error" in moderator) return jsonResponse({ error: moderator.error }, moderator.status);
  if (decision === "rejected" && !rejectReason) {
    return jsonResponse({ error: "reject_reason_required" }, 400);
  }

  if (action === "list") {
    const { data, error } = await admin
      .from("photo_moderation_results")
      .select(ADMIN_RESULT_COLUMNS)
      .eq("status", "pending_review")
      .or("provider.neq.processing,provider.is.null")
      .order("created_at", { ascending: true });
    if (error) return jsonResponse({ error: "queue_unavailable" }, 500);
    return jsonResponse({ ok: true, action: "list", results: data ?? [] });
  }

  if (action === "count") {
    const { count, error } = await admin
      .from("photo_moderation_results")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending_review")
      .or("provider.neq.processing,provider.is.null");
    if (error) return jsonResponse({ error: "queue_unavailable" }, 500);
    return jsonResponse({ ok: true, action: "count", count: count ?? 0 });
  }

  if (action === "history") {
    const { data, error } = await admin
      .from("photo_moderation_results")
      .select(ADMIN_RESULT_COLUMNS)
      .in("status", ["approved", "rejected"])
      .order("reviewed_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT);
    if (error) return jsonResponse({ error: "queue_unavailable" }, 500);
    return jsonResponse({ ok: true, action: "history", results: data ?? [] });
  }

  const submission = await loadPendingSubmission(admin, resultId);
  if ("error" in submission) return jsonResponse({ error: submission.error }, submission.status);

  const checked = await loadCheckedBytes(admin, submission);
  if ("error" in checked) {
    return jsonResponse({ error: checked.error, profile_updated: false }, checked.status);
  }

  if (action === "preview") {
    const expiresIn = clampPreviewTtlSec(body.expires_in ?? REVIEW_PREVIEW_TTL_SEC);
    const { data: signed, error: signErr } = await admin.storage
      .from(BUCKET)
      .createSignedUrl(submission.storagePath, expiresIn);
    if (signErr || !signed?.signedUrl) {
      return jsonResponse({ error: "preview_unavailable" }, 500);
    }
    return jsonResponse({
      ok: true,
      action: "preview",
      result_id: submission.resultId,
      expires_in: expiresIn,
      signed_url: signed.signedUrl,
    });
  }

  const { userId, photoSlot, storagePath, expectedHash } = submission;
  let publishPath: string | null = null;
  let publishUrl: string | null = null;
  if (decision === "approved") {
    publishPath = sealedPublicationPath(userId, photoSlot, resultId, expectedHash);
    if (!isSealedPublicationPath(userId, photoSlot, resultId, expectedHash, publishPath)) {
      return jsonResponse({ error: "publish_path_mismatch", profile_updated: false }, 500);
    }
    const sealedOk = await sealCheckedBytes(admin, publishPath, checked.bytes, expectedHash, userId);
    if (!sealedOk) {
      return jsonResponse({ error: "hash_mismatch", profile_updated: false }, 409);
    }
    const sealedAgain = await downloadBytes(admin, publishPath);
    if (!sealedAgain || !contentHashesMatch(expectedHash, sealedAgain.sha256)) {
      return jsonResponse({ error: "hash_mismatch", profile_updated: false }, 409);
    }
    publishUrl = storedObjectRef(supabaseUrl, publishPath);
  } else {
    const again = await downloadBytes(admin, storagePath);
    if (!again || !contentHashesMatch(expectedHash, again.sha256)) {
      return jsonResponse({ error: "hash_mismatch", profile_updated: false }, 409);
    }
  }

  if (isOptionalPhotoSlot(photoSlot)) {
    const { error } = await admin.rpc("commit_optional_photo_submission", {
      p_result_id: resultId, p_status: decision, p_sha256: expectedHash,
      p_publish_path: publishPath, p_publish_url: publishUrl,
      p_provider: null, p_labels: {}, p_risk_score: null,
      p_reason: rejectReason, p_reviewed_by: moderator.id,
    });
    if (error) return jsonResponse({ error: rpcErrorCode(error.message), profile_updated: false }, 409);
    if (publishPath) {
      const after = await downloadBytes(admin, publishPath);
      if (!after || !contentHashesMatch(expectedHash, after.sha256)) {
        const { error: revertError } = await admin.rpc("revert_optional_photo_submission", {
          p_result_id: resultId, p_expected_url: publishUrl,
        });
        return jsonResponse({ error: revertError ? "bytes_changed_after_write_revert_failed" : "hash_mismatch", profile_updated: Boolean(revertError) }, 409);
      }
    }
    return jsonResponse({ status: decision, profile_updated: decision === "approved", reviewed_by: moderator.id, publish_storage_path: publishPath });
  }

  const { data: profile, error: profileErr } = await admin
    .from("profiles")
    .select("portrait_url, fullbody_url, photo1_status, photo2_status")
    .eq("id", userId)
    .maybeSingle();
  if (profileErr || !profile) return jsonResponse({ error: "profile_read_failed" }, 500);

  const observedUrl = photoSlot === 1 ? profile.portrait_url : profile.fullbody_url;
  const observedStatus = photoSlot === 1 ? profile.photo1_status : profile.photo2_status;

  const { data: committed, error: commitErr } = await admin.rpc("review_profile_photo_commit", {
    p_result_id: resultId,
    p_decision: decision,
    p_reviewed_by: moderator.id,
    p_checked_storage_path: storagePath,
    p_publish_storage_path: publishPath,
    p_publish_url: publishUrl,
    p_content_sha256: expectedHash,
    p_expected_status: typeof observedStatus === "string" ? observedStatus : "pending",
    p_expected_url: typeof observedUrl === "string" ? observedUrl : null,
    p_reject_reason: rejectReason,
  });
  if (commitErr) {
    const code = rpcErrorCode(commitErr.message);
    const status =
      code === "moderator_not_staff" || code === "moderator_mismatch"
        ? 403
        : code === "reject_reason_required"
          ? 400
          : [
            "stale_submission",
            "not_pending_review",
            "concurrent_profile_change",
            "publish_path_mismatch",
            "checked_path_mismatch",
            "hash_mismatch",
            "sealed_owner_mismatch",
          ].includes(code)
          ? 409
          : 500;
    return jsonResponse({ error: code, profile_updated: false }, status);
  }

  const profileUpdated = Boolean(
    committed && typeof committed === "object" && (committed as { profile_updated?: unknown }).profile_updated,
  );

  if (decision === "approved" && publishPath) {
    const after = await downloadBytes(admin, publishPath);
    if (!after || !contentHashesMatch(expectedHash, after.sha256)) {
      const writtenStatus = "approved";
      const writtenUrl = publishUrl;
      const { error: revertErr } = await admin.rpc("review_profile_photo_revert_bytes_changed", {
        p_result_id: resultId,
        p_reviewed_by: moderator.id,
        p_expected_decision: decision,
        p_expected_status: writtenStatus,
        p_expected_url: writtenUrl,
      });
      if (revertErr) {
        return jsonResponse({
          error: "bytes_changed_after_write_revert_failed",
          profile_updated: true,
        }, 500);
      }
      return jsonResponse({
        error: "hash_mismatch",
        status: "pending_review",
        profile_updated: false,
      }, 409);
    }
  }

  return jsonResponse({
    status: decision,
    profile_updated: profileUpdated && decision === "approved",
    reviewed_by: moderator.id,
    publish_storage_path: publishPath,
    live_path: objectPathFromStoredUrl(typeof observedUrl === "string" ? observedUrl : null),
  });
});
