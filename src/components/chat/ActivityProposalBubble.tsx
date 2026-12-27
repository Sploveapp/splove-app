import { BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";
import { sportEmojiHint } from "../../lib/chatActivity";
import type { ActivityProposalRowLike } from "../../lib/messages/messageTypes";
import { offeredActivitySlots } from "../../lib/activityProposalSlots";
import {
  buildProposalRulesContext,
  getActivityProposalStatus,
  getAvailableProposalActions,
  isProposalClosed,
} from "../../lib/messages/activityProposalRules";
import { normalizeActivityProposalStatus, statusBadgeLabel, chatMeetupSlotStatusBadge, chatMeetupSlotBadgeSurfaceClass, formatProposalScheduleLines } from "../../lib/messages/activityProposal";
import {
  activityProposalResponseRemaining,
  isActivityProposalResponseWindowOpen,
  isPreciseActivitySlot,
} from "../../lib/activityProposalResponseWindow";
import { useTranslation } from "../../i18n/useTranslation";

export type ActivityProposalBubbleProps = {
  proposal: ActivityProposalRowLike;
  currentUserId: string | null | undefined;
  conversationReady: boolean;
  pairBlocked: boolean;
  mine: boolean;
  proposalActionLocked: boolean;
  proposalActionInFlightId?: string | null;
  proposalMutationAction?: "accept" | "decline" | "cancel" | null;
  /** Libellé bouton contre-proposition (ex. « Modifier » dans la carte épinglée). */
  counterActionLabel?: string;
  /** Libellé bouton accepter (ex. « ✓ Accepter » dans la carte épinglée). */
  acceptActionLabel?: string;
  /** Présentation carte épinglée (date/heure séparées + badge proéminent). */
  presentation?: "default" | "pinned" | "premium";
  onOpenDetail: () => void;
  onAccept: () => void;
  onDecline: () => void;
  onCounter: () => void;
  onCancel: () => void;
};

function formatWhenLine(p: ActivityProposalRowLike, locale: string, slotPending: string): string {
  if (p.scheduled_at) {
    try {
      const d = new Date(p.scheduled_at);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
      }
    } catch {
      /* ignore */
    }
  }
  return p.time_slot?.trim() || slotPending;
}

function formatResponseRemaining(
  createdAt: string | null | undefined,
  tr: (key: string, vars?: Record<string, string | number>) => string,
): string | null {
  const remaining = activityProposalResponseRemaining(createdAt, Date.now());
  if (remaining == null || remaining === "expired") return null;
  if (remaining.hours <= 0) return tr("activity_remaining_minutes", { m: remaining.minutes });
  if (remaining.minutes === 0) return tr("activity_remaining_hours", { h: remaining.hours });
  return tr("activity_remaining_hours_minutes", { h: remaining.hours, m: remaining.minutes });
}

function statusIcon(tone: "success" | "danger" | "warning" | "muted"): string {
  if (tone === "success") return "✓";
  if (tone === "danger") return "✕";
  if (tone === "warning") return "↻";
  return "⏱";
}

const BUBBLE_SHELL =
  "chat-message-bubble w-full rounded-2xl border border-app-border/70 bg-app-card/90 px-3 py-2 text-sm leading-snug shadow-sm";

export function ActivityProposalBubble({
  proposal: p,
  currentUserId,
  conversationReady,
  pairBlocked,
  proposalActionLocked,
  proposalActionInFlightId = null,
  proposalMutationAction = null,
  counterActionLabel,
  acceptActionLabel,
  presentation = "default",
  onOpenDetail,
  onAccept,
  onDecline,
  onCounter,
  onCancel,
}: ActivityProposalBubbleProps) {
  if (!p?.id) return null;
  const { t, language } = useTranslation();
  const dateLocale = language === "en" ? "en-GB" : "fr-FR";
  const ctx = buildProposalRulesContext({
    proposal: p,
    currentUserId,
    conversationReady,
    pairBlocked,
  });
  const available = getAvailableProposalActions(ctx);
  const anyInteraction = available.accept || available.decline || available.counter || available.cancel;

  const effectiveStatus = getActivityProposalStatus(p, ctx.payload);
  const st = normalizeActivityProposalStatus(effectiveStatus);
  const closed = isProposalClosed(ctx.payload, p);
  const precise = isPreciseActivitySlot(p);
  const windowOpen = isActivityProposalResponseWindowOpen(p.created_at);
  const awaitingReply = st === "pending" && precise && windowOpen;
  const responseLapsed = st === "expired" || (st === "pending" && precise && !windowOpen);
  const vaguePending = st === "pending" && !precise;
  const isExpired = responseLapsed;
  const isTerminal = closed || isExpired;
  const showActions = awaitingReply && anyInteraction;

  const badge = statusBadgeLabel(st, t);
  const sportLine = p.sport?.trim() || t("activity_default_sport");
  const emoji = sportEmojiHint(sportLine);
  const placeLine = p.location?.trim() || "—";
  const whenLine = formatWhenLine(p, dateLocale, t("date_to_confirm"));
  const remainingLine = awaitingReply ? formatResponseRemaining(p.created_at, t) : null;

  const shellDisabled = proposalActionLocked || pairBlocked;
  const btn = (allowed: boolean) => shellDisabled || !allowed;
  const inFlightHere = proposalActionInFlightId === p.id;
  const loadingAccept = inFlightHere && proposalMutationAction === "accept";
  const loadingDecline = inFlightHere && proposalMutationAction === "decline";
  const loadingCancel = inFlightHere && proposalMutationAction === "cancel";

  const isPinned = presentation === "pinned" || presentation === "premium";
  const isPremium = presentation === "premium";
  const hideActions = isPremium;
  const offeredSlots = awaitingReply ? offeredActivitySlots(p) : [];
  const scheduleLines = isPinned ? formatProposalScheduleLines(p, dateLocale, t("date_to_confirm")) : null;
  const pinnedBadgeFinal = isPinned
    ? isExpired
      ? { emoji: "⌛", text: t("chat_slot_status_expired"), tone: "muted" as const }
      : chatMeetupSlotStatusBadge(st, t)
    : null;

  const statusText = isExpired
    ? t("activity_proposal_expired_state")
    : badge?.text ?? remainingLine ?? t("activity_question");

  const statusTone = isExpired ? "muted" : (badge?.tone ?? "muted");

  const statusColorClass =
    statusTone === "success"
      ? "text-emerald-300/95"
      : statusTone === "danger"
        ? "text-rose-300/90"
        : statusTone === "warning"
          ? "text-amber-200/90"
          : "text-app-muted";

  const shellClass = isPremium
    ? "w-full min-w-0 bg-transparent px-0 py-0 shadow-none border-0"
    : BUBBLE_SHELL;

  return (
    <div id={`splove-proposal-${p.id}`} className={`w-full min-w-0${isPinned && !isPremium ? " splove-meetup-card-enter" : ""}`}>
      <div
        role={isPremium ? undefined : "button"}
        tabIndex={isPremium ? undefined : 0}
        onClick={() => {
          if (isPremium || showActions) return;
          onOpenDetail();
        }}
        onKeyDown={(e) => {
          if (isPremium || showActions) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenDetail();
          }
        }}
        className={`${shellClass} ${!isPremium && showActions ? "" : !isPremium ? "cursor-pointer hover:bg-app-border/20" : ""}`}
      >
        <p className="text-[13px] font-medium leading-snug text-app-text">
          <span aria-hidden>{emoji} </span>
          {sportLine}
        </p>
        <p className="mt-0.5 text-[12px] leading-snug text-app-muted">
          <span aria-hidden>📍 </span>
          {placeLine}
        </p>
        {offeredSlots.length > 0 ? (
          isPremium && available.accept ? null : (
            <div className="mt-2 space-y-1">
              <p className="text-[11px] font-semibold text-app-muted">{t("activity_offered_slots")}</p>
              {offeredSlots.map((slot) => (
                <p key={slot} className="text-[12px] text-app-muted">
                  🗓 {new Date(slot).toLocaleString(dateLocale, { dateStyle: "medium", timeStyle: "short" })}
                </p>
              ))}
            </div>
          )
        ) : isPinned && scheduleLines ? (
          <>
            <p className="mt-0.5 text-[12px] leading-snug text-app-muted">
              <span aria-hidden>🗓 </span>
              {scheduleLines.dateLine}
            </p>
            {scheduleLines.timeLine ? (
              <p className="mt-0.5 text-[12px] leading-snug text-app-muted">
                <span aria-hidden>🕙 </span>
                {scheduleLines.timeLine}
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-0.5 text-[12px] leading-snug text-app-muted">
            <span aria-hidden>🕒 </span>
            {whenLine}
          </p>
        )}

        {vaguePending ? null : isPinned && pinnedBadgeFinal ? (
          <>
            <div className="my-2.5 h-px bg-app-border/70" aria-hidden />
            <p
              key={`${p.id}-${st}-${pinnedBadgeFinal.text}`}
              className={`splove-meetup-badge-enter flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-center text-[12px] font-bold leading-snug ${chatMeetupSlotBadgeSurfaceClass(pinnedBadgeFinal.tone)}`}
            >
              <span aria-hidden className="text-[14px]">
                {pinnedBadgeFinal.emoji}
              </span>
              <span>{pinnedBadgeFinal.text}</span>
            </p>
            {awaitingReply && remainingLine ? (
              <p className="mt-1.5 text-center text-[11px] font-medium text-amber-100/90">{remainingLine}</p>
            ) : null}
          </>
        ) : isTerminal ? (
          <p className={`mt-1.5 flex items-center gap-1.5 text-[11px] font-medium leading-snug ${statusColorClass}`}>
            <span aria-hidden className="shrink-0 text-[12px]">
              {statusIcon(statusTone)}
            </span>
            <span>{statusText}</span>
          </p>
        ) : awaitingReply ? (
          <p className={`mt-1.5 flex items-center gap-1.5 text-[11px] font-medium leading-snug ${statusColorClass}`}>
            <span aria-hidden className="shrink-0 text-[12px]">
              ⏳
            </span>
            <span>{remainingLine ?? t("chat_slot_status_pending")}</span>
          </p>
        ) : null}

        {!ctx.dataReliable && showActions ? (
          <p className="mt-1 text-[10px] leading-snug text-app-muted">
            {t("activity_slot_incomplete_actions_disabled")}
          </p>
        ) : null}

        {showActions && !hideActions && (available.accept || available.decline || available.counter) ? (
          <div
            className="mt-2 flex flex-wrap gap-1.5"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {available.accept ? (
              <button
                type="button"
                disabled={btn(available.accept)}
                onClick={offeredSlots.length > 0 ? onOpenDetail : onAccept}
                className="min-w-0 flex-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold shadow-sm transition hover:opacity-95 disabled:opacity-50"
                style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}
              >
                {loadingAccept ? t("account_in_progress") : (acceptActionLabel ?? t("activity_accept"))}
              </button>
            ) : null}
            {available.decline ? (
              <button
                type="button"
                disabled={btn(available.decline)}
                onClick={onDecline}
                className="min-w-0 flex-1 rounded-full border border-app-border/80 bg-app-bg/80 px-2.5 py-1.5 text-[11px] font-semibold text-app-text transition hover:bg-app-border/40 disabled:opacity-50"
              >
                {loadingDecline ? t("account_in_progress") : t("activity_decline")}
              </button>
            ) : null}
            {available.counter ? (
              <button
                type="button"
                disabled={btn(available.counter)}
                onClick={onCounter}
                className="min-w-0 flex-1 rounded-full border border-app-border/80 bg-app-bg/80 px-2.5 py-1.5 text-[11px] font-semibold text-app-text transition hover:bg-app-border/40 disabled:opacity-50"
              >
                {counterActionLabel ?? t("activity_propose_slot")}
              </button>
            ) : null}
          </div>
        ) : null}

        {showActions && !hideActions && available.cancel ? (
          <div
            className="mt-1.5"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={btn(available.cancel)}
              onClick={onCancel}
              className="w-full rounded-full border border-app-border/80 bg-transparent py-1.5 text-[11px] font-medium text-app-muted transition hover:bg-app-border/30 disabled:opacity-50"
            >
              {loadingCancel ? t("account_in_progress") : t("cancel")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
