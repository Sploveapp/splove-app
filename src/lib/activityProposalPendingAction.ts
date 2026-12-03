import {
  isActivityProposalResponseWindowOpen,
  isPreciseActivitySlot,
} from "./activityProposalResponseWindow";
import { normalizeActivityProposalStatus } from "./messages/activityProposal";
import { supabase } from "./supabase";

const PENDING_ACTION_STATUSES = ["pending", "proposed", "countered", "counter_proposed", "reschedule_requested"];

export type ActivityProposalPendingRow = {
  proposer_id: string;
  status?: string | null;
  created_at?: string | null;
  expires_at?: string | null;
  time_slot?: string | null;
  scheduled_at?: string | null;
};

/** Proposition nécessitant une action de l'utilisateur (aligné sur Mes rencontres → À confirmer). */
export function activityProposalNeedsUserAction(
  userId: string,
  row: ActivityProposalPendingRow,
  nowMs: number = Date.now(),
): boolean {
  if (!userId || row.proposer_id === userId) return false;
  if (!isPreciseActivitySlot(row)) return false;
  if (!isActivityProposalResponseWindowOpen(row.created_at, nowMs)) return false;

  const st = normalizeActivityProposalStatus(row.status);
  return st === "pending" || st === "reschedule_requested";
}

export async function fetchActivityProposalsPendingActionCount(
  userId: string,
  nowMs: number = Date.now(),
): Promise<number> {
  if (!userId) return 0;

  const { data, error } = await supabase
    .from("activity_proposals")
    .select("id, proposer_id, status, created_at, expires_at, time_slot, scheduled_at")
    .in("status", PENDING_ACTION_STATUSES);

  if (error) {
    console.warn("[activityProposalPendingAction] count", error);
    return 0;
  }

  return (data ?? []).filter((row) =>
    activityProposalNeedsUserAction(userId, row as ActivityProposalPendingRow, nowMs),
  ).length;
}
