import type { MeetupConfirmationPayload } from "./meetupConfirmation";
import { tryParseDateTimeFromProposalTimeSlot } from "./meetupConfirmation";
import type { ActivityProposalRowLike } from "./messages/messageTypes";
import { normalizeActivityProposalStatus } from "./messages/activityProposal";

export type MeetupCountdownPhase = "none" | "countdown" | "today" | "past";

/** Instant cible du rendez-vous (meetup confirmé > scheduled_at > time_slot). */
export function resolveMeetupTargetMs(
  meetup: MeetupConfirmationPayload | null | undefined,
  proposal: ActivityProposalRowLike | null | undefined,
): number | null {
  if (meetup?.date && meetup?.time) {
    const d = new Date(`${meetup.date}T${meetup.time}`);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }
  if (proposal?.scheduled_at) {
    const d = new Date(proposal.scheduled_at);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }
  if (proposal?.time_slot) {
    const d = tryParseDateTimeFromProposalTimeSlot(proposal.time_slot);
    if (d && !Number.isNaN(d.getTime())) return d.getTime();
  }
  return null;
}

export function deriveMeetupCountdownPhase(nowMs: number, targetMs: number | null): MeetupCountdownPhase {
  if (targetMs == null) return "none";
  if (nowMs >= targetMs) return "past";
  const nowDay = new Date(nowMs).toDateString();
  const targetDay = new Date(targetMs).toDateString();
  if (nowDay === targetDay) return "today";
  return "countdown";
}

export function formatMeetupCountdownParts(
  nowMs: number,
  targetMs: number,
): { days: number; hours: number; minutes: number } {
  const delta = Math.max(0, targetMs - nowMs);
  const totalMinutes = Math.floor(delta / 60_000);
  return {
    days: Math.floor(totalMinutes / (60 * 24)),
    hours: Math.floor((totalMinutes % (60 * 24)) / 60),
    minutes: totalMinutes % 60,
  };
}

export function proposalHasActivity(slot: ActivityProposalRowLike | null | undefined): boolean {
  if (!slot?.id) return false;
  const st = normalizeActivityProposalStatus(slot.status);
  return st !== "declined" && st !== "expired" && st !== "cancelled";
}

/** Phase visuelle de la carte épinglée (violet → orange → vert). */
export type MeetupCardVisualPhase = "intention" | "proposed" | "accepted";

export function deriveMeetupCardVisualPhase(input: {
  hasAcceptedProposal: boolean;
  hasActiveSlot: boolean;
}): MeetupCardVisualPhase {
  if (input.hasAcceptedProposal) return "accepted";
  if (input.hasActiveSlot) return "proposed";
  return "intention";
}

export function meetupCardSurfaceStyle(phase: MeetupCardVisualPhase): {
  borderColor: string;
  background: string;
} {
  if (phase === "accepted") {
    return {
      borderColor: "rgba(52, 211, 153, 0.28)",
      background: "linear-gradient(180deg, rgba(16, 185, 129, 0.12) 0%, rgba(15, 15, 20, 0.94) 100%)",
    };
  }
  if (phase === "proposed") {
    return {
      borderColor: "rgba(255, 149, 0, 0.28)",
      background: "linear-gradient(180deg, rgba(255, 149, 0, 0.11) 0%, rgba(15, 15, 20, 0.94) 100%)",
    };
  }
  return {
    borderColor: "rgba(175, 82, 222, 0.28)",
    background: "linear-gradient(180deg, rgba(175, 82, 222, 0.11) 0%, rgba(15, 15, 20, 0.94) 100%)",
  };
}
