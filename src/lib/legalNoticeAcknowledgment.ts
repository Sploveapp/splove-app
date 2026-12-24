import {
  LEGAL_NOTICE_ACK_AT_KEY,
  LEGAL_NOTICE_ACK_VERSION_KEY,
} from "../constants/legalDocuments";

/** Supprime d’anciennes clés localStorage globales — sans les attribuer à un compte. */
export function purgeLegacyGlobalLegalNoticeKeys(): void {
  try {
    localStorage.removeItem(LEGAL_NOTICE_ACK_VERSION_KEY);
    localStorage.removeItem(LEGAL_NOTICE_ACK_AT_KEY);
  } catch {
    /* ignore */
  }
}

export {
  buildLegalAcceptancePayload,
  needsLegalNoticeUpdate,
  persistLegalDocumentAcceptance,
  readLegalAcceptanceFromProfile,
  shouldShowLegalNoticeModal,
  type LegalAcceptancePayload,
  type LegalAcceptanceState,
  type PersistLegalAcceptanceResult,
  type ShouldShowLegalNoticeOptions,
} from "./legalDocumentAcceptance";
