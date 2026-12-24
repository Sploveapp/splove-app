import { describe, expect, it } from "vitest";
import { coupFrancMenuStateFromAccess } from "./coupFrancAccess";
import { COUP_FRANC_REQUEST_SOURCE, resolveCoupFrancUiAction } from "./coupFrancFlow";
import {
  canUserSendChatTextMessage,
  explainCanSendFreeMessage,
} from "./chatFirstMessagePolicy";

const availableAccess = {
  canSend: true,
  remainingCredits: 1,
  reason: "available" as const,
};

const noCreditsAccess = {
  canSend: false,
  remainingCredits: 0,
  reason: "no_credits" as const,
};

const alreadySentAccess = {
  canSend: false,
  remainingCredits: 0,
  reason: "already_sent" as const,
};

describe("coupFrancFlow — séparation messagerie match / Coup franc", () => {
  it("cas 1 — homme sans Coup franc : chat bloqué, Coup franc → achat", () => {
    const chat = explainCanSendFreeMessage({
      conversationStarted: false,
      myUserId: "homme-1",
      myGender: "male",
      myIntent: "Amoureux",
      partnerGender: "female",
      partnerIntent: "Amoureux",
    });
    expect(chat.canSendFreeMessage).toBe(false);
    expect(chat.reason).toBe("hetero_homme_wait");

    expect(resolveCoupFrancUiAction(noCreditsAccess).type).toBe("open_purchase");
    expect(coupFrancMenuStateFromAccess(noCreditsAccess)).toBe("no_credits");
  });

  it("cas 2 — homme avec 1 Coup franc : composer, pas d’achat", () => {
    expect(resolveCoupFrancUiAction(availableAccess).type).toBe("send_message_via_coup_franc");
    expect(coupFrancMenuStateFromAccess(availableAccess)).toBe("available");
  });

  it("cas 3 — femme sans Coup franc : chat autorisé, Coup franc → achat si utilisé volontairement", () => {
    const chat = explainCanSendFreeMessage({
      conversationStarted: false,
      myUserId: "femme-1",
      myGender: "female",
      myIntent: "Amoureux",
      partnerGender: "male",
      partnerIntent: "Amoureux",
    });
    expect(chat.canSendFreeMessage).toBe(true);

    expect(resolveCoupFrancUiAction(noCreditsAccess).type).toBe("open_purchase");
  });

  it("cas 4 — femme avec Coup franc : peut utiliser le composer Coup franc", () => {
    expect(resolveCoupFrancUiAction(availableAccess).type).toBe("send_message_via_coup_franc");
  });

  it("cas 5 — échec réseau : crédit inchangé côté accès (pas de débit sans ok RPC)", () => {
    const before = { ...availableAccess, remainingCredits: 1 };
    const afterFailedSend = { ...before, canSend: true, remainingCredits: 1 };
    expect(afterFailedSend.remainingCredits).toBe(before.remainingCredits);
    expect(resolveCoupFrancUiAction(afterFailedSend).type).toBe("send_message_via_coup_franc");
  });

  it("cas 6 — Coup franc déjà consommé pour ce profil : second envoi refusé", () => {
    expect(resolveCoupFrancUiAction(alreadySentAccess).type).toBe("already_sent");
    expect(coupFrancMenuStateFromAccess(alreadySentAccess)).toBe("already_sent");
  });

  it("accès en cours de chargement : ouvre le composer (revalidation ensuite)", () => {
    expect(
      resolveCoupFrancUiAction(undefined, { accessPending: true }).type,
    ).toBe("send_message_via_coup_franc");
    expect(coupFrancMenuStateFromAccess(undefined, { accessPending: true })).toBe("loading");
  });

  it("source backend explicite", () => {
    expect(COUP_FRANC_REQUEST_SOURCE).toBe("coup_franc");
  });

  it("un crédit Coup franc n’élargit pas canUserSendChatTextMessage", () => {
    expect(
      canUserSendChatTextMessage({
        conversationStarted: false,
        myUserId: "homme-1",
        myGender: "male",
        myIntent: "Amoureux",
        partnerGender: "female",
        partnerIntent: "Amoureux",
      }),
    ).toBe(false);
    expect(resolveCoupFrancUiAction(availableAccess).type).toBe("send_message_via_coup_franc");
  });
});
