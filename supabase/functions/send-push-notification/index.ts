import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { SignJWT, importPKCS8 } from "https://deno.land/x/jose@v5.2.0/index.ts";

type PushKind =
  | "like"
  | "message"
  | "match"
  | "play_sent"
  | "coup_franc"
  | "activity_proposed"
  | "activity_counter"
  | "activity_accepted"
  | "meetup_confirmed"
  | "meetup_reschedule_accepted"
  | "meetup_reschedule_declined"
  | "ghost_ending";

type PushEnvironment = "development" | "staging" | "production";

type RequestBody = {
  recipientUserId?: string;
  kind?: PushKind;
  route?: string;
  conversationId?: string | null;
  actorId?: string | null;
  profileId?: string | null;
  playType?: string | null;
  proposalId?: string | null;
  messagePreview?: string | null;
  pushEnvironment?: string;
  triggerSource?: string;
  broadcast?: boolean;
  adminUserId?: string;
  adminConfirmationCode?: string;
};

type DeviceTokenRow = {
  token: string;
  platform: "ios" | "android";
  push_environment: string;
  active_route: string | null;
  active_conversation_id: string | null;
  presence_updated_at: string | null;
};

const SOMEONE = "Quelqu'un";

function truncatePreview(text: string, max = 120): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

async function fetchActorFirstName(
  admin: ReturnType<typeof createClient>,
  actorId: string | null,
): Promise<string | null> {
  if (!actorId || !UUID_RE.test(actorId)) return null;
  const { data, error } = await admin
    .from("profiles")
    .select("first_name")
    .eq("id", actorId)
    .maybeSingle();
  if (error) {
    console.warn("[send-push] actor_name_lookup_failed", { actorId, message: error.message });
    return null;
  }
  const name = typeof data?.first_name === "string" ? data.first_name.trim() : "";
  return name || null;
}

/** Même fonction SQL que l'app. Erreur réseau ou RPC absente : copie masquée. */
async function recipientHasPlayOrSplovePlus(
  admin: ReturnType<typeof createClient>,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin.rpc("splove_can_read_received_plays", { p_uid: userId });
  if (error) {
    console.warn("[send-push] play_right_lookup_failed", { message: error.message });
    return false;
  }
  return data === true;
}

type PushCopyContext = {
  actorName?: string | null;
  playType?: string | null;
  messagePreview?: string | null;
  /** Destinataire sans Play ni SPLove+ : phrase neutre, sans emoji ni type. */
  maskPlayIntention?: boolean;
};

function buildPushCopy(
  kind: PushKind,
  ctx: PushCopyContext,
): { title: string; body: string } {
  const name = ctx.actorName?.trim() || SOMEONE;
  const preview = ctx.messagePreview?.trim() ? truncatePreview(ctx.messagePreview) : null;

  switch (kind) {
    case "like":
      return {
        title: "SPLove",
        body: `${name} a aimé ton profil ❤️`,
      };
    case "match":
      return {
        title: "SPLove",
        body: `C'est un match avec ${name} 🎉`,
      };
    case "message":
      return {
        title: name,
        body: preview ?? `${name} vous a envoyé un message.`,
      };
    case "coup_franc":
      return {
        title: "SPLove",
        body: preview ? `${name} : ${preview}` : `${name} t'a envoyé un Coup franc ⚽`,
      };
    case "play_sent": {
      return {
        title: "SPLove",
        body: ctx.maskPlayIntention
          ? `${name} vous a envoyé une intention.`
          : `${name} vous a envoyé une intention 👀`,
      };
    }
    case "activity_proposed":
      return {
        title: "SPLove",
        body: `${name} te propose une activité ⛰️`,
      };
    case "activity_counter":
      return {
        title: "SPLove",
        body: `${name} a proposé un autre créneau 🔄`,
      };
    case "activity_accepted":
      return {
        title: "SPLove",
        body: `${name} a accepté ton activité 🎯`,
      };
    case "meetup_reschedule_accepted":
      return {
        title: "SPLove",
        body: `${name} a accepté la modification de votre rendez-vous ✅`,
      };
    case "meetup_reschedule_declined":
      return {
        title: "SPLove",
        body: `${name} a refusé la modification. Le rendez-vous initial reste confirmé.`,
      };
    case "meetup_confirmed":
      return {
        title: "SPLove",
        body: `Rencontre confirmée avec ${name} 📍`,
      };
    case "ghost_ending":
      return {
        title: "Ton Mode discret touche à sa fin",
        body: "Il te reste environ 30 minutes. Ensuite, ton profil pourra de nouveau apparaître sur Move.",
      };
    default:
      return {
        title: "SPLove",
        body: "Tu as une nouvelle notification.",
      };
  }
}
const VALID_PUSH_ENVS = new Set<PushEnvironment>(["development", "staging", "production"]);
const VALID_KINDS = new Set<string>([
  "like",
  "message",
  "match",
  "play_sent",
  "coup_franc",
  "activity_proposed",
  "activity_counter",
  "activity_accepted",
  "meetup_confirmed",
  "meetup_reschedule_accepted",
  "meetup_reschedule_declined",
  "ghost_ending",
]);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PRESENCE_MAX_AGE_MS = 45_000;
const DEDUPE_WINDOW_MS = 60_000;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function normalizePushEnvironment(value: string | undefined | null): PushEnvironment | null {
  const v = value?.trim().toLowerCase();
  if (v === "production" || v === "prod") return "production";
  if (v === "staging" || v === "stage") return "staging";
  if (v === "development" || v === "dev" || v === "local") return "development";
  if (v && VALID_PUSH_ENVS.has(v as PushEnvironment)) return v as PushEnvironment;
  return null;
}

function configuredPushEnvironment(): PushEnvironment {
  return normalizePushEnvironment(Deno.env.get("SPLove_PUSH_ENV")) ?? "production";
}

function isDevOnlyLog(): boolean {
  const env = configuredPushEnvironment();
  return env !== "production" || Deno.env.get("SPLove_PUSH_VERBOSE_LOGS") === "true";
}

function pushLog(event: string, detail: Record<string, unknown>): void {
  if (!isDevOnlyLog() && event !== "push_send_audit") return;
  console.log(`[send-push] ${event}`, detail);
}

/** Logs diagnostic always-on (no secrets, no token complet). */
function pushDiag(event: string, detail: Record<string, unknown>): void {
  console.log(`[send-push] ${event}`, detail);
}

function normalizeRoute(route: string): string {
  const trimmed = route.trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed.split("?")[0]! : `/${trimmed.split("?")[0]!}`;
}

function shouldSkipForPresence(
  row: DeviceTokenRow,
  kind: PushKind,
  route: string,
  conversationId: string | null,
): boolean {
  if (!row.presence_updated_at) return false;
  const age = Date.now() - Date.parse(row.presence_updated_at);
  if (!Number.isFinite(age) || age > PRESENCE_MAX_AGE_MS) return false;

  const activeRoute = normalizeRoute(row.active_route ?? "");

  if ((kind === "like" || kind === "play_sent") &&
    (activeRoute === "/likes-you" || activeRoute.startsWith("/likes-you/"))) {
    return true;
  }

  if (
    (kind === "message" ||
      kind === "activity_proposed" ||
      kind === "activity_counter" ||
      kind === "activity_accepted" ||
      kind === "meetup_reschedule_accepted" ||
      kind === "meetup_reschedule_declined") &&
    conversationId &&
    row.active_conversation_id === conversationId
  ) {
    return true;
  }

  if (kind === "match" && conversationId) {
    if (row.active_conversation_id === conversationId) return true;
    const matchRoute = `/match/${conversationId}`;
    if (activeRoute === matchRoute || activeRoute.startsWith(`${matchRoute}/`)) return true;
  }

  if (kind === "meetup_confirmed") {
    if (activeRoute === "/mes-rencontres" || activeRoute.startsWith("/mes-rencontres/")) {
      return true;
    }
  }

  if (kind === "coup_franc") {
    if (activeRoute === "/second-chances" || activeRoute.startsWith("/second-chances/")) {
      return true;
    }
  }

  if (activeRoute === route || activeRoute.startsWith(`${route}/`)) {
    return true;
  }

  return false;
}

function apnsConfigMatchesEnvironment(pushEnv: PushEnvironment): { ok: boolean; reason?: string } {
  const apnsProduction = Deno.env.get("APNS_PRODUCTION") === "true";
  if (pushEnv === "production" && !apnsProduction) {
    return { ok: false, reason: "apns_sandbox_blocked_for_production_env" };
  }
  if (pushEnv === "development" && apnsProduction) {
    return { ok: false, reason: "apns_production_blocked_for_development_env" };
  }
  return { ok: true };
}

async function writePushAuditLog(
  admin: ReturnType<typeof createClient>,
  entry: {
    pushEnvironment: PushEnvironment;
    triggerSource: string;
    kind: string | null;
    title: string | null;
    body: string | null;
    route: string | null;
    recipientUserId: string | null;
    recipientCount: number;
    sentCount: number;
    skippedCount: number;
    adminUserId: string | null;
    payload: Record<string, unknown>;
    errors: string[];
  },
): Promise<void> {
  const { error } = await admin.from("push_send_audit_log").insert({
    push_environment: entry.pushEnvironment,
    trigger_source: entry.triggerSource,
    kind: entry.kind,
    title: entry.title,
    body: entry.body,
    route: entry.route,
    recipient_user_id: entry.recipientUserId,
    recipient_count: entry.recipientCount,
    sent_count: entry.sentCount,
    skipped_count: entry.skippedCount,
    admin_user_id: entry.adminUserId,
    payload: entry.payload,
    errors: entry.errors.length > 0 ? entry.errors : null,
  });

  if (error) {
    console.error("[send-push] audit_log_failed", error.message);
  } else {
    pushLog("push_send_audit", {
      pushEnvironment: entry.pushEnvironment,
      triggerSource: entry.triggerSource,
      kind: entry.kind,
      recipientUserId: entry.recipientUserId,
      recipientCount: entry.recipientCount,
      sentCount: entry.sentCount,
      skippedCount: entry.skippedCount,
      adminUserId: entry.adminUserId,
      at: new Date().toISOString(),
    });
  }
}

async function fetchIconBadgeCount(
  admin: ReturnType<typeof createClient>,
  recipientUserId: string,
): Promise<number> {
  const { data, error } = await admin.rpc("splove_icon_badge_count", {
    p_user_id: recipientUserId,
  });
  if (error) {
    console.warn("[send-push] badge_count_failed", error.message);
    return 1;
  }
  const n = typeof data === "number" ? data : Number(data);
  if (!Number.isFinite(n) || n < 0) return 1;
  return Math.min(999, Math.max(0, Math.floor(n)));
}

async function wasRecentlySent(
  admin: ReturnType<typeof createClient>,
  recipientUserId: string,
  kind: PushKind,
  conversationId: string | null,
  proposalId: string | null,
): Promise<boolean> {
  const since = new Date(Date.now() - DEDUPE_WINDOW_MS).toISOString();
  let query = admin
    .from("push_send_audit_log")
    .select("id, payload")
    .eq("recipient_user_id", recipientUserId)
    .eq("kind", kind)
    .gte("created_at", since)
    .gt("sent_count", 0)
    .limit(5);

  const { data, error } = await query;
  if (error || !data?.length) return false;

  for (const row of data) {
    const payload = row.payload as Record<string, unknown> | null;
    if (!payload) continue;
    const sameConversation =
      !conversationId ||
      payload.conversationId === conversationId ||
      payload.conversationId === null;
    const sameProposal =
      !proposalId || payload.proposalId === proposalId || payload.proposalId === null;
    if (sameConversation && sameProposal) return true;
  }
  return false;
}

let apnsJwtCache: { token: string; exp: number } | null = null;

async function getApnsJwt(): Promise<string | null> {
  const keyId = Deno.env.get("APNS_KEY_ID");
  const teamId = Deno.env.get("APNS_TEAM_ID");
  const privateKey = Deno.env.get("APNS_PRIVATE_KEY");
  if (!keyId || !teamId || !privateKey) return null;

  const now = Math.floor(Date.now() / 1000);
  if (apnsJwtCache && apnsJwtCache.exp > now + 60) {
    return apnsJwtCache.token;
  }

  const pem = privateKey.includes("BEGIN PRIVATE KEY")
    ? privateKey
    : `-----BEGIN PRIVATE KEY-----\n${privateKey}\n-----END PRIVATE KEY-----`;
  const key = await importPKCS8(pem, "ES256");
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keyId })
    .setIssuer(teamId)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  apnsJwtCache = { token, exp: now + 3300 };
  return token;
}

function isInvalidApnsToken(status: number, body: string): boolean {
  return status === 410 || /Unregistered|BadDeviceToken|DeviceTokenNotForTopic/i.test(body);
}

function isInvalidFcmToken(status: number, body: string): boolean {
  return status === 404 || /UNREGISTERED|NOT_FOUND|InvalidRegistration/i.test(body);
}

type PushDataPayload = {
  route: string;
  kind: PushKind;
  conversationId: string;
  profileId: string;
  actorId: string;
  proposalId: string;
  playType: string;
};

async function sendApns(
  deviceToken: string,
  title: string,
  body: string,
  badge: number,
  data: PushDataPayload,
): Promise<{ ok: boolean; error?: string; invalidToken?: boolean }> {
  const jwt = await getApnsJwt();
  const bundleId = Deno.env.get("APNS_BUNDLE_ID") ?? "com.splove.app";
  if (!jwt) return { ok: false, error: "apns_not_configured" };

  const production = Deno.env.get("APNS_PRODUCTION") === "true";
  const host = production ? "api.push.apple.com" : "api.sandbox.push.apple.com";

  const payload: Record<string, unknown> = {
    aps: {
      alert: { title, body },
      sound: "default",
      badge,
      "mutable-content": 0,
    },
    route: data.route,
    kind: data.kind,
    conversationId: data.conversationId,
    profileId: data.profileId,
    actorId: data.actorId,
    proposalId: data.proposalId,
  };
  if (data.kind !== "play_sent" && data.playType) {
    payload.playType = data.playType;
  }

  const res = await fetch(`https://${host}/3/device/${deviceToken}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    return {
      ok: false,
      error: `apns_${res.status}:${text.slice(0, 200)}`,
      invalidToken: isInvalidApnsToken(res.status, text),
    };
  }
  return { ok: true };
}

let fcmAccessTokenCache: { token: string; exp: number } | null = null;

async function getFcmAccessToken(): Promise<string | null> {
  const raw = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
  if (!raw) return null;

  let sa: { client_email: string; private_key: string; project_id: string };
  try {
    sa = JSON.parse(raw) as { client_email: string; private_key: string; project_id: string };
  } catch {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (fcmAccessTokenCache && fcmAccessTokenCache.exp > now + 60) {
    return fcmAccessTokenCache.token;
  }

  const pem = sa.private_key.replace(/\\n/g, "\n");
  const key = await importPKCS8(pem, "RS256");
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(sa.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!tokenRes.ok) return null;
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) return null;

  fcmAccessTokenCache = { token: tokenJson.access_token, exp: now + 3300 };
  return tokenJson.access_token;
}

async function sendFcm(
  deviceToken: string,
  title: string,
  body: string,
  badge: number,
  data: PushDataPayload,
): Promise<{ ok: boolean; error?: string; invalidToken?: boolean }> {
  const accessToken = await getFcmAccessToken();
  const raw = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
  if (!accessToken || !raw) return { ok: false, error: "fcm_not_configured" };

  const sa = JSON.parse(raw) as { project_id: string };
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          notification: { title, body },
          data: {
            route: data.route,
            kind: data.kind,
            conversationId: data.conversationId,
            profileId: data.profileId,
            actorId: data.actorId,
            proposalId: data.proposalId,
            ...(data.kind === "play_sent" || !data.playType ? {} : { playType: data.playType }),
          },
          android: {
            priority: "HIGH",
            notification: {
              channel_id: "splove_default",
              icon: "ic_launcher",
              notification_count: badge,
            },
          },
        },
      }),
    },
  );

  if (!res.ok) {
    const text = await res.text();
    return {
      ok: false,
      error: `fcm_${res.status}:${text.slice(0, 200)}`,
      invalidToken: isInvalidFcmToken(res.status, text),
    };
  }
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers":
          "content-type, x-splove-push-secret, x-splove-push-environment",
      },
    });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const secret = Deno.env.get("PUSH_WEBHOOK_SECRET") ?? "";
  const incoming = req.headers.get("X-Splove-Push-Secret") ?? "";
  if (!secret || incoming !== secret) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const serverPushEnv = configuredPushEnvironment();
  const requestPushEnv =
    normalizePushEnvironment(body.pushEnvironment) ??
    normalizePushEnvironment(req.headers.get("X-Splove-Push-Environment")) ??
    serverPushEnv;

  if (requestPushEnv !== serverPushEnv) {
    return jsonResponse(
      {
        error: "push_environment_mismatch",
        server: serverPushEnv,
        request: requestPushEnv,
      },
      403,
    );
  }

  const triggerSource = body.triggerSource?.trim() || "edge_function";
  const isBroadcastRequest =
    body.broadcast === true ||
    body.recipientUserId?.trim() === "all" ||
    body.recipientUserId?.trim() === "*";

  if (isBroadcastRequest) {
    const allowBroadcast = Deno.env.get("SPLove_ALLOW_BROADCAST") === "true";
    const confirmSecret = Deno.env.get("SPLove_BROADCAST_CONFIRM_SECRET") ?? "";
    const incomingConfirm = body.adminConfirmationCode?.trim() ?? "";
    const adminUserId = body.adminUserId?.trim() ?? null;

    if (!allowBroadcast || !confirmSecret || incomingConfirm !== confirmSecret) {
      return jsonResponse({ error: "broadcast_requires_admin_confirmation" }, 403);
    }

    if (!adminUserId || !UUID_RE.test(adminUserId)) {
      return jsonResponse({ error: "broadcast_requires_admin_user_id" }, 400);
    }

    return jsonResponse(
      {
        error: "broadcast_not_implemented",
        message:
          "Les envois globaux ne sont pas activés. Utiliser un outil admin dédié avec audit.",
      },
      501,
    );
  }

  const recipientUserId = body.recipientUserId?.trim();
  const kind = body.kind;
  const route = body.route ? normalizeRoute(body.route) : "";
  const conversationId = body.conversationId?.trim() || null;
  const actorId = body.actorId?.trim() || body.profileId?.trim() || null;
  const profileId = body.profileId?.trim() || actorId;
  const playType = body.playType?.trim() || null;
  const proposalId = body.proposalId?.trim() || null;
  const messagePreview = body.messagePreview?.trim() || null;

  if (!recipientUserId || !UUID_RE.test(recipientUserId) || !kind || !route || !VALID_KINDS.has(kind)) {
    return jsonResponse({ error: "invalid_payload" }, 400);
  }

  if (actorId && actorId === recipientUserId) {
    return jsonResponse({ ok: true, sent: 0, skipped: 1, reason: "self_notification_blocked" });
  }

  const apnsGuard = apnsConfigMatchesEnvironment(serverPushEnv);
  if (!apnsGuard.ok) {
    console.error("[send-push] apns_environment_guard", {
      pushEnvironment: serverPushEnv,
      reason: apnsGuard.reason,
    });
    return jsonResponse({ error: apnsGuard.reason }, 503);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ error: "server_misconfigured" }, 500);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const actorName = await fetchActorFirstName(admin, actorId);
  const maskPlayIntention =
    kind === "play_sent" ? !(await recipientHasPlayOrSplovePlus(admin, recipientUserId)) : false;
  const copy = buildPushCopy(kind, {
    actorName,
    playType,
    messagePreview,
    maskPlayIntention,
  });

  pushDiag("push_prepare", {
    kind,
    recipientUserId,
    pushEnvironment: serverPushEnv,
    hasActor: Boolean(actorId),
    hasMessagePreview: Boolean(messagePreview),
    actorNameResolved: Boolean(actorName),
  });

  if (await wasRecentlySent(admin, recipientUserId, kind, conversationId, proposalId)) {
    return jsonResponse({ ok: true, sent: 0, skipped: 1, reason: "duplicate_suppressed" });
  }

  const badge = await fetchIconBadgeCount(admin, recipientUserId);

  const { data: tokens, error } = await admin
    .from("device_tokens")
    .select(
      "token, platform, push_environment, active_route, active_conversation_id, presence_updated_at",
    )
    .eq("user_id", recipientUserId)
    .eq("push_environment", serverPushEnv);

  if (error) {
    console.error("[send-push] load tokens", error.message);
    return jsonResponse({ error: "load_tokens_failed" }, 500);
  }

  const rows = (tokens ?? []) as DeviceTokenRow[];

  const pushData: PushDataPayload = {
    route: body.route?.trim() || route,
    kind,
    conversationId: conversationId ?? "",
    profileId: profileId ?? "",
    actorId: actorId ?? "",
    proposalId: proposalId ?? "",
    playType: kind === "play_sent" ? "" : (playType ?? ""),
  };

  const auditBase = {
    pushEnvironment: serverPushEnv,
    triggerSource,
    kind,
    title: copy.title,
    body: copy.body,
    route: pushData.route,
    recipientUserId,
    recipientCount: rows.length,
    adminUserId: body.adminUserId?.trim() || null,
    payload: {
      kind,
      route: pushData.route,
      conversationId,
      profileId,
      actorId,
      proposalId,
      playType: kind === "play_sent" ? null : playType,
      messagePreview,
      badge,
      pushEnvironment: serverPushEnv,
      triggerSource,
    },
  };

  if (rows.length === 0) {
    pushDiag("no_device_tokens", {
      kind,
      recipientUserId,
      pushEnvironment: serverPushEnv,
    });
    await writePushAuditLog(admin, {
      ...auditBase,
      sentCount: 0,
      skippedCount: 0,
      errors: ["no_tokens_for_environment"],
    });
    return jsonResponse({ ok: true, sent: 0, skipped: 0, reason: "no_tokens" });
  }

  let sent = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const row of rows) {
    if (row.push_environment !== serverPushEnv) {
      skipped += 1;
      errors.push(`${row.platform}:env_mismatch`);
      continue;
    }

    if (shouldSkipForPresence(row, kind, route, conversationId)) {
      skipped += 1;
      continue;
    }

    const result =
      row.platform === "ios"
        ? await sendApns(row.token, copy.title, copy.body, badge, pushData)
        : row.platform === "android"
          ? await sendFcm(row.token, copy.title, copy.body, badge, pushData)
          : { ok: false, error: "unknown_platform" };

    if (result.ok) {
      sent += 1;
    } else if (result.error) {
      errors.push(`${row.platform}:${result.error}`);
      if (result.invalidToken) {
        await admin
          .from("device_tokens")
          .delete()
          .eq("user_id", recipientUserId)
          .eq("platform", row.platform)
          .eq("push_environment", serverPushEnv);
      }
    }
  }

  await writePushAuditLog(admin, {
    ...auditBase,
    sentCount: sent,
    skippedCount: skipped,
    errors,
  });

  pushDiag("send_complete", {
    kind,
    recipientUserId,
    pushEnvironment: serverPushEnv,
    tokenCount: rows.length,
    sent,
    skipped,
    badge,
    errorCount: errors.length,
    errors: errors.slice(0, 3),
  });

  return jsonResponse({ ok: true, sent, skipped, badge, errors });
});
