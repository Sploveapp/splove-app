import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  legalDocuments,
} from "../constants/legalDocuments";
import {
  buildLegalAcceptancePayload,
  needsLegalNoticeUpdate,
  persistLegalDocumentAcceptance,
  readLegalAcceptanceFromProfile,
  shouldShowLegalNoticeModal,
} from "./legalDocumentAcceptance";
import { purgeLegacyGlobalLegalNoticeKeys } from "./legalNoticeAcknowledgment";

describe("legalDocumentAcceptance", () => {
  const userId = "user-a-111";
  const testOptions = {};

  describe("shouldShowLegalNoticeModal — scénarios produit", () => {
    it("1. Nouveau compte ayant accepté les versions actuelles → aucun popup", () => {
      const acceptance = {
        acceptedTermsVersion: CURRENT_TERMS_VERSION,
        acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
      };
      expect(shouldShowLegalNoticeModal(acceptance, { ...testOptions, userId })).toBe(false);
    });

    it("2. Ancien compte sans version enregistrée → popup affiché", () => {
      expect(
        shouldShowLegalNoticeModal(
          { acceptedTermsVersion: null, acceptedPrivacyVersion: null },
          { ...testOptions, userId },
        ),
      ).toBe(true);
    });

    it("3. Ancien compte avec ancienne version → popup affiché", () => {
      expect(
        shouldShowLegalNoticeModal(
          { acceptedTermsVersion: "1.0", acceptedPrivacyVersion: "1.0" },
          {
            ...testOptions,
            userId,
            currentTermsVersion: "1.1",
            currentPrivacyVersion: "1.1",
          },
        ),
      ).toBe(true);
    });

    it("5. Reconnexion suivante (versions à jour) → aucun popup", () => {
      expect(
        shouldShowLegalNoticeModal(
          { acceptedTermsVersion: "1.1", acceptedPrivacyVersion: "1.1" },
          {
            ...testOptions,
            userId,
            currentTermsVersion: "1.1",
            currentPrivacyVersion: "1.1",
          },
        ),
      ).toBe(false);
    });

    it("6. Compte déjà à jour → aucun popup", () => {
      expect(
        shouldShowLegalNoticeModal(
          { acceptedTermsVersion: CURRENT_TERMS_VERSION, acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION },
          { ...testOptions, userId },
        ),
      ).toBe(false);
    });

    it("7. Nouvelle future version simulée → popup réapparaît une seule fois", () => {
      const upToDate = {
        acceptedTermsVersion: CURRENT_TERMS_VERSION,
        acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
      };
      expect(shouldShowLegalNoticeModal(upToDate, { ...testOptions, userId })).toBe(false);

      expect(
        shouldShowLegalNoticeModal(upToDate, {
          ...testOptions,
          userId,
          currentTermsVersion: "2.0",
          currentPrivacyVersion: CURRENT_PRIVACY_VERSION,
        }),
      ).toBe(true);

      expect(
        shouldShowLegalNoticeModal(
          { acceptedTermsVersion: "2.0", acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION },
          {
            ...testOptions,
            userId,
            currentTermsVersion: "2.0",
            currentPrivacyVersion: CURRENT_PRIVACY_VERSION,
          },
        ),
      ).toBe(false);
    });
  });

  it("affiche si seule la version CGU diffère", () => {
    expect(
      needsLegalNoticeUpdate({
        acceptedTermsVersion: "0.9",
        acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
      }),
    ).toBe(true);
  });

  it("affiche si seule la version Privacy diffère", () => {
    expect(
      needsLegalNoticeUpdate({
        acceptedTermsVersion: CURRENT_TERMS_VERSION,
        acceptedPrivacyVersion: "0.9",
      }),
    ).toBe(true);
  });

  it("n’affiche rien sans userId", () => {
    expect(shouldShowLegalNoticeModal(null, { ...testOptions, userId: null })).toBe(false);
  });

  it("buildLegalAcceptancePayload inclut versions et dates", () => {
    const payload = buildLegalAcceptancePayload("2026-08-17T00:00:00.000Z");
    expect(payload).toEqual({
      accepted_terms_at: "2026-08-17T00:00:00.000Z",
      accepted_privacy_at: "2026-08-17T00:00:00.000Z",
      accepted_terms_version: CURRENT_TERMS_VERSION,
      accepted_privacy_version: CURRENT_PRIVACY_VERSION,
    });
  });

  it("readLegalAcceptanceFromProfile lit les champs profil", () => {
    expect(
      readLegalAcceptanceFromProfile({
        accepted_terms_version: "1.0",
        accepted_privacy_version: "1.0",
      }),
    ).toEqual({
      acceptedTermsVersion: "1.0",
      acceptedPrivacyVersion: "1.0",
    });
  });

  it("4. persistLegalDocumentAcceptance enregistre les versions courantes", async () => {
    const updateEq = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: userId,
            accepted_terms_version: CURRENT_TERMS_VERSION,
            accepted_privacy_version: CURRENT_PRIVACY_VERSION,
            accepted_terms_at: "2026-08-17T00:00:00.000Z",
            accepted_privacy_at: "2026-08-17T00:00:00.000Z",
          },
          error: null,
        }),
      }),
    });
    const update = vi.fn().mockReturnValue({ eq: updateEq });
    const client = { from: vi.fn().mockReturnValue({ update }) } as unknown as Parameters<
      typeof persistLegalDocumentAcceptance
    >[0];

    const result = await persistLegalDocumentAcceptance(client, userId, "2026-08-17T00:00:00.000Z");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        accepted_terms_version: CURRENT_TERMS_VERSION,
        accepted_privacy_version: CURRENT_PRIVACY_VERSION,
        accepted_terms_at: "2026-08-17T00:00:00.000Z",
        accepted_privacy_at: "2026-08-17T00:00:00.000Z",
      }),
    );
    expect(result.row.accepted_terms_version).toBe(CURRENT_TERMS_VERSION);
    expect(result.row.accepted_privacy_version).toBe(CURRENT_PRIVACY_VERSION);
  });

  it("persistLegalDocumentAcceptance échoue sans userId", async () => {
    const client = { from: vi.fn() } as unknown as Parameters<typeof persistLegalDocumentAcceptance>[0];
    const result = await persistLegalDocumentAcceptance(client, null);
    expect(result).toEqual({ ok: false, error: "missing_user_id" });
  });

  it("permet le forçage explicite pour les tests", () => {
    expect(
      shouldShowLegalNoticeModal(
        { acceptedTermsVersion: CURRENT_TERMS_VERSION, acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION },
        { userId, forceShow: true },
      ),
    ).toBe(true);
  });

  it("ignore VITE_LEGAL_NOTICE_FORCE_SHOW hors développement", () => {
    expect(
      shouldShowLegalNoticeModal(
        { acceptedTermsVersion: legalDocuments.termsVersion, acceptedPrivacyVersion: legalDocuments.privacyVersion },
        { userId, forceShow: false },
      ),
    ).toBe(false);
  });
});

describe("purgeLegacyGlobalLegalNoticeKeys", () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        get length() {
          return store.size;
        },
        clear() {
          store.clear();
        },
        getItem(key: string) {
          return store.has(key) ? store.get(key)! : null;
        },
        key(index: number) {
          return [...store.keys()][index] ?? null;
        },
        removeItem(key: string) {
          store.delete(key);
        },
        setItem(key: string, value: string) {
          store.set(key, value);
        },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it("supprime les clés localStorage legacy", () => {
    localStorage.setItem("splove_legal_notice_acknowledged_version", "1.0");
    localStorage.setItem("splove_legal_notice_acknowledged_at", new Date().toISOString());
    purgeLegacyGlobalLegalNoticeKeys();
    expect(localStorage.getItem("splove_legal_notice_acknowledged_version")).toBeNull();
    expect(localStorage.getItem("splove_legal_notice_acknowledged_at")).toBeNull();
  });
});
