import { supabase } from "../lib/supabase";
import { dispatchInAppNotificationsRefresh } from "../constants";
import { BELL_NOTIFICATION_KINDS } from "../constants/bellNotificationKinds";
import { DISCOVER_BETA_SIMPLE_PIPELINE } from "../lib/discoverBetaPipeline";
import { countUnreadBellSocialNotifications } from "../lib/headerNotificationBadge";
import { rpcOptional } from "../lib/optionalSupabase";
import { syncBellNotificationsFromSocialEvents } from "../lib/syncBellNotifications";
import { syncNativeIconBadge } from "../lib/pushBadgeSync";

export { BELL_NOTIFICATION_KINDS } from "../constants/bellNotificationKinds";

export type InAppNotificationRow = {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  message: string;
  read: boolean;
  exempt_daily_cap?: boolean | null;
  payload?: Record<string, unknown> | null;
  dedupe_key?: string | null;
  created_at: string;
};

function isMissingRpcOrTableError(error: { code?: string | number; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const c = String(error.code ?? "");
  const m = (error.message ?? "").toLowerCase();
  if (c === "42883" || c === "42P01" || c === "PGRST202" || c === "404") return true;
  return m.includes("does not exist") || m.includes("could not find the function") || m.includes("not found");
}

/** Sync cloche + jobs différés ; retourne le nombre de notifications non lues (badge). */
export async function pulseInAppNotifications(userId?: string): Promise<number> {
  await syncBellNotificationsFromSocialEvents();
  if (!DISCOVER_BETA_SIMPLE_PIPELINE) {
    await rpcOptional<number | string>(
      "pulse_my_in_app_notifications",
      {},
      "pulse_my_in_app_notifications",
      2_500,
    );
  }
  return refreshInAppNotificationBadge(userId);
}

/** Recalcule le badge depuis la base (sans backfill). */
export async function refreshInAppNotificationBadge(userId?: string): Promise<number> {
  const count = await countUnreadBellSocialNotifications();
  if (userId) void syncNativeIconBadge(userId);
  return count;
}

export async function fetchInAppNotifications(limit = 50): Promise<InAppNotificationRow[]> {
  await syncBellNotificationsFromSocialEvents();
  const { data, error } = await supabase
    .from("in_app_notifications")
    .select("id, user_id, kind, title, message, read, exempt_daily_cap, payload, dedupe_key, created_at")
    .in("kind", [...BELL_NOTIFICATION_KINDS])
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    const low = (error.message ?? "").toLowerCase();
    if (error.code === "42P01" || low.includes("does not exist")) {
      return [];
    }
    console.warn("[inAppNotifications] fetch", error.message);
    return [];
  }
  return (data ?? []) as InAppNotificationRow[];
}

export async function markInAppNotificationRead(id: string, userId?: string): Promise<void> {
  const { error } = await supabase.from("in_app_notifications").update({ read: true }).eq("id", id);
  if (error) {
    console.warn("[inAppNotifications] mark read", error.message);
    return;
  }
  if (userId) void syncNativeIconBadge(userId);
}

/** Tout marquer comme lu (RPC si dispo, sinon UPDATE RLS). */
export async function markAllInAppNotificationsRead(userId?: string): Promise<void> {
  const { error } = await supabase.rpc("mark_all_in_app_notifications_read");
  if (error) {
    if (isMissingRpcOrTableError(error)) {
      const { error: updErr } = await supabase
        .from("in_app_notifications")
        .update({ read: true })
        .eq("read", false)
        .in("kind", [...BELL_NOTIFICATION_KINDS]);
      if (updErr) console.warn("[inAppNotifications] mark all read fallback", updErr.message);
      if (userId) void syncNativeIconBadge(userId);
      return;
    }
    console.warn("[inAppNotifications] mark all read", error.message);
    return;
  }
  if (userId) void syncNativeIconBadge(userId);
}

export async function countUnreadInAppNotifications(): Promise<number> {
  const { count, error } = await supabase
    .from("in_app_notifications")
    .select("id", { count: "exact", head: true })
    .eq("read", false)
    .in("kind", [...BELL_NOTIFICATION_KINDS]);
  if (error) {
    const low = (error.message ?? "").toLowerCase();
    if (error.code === "42P01" || low.includes("does not exist")) return 0;
    console.warn("[inAppNotifications] count unread", error.message);
    return 0;
  }
  return count ?? 0;
}

/** Marque lues les notifications cloche `new_message` d'une conversation ouverte. */
export async function markConversationMessageNotificationsRead(
  userId: string,
  conversationId: string,
): Promise<void> {
  const { error } = await supabase
    .from("in_app_notifications")
    .update({ read: true })
    .eq("user_id", userId)
    .eq("kind", "new_message")
    .eq("read", false)
    .filter("payload->>conversation_id", "eq", conversationId);
  if (error) {
    console.warn("[inAppNotifications] mark conversation message notifs read", error.message);
    return;
  }
  void syncNativeIconBadge(userId);
  dispatchInAppNotificationsRefresh();
}

type NewMessageBellInput = {
  recipientUserId: string;
  messageId: string;
  conversationId: string;
  senderId: string;
  createdAt?: string | null;
  bodyPreview?: string | null;
};

/** Upsert idempotent cloche `new_message` (fallback si trigger DB absent). */
export async function ensureNewMessageBellNotification(input: NewMessageBellInput): Promise<void> {
  const { recipientUserId, messageId, conversationId, senderId } = input;
  if (!recipientUserId || !messageId || !conversationId || !senderId) return;

  const { data: profile } = await supabase
    .from("profiles")
    .select("first_name, main_photo_url, portrait_url, avatar_url")
    .eq("id", senderId)
    .maybeSingle();

  const actorName =
    typeof profile?.first_name === "string" && profile.first_name.trim()
      ? profile.first_name.trim()
      : "Quelqu'un";
  const actorAvatar =
    (typeof profile?.main_photo_url === "string" && profile.main_photo_url.trim()) ||
    (typeof profile?.portrait_url === "string" && profile.portrait_url.trim()) ||
    (typeof profile?.avatar_url === "string" && profile.avatar_url.trim()) ||
    "";

  const preview = input.bodyPreview?.trim().slice(0, 120) ?? "";

  const { error } = await supabase.rpc("splove_upsert_notification", {
    p_user_id: recipientUserId,
    p_kind: "new_message",
    p_dedupe_key: `new_message:${messageId}`,
    p_payload: {
      route: `/chat/${conversationId}`,
      conversation_id: conversationId,
      message_id: messageId,
      sender_user_id: senderId,
      recipient_user_id: recipientUserId,
      actor_id: senderId,
      actor_name: actorName,
      actor_avatar: actorAvatar,
      message_preview: preview,
      ...(input.createdAt ? { event_at: input.createdAt } : {}),
    },
    p_exempt_daily_cap: true,
  });

  if (error) {
    console.warn("[inAppNotifications] ensure new_message", error.message);
    return;
  }

  dispatchInAppNotificationsRefresh();
}
