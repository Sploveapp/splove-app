import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildInternalNormalizedScores } from "./normalizedScores.ts";
import {
  contentHashesMatch,
  decideSlotPublication,
  objectPathFromStoredUrl,
  sealedPublicationPath,
  type SlotSnapshot,
  type PhotoSlot,
  isPhotoSlot,
  isOptionalPhotoSlot,
} from "./publishDecision.ts";
import {
  canAutoApprove,
  scoreFromLabels,
  shouldRevertAppliedStatus,
  type DecisionBand,
} from "./risk.ts";
import { callSightengine, labelsFromSightengineJson, sightenginePayloadComplete } from "./sightengine.ts";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BUCKET = "profile-photos";
const MAX_BYTES = 12 * 1024 * 1024;

type Body = {
  user_id?: string;
  photo_slot?: number;
  storage_path?: string;
};

type ProfileSlotRow = {
  portrait_url: string | null;
  fullbody_url: string | null;
  main_photo_url: string | null;
  avatar_url: string | null;
  portrait_path: string | null;
  fullbody_path: string | null;
  photo2_path: string | null;
  activity_photo_path: string | null;
  photo1_status: string | null;
  photo2_status: string | null;
  portrait_rejection_code: string | null;
  body_rejection_code: string | null;
  moderation_strikes_count: number | null;
};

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

function storedObjectRef(supabaseUrl: string, storagePath: string): string {
  const base = supabaseUrl.replace(/\/$/, "");
  const encoded = storagePath.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `${base}/storage/v1/object/public/${BUCKET}/${encoded}`;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function rejectionCodeFromUi(ui?: string): string | null {
  if (!ui) return null;
  const m: Record<string, string> = {
    face_not_visible: "face_not_detected",
    multiple_people: "group_photo",
    irrelevant_photo: "not_personal",
    heavy_filters: "non_compliant",
    safety_rules: "non_compliant",
  };
  return m[ui] ?? "non_compliant";
}

/** Chemin à un seul segment, préfixe du titulaire, et préfixe de slot. */
export function isOwnedSlotPath(userId: string, storagePath: string, photoSlot: PhotoSlot): boolean {
  if (!userId || !storagePath.startsWith(`${userId}/`)) return false;
  if (storagePath.includes("..") || storagePath.includes("\\") || storagePath.includes("\0")) return false;
  const rest = storagePath.slice(userId.length + 1);
  if (!rest || rest.includes("/")) return false;
  return photoSlot === 1 ? rest.startsWith("portrait_") : photoSlot === 2 ? rest.startsWith("activity_") : rest.startsWith(`photo_${photoSlot}_`);
}

export function storedUrlReferencesPath(stored: string | null | undefined, storagePath: string): boolean {
  if (typeof stored !== "string") return false;
  const bare = stored.trim().split("#")[0]?.split("?")[0] ?? "";
  if (!bare || !storagePath) return false;
  let decoded = bare;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    decoded = bare;
  }
  return decoded.endsWith(`/${storagePath}`) || decoded.endsWith(storagePath);
}

function sniffImageMime(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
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

async function downloadPhoto(
  admin: SupabaseClient,
  storagePath: string,
): Promise<{ bytes: Uint8Array; mime: "image/jpeg" | "image/png" | "image/webp"; sha256: string } | { error: string }> {
  const { data: fileBlob, error: dlErr } = await admin.storage.from(BUCKET).download(storagePath);
  if (dlErr || !fileBlob) return { error: "download_failed" };
  const bytes = new Uint8Array(await fileBlob.arrayBuffer());
  if (bytes.byteLength === 0) return { error: "empty_media" };
  if (bytes.byteLength > MAX_BYTES) return { error: "media_too_large" };
  const mime = sniffImageMime(bytes);
  if (!mime) return { error: "unsupported_media" };
  return { bytes, mime, sha256: await sha256Hex(bytes) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return jsonResponse({ error: "server_misconfigured" }, 500);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "missing_authorization" }, 401);
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  const storagePath = typeof body.storage_path === "string" ? body.storage_path.trim() : "";
  const photoSlot = Number(body.photo_slot);

  if (!userId || !storagePath || !isPhotoSlot(photoSlot) || !isOwnedSlotPath(userId, storagePath, photoSlot)) {
    return jsonResponse({ error: "invalid_payload" }, 400);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user?.id || userData.user.id !== userId) {
    return jsonResponse({ error: "unauthorized" }, 403);
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const first = await downloadPhoto(admin, storagePath);
  if ("error" in first) {
    return jsonResponse({ error: first.error }, 400);
  }

  // Reserve the optional slot before calling the external provider. A later submission supersedes it.
  const optionalResultId = isOptionalPhotoSlot(photoSlot) ? crypto.randomUUID() : null;
  if (optionalResultId) {
    const { error } = await admin.rpc("begin_optional_photo_submission", {
      p_user_id: userId, p_photo_slot: photoSlot, p_storage_path: storagePath,
      p_sha256: first.sha256, p_result_id: optionalResultId,
    });
    if (error) return jsonResponse({ error: "optional_submission_failed", profile_updated: false }, 409);
  }

  const apiUser = Deno.env.get("SIGHTENGINE_API_USER") ?? "";
  const apiSecret = Deno.env.get("SIGHTENGINE_API_SECRET") ?? "";

  let provider = "not_configured";
  let providerPayload: unknown = null;
  let providerComplete = false;
  let providerCode: number | null = null;

  if (apiUser && apiSecret) {
    const sight = await callSightengine(first.bytes, first.mime, apiUser, apiSecret);
    if (sight.ok) {
      provider = "sightengine";
      providerPayload = sight.payload;
      providerComplete = sightenginePayloadComplete(sight.payload);
    } else {
      provider = "sightengine_error";
      providerCode = sight.code;
      providerPayload = { error: sight.message, code: sight.code };
      providerComplete = false;
    }
  }

  const labels = providerComplete
    ? labelsFromSightengineJson(providerPayload, photoSlot)
    : { providerIncomplete: true as const };
  const scored = scoreFromLabels(labels, photoSlot);
  let decisionBand: DecisionBand = canAutoApprove(scored, providerComplete) ? "approved" : (
    providerComplete ? scored.band : "pending_review"
  );
  if (decisionBand === "approved" && !canAutoApprove(scored, providerComplete)) {
    decisionBand = "pending_review";
  }

  // Deuxième lecture immédiatement avant toute écriture de statut.
  const second = await downloadPhoto(admin, storagePath);
  const hashMatches = !("error" in second) && second.sha256 === first.sha256;
  // Les octets analysés ne sont plus ceux de l'objet : aucune décision, y compris un refus, n'est appliquée.
  if (!hashMatches) {
    decisionBand = "pending_review";
  }
  const bytesChanged = !hashMatches;

  if (optionalResultId) {
    let optionalPublishPath: string | null = null;
    let optionalPublishUrl: string | null = null;
    if (decisionBand === "approved" && hashMatches && providerComplete) {
      optionalPublishPath = sealedPublicationPath(userId, photoSlot, optionalResultId, first.sha256);
      const { error: sealError } = await admin.storage.from(BUCKET).upload(
        optionalPublishPath, new Blob([new Uint8Array(first.bytes)], { type: first.mime }),
        { contentType: first.mime, upsert: false },
      );
      const sealed = await downloadPhoto(admin, optionalPublishPath);
      if ("error" in sealed || sealed.sha256 !== first.sha256 ||
          !(await claimSealedOwner(admin, optionalPublishPath, userId))) {
        const reason = sealError ? "seal_failed" : "hash_mismatch";
        // Keep the candidate available for human review if sealing failed; never publish it.
        const { error: pendingError } = await admin.rpc("commit_optional_photo_submission", {
          p_result_id: optionalResultId, p_status: "pending_review", p_sha256: first.sha256,
          p_publish_path: null, p_publish_url: null, p_provider: provider,
          p_labels: {}, p_risk_score: scored.riskScore, p_reason: reason,
        });
        if (pendingError) return jsonResponse({ error: reason, profile_updated: false }, 409);
        return jsonResponse({ status: "pending_review", result_id: optionalResultId,
          published_ref: null, profile_updated: false, retryable: true, decision_reason: reason });
      }
      optionalPublishUrl = storedObjectRef(supabaseUrl, optionalPublishPath);
    }
    const { error } = await admin.rpc("commit_optional_photo_submission", {
      p_result_id: optionalResultId, p_status: decisionBand, p_sha256: first.sha256,
      p_publish_path: optionalPublishPath, p_publish_url: optionalPublishUrl,
      p_provider: provider, p_labels: {
        normalized: buildInternalNormalizedScores(labels, photoSlot),
        provider_response: providerPayload, provider_code: providerCode,
        bytes_unchanged: hashMatches,
      }, p_risk_score: scored.riskScore,
      p_reason: bytesChanged ? "bytes_changed" : scored.decisionReason,
    });
    if (error) return jsonResponse({ error: "optional_commit_failed", profile_updated: false }, 409);
    if (optionalPublishPath) {
      const after = await downloadPhoto(admin, optionalPublishPath);
      if ("error" in after || after.sha256 !== first.sha256) {
        const { error: revertError } = await admin.rpc("revert_optional_photo_submission", {
          p_result_id: optionalResultId, p_expected_url: optionalPublishUrl,
        });
        return jsonResponse({ error: revertError ? "optional_revert_failed" : "hash_mismatch", profile_updated: Boolean(revertError) }, 409);
      }
    }
    return jsonResponse({
      status: decisionBand, result_id: optionalResultId, provider,
      profile_updated: decisionBand === "approved",
      published_ref: optionalPublishUrl, retryable: !hashMatches || !providerComplete,
      ui_reason_code: scored.uiReasonCode ?? null,
      risk_score: scored.riskScore, decision_reason: bytesChanged ? "bytes_changed" : scored.decisionReason,
      normalized: buildInternalNormalizedScores(labels, photoSlot),
    });
  }

  const { data: profileRow, error: profileReadErr } = await admin
    .from("profiles")
    .select(
      "portrait_url, fullbody_url, main_photo_url, avatar_url, portrait_path, fullbody_path, photo2_path, activity_photo_path, photo1_status, photo2_status, portrait_rejection_code, body_rejection_code, moderation_strikes_count",
    )
    .eq("id", userId)
    .maybeSingle();
  if (profileReadErr || !profileRow) {
    return jsonResponse({ error: "profile_read_failed" }, 500);
  }
  const profile = profileRow as ProfileSlotRow;
  const observedUrl = photoSlot === 1 ? profile.portrait_url : profile.fullbody_url;
  const observedStatus = photoSlot === 1 ? profile.photo1_status : profile.photo2_status;
  const livePath = objectPathFromStoredUrl(observedUrl);
  const pathMatches = storedUrlReferencesPath(observedUrl, storagePath);
  const decisionReason = bytesChanged ? "bytes_changed" : scored.decisionReason;
  const publication = decideSlotPublication({
    decision: decisionBand,
    providerComplete,
    hashMatches,
    liveStatus: observedStatus,
    livePath,
    candidatePath: storagePath,
  });

  const resultId = crypto.randomUUID();
  const previous: SlotSnapshot = {
    status: observedStatus,
    portrait_url: profile.portrait_url,
    main_photo_url: profile.main_photo_url,
    avatar_url: profile.avatar_url,
    portrait_path: profile.portrait_path,
    fullbody_url: profile.fullbody_url,
    fullbody_path: profile.fullbody_path,
    photo2_path: profile.photo2_path,
    activity_photo_path: profile.activity_photo_path,
    portrait_rejection_code: profile.portrait_rejection_code,
    body_rejection_code: profile.body_rejection_code,
    moderation_strikes_count: typeof profile.moderation_strikes_count === "number" ? profile.moderation_strikes_count : 0,
  };

  let publishPath: string | null = null;
  let publishUrl: string | null = null;
  if (decisionBand === "approved" && publication.kind !== "keep" && hashMatches) {
    const { error: registerErr } = await admin.rpc("register_photo_moderation_submission_for_seal", {
      p_result_id: resultId,
      p_user_id: userId,
      p_photo_slot: photoSlot,
      p_storage_path: storagePath,
      p_status: decisionBand,
      p_sha256: first.sha256,
    });
    if (registerErr) {
      return jsonResponse({ error: "seal_failed", profile_updated: false }, 500);
    }
    publishPath = sealedPublicationPath(userId, photoSlot, resultId, first.sha256);
    const { error: sealErr } = await admin.storage.from(BUCKET).upload(
      publishPath,
      new Blob([new Uint8Array(first.bytes)], { type: first.mime }),
      {
        contentType: first.mime,
        upsert: false,
      },
    );
    if (sealErr) {
      const existing = await downloadPhoto(admin, publishPath);
      if ("error" in existing || existing.sha256 !== first.sha256) {
        return jsonResponse({ error: "seal_failed", profile_updated: false }, 500);
      }
    } else {
      const sealed = await downloadPhoto(admin, publishPath);
      if ("error" in sealed || sealed.sha256 !== first.sha256) {
        return jsonResponse({ error: "hash_mismatch", profile_updated: false }, 409);
      }
    }
    const claimed = await claimSealedOwner(admin, publishPath, userId);
    if (!claimed) {
      return jsonResponse({ error: "seal_failed", profile_updated: false }, 500);
    }
    publishUrl = storedObjectRef(supabaseUrl, publishPath);
  }

  const writeProfile = publication.kind !== "keep";
  const { data: committed, error: commitErr } = await admin.rpc("moderate_photo_commit", {
    p_result_id: resultId,
    p_user_id: userId,
    p_photo_slot: photoSlot,
    p_storage_path: storagePath,
    p_status: decisionBand,
    p_provider: provider,
    p_provider_labels: {
      normalized: buildInternalNormalizedScores(labels, photoSlot),
      provider_response: providerPayload,
      provider_code: providerCode,
      content_sha256: first.sha256,
      content_sha256_before_write: "error" in second ? null : second.sha256,
      bytes_unchanged: hashMatches,
      profile_path_match: pathMatches,
      publication: publication.kind,
    },
    p_risk_score: scored.riskScore,
    p_decision_reason: decisionReason,
    p_publish_storage_path: publishPath,
    p_publish_url: publishUrl,
    p_expected_status: observedStatus ?? "pending",
    p_expected_url: observedUrl,
    p_write_profile: writeProfile,
    p_profile_status: publication.kind === "keep" ? null : publication.status,
    p_rejection_code: rejectionCodeFromUi(scored.uiReasonCode),
    p_previous_strikes: previous.moderation_strikes_count,
  });
  if (commitErr) {
    console.error("[moderate-photo] commit", commitErr);
    return jsonResponse({
      error: "persist_result_failed",
      status: "pending_review",
      decision_status: decisionBand,
      profile_updated: false,
      retryable: true,
    }, 500);
  }

  let profileUpdated = Boolean(
    committed && typeof committed === "object" && (committed as { profile_updated?: unknown }).profile_updated,
  );
  let appliedStatus: DecisionBand | null = profileUpdated && publication.kind !== "keep"
    ? publication.status
    : null;
  let revertedAfterWrite = false;

  if (profileUpdated && appliedStatus && appliedStatus !== "pending_review" && publication.kind !== "keep") {
    const checkedPath = publishPath ?? storagePath;
    const third = await downloadPhoto(admin, checkedPath);
    const stillSame = !("error" in third) && contentHashesMatch(first.sha256, third.sha256);
    if (!stillSame) {
      const { data: latest } = await admin
        .from("photo_moderation_results")
        .select("id")
        .eq("user_id", userId)
        .eq("photo_slot", photoSlot)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      const latestId = latest?.id ? String(latest.id) : null;
      if (shouldRevertAppliedStatus({
        appliedStatus,
        latestResultId: latestId,
        ourResultId: resultId,
        hashMatches: false,
      })) {
        const writtenUrl = publishUrl ?? observedUrl;
        const { error: revertErr } = await admin.rpc("moderate_photo_revert_bytes_changed", {
          p_result_id: resultId,
          p_expected_status: appliedStatus,
          p_expected_url: writtenUrl,
          p_restore_status: previous.status,
          p_restore_url: photoSlot === 1 ? previous.portrait_url : previous.fullbody_url,
          p_restore_main_url: previous.main_photo_url,
          p_restore_avatar_url: previous.avatar_url,
          p_restore_path: photoSlot === 1 ? previous.portrait_path : previous.fullbody_path,
          p_restore_path_2: previous.photo2_path,
          p_restore_path_3: previous.activity_photo_path,
          p_restore_path_4: null,
          p_restore_rejection: photoSlot === 1 ? previous.portrait_rejection_code : previous.body_rejection_code,
        });
        if (!revertErr) {
          revertedAfterWrite = true;
          profileUpdated = false;
          appliedStatus = "pending_review";
        }
      }
    }
  }

  const publishedApproval =
    !revertedAfterWrite && profileUpdated && appliedStatus === "approved" && hashMatches && providerComplete;
  const responseStatus: DecisionBand = publishedApproval
    ? "approved"
    : appliedStatus === "rejected" && profileUpdated
      ? "rejected"
      : decisionBand === "rejected" && publication.kind === "keep" && !publication.retryable
        ? "rejected"
        : "pending_review";

  return jsonResponse({
    status: responseStatus,
    decision_status: decisionBand,
    risk_score: scored.riskScore,
    decision_reason: decisionReason,
    ui_reason_code: responseStatus === "rejected" ? (scored.uiReasonCode ?? null) : null,
    provider,
    profile_updated: publishedApproval || (responseStatus === "rejected" && profileUpdated),
    retryable: revertedAfterWrite || publication.retryable || (!profileUpdated && publication.kind !== "keep"),
    normalized: buildInternalNormalizedScores(labels, photoSlot),
  });
});
