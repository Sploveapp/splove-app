import { supabase } from "./supabase";

export const ACCOUNT_DELETION_REQUESTS_TABLE = "account_deletion_requests";

const BLOCKING_STATUSES = new Set([
  "pending",
  "db_deleted",
  "storage_pending",
  "failed",
]);

export function isBlockingAccountDeletionStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return BLOCKING_STATUSES.has(status);
}

/** Auth déjà retiré. La session locale doit être fermée, le profil ne doit pas renaître. */
export function isServerAccountDeletedStatus(status: string | null | undefined): boolean {
  return status === "db_deleted" || status === "storage_pending" || status === "completed";
}

/**
 * Tombstone présente : ne pas recréer le profil.
 * `pending` / `failed` = compte Auth encore là. `db_deleted` et la suite = compte déjà parti.
 */
export function shouldBlockProfileRecreation(status: string | null | undefined): boolean {
  return isBlockingAccountDeletionStatus(status) || isServerAccountDeletedStatus(status);
}

function isMissingRelationError(err: { code?: string; message?: string }): boolean {
  const c = String(err.code ?? "");
  if (c === "42P01" || c === "PGRST205") return true;
  return /does not exist|could not find the table/i.test(err.message ?? "");
}

/**
 * Statut tombstone, ou null si la table est absente / illisible.
 * Table absente (migration non appliquée) → null, sans bloquer l’app.
 */
export async function readAccountDeletionStatus(authUserId: string): Promise<string | null> {
  if (!authUserId) return null;

  const { data, error } = await supabase
    .from(ACCOUNT_DELETION_REQUESTS_TABLE)
    .select("status")
    .eq("user_id", authUserId)
    .maybeSingle();

  if (error) {
    if (!isMissingRelationError(error)) {
      console.warn("[accountDeletionGuard] status read failed", {
        code: error.code,
        message: error.message,
      });
    }
    return null;
  }

  return data && typeof data.status === "string" ? data.status : null;
}

/**
 * True si une tombstone interdit de recréer le profil pour cet UUID Auth.
 * Table absente (migration non appliquée) → false (comportement actuel).
 */
export async function isAccountDeletionInProgress(authUserId: string): Promise<boolean> {
  const status = await readAccountDeletionStatus(authUserId);
  return shouldBlockProfileRecreation(status);
}
