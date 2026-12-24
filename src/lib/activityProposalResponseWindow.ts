/**
 * Délai de réponse à une proposition de créneau.
 * Distinct de la fenêtre de conversation (48 h) : seul `created_at` fait foi.
 */

export const ACTIVITY_PROPOSAL_RESPONSE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Libellés sans date et heure précises. Alignés sur le trigger SQL. */
const VAGUE_SLOT_LABELS = new Set([
  "a confirmer",
  "date a confirmer",
  "date to confirm",
  "date_to_confirm",
  "creneau a confirmer",
  "creneau a preciser",
  "time slot to confirm",
  "slot to confirm",
  "to confirm",
  "to be confirmed",
  "date to be confirmed",
  "ce soir",
  "tonight",
  "demain",
  "tomorrow",
  "cette semaine",
  "this week",
  "ce week-end",
  "ce weekend",
  "this weekend",
  "bientot",
  "soon",
]);

const DB_ERROR_CODES = [
  "proposal_response_window_closed",
  "proposal_slot_not_precise",
  "proposal_fields_locked",
  "proposal_author_cannot_accept",
  "proposal_direct_accept_forbidden",
  "proposal_error_only_author_cancel",
  "proposal_error_no_longer_editable",
] as const;

export type ActivitySlotLabelRow = {
  time_slot?: string | null;
  scheduled_at?: string | null;
  created_at?: string | null;
  status?: string | null;
};

export function hasPreciseScheduledAt(value: string | null | undefined): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed);
}

export function normalizeActivitySlotLabel(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

export function isVagueActivityTimeSlot(timeSlot: string | null | undefined): boolean {
  const label = normalizeActivitySlotLabel(timeSlot);
  if (!label) return true;
  return VAGUE_SLOT_LABELS.has(label);
}

/** Vrai seulement si scheduled_at et le libellé portent une date et une heure. */
export function isPreciseActivitySlot(
  row: { time_slot?: string | null; scheduled_at?: string | null } | null | undefined,
): boolean {
  if (!row) return false;
  if (isVagueActivityTimeSlot(row.time_slot)) return false;
  return hasPreciseScheduledAt(row.scheduled_at);
}

export function activityProposalResponseDeadlineMs(
  createdAt: string | null | undefined,
): number | null {
  if (!createdAt) return null;
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created) || created <= 0) return null;
  return created + ACTIVITY_PROPOSAL_RESPONSE_WINDOW_MS;
}

export function isActivityProposalResponseWindowOpen(
  createdAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const deadline = activityProposalResponseDeadlineMs(createdAt);
  if (deadline == null) return false;
  return nowMs < deadline;
}

export function isOpenPreciseActivityProposal(
  row: ActivitySlotLabelRow | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!row || !isPreciseActivitySlot(row)) return false;
  const status = (row.status ?? "pending").trim().toLowerCase();
  if (status !== "pending" && status !== "proposed") return false;
  return isActivityProposalResponseWindowOpen(row.created_at, nowMs);
}

/**
 * Pending ou proposed sans créneau précis encore dans les 24 h.
 * Ces lignes peuvent être expirées pour laisser passer une nouvelle proposition.
 * Une ligne acceptée, refusée ou un créneau précis encore ouvert reste en place.
 */
export function isUnanswerableActivityProposal(
  row: ActivitySlotLabelRow | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!row) return false;
  const status = (row.status ?? "").trim().toLowerCase();
  if (status !== "pending" && status !== "proposed") return false;
  return !isOpenPreciseActivityProposal(row, nowMs);
}

export function activityProposalResponseRemaining(
  createdAt: string | null | undefined,
  nowMs: number,
): { hours: number; minutes: number } | "expired" | null {
  const deadline = activityProposalResponseDeadlineMs(createdAt);
  if (deadline == null) return null;
  const delta = deadline - nowMs;
  if (delta <= 0) return "expired";
  const totalMinutes = Math.floor(delta / 60_000);
  return {
    hours: Math.floor(totalMinutes / 60),
    minutes: totalMinutes % 60,
  };
}

export function formatActivitySlotLabel(scheduledAtIso: string, locale: string): string {
  const d = new Date(scheduledAtIso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

export function activityProposalDbErrorCode(message: string | null | undefined): string | null {
  const low = (message ?? "").toLowerCase();
  return DB_ERROR_CODES.find((code) => low.includes(code)) ?? null;
}
