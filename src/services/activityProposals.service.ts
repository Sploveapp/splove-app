import {
  activityProposalDbErrorCode,
  ACTIVITY_PROPOSAL_RESPONSE_WINDOW_MS,
  isOpenPreciseActivityProposal,
  isUnanswerableActivityProposal,
} from "../lib/activityProposalResponseWindow";
import {
  acceptActivityProposal,
  cancelActivityProposal,
  declineActivityProposal,
} from "../lib/messages/activityProposalMutations";
import { supabase } from "../lib/supabase";

export type ProposalStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "expired"
  | "reschedule_requested";

export type ActivityProposal = {
  id: string;
  conversation_id: string;
  proposer_id: string;
  match_id: string;
  sport: string;
  time_slot: string;
  location: string | null;
  note: string | null;
  scheduled_at?: string | null;
  offered_slots?: string[] | null;
  selected_slot?: string | null;
  slot_timezone?: string | null;
  status: ProposalStatus;
  expires_at: string | null;
  responded_at: string | null;
  reminder_6h_sent?: boolean | null;
  reminder_18h_sent?: boolean | null;
  expired_notified?: boolean | null;
  created_at: string;
  updated_at: string;
  meetup_confirmation?: unknown | null;
};

const ACTIVITY_PROPOSAL_SELECT =
  "id, conversation_id, proposer_id, match_id, sport, time_slot, scheduled_at, location, note, status, expires_at, responded_at, created_at, updated_at, meetup_confirmation, offered_slots, selected_slot, slot_timezone, responded_by, supersedes_proposal_id";

function defaultExpiryIso(): string {
  return new Date(Date.now() + ACTIVITY_PROPOSAL_RESPONSE_WINDOW_MS).toISOString();
}

function raiseActivityProposalError(error: { code?: string; message?: string } | null): never {
  const mapped = activityProposalDbErrorCode(error?.message);
  if (mapped) throw new Error(mapped);
  if (isActivityProposalUniqueOrRowShapeError(error)) throw new Error("chat_double_slot_waiting");
  throw new Error("chat_error_generic");
}

function isActivityProposalUniqueOrRowShapeError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "23505" ||
    msg.includes("uniq_pending_per_conversation") ||
    msg.includes("duplicate key") ||
    msg.includes("cannot coerce") ||
    msg.includes("pgrst116")
  );
}

/** Données historiques incohérentes : plusieurs pending/proposed — n’en exposer qu’une (la plus récente, liste déjà triée desc). */
function dedupeSingleActivePendingOrProposed(rows: ActivityProposal[]): ActivityProposal[] {
  let activeSeen = false;
  const out: ActivityProposal[] = [];
  for (const row of rows) {
    const st = (row.status ?? "").trim().toLowerCase();
    if (st === "pending" || st === "proposed") {
      if (activeSeen) continue;
      activeSeen = true;
    }
    out.push(row);
  }
  return out;
}

/** Meilleur effort côté client. La RLS de production n'a pas de politique UPDATE : le trigger de la migration 153 expire réellement ces lignes à l'insertion. */
async function expireUnanswerablePendingProposals(conversationId: string): Promise<void> {
  const { data, error } = await supabase
    .from("activity_proposals")
    .select("id, status, time_slot, created_at")
    .eq("conversation_id", conversationId)
    .in("status", ["pending", "proposed"]);
  if (error || !data?.length) return;
  const now = Date.now();
  const ids = (
    data as Array<{
      id: string;
      status?: string | null;
      time_slot?: string | null;
      created_at?: string | null;
    }>
  )
    .filter((row) => isUnanswerableActivityProposal(row, now))
    .map((row) => row.id);
  if (ids.length === 0) return;
  const { error: updateError } = await supabase
    .from("activity_proposals")
    .update({ status: "expired", responded_at: new Date().toISOString() })
    .in("id", ids)
    .in("status", ["pending", "proposed"]);
  if (updateError) {
    console.warn("[activityProposals] expire unanswerable pending", updateError);
  }
}

export async function listConversationProposals(conversationId: string): Promise<ActivityProposal[]> {
  const { data, error } = await supabase
    .from("activity_proposals")
    .select(ACTIVITY_PROPOSAL_SELECT)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false });
  if (error) raiseActivityProposalError(error);
  return dedupeSingleActivePendingOrProposed((data ?? []) as ActivityProposal[]);
}

export async function getLatestProposalForConversation(conversationId: string): Promise<ActivityProposal | null> {
  const { data, error } = await supabase
    .from("activity_proposals")
    .select(ACTIVITY_PROPOSAL_SELECT)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) raiseActivityProposalError(error);
  return (data as ActivityProposal | null) ?? null;
}

export async function createConversationProposal(input: {
  conversationId: string;
  proposerId: string;
  matchId: string;
  sport: string;
  timeSlot: string;
  location: string | null;
  note: string | null;
  scheduledAt?: string | null;
  /** Contre-proposition : l’ancienne ligne est déjà passée en `countered` — ne pas bloquer sur le pending existant. */
  replacesProposalId?: string | null;
}): Promise<ActivityProposal> {
  const isCounterInsert = Boolean(input.replacesProposalId?.trim());

  if (!isCounterInsert) {
    await expireUnanswerablePendingProposals(input.conversationId);
    const { data: existingPending } = await supabase
      .from("activity_proposals")
      .select("id, status, time_slot, created_at")
      .eq("conversation_id", input.conversationId)
      .in("status", ["pending", "proposed"]);
    const blocking = (
      (existingPending ?? []) as Array<{
        id: string;
        status?: string | null;
        time_slot?: string | null;
        created_at?: string | null;
      }>
    ).find((row) => isOpenPreciseActivityProposal(row));
    if (blocking?.id) {
      throw new Error("chat_double_slot_waiting");
    }
  }

  const insertRow: Record<string, unknown> = {
    conversation_id: input.conversationId,
    proposer_id: input.proposerId,
    match_id: input.matchId,
    sport: input.sport.trim(),
    time_slot: input.timeSlot.trim(),
    location: input.location?.trim() || null,
    note: input.note?.trim() || null,
    status: "pending",
    expires_at: defaultExpiryIso(),
  };
  if (input.scheduledAt) {
    insertRow.scheduled_at = input.scheduledAt;
  }
  if (isCounterInsert) {
    insertRow.counter_of = input.replacesProposalId;
  }

  const { data, error } = await supabase
    .from("activity_proposals")
    .insert(insertRow)
    .select(ACTIVITY_PROPOSAL_SELECT)
    .maybeSingle();
  if (error) raiseActivityProposalError(error);
  if (!data) throw new Error("chat_double_slot_waiting");
  return data as ActivityProposal;
}

async function fetchConversationProposalById(proposalId: string): Promise<ActivityProposal | null> {
  const { data, error } = await supabase
    .from("activity_proposals")
    .select(ACTIVITY_PROPOSAL_SELECT)
    .eq("id", proposalId)
    .maybeSingle();
  if (error || !data) return null;
  return data as ActivityProposal;
}

async function requireCurrentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) throw new Error("chat_error_generic");
  return data.user.id;
}

/** Même fonction que Mes rencontres : RPC SECURITY DEFINER, sans UPDATE direct. */
export async function acceptConversationProposal(proposalId: string): Promise<ActivityProposal> {
  const existing = await fetchConversationProposalById(proposalId);
  if (!existing?.conversation_id) throw new Error("chat_error_proposal_not_found");
  const res = await acceptActivityProposal(supabase, {
    proposalId,
    conversationId: existing.conversation_id,
    currentUserId: await requireCurrentUserId(),
  });
  if ("error" in res) throw new Error(res.error.message);
  const fresh = await fetchConversationProposalById(proposalId);
  if (!fresh || String(fresh.status ?? "").toLowerCase() !== "accepted") {
    throw new Error("chat_error_proposal_not_found");
  }
  return fresh;
}

/** Même fonction que Mes rencontres : RPC SECURITY DEFINER, sans UPDATE direct. */
export async function declineConversationProposal(proposalId: string): Promise<ActivityProposal> {
  const existing = await fetchConversationProposalById(proposalId);
  if (!existing?.conversation_id) throw new Error("chat_error_proposal_not_found");
  const res = await declineActivityProposal(supabase, {
    proposalId,
    conversationId: existing.conversation_id,
    currentUserId: await requireCurrentUserId(),
  });
  if ("error" in res) throw new Error(res.error.message);
  const fresh = await fetchConversationProposalById(proposalId);
  if (!fresh || String(fresh.status ?? "").toLowerCase() !== "declined") {
    throw new Error("chat_error_proposal_not_found");
  }
  return fresh;
}

/** Même fonction que Mes rencontres : RPC SECURITY DEFINER, sans UPDATE direct. */
export async function cancelConversationProposal(proposalId: string): Promise<ActivityProposal> {
  const res = await cancelActivityProposal(supabase, { proposalId });
  if ("error" in res) throw new Error(res.error.message);
  const fresh = await fetchConversationProposalById(proposalId);
  if (!fresh || String(fresh.status ?? "").toLowerCase() !== "cancelled") {
    throw new Error("chat_error_proposal_not_found");
  }
  return fresh;
}

export async function requestConversationProposalReschedule(input: {
  proposalId: string;
  conversationId: string;
  proposerId: string;
  matchId: string;
  sport: string;
  timeSlot: string;
  location: string | null;
  note: string | null;
}): Promise<ActivityProposal> {
  const now = new Date().toISOString();
  const { data: marked, error: markError } = await supabase
    .from("activity_proposals")
    .update({ status: "countered", responded_at: now })
    .eq("id", input.proposalId)
    .in("status", ["pending", "proposed"])
    .select("id")
    .maybeSingle();
  if (markError) {
    console.warn("[activityProposals] counter mark previous failed", markError);
    throw new Error("chat_error_generic");
  }
  if (!marked) {
    console.warn("[activityProposals] counter: no pending row to supersede", input.proposalId);
    throw new Error("chat_error_proposal_not_found");
  }

  if (import.meta.env.DEV) {
    console.log("[activityProposals] counter: previous marked countered", input.proposalId);
  }

  return createConversationProposal({
    conversationId: input.conversationId,
    proposerId: input.proposerId,
    matchId: input.matchId,
    sport: input.sport,
    timeSlot: input.timeSlot,
    location: input.location,
    note: input.note,
    replacesProposalId: input.proposalId,
  });
}

