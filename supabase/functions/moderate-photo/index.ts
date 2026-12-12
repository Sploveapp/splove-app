import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildInternalNormalizedScores } from "./normalizedScores.ts";
import {
  decideSlotPublication,
  objectPathFromStoredUrl,
  slotRevertPatch,
  slotWritePatch,
  type SlotSnapshot,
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

type PhotoSlot = 1 | 2;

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

function isPhotoSlot(value: number): value is PhotoSlot {
  return value === 1 || value === 2;
}

/** Chemin à un seul segment, préfixe du titulaire, et préfixe de slot. */
export function isOwnedSlotPath(userId: string, storagePath: string, photoSlot: PhotoSlot): boolean {
  if (!userId || !storagePath.startsWith(`${userId}/`)) return false;
  if (storagePath.includes("..") || storagePath.includes("\\") || storagePath.includes("\0")) return false;
  const rest = storagePath.slice(userId.length + 1);
  if (!rest || rest.includes("/")) return false;
  return photoSlot === 1 ? rest.startsWith("portrait_") : rest.startsWith("activity_");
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

  const { data: inserted, error: insErr } = await admin
    .from("photo_moderation_results")
    .insert({
      user_id: userId,
      photo_slot: photoSlot,
      storage_path: storagePath,
      status: decisionBand,
      provider,
      provider_labels: {
        normalized: buildInternalNormalizedScores(labels, photoSlot),
        provider_response: providerPayload,
        provider_code: providerCode,
        content_sha256: first.sha256,
        content_sha256_before_write: "error" in second ? null : second.sha256,
        bytes_unchanged: hashMatches,
        profile_path_match: pathMatches,
        publication: publication.kind,
      },
      risk_score: scored.riskScore,
      decision_reason: decisionReason,
    })
    .select("id")
    .single();

  if (insErr || !inserted?.id) {
    console.error("[moderate-photo] insert result", insErr);
    return jsonResponse({ error: "persist_result_failed" }, 500);
  }
  const resultId = String(inserted.id);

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
  const patch = slotWritePatch({
    publication,
    photoSlot,
    storedRef: storedObjectRef(supabaseUrl, storagePath),
    rejectionCode: rejectionCodeFromUi(scored.uiReasonCode),
    previousStrikes: previous.moderation_strikes_count,
  });

  let profileUpdated = false;
  let appliedStatus: DecisionBand | null = null;
  let revertedAfterWrite = false;
  const statusColumn = photoSlot === 1 ? "photo1_status" : "photo2_status";
  const urlColumn = photoSlot === 1 ? "portrait_url" : "fullbody_url";

  if (patch && publication.kind !== "keep") {
    let update = admin
      .from("profiles")
      .update(patch)
      .eq("id", userId)
      .eq(statusColumn, observedStatus ?? "pending");
    update = observedUrl == null ? update.is(urlColumn, null) : update.eq(urlColumn, observedUrl);
    const { data: updated, error: upErr } = await update.select("id").maybeSingle();

    if (upErr) {
      console.error("[moderate-photo] profile update", upErr);
      return jsonResponse({
        error: "profile_update_failed",
        status: "pending_review",
        decision_status: decisionBand,
        profile_updated: false,
        retryable: true,
      }, 500);
    }
    profileUpdated = Boolean(updated?.id);
    appliedStatus = profileUpdated ? publication.status : null;
  }

  // Fenêtre restante : les octets peuvent changer entre la 2e empreinte et le commit.
  if (profileUpdated && appliedStatus && appliedStatus !== "pending_review" && publication.kind !== "keep") {
    const third = await downloadPhoto(admin, storagePath);
    const stillSame = !("error" in third) && third.sha256 === first.sha256;
    if (!stillSame) {
      const { data: latest } = await admin
        .from("photo_moderation_results")
        .select("id")
        .eq("user_id", userId)
        .eq("photo_slot", photoSlot)
        .eq("storage_path", storagePath)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const latestId = latest?.id ? String(latest.id) : null;
      if (shouldRevertAppliedStatus({
        appliedStatus,
        latestResultId: latestId,
        ourResultId: resultId,
        hashMatches: false,
      })) {
        const revertPatch = slotRevertPatch({ photoSlot, publication, previous });
        const writtenUrl = publication.kind === "publish"
          ? storedObjectRef(supabaseUrl, storagePath)
          : observedUrl;
        let revert = admin
          .from("profiles")
          .update(revertPatch)
          .eq("id", userId)
          .eq(statusColumn, appliedStatus);
        revert = writtenUrl == null ? revert.is(urlColumn, null) : revert.eq(urlColumn, writtenUrl);
        const { data: reverted } = await revert.select("id").maybeSingle();
        if (reverted?.id) {
          revertedAfterWrite = true;
          profileUpdated = false;
          appliedStatus = "pending_review";
          await admin
            .from("photo_moderation_results")
            .update({ status: "pending_review", decision_reason: "bytes_changed_after_write" })
            .eq("id", resultId);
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
