/** Versions et dates des documents juridiques affichés in-app (CGU, Politique de confidentialité). */
export const legalDocuments = {
  termsVersion: "1.0",
  termsUpdatedAt: "07/05/2026",
  privacyVersion: "1.0",
  privacyUpdatedAt: "07/05/2026",
  /** Version combinée présentée via la modale de mise à jour juridique. */
  currentLegalNoticeVersion: "1.0",
} as const;

/** Source de vérité — versions juridiques actuellement en vigueur. */
export const CURRENT_TERMS_VERSION = legalDocuments.termsVersion;
export const CURRENT_PRIVACY_VERSION = legalDocuments.privacyVersion;

/** Versions CGU + Politique utilisées pour la modale « Mise à jour de nos conditions ». */
export const CURRENT_LEGAL_VERSION = {
  terms: CURRENT_TERMS_VERSION,
  privacy: CURRENT_PRIVACY_VERSION,
} as const;

export const LEGAL_NOTICE_ACK_VERSION_KEY = "splove_legal_notice_acknowledged_version";
export const LEGAL_NOTICE_ACK_AT_KEY = "splove_legal_notice_acknowledged_at";
export const LEGAL_NOTICE_DOCUMENT_FLOW_KEY = "splove_legal_notice_document_flow_active";

/** Dev / QA : forcer l’affichage de la modale (DEV uniquement). */
export const legalNoticeDevForceShow =
  import.meta.env.DEV && import.meta.env.VITE_LEGAL_NOTICE_FORCE_SHOW === "true";

/** Brouillons anglais présents mais non publiés — afficher le contenu FR intégral si false. */
export const LEGAL_DOCUMENTS_ENGLISH_AVAILABLE = false;

/** Type d’action principale — « accept » réservé à une acceptation explicite future. */
export type LegalNoticePrimaryActionKind = "acknowledge" | "accept";

export const LEGAL_NOTICE_PRIMARY_ACTION_KIND: LegalNoticePrimaryActionKind = "acknowledge";

export function formatLegalDocumentVersionLine(
  version: string,
  updatedAt: string,
  language: "fr" | "en",
): string {
  if (language === "fr") {
    return `Version ${version} — Dernière mise à jour : ${updatedAt}`;
  }
  return `Version ${version} — Last updated: ${updatedAt}`;
}
