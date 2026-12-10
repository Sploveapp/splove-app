import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { presentNotification, withPlaySentActorAvatar } from "./sploveNotifications";
import { playSentVisibleCopyLeaksIntention } from "./playSentNotificationOpen";
import type { InAppNotificationRow } from "../services/inAppNotifications.service";

const t = (key: string, vars?: Record<string, string | number>) => {
  const fr: Record<string, string> = {
    "in_app_notif.someone": "Quelqu'un",
    "splovePlay.notif.receivedLine": "{{name}} vous a envoyé une intention 👀",
    "splovePlay.notif.receivedLineLocked": "{{name}} vous a envoyé une intention.",
  };
  let out = fr[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), String(v));
    }
  }
  return out;
};

function playSentRow(playType: string, name = "Linda"): InAppNotificationRow {
  return {
    id: "n1",
    user_id: "u2",
    kind: "play_sent",
    title: "",
    message: "",
    read: false,
    exempt_daily_cap: true,
    created_at: new Date().toISOString(),
    payload: { play_type: playType, actor_name: name, actor_id: "liker-1", route: "/likes-you" },
  };
}

describe("play_sent notification presentation", () => {
  it.each(["warmup", "training", "match", "victory"] as const)(
    "masque le type %s au destinataire dans la liste",
    (playType) => {
      const row = presentNotification(playSentRow(playType), t);
      expect(row.emoji).toBe("👀");
      expect(row.line).toBe("Linda vous a envoyé une intention 👀");
      expect(row.subtitle).toBeNull();
      expect(row.omitLineEmoji).toBe(true);
      expect(row.route).toBe("/likes-you?liker=liker-1");
      expect(row.useLikeSenderPhoto).toBeFalsy();
      expect(playSentVisibleCopyLeaksIntention(`${row.emoji} ${row.line}`)).toBe(false);
    },
  );

  it.each(["warmup", "training", "match", "victory"] as const)(
    "masque le type %s pour un destinataire sans Play ni SPLove+",
    (playType) => {
      const row = presentNotification(playSentRow(playType), t, { maskPlayIntention: true });
      expect(row.line).toBe("Linda vous a envoyé une intention.");
      expect(row.line).not.toContain("👀");
      expect(row.line.toLowerCase()).not.toContain(playType);
      expect(row.subtitle).toBeNull();
      expect(row.omitLineEmoji).toBe(true);
      expect(row.useLikeSenderPhoto).toBe(true);
      expect(row.route).toBe("/likes-you?liker=liker-1");
      expect(playSentVisibleCopyLeaksIntention(row.line)).toBe(false);
    },
  );

  it("réutilise la photo déjà stockée et complète les notifications sans portrait", () => {
    const stored = presentNotification(
      playSentRow("victory", "Linda"),
      t,
      { maskPlayIntention: true },
    );
    expect(stored.actorAvatarUrl).toBeNull();

    const withPhoto = {
      ...playSentRow("match"),
      payload: {
        play_type: "match",
        actor_name: "Linda",
        actor_id: "liker-1",
        actor_avatar: "photos/linda.jpg",
        route: "/likes-you",
      },
    };
    expect(
      presentNotification(withPhoto, t, { maskPlayIntention: true }).actorAvatarUrl,
    ).toBe("photos/linda.jpg");

    const filled = withPlaySentActorAvatar(playSentRow("warmup"), {
      "liker-1": "photos/linda.jpg",
    });
    expect(presentNotification(filled, t, { maskPlayIntention: true }).actorAvatarUrl).toBe(
      "photos/linda.jpg",
    );
    expect(presentNotification(filled, t, { maskPlayIntention: true }).line).toBe(
      "Linda vous a envoyé une intention.",
    );
  });

  it("n'écrit pas le type d'intention dans le push d'un destinataire non abonné", () => {
    const push = readFileSync("supabase/functions/send-push-notification/index.ts", "utf8");
    const locked = push.indexOf("vous a envoyé une intention.`");
    const subscriber = push.indexOf("vous a envoyé une intention 👀");
    expect(locked).toBeGreaterThan(0);
    expect(subscriber).toBeGreaterThan(0);
    expect(push).toContain("maskPlayIntention");
    expect(push).toContain('kind === "play_sent" ? ""');
    expect(push).toContain('admin.rpc("splove_can_read_received_plays"');
    const rightFn = push.slice(
      push.indexOf("async function recipientHasPlayOrSplovePlus"),
      push.indexOf("type PushCopyContext"),
    );
    expect(rightFn).not.toContain("ends_at");
    expect(rightFn).not.toContain("user_entitlements");
    const playCase = push.slice(push.indexOf('case "play_sent"'), push.indexOf('case "activity_proposed"'));
    expect(playCase).not.toContain("playType");
    expect(playCase).not.toContain("warmup");
    expect(playCase).not.toContain("Échauffement");
    expect(playSentVisibleCopyLeaksIntention("Linda vous a envoyé une intention.")).toBe(false);
  });
});
