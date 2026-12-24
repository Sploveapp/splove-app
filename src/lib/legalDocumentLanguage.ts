import { LEGAL_DOCUMENTS_ENGLISH_AVAILABLE } from "../constants/legalDocuments";
import type { Language } from "../i18n";

/** Langue du corps des documents juridiques (peut différer de l’UI). */
export function resolveLegalDocumentContentLanguage(appLanguage: Language): Language {
  if (appLanguage === "en" && !LEGAL_DOCUMENTS_ENGLISH_AVAILABLE) {
    return "fr";
  }
  return appLanguage;
}
