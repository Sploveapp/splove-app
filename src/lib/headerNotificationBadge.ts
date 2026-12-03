import { supabase } from "../lib/supabase";
import { BELL_SOCIAL_NOTIFICATION_KINDS } from "../constants/bellNotificationKinds";

export { BELL_SOCIAL_NOTIFICATION_KINDS } from "../constants/bellNotificationKinds";

/**
 * Compteur cloche social (likes, matchs, Play, activités…) sans `new_message`.
 * Les messages non lus viennent de {@link fetchTotalUnreadMessagesCount}.
 */
export async function countUnreadBellSocialNotifications(): Promise<number> {
  const { count, error } = await supabase
    .from("in_app_notifications")
    .select("id", { count: "exact", head: true })
    .eq("read", false)
    .in("kind", [...BELL_SOCIAL_NOTIFICATION_KINDS]);
  if (error) {
    const low = (error.message ?? "").toLowerCase();
    if (error.code === "42P01" || low.includes("does not exist")) return 0;
    console.warn("[headerBadge] count social bell", error.message);
    return 0;
  }
  return count ?? 0;
}

/** Badge header = social cloche + messages non lus (sources distinctes, pas de double comptage). */
export function mergeHeaderNotificationBadgeCount(
  bellSocialUnread: number,
  unreadMessagesCount: number,
): number {
  const social = Number.isFinite(bellSocialUnread) ? Math.max(0, Math.floor(bellSocialUnread)) : 0;
  const inbox = Number.isFinite(unreadMessagesCount)
    ? Math.max(0, Math.floor(unreadMessagesCount))
    : 0;
  return social + inbox;
}
