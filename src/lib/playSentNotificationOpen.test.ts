import { describe, expect, it } from "vitest";
import {
  likesYouPlayRevealRoute,
  likesYouPlaySentPushRoute,
  parsePlayUnlockSearch,
  playSentVisibleCopyLeaksIntention,
  playUnlockPaywallRoute,
  resolvePlaySentOpenPath,
} from "./playSentNotificationOpen";

describe("playSentNotificationOpen", () => {
  it("révèle l'intention sur likes-you si le destinataire a Play", () => {
    expect(
      resolvePlaySentOpenPath({
        canReadReceivedPlays: true,
        actorId: "liker-1",
        actorName: "Linda",
      }),
    ).toBe("/likes-you?liker=liker-1");
  });

  it("ouvre le paywall Play sans exposer le type si le destinataire n'a pas Play", () => {
    const route = resolvePlaySentOpenPath({
      canReadReceivedPlays: false,
      actorId: "liker-1",
      actorName: "Linda",
    });
    expect(route).toBe(playUnlockPaywallRoute("liker-1", "Linda"));
    expect(route.startsWith("/splove-plus?")).toBe(true);
    expect(route).toContain("unlockPlayIntent=1");
    expect(route).toContain("highlight=play");
    expect(route).not.toContain("play_type");
    expect(route).not.toContain("warmup");
    expect(route).not.toContain("training");
    expect(parsePlayUnlockSearch(route.slice(route.indexOf("?"))).fromName).toBe("Linda");
  });

  it("ajoute fromPlaySent au deep link push", () => {
    expect(likesYouPlaySentPushRoute("abc")).toBe("/likes-you?liker=abc&fromPlaySent=1");
    expect(likesYouPlayRevealRoute("abc")).toBe("/likes-you?liker=abc");
  });

  it("détecte les fuites de type / couleur dans le texte affiché", () => {
    expect(playSentVisibleCopyLeaksIntention("Linda vous a envoyé une intention 👀")).toBe(false);
    expect(playSentVisibleCopyLeaksIntention("Linda vous a envoyé une intention.")).toBe(false);
    expect(playSentVisibleCopyLeaksIntention("Linda vous a envoyé un 💚 Entraînement.")).toBe(true);
    expect(playSentVisibleCopyLeaksIntention("Linda t'a envoyé un Play : Victoire ❤️")).toBe(true);
  });
});
