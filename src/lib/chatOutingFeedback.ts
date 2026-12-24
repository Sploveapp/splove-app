import type { MeetupConfirmationPayload } from "./meetupConfirmation";
import type { ActivityProposalRowLike } from "./messages/messageTypes";
import { normalizeActivityProposalStatus } from "./messages/activityProposal";
import { deriveMeetupCountdownPhase, resolveMeetupTargetMs } from "./chatMeetupStory";

const AUTO_SHOWN_PREFIX = "splove.chat.outing_feedback.auto.";

export type ActivityFeedbackSentiment = "positive" | "neutral" | "negative";

export function outingFeedbackAutoShownKey(conversationId: string, proposalId: string): string {
  return `${AUTO_SHOWN_PREFIX}${conversationId}.${proposalId}`;
}

export function wasOutingFeedbackAutoShown(conversationId: string, proposalId: string): boolean {
  try {
    return localStorage.getItem(outingFeedbackAutoShownKey(conversationId, proposalId)) === "1";
  } catch {
    return false;
  }
}

export function markOutingFeedbackAutoShown(conversationId: string, proposalId: string): void {
  try {
    localStorage.setItem(outingFeedbackAutoShownKey(conversationId, proposalId), "1");
  } catch {
    /* ignore quota / private mode */
  }
}

/** Créneau accepté + heure de rendez-vous passée + pas encore de retour utilisateur. */
export function findOutingFeedbackEligibleProposal(
  proposals: ActivityProposalRowLike[],
  outcomes: Record<string, unknown>,
  nowMs: number,
  meetupPayload: MeetupConfirmationPayload | null | undefined,
  acceptedProposal: ActivityProposalRowLike | null | undefined,
): ActivityProposalRowLike | null {
  const candidates = acceptedProposal?.id
    ? [acceptedProposal]
    : [...proposals].sort(
        (a, b) =>
          new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime(),
      );

  for (const p of candidates) {
    if (!p?.id) continue;
    if (outcomes[p.id]) continue;
    if (normalizeActivityProposalStatus(p.status) !== "accepted") continue;
    const targetMs = resolveMeetupTargetMs(meetupPayload, p);
    if (targetMs == null) continue;
    if (deriveMeetupCountdownPhase(nowMs, targetMs) !== "past") continue;
    return p;
  }
  return null;
}

export function isMeetupPast(
  nowMs: number,
  meetupPayload: MeetupConfirmationPayload | null | undefined,
  proposal: ActivityProposalRowLike | null | undefined,
): boolean {
  const targetMs = resolveMeetupTargetMs(meetupPayload, proposal);
  if (targetMs == null) return false;
  return deriveMeetupCountdownPhase(nowMs, targetMs) === "past";
}
