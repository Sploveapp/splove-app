import { describe, expect, it } from "vitest";
import {
  BELL_NOTIFICATION_KINDS,
  BELL_SOCIAL_NOTIFICATION_KINDS,
} from "../constants/bellNotificationKinds";

describe("bellNotificationKinds", () => {
  it("définit les kinds cloche sans dépendance circulaire", () => {
    expect(BELL_NOTIFICATION_KINDS).toContain("new_message");
    expect(BELL_SOCIAL_NOTIFICATION_KINDS).not.toContain("new_message");
    expect(BELL_SOCIAL_NOTIFICATION_KINDS.length).toBe(BELL_NOTIFICATION_KINDS.length - 1);
  });
});

describe("headerNotificationBadge", () => {
  it("additionne social cloche et messages sans double comptage new_message", async () => {
    const { mergeHeaderNotificationBadgeCount } = await import("./headerNotificationBadge");
    expect(mergeHeaderNotificationBadgeCount(1, 2)).toBe(3);
    expect(mergeHeaderNotificationBadgeCount(0, 2)).toBe(2);
    expect(mergeHeaderNotificationBadgeCount(3, 0)).toBe(3);
  });

  it("ignore les valeurs invalides", async () => {
    const { mergeHeaderNotificationBadgeCount } = await import("./headerNotificationBadge");
    expect(mergeHeaderNotificationBadgeCount(-1, 2)).toBe(2);
    expect(mergeHeaderNotificationBadgeCount(1, NaN)).toBe(1);
  });
});

describe("formatNavMessagesBadge", () => {
  it("plafonne à 99+", async () => {
    const { formatNavMessagesBadge } = await import("./formatBadge");
    expect(formatNavMessagesBadge(100)).toBe("99+");
    expect(formatNavMessagesBadge(2)).toBe("2");
  });
});

describe("bootstrap module graph", () => {
  it("charge la chaîne notifications sans dépendance circulaire", async () => {
    const kinds = await import("../constants/bellNotificationKinds");
    expect(kinds.BELL_NOTIFICATION_KINDS.length).toBeGreaterThan(0);
    const badge = await import("./headerNotificationBadge");
    expect(badge.countUnreadBellSocialNotifications).toBeTypeOf("function");
    const service = await import("../services/inAppNotifications.service");
    expect(service.BELL_NOTIFICATION_KINDS).toBe(kinds.BELL_NOTIFICATION_KINDS);
    const layout = await import("../components/AppLayout");
    expect(layout.AppLayout).toBeTypeOf("function");
  });
});
