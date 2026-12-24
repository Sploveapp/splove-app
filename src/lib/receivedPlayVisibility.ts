import { supabase } from "./supabase";

export const VISIBLE_PLAY_TYPES_RPC = "splove_visible_play_types";
export const VISIBLE_PLAY_BETWEEN_RPC = "splove_visible_play_between";
export const BACKFILL_PLAY_NOTIFICATIONS_RPC = "splove_backfill_my_play_notifications";
export const CAN_READ_RECEIVED_PLAYS_RPC = "splove_i_can_read_received_plays";

const MAX_PLAY_TYPE_BATCH = 200;

export type VisiblePlayKind = "play_sent" | "new_like";

export type VisiblePlayRow = {
  likeId: string;
  playType: string | null;
  notificationKind: VisiblePlayKind | null;
};

export type VisiblePlayLoad =
  | { status: "ok"; byId: Map<string, VisiblePlayRow> }
  | { status: "missing" }
  | { status: "error" };

type RpcError = { code?: string; message?: string } | null;

export function isMissingRpcError(error: RpcError): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "42883" ||
    code === "PGRST202" ||
    msg.includes("could not find the function") ||
    msg.includes("schema cache") ||
    (msg.includes("does not exist") && msg.includes("function"))
  );
}

/** Erreur 42501 : la colonne existe, le rôle client n'a plus le SELECT. */
export function isPlayTypeColumnHiddenError(error: RpcError): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = (error.message ?? "").toLowerCase();
  if (code === "42501") return true;
  return msg.includes("play_type") && (msg.includes("permission denied") || msg.includes("column"));
}

export function planLikeBackfill(kind: string | null | undefined): "new_like" | "skip" {
  if (kind === "new_like") return "new_like";
  return "skip";
}

export function indexVisiblePlayRows(rows: VisiblePlayRow[]): Map<string, VisiblePlayRow> {
  const byId = new Map<string, VisiblePlayRow>();
  for (const row of rows) {
    if (!row.likeId) continue;
    byId.set(row.likeId, row);
  }
  return byId;
}

export function applyVisiblePlayTypes<T extends { id: string; play_type?: string | null }>(
  likes: T[],
  byId: Map<string, VisiblePlayRow>,
): T[] {
  return likes.map((like) => {
    const visible = byId.get(like.id);
    if (!visible) return { ...like, play_type: null };
    return { ...like, play_type: visible.playType };
  });
}

function asKind(value: unknown): VisiblePlayKind | null {
  if (value === "play_sent" || value === "new_like") return value;
  return null;
}

function parseVisibleRows(data: unknown): VisiblePlayRow[] {
  if (!Array.isArray(data)) return [];
  const out: VisiblePlayRow[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const likeId = typeof row.like_id === "string" ? row.like_id : "";
    if (!likeId) continue;
    const playType =
      typeof row.play_type === "string" && row.play_type.trim() ? row.play_type.trim() : null;
    out.push({
      likeId,
      playType,
      notificationKind: asKind(row.notification_kind),
    });
  }
  return out;
}

export async function fetchVisiblePlayTypes(likeIds: string[]): Promise<VisiblePlayLoad> {
  const ids = [...new Set(likeIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return { status: "ok", byId: new Map() };

  const byId = new Map<string, VisiblePlayRow>();
  for (let offset = 0; offset < ids.length; offset += MAX_PLAY_TYPE_BATCH) {
    const chunk = ids.slice(offset, offset + MAX_PLAY_TYPE_BATCH);
    const { data, error } = await supabase.rpc(VISIBLE_PLAY_TYPES_RPC, { p_like_ids: chunk });
    if (error) {
      if (isMissingRpcError(error)) return { status: "missing" };
      console.warn("[playVisibility] visible types", error.message);
      return { status: "error" };
    }
    for (const [id, row] of indexVisiblePlayRows(parseVisibleRows(data))) {
      byId.set(id, row);
    }
  }
  return { status: "ok", byId };
}

export async function fetchVisiblePlayBetween(
  partnerId: string,
): Promise<{ status: "ok"; playType: string; inbound: boolean } | { status: "missing" } | { status: "empty" } | { status: "error" }> {
  const partner = partnerId.trim();
  if (!partner) return { status: "empty" };
  const { data, error } = await supabase.rpc(VISIBLE_PLAY_BETWEEN_RPC, { p_partner: partner });
  if (error) {
    if (isMissingRpcError(error)) return { status: "missing" };
    console.warn("[playVisibility] visible between", error.message);
    return { status: "error" };
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return { status: "empty" };
  const record = row as Record<string, unknown>;
  const playType = typeof record.play_type === "string" ? record.play_type.trim() : "";
  if (!playType || playType.toLowerCase() === "classic") return { status: "empty" };
  return { status: "ok", playType, inbound: record.inbound === true };
}

export async function backfillMyPlayNotifications(): Promise<void> {
  const { error } = await supabase.rpc(BACKFILL_PLAY_NOTIFICATIONS_RPC);
  if (error && !isMissingRpcError(error)) {
    console.warn("[playVisibility] backfill", error.message);
  }
}
