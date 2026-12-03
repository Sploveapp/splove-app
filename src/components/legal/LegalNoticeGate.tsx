import { useTranslation } from "../../i18n/useTranslation";
import { useLegalNotice } from "../../contexts/LegalNoticeContext";
import { LegalDocumentsHubOverlay } from "./LegalDocumentsHubOverlay";
import { LegalNoticeUpdateModal } from "./LegalNoticeUpdateModal";

export function LegalNoticeGate() {
  const { t } = useTranslation();
  const { presentation, ackError, acknowledge, consultDocuments, backToModal } = useLegalNotice();

  if (presentation === "hidden") return null;

  if (presentation === "hub") {
    return <LegalDocumentsHubOverlay onBackToModal={backToModal} />;
  }

  return (
    <LegalNoticeUpdateModal
      title={t("legal_notice_update_title")}
      body={t("legal_notice_update_body")}
      primaryLabel={t("legal_notice_acknowledge")}
      secondaryLabel={t("legal_notice_consult_documents")}
      storageErrorMessage={ackError ? t("legal_notice_ack_storage_error") : null}
      onAcknowledge={acknowledge}
      onConsultDocuments={consultDocuments}
    />
  );
}
