import { supabase } from "./supabase";

type MatchRow = { id: string };

/**
 * Résout `conversations.id` pour une paire matchée.
 * Schéma live : pas de `matches.conversation_id` — lookup via `conversations.match_id`.
 */
export async function fetchConversationIdForUserPair(
  userA: string,
  userB: string,
): Promise<string | null> {
  if (!userA || !userB || userA === userB) return null;

  const loadMatchId = async (a: string, b: string): Promise<string | null> => {
    const res = await supabase.from("matches").select("id").eq("user_a", a).eq("user_b", b).maybeSingle();
    if (res.error || !res.data) return null;
    return (res.data as MatchRow).id ?? null;
  };

  const matchId = (await loadMatchId(userA, userB)) ?? (await loadMatchId(userB, userA));
  if (!matchId) return null;

  const convRes = await supabase.from("conversations").select("id").eq("match_id", matchId).maybeSingle();
  const cid = (convRes.data as { id?: string } | null)?.id;
  return typeof cid === "string" && cid.trim().length > 0 ? cid.trim() : null;
}
