import { supabase } from "./supabase";

/** Ligne `feature_activations` — schéma prod drift : ends_at OU expires_at. */
export type FeatureActivationRow = Record<string, unknown> & {
  feature_type?: string;
  ends_at?: string | null;
  expires_at?: string | null;
  status?: string | null;
};

const GHOST_MODE_FEATURE = "ghost_mode";

/** Même résolution que le feed SQL : ends_at prioritaire, repli expires_at (092/093). */
export function resolveFeatureActivationEndMs(row: FeatureActivationRow): number | null {
  for (const key of ["ends_at", "expires_at"] as const) {
    const raw = row[key];
    if (typeof raw === "string" && raw.trim()) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) return ms;
    }
  }
  return null;
}

/** Aligné sur get_discover_feed_alive : COALESCE(status,'active') = 'active' et fin > now(). */
export function isFeatureActivationRowActive(
  row: FeatureActivationRow,
  featureType: string,
  nowMs: number = Date.now(),
): boolean {
  if (row.feature_type !== featureType) return false;
  const status = row.status;
  if (status != null && status !== "active") return false;
  const endMs = resolveFeatureActivationEndMs(row);
  return endMs != null && endMs > nowMs;
}

/** Mode discret actif = au moins une ligne ghost_mode non expirée dans feature_activations. */
export function isGhostModeEntitlementActive(
  rows: FeatureActivationRow[],
  nowMs: number = Date.now(),
): boolean {
  return rows.some((row) => isFeatureActivationRowActive(row, GHOST_MODE_FEATURE, nowMs));
}

function toFeatureActivationRows(data: unknown): FeatureActivationRow[] {
  if (!Array.isArray(data)) return [];
  return data.filter(
    (row): row is FeatureActivationRow => row != null && typeof row === "object",
  );
}

/** Une lecture sans date de fin exploitable ne doit pas masquer une fenêtre ends_at. */
export function activationReadIsConclusive(rows: FeatureActivationRow[]): boolean {
  return rows.length === 0 || rows.some((row) => resolveFeatureActivationEndMs(row) != null);
}

async function queryGhostModeActivationRows(
  userId: string,
  selectCols:
    | "feature_type, ends_at, expires_at, status"
    | "feature_type, ends_at, expires_at"
    | "feature_type, ends_at, status"
    | "feature_type, ends_at"
    | "feature_type, expires_at, started_at"
    | "feature_type, expires_at",
): Promise<{ ok: true; rows: FeatureActivationRow[] } | { ok: false; error: string }> {
  const { data, error } = await supabase
    .from("feature_activations")
    .select(selectCols)
    .eq("user_id", userId)
    .eq("feature_type", GHOST_MODE_FEATURE);
  if (!error) {
    return { ok: true, rows: toFeatureActivationRows(data) };
  }
  return { ok: false, error: error.message };
}

/**
 * Charge les activations ghost_mode du viewer (sans filtre SQL sur ends_at —
 * les lignes legacy n'ont parfois que expires_at).
 */
export async function fetchGhostModeActivationRows(userId: string): Promise<{
  rows: FeatureActivationRow[];
  error: string | null;
}> {
  let lastError: string | null = null;
  let fallbackRows: FeatureActivationRow[] = [];
  // Forme écrite par l'achat unitaire (ends_at + status) avant les replis legacy.
  const selectAttempts = [
    "feature_type, ends_at, status",
    "feature_type, ends_at",
    "feature_type, ends_at, expires_at, status",
    "feature_type, ends_at, expires_at",
    "feature_type, expires_at, started_at",
    "feature_type, expires_at",
  ] as const;

  for (const selectCols of selectAttempts) {
    const result = await queryGhostModeActivationRows(userId, selectCols);
    if (result.ok) {
      if (activationReadIsConclusive(result.rows)) {
        return { rows: result.rows, error: null };
      }
      fallbackRows = result.rows;
      continue;
    }
    lastError = result.error;
  }
  if (fallbackRows.length > 0) {
    return { rows: fallbackRows, error: null };
  }
  console.warn("[sploveGhostModeEntitlement] feature_activations read failed", {
    userId,
    lastError,
  });
  return { rows: [], error: lastError };
}

export async function fetchGhostModeCreditQty(userId: string): Promise<number> {
  const { data, error } = await supabase
    .from("user_credits")
    .select("quantity")
    .eq("user_id", userId)
    .eq("credit_type", GHOST_MODE_FEATURE)
    .maybeSingle();
  if (error || !data || typeof data !== "object") return 0;
  const quantity = (data as { quantity?: unknown }).quantity;
  const parsed = typeof quantity === "number" ? quantity : Number(quantity);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

export async function fetchGhostMoveVisible(userId: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("ghost_move_visible")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    console.warn("[sploveGhostModeEntitlement] ghost_move_visible read failed", error.message);
    return null;
  }
  if (!data || typeof data !== "object") return null;
  return (data as { ghost_move_visible?: unknown }).ghost_move_visible === true;
}

/** @deprecated Alias tests — préférer isGhostModeEntitlementActive */
export function ghostActivationActive(
  rows: Array<{ feature_type?: string; ends_at?: string; expires_at?: string; status?: string | null }>,
  nowMs: number,
): boolean {
  return isGhostModeEntitlementActive(rows, nowMs);
}
