import { useMemo } from "react";
import type { MeetupConfirmationPayload } from "../../lib/meetupConfirmation";
import type { ActivityProposalRowLike } from "../../lib/messages/messageTypes";
import {
  deriveMeetupCountdownPhase,
  formatMeetupCountdownParts,
  resolveMeetupTargetMs,
} from "../../lib/chatMeetupStory";
import { useTranslation } from "../../i18n/useTranslation";

type Props = {
  nowMs: number;
  meetup: MeetupConfirmationPayload | null;
  proposal: ActivityProposalRowLike | null;
  /** Intégré dans la carte premium (sans marge/bordure externe). */
  embedded?: boolean;
};

export function ChatMeetupCountdownBlock({
  nowMs,
  meetup,
  proposal,
  embedded = false,
}: Props) {
  const { t, language } = useTranslation();
  const locale = language === "en" ? "en-GB" : "fr-FR";

  const targetMs = useMemo(() => resolveMeetupTargetMs(meetup, proposal), [meetup, proposal]);
  const phase = useMemo(() => deriveMeetupCountdownPhase(nowMs, targetMs), [nowMs, targetMs]);

  if (phase === "none" || targetMs == null || phase === "past") return null;

  const shell = embedded
    ? ""
    : "splove-meetup-card-enter mt-2 rounded-xl border border-emerald-500/25 bg-emerald-950/25 px-3 py-2.5";

  if (phase === "today") {
    const timeLabel = new Date(targetMs).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
    return (
      <div className={`${shell}${embedded ? " text-center" : ""}`} role="status">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-200/80">
          {t("chat_meetup_countdown_today")}
        </p>
        <p className="mt-0.5 text-[13px] font-bold text-emerald-50">
          {t("chat_meetup_today_at", { time: timeLabel })}
        </p>
      </div>
    );
  }

  const { days, hours, minutes } = formatMeetupCountdownParts(nowMs, targetMs);

  return (
    <div className={shell || undefined} role="status">
      <p className="text-center text-[10px] font-semibold uppercase tracking-wide text-emerald-200/80">
        <span aria-hidden>📅 </span>
        {t("chat_meetup_countdown_title")}
      </p>
      <div className="mt-1 flex items-baseline justify-center gap-2.5 text-emerald-50">
        {days > 0 ? (
          <span className="text-center">
            <span className="block text-[16px] font-bold leading-none">{days}</span>
            <span className="text-[9px] font-medium text-emerald-200/75">
              {days > 1 ? t("chat_meetup_countdown_days") : t("chat_meetup_countdown_day")}
            </span>
          </span>
        ) : null}
        <span className="text-center">
          <span className="block text-[16px] font-bold leading-none">{hours}</span>
          <span className="text-[9px] font-medium text-emerald-200/75">
            {t("chat_meetup_countdown_hours_short")}
          </span>
        </span>
        <span className="text-center">
          <span className="block text-[16px] font-bold leading-none">{minutes}</span>
          <span className="text-[9px] font-medium text-emerald-200/75">
            {t("chat_meetup_countdown_minutes_short")}
          </span>
        </span>
      </div>
    </div>
  );
}
