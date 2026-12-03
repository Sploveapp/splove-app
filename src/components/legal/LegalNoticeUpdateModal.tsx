import { BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";
import { LEGAL_NOTICE_PRIMARY_ACTION_KIND } from "../../constants/legalDocuments";

type LegalNoticeUpdateModalProps = {
  title: string;
  body: string;
  primaryLabel: string;
  secondaryLabel: string;
  storageErrorMessage?: string | null;
  onAcknowledge: () => void;
  onConsultDocuments: () => void;
};

export function LegalNoticeUpdateModal({
  title,
  body,
  primaryLabel,
  secondaryLabel,
  storageErrorMessage,
  onAcknowledge,
  onConsultDocuments,
}: LegalNoticeUpdateModalProps) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm"
      style={{
        paddingTop: "max(24px, env(safe-area-inset-top))",
        paddingBottom: "max(24px, env(safe-area-inset-bottom))",
        paddingLeft: 24,
        paddingRight: 24,
      }}
      role="presentation"
    >
      <div
        className="w-full max-w-md overflow-y-auto overscroll-contain rounded-3xl border border-app-border bg-app-card shadow-2xl"
        style={{
          maxHeight:
            "min(560px, calc(100dvh - max(24px, env(safe-area-inset-top)) - max(24px, env(safe-area-inset-bottom))))",
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-notice-update-title"
        aria-describedby="legal-notice-update-body"
      >
        <div className="px-5 pb-5 pt-1 sm:px-6 sm:pb-6">
          <h2 id="legal-notice-update-title" className="text-center text-base font-semibold text-app-text">
            {title}
          </h2>
          <p id="legal-notice-update-body" className="mt-3 text-center text-[13px] leading-relaxed text-app-muted">
            {body}
          </p>
          {storageErrorMessage ? (
            <p
              className="mt-3 text-center text-[13px] leading-snug text-[#F87171]"
              role="alert"
              aria-live="polite"
            >
              {storageErrorMessage}
            </p>
          ) : null}
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={onAcknowledge}
              className="w-full rounded-xl py-2.5 text-sm font-semibold"
              style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}
              aria-label={primaryLabel}
              data-legal-notice-action={LEGAL_NOTICE_PRIMARY_ACTION_KIND}
            >
              {primaryLabel}
            </button>
            <button
              type="button"
              onClick={onConsultDocuments}
              className="w-full rounded-xl border border-app-border py-2.5 text-sm font-medium text-app-text"
              aria-label={secondaryLabel}
            >
              {secondaryLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
