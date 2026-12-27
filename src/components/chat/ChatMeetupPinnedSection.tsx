import { useMemo } from "react";
import type { CSSProperties } from "react";
import { BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";
import {
  SPLOVE_PLAY_META,
  type SplovePlayIntentPresentation,
  type SplovePlayType,
} from "../../lib/splovePlay";
import { sportEmojiHint } from "../../lib/chatActivity";
import type { ActivityProposalRowLike } from "../../lib/messages/messageTypes";
import type { MeetupConfirmationPayload } from "../../lib/meetupConfirmation";
import {
  buildProposalRulesContext,
  getAvailableProposalActions,
} from "../../lib/messages/activityProposalRules";
import { formatProposalScheduleLines } from "../../lib/messages/activityProposal";
import {
  deriveMeetupCardVisualPhase,
  meetupCardSurfaceStyle,
} from "../../lib/chatMeetupStory";
import {
  isOpenPreciseActivityProposal,
  isPreciseActivitySlot,
} from "../../lib/activityProposalResponseWindow";
import { isMeetupPast } from "../../lib/chatOutingFeedback";
import { ProposalCard } from "../ProposalCard";
import { offeredActivitySlots } from "../../lib/activityProposalSlots";
import { ProposalSlotPicker } from "./ProposalSlotPicker";
import { ChatMeetupCountdownBlock } from "./ChatMeetupCountdownBlock";
import { useTranslation } from "../../i18n/useTranslation";

type SlotProposal = ActivityProposalRowLike & { id: string; proposer_id: string };

type Props = {
  pairBlocked: boolean;
  conversationPlay: SplovePlayIntentPresentation | null;
  slotProposal: SlotProposal | null;
  meetupPayload: MeetupConfirmationPayload | null;
  meetupConfirmed: boolean;
  hasAcceptedProposal: boolean;
  nowMs: number;
  currentUserId: string | undefined;
  conversationReady: boolean;
  canProposeSlot: boolean;
  proposalActionLocked: boolean;
  proposalActionInFlightId: string | null;
  proposalMutationAction: "accept" | "decline" | "cancel" | "counter" | null;
  proposalMutationProposalId: string | null;
  onProposeSlot: () => void;
  onViewMeetup: () => void;
  onViewSummary: () => void;
  onOpenProposalDetail: (proposal: SlotProposal) => void;
  onAcceptProposal: (proposalId: string, selectedSlot?: string) => void;
  onDeclineProposal: (proposalId: string) => void;
  onModifyProposal: (proposal: SlotProposal) => void;
  onCancelProposal: (proposalId: string) => void;
};

function playIntentCardTitle(play: SplovePlayType, t: (key: string) => string): string {
  if (play === "victory") return t("chat_intent_victory_card_title");
  return t(SPLOVE_PLAY_META[play].titleKey);
}

export function ChatMeetupPinnedSection({
  pairBlocked,
  conversationPlay,
  slotProposal,
  meetupPayload,
  meetupConfirmed,
  hasAcceptedProposal,
  nowMs,
  currentUserId,
  conversationReady,
  canProposeSlot,
  proposalActionLocked,
  proposalActionInFlightId,
  proposalMutationAction,
  proposalMutationProposalId,
  onProposeSlot,
  onViewMeetup,
  onViewSummary,
  onOpenProposalDetail,
  onAcceptProposal,
  onDeclineProposal,
  onModifyProposal,
  onCancelProposal,
}: Props) {
  const { t, language } = useTranslation();
  const locale = language === "en" ? "en-GB" : "fr-FR";

  const playQuote = useMemo(() => {
    if (!conversationPlay) return null;
    return t(SPLOVE_PLAY_META[conversationPlay.play].lineKey);
  }, [conversationPlay, t]);

  const hasActiveSlot = isOpenPreciseActivityProposal(slotProposal, nowMs);
  const slotStatus = (slotProposal?.status ?? "").trim().toLowerCase();
  const showPreciseCard = Boolean(
    slotProposal && (slotStatus === "accepted" || isPreciseActivitySlot(slotProposal)),
  );
  const meetupPast = isMeetupPast(nowMs, meetupPayload, slotProposal);

  const cardPhase = useMemo(
    () =>
      deriveMeetupCardVisualPhase({
        hasAcceptedProposal,
        hasActiveSlot,
      }),
    [hasAcceptedProposal, hasActiveSlot],
  );

  const cardSurface = useMemo(() => meetupCardSurfaceStyle(cardPhase), [cardPhase]);

  const slotActions = useMemo(() => {
    if (!slotProposal) return null;
    return getAvailableProposalActions(
      buildProposalRulesContext({
        proposal: slotProposal,
        currentUserId,
        conversationReady,
        pairBlocked,
      }),
    );
  }, [slotProposal, currentUserId, conversationReady, pairBlocked]);

  const completedSummary = useMemo(() => {
    if (!slotProposal) return null;
    const sport = slotProposal.sport?.trim() || t("activity_default_sport");
    const emoji = sportEmojiHint(sport);
    let dateLine = "";
    if (meetupPayload?.date) {
      try {
        dateLine = new Date(`${meetupPayload.date}T12:00:00`).toLocaleDateString(locale, {
          weekday: "long",
          day: "numeric",
          month: "long",
        });
      } catch {
        dateLine = meetupPayload.date;
      }
    }
    if (!dateLine) {
      dateLine = formatProposalScheduleLines(slotProposal, locale, t("date_to_confirm")).dateLine;
    }
    return { sport, emoji, dateLine };
  }, [slotProposal, meetupPayload, locale, t]);

  const primaryAction = useMemo(() => {
    if (meetupPast && hasAcceptedProposal) {
      return { label: t("chat_view_summary"), onClick: onViewSummary, variant: "brand" as const };
    }
    if (hasAcceptedProposal) {
      return {
        label: meetupConfirmed ? t("chat_cta_view_details") : t("chat_cta_prepare_meetup"),
        onClick: onViewMeetup,
        variant: "brand" as const,
      };
    }
    if (!slotProposal || !hasActiveSlot) {
      if (!canProposeSlot) return null;
      return { label: t("chat_cta_propose_slot"), onClick: onProposeSlot, variant: "brand" as const };
    }
    if (slotActions?.accept) {
      if (offeredActivitySlots(slotProposal).length) return null;
      return {
        label: t("chat_slot_accept"),
        onClick: () => onAcceptProposal(slotProposal.id),
        variant: "brand" as const,
      };
    }
    if (slotActions?.cancel) {
      return { label: t("cancel"), onClick: () => onCancelProposal(slotProposal.id), variant: "outline" as const };
    }
    return null;
  }, [
    meetupPast,
    hasAcceptedProposal,
    meetupConfirmed,
    slotProposal,
    hasActiveSlot,
    slotActions,
    canProposeSlot,
    t,
    onViewSummary,
    onViewMeetup,
    onProposeSlot,
    onAcceptProposal,
    onModifyProposal,
    onCancelProposal,
  ]);

  if (pairBlocked) return null;

  const cardStyle: CSSProperties = {
    borderColor: cardSurface.borderColor,
    background: cardSurface.background,
  };

  if (meetupPast && hasAcceptedProposal && completedSummary) {
    return (
      <section className="mb-2 shrink-0" aria-label={t("chat_meetup_pinned_aria")}>
        <div
          className="splove-meetup-card-enter rounded-xl border px-3 py-2 shadow-sm ring-1 ring-white/[0.03]"
          style={cardStyle}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">
            {t("chat_activity_completed_title")}
          </p>
          <p className="mt-1 text-[13px] font-semibold leading-snug text-app-text">
            <span aria-hidden>{completedSummary.emoji} </span>
            {completedSummary.sport}
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-app-muted">
            <span aria-hidden>🗓 </span>
            {completedSummary.dateLine}
          </p>
          {primaryAction ? (
            <button
              type="button"
              onClick={primaryAction.onClick}
              className="mt-2 w-full rounded-lg py-1.5 text-[11px] font-bold shadow-sm transition hover:opacity-95"
              style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}
            >
              {primaryAction.label}
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="mb-2 shrink-0" aria-label={t("chat_meetup_pinned_aria")}>
      <div
        className="splove-meetup-card-enter rounded-2xl border px-3 py-2.5 shadow-sm ring-1 ring-white/[0.03]"
        style={cardStyle}
      >
        {conversationPlay && playQuote ? (
          <>
            <div className="pb-2">
              <p
                className="text-[13px] font-semibold leading-snug"
                style={{ color: `rgb(${conversationPlay.accentRgb})` }}
              >
                <span aria-hidden>{conversationPlay.emoji} </span>
                {playIntentCardTitle(conversationPlay.play, t)}
              </p>
              <p className="mt-0.5 text-[11px] italic leading-snug text-app-muted">
                &ldquo;{playQuote}&rdquo;
              </p>
            </div>
            <div className="mb-2 h-px bg-app-border/60" aria-hidden />
          </>
        ) : null}

        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-app-muted">
          <span aria-hidden>📅 </span>
          {t("chat_next_meetup_title")}
        </p>

        {showPreciseCard && slotProposal ? (
          <ProposalCard
            proposal={slotProposal}
            currentUserId={currentUserId}
            conversationReady={conversationReady}
            pairBlocked={pairBlocked}
            mine={slotProposal.proposer_id === currentUserId}
            proposalActionLocked={proposalActionLocked}
            proposalActionInFlightId={proposalActionInFlightId}
            proposalMutationAction={
              proposalMutationProposalId === slotProposal.id &&
              proposalMutationAction !== "counter"
                ? proposalMutationAction
                : null
            }
            presentation="premium"
            onOpenDetail={() => onOpenProposalDetail(slotProposal)}
            onAccept={() => onAcceptProposal(slotProposal.id)}
            onDecline={() => onDeclineProposal(slotProposal.id)}
            onCounter={() => onModifyProposal(slotProposal)}
            onCancel={() => onCancelProposal(slotProposal.id)}
          />
        ) : (
          <p className="text-[11px] leading-snug text-app-muted">{t("chat_slot_compact_body")}</p>
        )}

        {meetupConfirmed && !meetupPast ? (
          <div className="mt-2 border-t border-app-border/50 pt-2">
            <ChatMeetupCountdownBlock
              embedded
              nowMs={nowMs}
              meetup={meetupPayload}
              proposal={slotProposal}
            />
          </div>
        ) : null}

        {primaryAction ? (
          <button
            type="button"
            disabled={proposalActionLocked}
            onClick={primaryAction.onClick}
            className={`mt-2.5 w-full rounded-xl py-2 text-[12px] font-bold shadow-sm transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50${
              primaryAction.variant === "outline"
                ? " border border-app-border/80 bg-app-bg/70 text-app-text"
                : ""
            }`}
            style={
              primaryAction.variant === "brand"
                ? { backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }
                : undefined
            }
          >
            {primaryAction.label}
          </button>
        ) : null}

        {slotActions?.accept && slotProposal && hasActiveSlot && offeredActivitySlots(slotProposal).length > 0 ? (
          <ProposalSlotPicker
            key={slotProposal.id}
            slots={offeredActivitySlots(slotProposal)}
            busy={proposalActionLocked}
            onConfirm={(slot) => onAcceptProposal(slotProposal.id, slot)}
          />
        ) : null}
        {slotActions?.counter && slotProposal && hasActiveSlot ? (
          <button type="button" disabled={proposalActionLocked}
            onClick={() => onModifyProposal(slotProposal)}
            className="mt-2 w-full rounded-xl border border-app-border py-2 text-[12px] font-semibold text-app-text">
            {t("activity_counter_slot")}
          </button>
        ) : null}

        {slotActions?.decline && slotProposal && !hasAcceptedProposal ? (
          <button
            type="button"
            disabled={proposalActionLocked}
            onClick={() => onDeclineProposal(slotProposal.id)}
            className="mt-1 w-full py-0.5 text-center text-[10px] font-medium text-app-muted transition hover:text-app-text disabled:opacity-50"
          >
            {t("activity_decline")}
          </button>
        ) : null}
      </div>
    </section>
  );
}
