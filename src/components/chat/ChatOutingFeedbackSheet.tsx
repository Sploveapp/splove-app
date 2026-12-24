import type { ActivityFeedbackSentiment } from "../../lib/chatOutingFeedback";
import { useTranslation } from "../../i18n/useTranslation";

type Props = {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (sentiment: ActivityFeedbackSentiment) => void;
};

const OPTIONS: { sentiment: ActivityFeedbackSentiment; labelKey: string }[] = [
  { sentiment: "positive", labelKey: "chat_feedback_positive" },
  { sentiment: "neutral", labelKey: "chat_feedback_neutral" },
  { sentiment: "negative", labelKey: "chat_feedback_negative" },
];

/** Bottom sheet — retour post-sortie (une seule fois auto, puis jamais si répondu). */
export function ChatOutingFeedbackSheet({ open, busy = false, onClose, onSubmit }: Props) {
  const { t } = useTranslation();
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[103] flex items-end justify-center bg-slate-900/45 px-3 pb-0 pt-10 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-outing-feedback-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="splove-meetup-card-enter mb-safe w-full max-w-md rounded-t-3xl bg-app-card shadow-2xl ring-1 ring-app-border/80"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="border-b border-app-border/80 px-4 py-3">
          <h2 id="chat-outing-feedback-title" className="text-base font-bold text-app-text">
            {t("chat_outing_feedback_sheet_title")}
          </h2>
          <p className="mt-1 text-[12px] leading-snug text-app-muted">{t("chat_feedback_outing_hint")}</p>
        </div>
        <div className="space-y-2 px-4 py-4">
          {OPTIONS.map(({ sentiment, labelKey }) => (
            <button
              key={sentiment}
              type="button"
              disabled={busy}
              onClick={() => onSubmit(sentiment)}
              className="w-full rounded-xl border border-app-border/90 bg-app-bg py-3 text-[14px] font-semibold text-app-text transition hover:bg-app-border/40 disabled:opacity-50"
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
        <div className="border-t border-app-border/80 px-4 py-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="w-full rounded-xl border border-app-border bg-app-bg py-2.5 text-[13px] font-semibold text-app-muted transition hover:bg-app-border disabled:opacity-50"
          >
            {t("chat_outing_feedback_later")}
          </button>
        </div>
      </div>
    </div>
  );
}
