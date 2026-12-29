import { supabase } from "./supabase";
import { buildPrivateDiscoverDistanceById } from "./discoverPrivateGps";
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
  rpc: string,
  error: { code?: string; message?: string; details?: string; hint?: string },
) {
  console.warn("[Discover feed] Supabase error", {
    stage: "rpc",
    rpc,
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
  privateGps = import.meta.env.DEV && import.meta.env.MODE === "splove-gps-test",
): Promise<{
  rows: DiscoverFeedRow[];
  source: "rpc";
  error: string | null;
  errorMeta: DiscoverFeedFetchErrorMeta | null;
}> {
  if (privateGps) {
    const host = new URL(import.meta.env.VITE_SUPABASE_URL).hostname;

    if (
      !import.meta.env.DEV ||
      import.meta.env.MODE !== "splove-gps-test" ||
      !host.endsWith(".supabase.co") ||
      host === "qkcmtnhkfhxnfsbybugf.supabase.co"
    ) {
      throw new Error("Private GPS test requires SPLove Test");
    }
  }

  const rpc = privateGps
    ? "splove_discover_private_feed"
    : "get_discover_feed_alive";
  moveDebug("start", { viewerId, limit, privateGps });
  try {
    moveDebug("query/rpc", { rpc, p_limit: limit });
    const { data, error } = await supabase.rpc(rpc, { p_limit: limit });
    if (!error) {
      const rows = ((data ?? []) as RpcFeedRow[]).map((row) => ({
        profile: (row.profile ?? null) as Profile | null,
        activity_label: row.activity_label ?? null,
        availability_label: row.availability_label ?? null,
        vibe_label: row.vibe_label ?? null,
        feed_reason: row.feed_reason ?? null,
      }));
      if (privateGps) {
        buildPrivateDiscoverDistanceById(rows.map((r) => r.profile));
      }
      moveDebug("data", {
        source: "rpc",
        rowCount: rows.length,
        profileIds: rows.map((r) => r.profile?.id ?? null).filter(Boolean),
        profileNames: rows.map((r) => r.profile?.first_name ?? null).filter(Boolean),
      });
      return { rows, source: "rpc", error: null, errorMeta: null };
    }

    moveDebugSupabaseError("error", rpc, error, { source: "rpc" });
    logDiscoverFeedSupabaseError(rpc, error);
    const errorMeta: DiscoverFeedFetchErrorMeta = {
      stage: "rpc",
      query: rpc,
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
      error: error.message?.trim() ? error.message : rpc,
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
