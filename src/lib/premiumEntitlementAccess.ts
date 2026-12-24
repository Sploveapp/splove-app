import { supabase } from "./supabase";

/** SPLove+ actif (abonnement, parrainage, beta_splove_plus_unlocked) — RPC serveur. */
export async function fetchViewerHasSplovePlus(userId: string): Promise<boolean> {
  if (!userId) return false;
  const { data, error } = await supabase.rpc("discover_user_has_splove_plus", {
    p_uid: userId,
  });
  if (error) {
    console.warn("[premiumEntitlementAccess] discover_user_has_splove_plus", error.message);
    return false;
  }
  return data === true;
}
