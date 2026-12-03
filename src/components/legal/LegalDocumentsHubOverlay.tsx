import { useNavigate } from "react-router-dom";
import { legalDocuments, formatLegalDocumentVersionLine } from "../../constants/legalDocuments";
import { startLegalNoticeDocumentFlow } from "../../lib/legalNoticeFlow";
import { useTranslation } from "../../i18n/useTranslation";

type LegalDocumentsHubOverlayProps = {
  onBackToModal: () => void;
};

export function LegalDocumentsHubOverlay({ onBackToModal }: LegalDocumentsHubOverlayProps) {
  const navigate = useNavigate();
  const { t, language } = useTranslation();

  const termsVersionLine = formatLegalDocumentVersionLine(
    legalDocuments.termsVersion,
    legalDocuments.termsUpdatedAt,
    language,
  );
  const privacyVersionLine = formatLegalDocumentVersionLine(
    legalDocuments.privacyVersion,
    legalDocuments.privacyUpdatedAt,
    language,
  );

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/70 px-3 backdrop-blur-sm sm:items-center sm:px-4"
      role="presentation"
    >
      <div
        className="mb-safe w-full max-w-md rounded-t-3xl border border-app-border bg-app-card shadow-2xl sm:mb-0 sm:rounded-3xl"
        style={{ paddingTop: "max(1.25rem, env(safe-area-inset-top, 0px))" }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-documents-hub-title"
      >
        <div className="max-h-[min(78vh,560px)] overflow-y-auto overscroll-contain px-5 pb-5 pt-1 sm:px-6 sm:pb-6">
          <h2 id="legal-documents-hub-title" className="text-center text-base font-semibold text-app-text">
            {t("legal_notice_hub_title")}
          </h2>
          <p className="mt-2 text-center text-[13px] leading-relaxed text-app-muted">
            {t("legal_notice_hub_body")}
          </p>

          <div className="mt-5 space-y-2">
            <button
              type="button"
              onClick={() => {
                startLegalNoticeDocumentFlow();
                navigate("/cgu");
              }}
              className="w-full rounded-xl border border-app-border bg-app-bg/40 px-4 py-3 text-left"
              aria-label={t("legal_notice_open_terms")}
            >
              <span className="block text-sm font-semibold text-app-text">{t("welcome_legal_link_terms")}</span>
              <span className="mt-1 block text-xs text-app-muted">{termsVersionLine}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                startLegalNoticeDocumentFlow();
                navigate("/privacy");
              }}
              className="w-full rounded-xl border border-app-border bg-app-bg/40 px-4 py-3 text-left"
              aria-label={t("legal_notice_open_privacy")}
            >
              <span className="block text-sm font-semibold text-app-text">
                {t("welcome_legal_link_privacy")}
              </span>
              <span className="mt-1 block text-xs text-app-muted">{privacyVersionLine}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onBackToModal}
            className="mt-5 w-full rounded-xl border border-app-border py-2.5 text-sm font-medium text-app-text"
            aria-label={t("legal_notice_back_to_modal")}
          >
            {t("legal_notice_back_to_modal")}
          </button>
        </div>
      </div>
    </div>
  );
}
