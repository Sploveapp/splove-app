import { LEGAL_NOTICE_DOCUMENT_FLOW_KEY } from "../constants/legalDocuments";

const LEGAL_DOCUMENT_PATHS = new Set(["/cgu", "/privacy"]);

export function isLegalDocumentPath(pathname: string): boolean {
  return LEGAL_DOCUMENT_PATHS.has(pathname);
}

export function startLegalNoticeDocumentFlow(): void {
  try {
    sessionStorage.setItem(LEGAL_NOTICE_DOCUMENT_FLOW_KEY, "1");
  } catch {
    /* sessionStorage indisponible */
  }
}

export function isLegalNoticeDocumentFlowActive(): boolean {
  try {
    return sessionStorage.getItem(LEGAL_NOTICE_DOCUMENT_FLOW_KEY) === "1";
  } catch {
    return false;
  }
}

export function endLegalNoticeDocumentFlow(): void {
  try {
    sessionStorage.removeItem(LEGAL_NOTICE_DOCUMENT_FLOW_KEY);
  } catch {
    /* ignore */
  }
}

export type LegalNoticePresentation = "modal" | "hub" | "hidden";

export function resolveLegalNoticePresentation(input: {
  needsNotice: boolean;
  showHub: boolean;
  pathname: string;
  documentFlowActive: boolean;
}): LegalNoticePresentation {
  if (!input.needsNotice) return "hidden";

  const onDocPage = isLegalDocumentPath(input.pathname);
  if (input.documentFlowActive && onDocPage) return "hidden";
  if (input.showHub) return "hub";
  return "modal";
}
