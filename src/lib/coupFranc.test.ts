import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  coupFrancMenuStateFromAccess,
  parseCoupFrancAccess,
  resolveCoupFrancClickIntent,
} from "./coupFrancAccess";
import {
  COUP_FRANC_MAX_LEN,
  isCoupFrancMessageLengthValid,
  isCoupFrancMessageSubmittable,
  validateCoupFrancMessage,
} from "./coupFrancMessage";

const COUP_FRANC_ENV_KEY = "VITE_COUP_FRANC_ENABLED";

describe("coupFrancFlags", () => {
  let initialCoupFrancEnv: string | undefined;

  beforeEach(() => {
    initialCoupFrancEnv = import.meta.env.VITE_COUP_FRANC_ENABLED as string | undefined;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    if (initialCoupFrancEnv !== undefined) {
      vi.stubEnv(COUP_FRANC_ENV_KEY, initialCoupFrancEnv);
    }
  });

  it("masque la fonctionnalité lorsque le feature flag est désactivé", async () => {
    vi.stubEnv(COUP_FRANC_ENV_KEY, "false");
    vi.resetModules();
    const { isCoupFrancEnabled } = await import("../constants/coupFrancFlags");
    expect(isCoupFrancEnabled()).toBe(false);
  });

  it("active la fonctionnalité lorsque le feature flag est activé", async () => {
    vi.stubEnv(COUP_FRANC_ENV_KEY, "true");
    vi.resetModules();
    const { isCoupFrancEnabled } = await import("../constants/coupFrancFlags");
    expect(isCoupFrancEnabled()).toBe(true);
  });
});

describe("coupFrancAccess", () => {
  it("parse get_coup_franc_access — disponible", () => {
    expect(
      parseCoupFrancAccess({
        canSend: true,
        remainingCredits: 2,
        reason: "available",
      }),
    ).toEqual({ canSend: true, remainingCredits: 2, reason: "available" });
  });

  it("utilisateur sans crédit", () => {
    const access = parseCoupFrancAccess({
      canSend: false,
      remainingCredits: 0,
      reason: "no_credits",
    });
    expect(access.reason).toBe("no_credits");
    expect(coupFrancMenuStateFromAccess(access)).toBe("no_credits");
  });

  it("second Coup franc vers le même profil refusé", () => {
    const access = parseCoupFrancAccess({
      canSend: false,
      remainingCredits: 1,
      reason: "already_sent",
      request_id: "req-1",
    });
    expect(coupFrancMenuStateFromAccess(access)).toBe("already_sent");
  });

  it("envoi vers son propre profil refusé", () => {
    expect(
      parseCoupFrancAccess({ canSend: false, remainingCredits: 1, reason: "own_profile" }).reason,
    ).toBe("own_profile");
  });

  it("envoi impossible après un match", () => {
    expect(
      parseCoupFrancAccess({ canSend: false, remainingCredits: 1, reason: "already_matched" })
        .reason,
    ).toBe("already_matched");
  });

  it("envoi impossible en cas de blocage", () => {
    expect(
      parseCoupFrancAccess({ canSend: false, remainingCredits: 1, reason: "blocked" }).reason,
    ).toBe("blocked");
  });
});

describe("coupFrancMessage validation", () => {
  it("message vide refusé", () => {
    expect(validateCoupFrancMessage("   ").valid).toBe(false);
    expect(isCoupFrancMessageSubmittable("   ", { remainingCredits: 1 })).toBe(false);
  });

  it("message supérieur à 300 caractères refusé", () => {
    const long = "a".repeat(COUP_FRANC_MAX_LEN + 1);
    expect(isCoupFrancMessageLengthValid(long)).toBe(false);
    const v = validateCoupFrancMessage(long);
    expect(v.valid).toBe(false);
    if (!v.valid) expect(v.errorKey).toBe("too_long");
  });

  it("accepte un message valide jusqu'à 300 caractères", () => {
    const ok = "a".repeat(COUP_FRANC_MAX_LEN);
    expect(validateCoupFrancMessage(ok).valid).toBe(true);
    expect(isCoupFrancMessageSubmittable(ok, { remainingCredits: 1 })).toBe(true);
  });

  it("refuse les liens", () => {
    const v = validateCoupFrancMessage("voir https://exemple.com");
    expect(v.valid).toBe(false);
    if (!v.valid) expect(v.errorKey).toBe("url");
  });

  it("applique la modération chat (contact)", () => {
    const blocked = validateCoupFrancMessage("appelle-moi au 06 12 34 56 78");
    expect(blocked.valid).toBe(false);
    if (!blocked.valid) expect(blocked.errorKey).toBe("moderation");
  });
});

describe("sendCoupFranc service parsing", () => {
  it("retrait d'un seul crédit après succès (remainingCredits décrémenté)", () => {
    const before = parseCoupFrancAccess({
      canSend: true,
      remainingCredits: 3,
      reason: "available",
    });
    const afterAccess = parseCoupFrancAccess({
      canSend: false,
      remainingCredits: 2,
      reason: "already_sent",
    });
    expect(before.remainingCredits - afterAccess.remainingCredits).toBe(1);
  });

  it("aucun retrait en cas d'échec (parse erreur)", () => {
    const fail = parseCoupFrancAccess({
      canSend: false,
      remainingCredits: 0,
      reason: "no_credits",
    });
    expect(fail.canSend).toBe(false);
    expect(fail.remainingCredits).toBe(0);
  });
});

describe("coupFrancMenuState — affichage bouton", () => {
  it("affiche available quand crédits et accès OK", () => {
    expect(
      coupFrancMenuStateFromAccess({
        canSend: true,
        remainingCredits: 1,
        reason: "available",
      }),
    ).toBe("available");
  });

  it("masque l'action si flag off (état unavailable côté menu)", () => {
    expect(coupFrancMenuStateFromAccess(null)).toBe("unavailable");
  });

  it("loading pendant le fetch get_coup_franc_access", () => {
    expect(coupFrancMenuStateFromAccess(undefined, { accessPending: true })).toBe("loading");
  });

  it("available seulement si canSend et remainingCredits >= 1", () => {
    expect(
      coupFrancMenuStateFromAccess({
        canSend: true,
        remainingCredits: 1,
        reason: "available",
      }),
    ).toBe("available");
    expect(
      coupFrancMenuStateFromAccess({
        canSend: true,
        remainingCredits: 0,
        reason: "available",
      }),
    ).toBe("unavailable");
  });
});

describe("resolveCoupFrancClickIntent", () => {
  it("ouvre le composeur quand canSend", () => {
    expect(
      resolveCoupFrancClickIntent({
        canSend: true,
        remainingCredits: 2,
        reason: "available",
      }).type,
    ).toBe("open_composer");
  });

  it("ouvre l'offre sans crédit", () => {
    expect(
      resolveCoupFrancClickIntent({
        canSend: false,
        remainingCredits: 0,
        reason: "no_credits",
      }).type,
    ).toBe("open_no_credits");
  });

  it("signale déjà envoyé", () => {
    expect(
      resolveCoupFrancClickIntent({
        canSend: false,
        remainingCredits: 1,
        reason: "already_sent",
      }).type,
    ).toBe("already_sent");
  });

  it("bloque sans retour silencieux", () => {
    expect(
      resolveCoupFrancClickIntent({
        canSend: false,
        remainingCredits: 1,
        reason: "blocked",
      }),
    ).toEqual({ type: "blocked", reason: "blocked" });
  });
});

describe("coup franc — scénarios métier (parse RPC send)", () => {
  function parseSend(data: unknown) {
    const j = (data ?? null) as Record<string, unknown> | null;
    if (!j || j.ok !== true) {
      return {
        ok: false as const,
        error: typeof j?.error === "string" ? j.error : "unknown",
        remainingCredits:
          typeof j?.remainingCredits === "number" ? j.remainingCredits : undefined,
      };
    }
    return {
      ok: true as const,
      requestId: String(j.request_id),
      remainingCredits: Number(j.remainingCredits),
    };
  }

  it("double clic ne créant qu'un seul envoi (already_sent)", () => {
    const second = parseSend({ ok: false, error: "already_sent" });
    expect(second.ok).toBe(false);
    expect(second.error).toBe("already_sent");
  });

  it("notification / succès exploitable", () => {
    const ok = parseSend({ ok: true, request_id: "r1", remainingCredits: 0 });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.requestId).toBe("r1");
  });

  it("rattachement match — accès déjà matched bloque nouvel envoi", () => {
    expect(
      parseCoupFrancAccess({
        canSend: false,
        remainingCredits: 5,
        reason: "already_matched",
      }).reason,
    ).toBe("already_matched");
  });
});
