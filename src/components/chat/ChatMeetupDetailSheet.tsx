import { MeetingConfirmedCard } from "../MeetingConfirmedCard";
import { BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";
import type { MeetupConfirmationPayload } from "../../lib/meetupConfirmation";
import { googleMapsSearchUrl } from "../../lib/meetupConfirmation";
import {
  formatProposalScheduleLines,
  normalizeActivityProposalStatus,
} from "../../lib/messages/activityProposal";
import { sportEmojiHint } from "../../lib/chatActivity";
import type { ActivityProposalRowLike } from "../../lib/messages/messageTypes";
import { useTranslation } from "../../i18n/useTranslation";

type ProposalLike = ActivityProposalRowLike & { id: string };

type Props = {
  open: boolean;
  onClose: () => void;
  proposal: ProposalLike | null;
  meetupPayload: MeetupConfirmationPayload | null;
  meetupConfirmed: boolean;
  onModify: () => void;
  onCancel: () => void;
  actionBusy?: boolean;
};

export function ChatMeetupDetailSheet({
  open,
  onClose,
  proposal,
  meetupPayload,
  meetupConfirmed,
  onModify,
  onCancel,
  actionBusy = false,
}: Props) {
  const { t, language } = useTranslation();
  const locale = language === "en" ? "en-GB" : "fr-FR";

  if (!open || !proposal?.id) return null;

  const location =
    meetupPayload?.location?.trim() ||
    proposal.location?.trim() ||
    "";
  const mapsHref = location ? googleMapsSearchUrl(location) : null;
  const meetupStart = Date.parse(proposal.selected_slot ?? proposal.scheduled_at ?? "");
  const canModify = meetupStart > Date.now()
    && meetupPayload?.engagement?.phase !== "cancelled_cleanly"
    && meetupPayload?.engagement?.phase !== "completed";

  return (
    <div
      className="fixed inset-0 z-[102] flex items-end justify-center bg-slate-900/45 px-3 pb-0 pt-10 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-meetup-sheet-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="splove-meetup-card-enter mb-safe max-h-[min(90vh,620px)] w-full max-w-md overflow-y-auto rounded-t-3xl bg-app-card shadow-2xl ring-1 ring-app-border/80 sm:rounded-3xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="border-b border-app-border/80 px-4 py-3">
          <h2 id="chat-meetup-sheet-title" className="text-base font-bold text-app-text">
            {t("chat_meetup_sheet_title")}
          </h2>
        </div>

        <div className="px-4 py-4">
          {meetupConfirmed && meetupPayload ? (
            <MeetingConfirmedCard
              payload={meetupPayload}
              proposalId={proposal.id}
              headlineTone="neutral"
              subtle
            />
          ) : (
            <AcceptedProposalSummary proposal={proposal} locale={locale} />
          )}

          {mapsHref ? (
            <a
              href={mapsHref}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-app-border/80 bg-app-bg py-3 text-[13px] font-semibold text-app-text transition hover:bg-app-border/40"
            >
              <span aria-hidden>📍</span>
              {t("chat_meetup_open_gps")}
            </a>
          ) : null}

          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              disabled={actionBusy || !canModify}
              onClick={onModify}
              className="w-full rounded-xl py-2.5 text-[13px] font-bold shadow-sm transition hover:opacity-95 disabled:opacity-50"
              style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}
            >
              {t("meetup_reschedule_title")}
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={onCancel}
              className="w-full rounded-xl border border-app-border bg-app-bg py-2.5 text-[13px] font-semibold text-app-text transition hover:bg-app-border disabled:opacity-50"
            >
              {t("chat_meetup_cancel")}
            </button>
          </div>
        </div>

        <div className="border-t border-app-border/80 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl border border-app-border bg-app-bg py-2.5 text-[13px] font-semibold text-app-text transition hover:bg-app-border"
          >
            {t("close")}
          </button>
        </div>
      </div>
    </div>
  );
}

function AcceptedProposalSummary({
  proposal,
  locale,
}: {
  proposal: ProposalLike;
  locale: string;
}) {
  const { t } = useTranslation();
  const sportLine = proposal.sport?.trim() || t("activity_default_sport");
  const emoji = sportEmojiHint(sportLine);
  const placeLine = proposal.location?.trim() || "—";
  const { dateLine, timeLine } = formatProposalScheduleLines(proposal, locale, t("date_to_confirm"));
  const st = normalizeActivityProposalStatus(proposal.status);

  return (
    <div className="rounded-2xl border border-emerald-500/25 bg-emerald-950/20 px-4 py-3 ring-1 ring-emerald-400/10">
      <dl className="space-y-2 text-left">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">{t("activity")}</dt>
          <dd className="mt-0.5 text-[15px] font-semibold text-app-text">
            <span aria-hidden>{emoji} </span>
            {sportLine}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">{t("when")}</dt>
          <dd className="mt-0.5 text-sm text-app-text">
            <span aria-hidden>🗓 </span>
            {dateLine}
            {timeLine ? (
              <>
                <br />
                <span aria-hidden>🕙 </span>
                {timeLine}
              </>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">{t("place")}</dt>
          <dd className="mt-0.5 text-sm text-app-text">
            <span aria-hidden>📍 </span>
            {placeLine}
          </dd>
        </div>
      </dl>
      {st === "accepted" ? (
        <p className="splove-meetup-badge-enter mt-3 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-center text-[12px] font-semibold text-emerald-100">
          ✅ {t("chat_slot_status_accepted")}
        </p>
      ) : null}
    </div>
  );
}
