import { supabase } from "./supabase";
import type { Profile } from "../contexts/AuthContext";
import { moveDebug, moveDebugSupabaseError, type MoveDebugSupabaseError } from "./moveDebug";

export type DiscoverFeedFetchErrorMeta = MoveDebugSupabaseError & {
  stage: "rpc";
  query: string;
};

export type DiscoverFeedRow = {
  profile: Profile | null;
  activity_label: string | null;
  availability_label: string | null;
  vibe_label: string | null;
  feed_reason: string | null;
};

type RpcFeedRow = {
  profile?: Profile | null;
  activity_label?: string | null;
  availability_label?: string | null;
  vibe_label?: string | null;
  feed_reason?: string | null;
};

function logDiscoverFeedSupabaseError(
  error: { code?: string; message?: string; details?: string; hint?: string },
) {
  console.warn("[Discover feed] Supabase error", {
    stage: "rpc",
    rpc: "get_discover_feed_alive",
    code: error.code ?? null,
    message: error.message ?? null,
    details: error.details ?? null,
    hint: error.hint ?? null,
  });
}

/**
 * Charge le feed Discover via la RPC `get_discover_feed_alive`.
 * En cas d'échec, aucune lecture de secours : l'erreur d'origine remonte à Move.
 */
export async function fetchDiscoverFeedAlive(
  limit: number,
  viewerId: string,
): Promise<{
  rows: DiscoverFeedRow[];
  source: "rpc";
  error: string | null;
  errorMeta: DiscoverFeedFetchErrorMeta | null;
}> {
  moveDebug("start", { viewerId, limit });
  try {
    moveDebug("query/rpc", { rpc: "get_discover_feed_alive", p_limit: limit });
    const { data, error } = await supabase.rpc("get_discover_feed_alive", { p_limit: limit });
    if (!error) {
      const rows = ((data ?? []) as RpcFeedRow[]).map((row) => ({
        profile: (row.profile ?? null) as Profile | null,
        activity_label: row.activity_label ?? null,
        availability_label: row.availability_label ?? null,
        vibe_label: row.vibe_label ?? null,
        feed_reason: row.feed_reason ?? null,
      }));
      moveDebug("data", {
        source: "rpc",
        rowCount: rows.length,
        profileIds: rows.map((r) => r.profile?.id ?? null).filter(Boolean),
        profileNames: rows.map((r) => r.profile?.first_name ?? null).filter(Boolean),
      });
      return { rows, source: "rpc", error: null, errorMeta: null };
    }

    moveDebugSupabaseError("error", "get_discover_feed_alive", error, { source: "rpc" });
    logDiscoverFeedSupabaseError(error);
    const errorMeta: DiscoverFeedFetchErrorMeta = {
      stage: "rpc",
      query: "get_discover_feed_alive",
      code: error.code ?? null,
      message: error.message ?? null,
      details: error.details ?? null,
      hint: error.hint ?? null,
    };
    moveDebug("error", {
      stage: "rpc_failed",
      rpcError: errorMeta,
    });
    return {
      rows: [],
      source: "rpc",
      error: error.message?.trim() ? error.message : "get_discover_feed_alive",
      errorMeta,
    };
  } catch (e) {
    moveDebug("error", {
      stage: "fetchDiscoverFeedAlive_throw",
      message: e instanceof Error ? e.message : String(e),
    });
    console.warn("[Discover feed] fetch failed", e);
    throw e;
  }
}
