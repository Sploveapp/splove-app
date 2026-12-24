import { describe, expect, it } from "vitest";
import { LEGAL_DOCUMENTS_ENGLISH_AVAILABLE } from "../constants/legalDocuments";
import { resolveLegalDocumentContentLanguage } from "./legalDocumentLanguage";

describe("legalDocumentLanguage", () => {
  it("affiche le contenu FR intégral lorsque l’anglais juridique n’est pas disponible", () => {
    expect(LEGAL_DOCUMENTS_ENGLISH_AVAILABLE).toBe(false);
    expect(resolveLegalDocumentContentLanguage("en")).toBe("fr");
    expect(resolveLegalDocumentContentLanguage("fr")).toBe("fr");
  });
});
