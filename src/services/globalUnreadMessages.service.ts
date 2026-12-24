import { CHAT_MESSAGES_TABLE, supabase } from "../lib/supabase";
import { fetchBlockedRelatedUserIds } from "./blocks.service";

/** Ids de conversations accessibles (matchs non bloqués). */
async function fetchAccessibleConversationIds(userId: string): Promise<string[]> {
  const blocked = await fetchBlockedRelatedUserIds();
  const { data: matches, error: mErr } = await supabase
    .from("matches")
    .select("id, user_a, user_b")
    .or(`user_a.eq.${userId},user_b.eq.${userId}`);

  if (mErr) {
    console.warn("[globalUnread] matches", mErr.message);
    return [];
  }

  const filtered = (matches ?? []).filter((m: { user_a: string; user_b: string }) => {
    const other = m.user_a === userId ? m.user_b : m.user_a;
    return !blocked.has(other);
  });
  const matchIds = filtered.map((m: { id: string }) => m.id);
  if (matchIds.length === 0) return [];

  const { data: convs, error: cErr } = await supabase
    .from("conversations")
    .select("id")
    .in("match_id", matchIds);

  if (cErr) {
    console.warn("[globalUnread] conversations", cErr.message);
    return [];
  }

  return (convs ?? []).map((c: { id: string }) => c.id).filter(Boolean);
}

/**
 * Somme de tous les messages reçus non lus (read_at NULL, sender ≠ moi).
 * Source de vérité globale pour le badge pictogramme Messages.
 */
export async function fetchTotalUnreadMessagesCount(userId: string): Promise<number> {
  if (!userId) return 0;

  const convIds = await fetchAccessibleConversationIds(userId);
  if (convIds.length === 0) return 0;

  const { count, error } = await supabase
    .from(CHAT_MESSAGES_TABLE)
    .select("id", { count: "exact", head: true })
    .in("conversation_id", convIds)
    .neq("sender_id", userId)
    .is("read_at", null);

  if (error) {
    console.warn("[globalUnread] count", error.message);
    return 0;
  }

  return count ?? 0;
}
