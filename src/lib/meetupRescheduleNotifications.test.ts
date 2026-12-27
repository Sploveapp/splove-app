import { describe, expect, it } from "vitest";
import type { PushNotificationSchema } from "@capacitor/push-notifications";
import { BELL_SOCIAL_NOTIFICATION_KINDS } from "../constants/bellNotificationKinds";
import fr from "../i18n/fr";
import en from "../i18n/en";
import {
  isBellCenterNotificationRow,
  notificationDisplayTimestamp,
  presentNotification,
  resolveNotificationRoute,
} from "./sploveNotifications";
import { readPushPayload, resolvePushRoute, shouldSuppressForegroundPush } from "./pushNotificationRoutes";

const kinds = ["meetup_reschedule_accepted", "meetup_reschedule_declined"] as const;
const conversationId = "conversation-test";
const route = "/chat/" + conversationId;
const eventAt = "2026-12-27T13:39:40Z";
const translations = [fr, en] as const;

describe("meetup reschedule outcome notifications", () => {
  for (const kind of kinds) {
    it(`includes ${kind} in the bell, preserves the decision date and opens the chat`, () => {
      const row = {
        kind,
        payload: { actor_name: "Linda2", conversation_id: conversationId, event_at: eventAt },
        created_at: "2026-12-27T13:40:00Z",
      } as unknown as Parameters<typeof presentNotification>[0];
      expect(isBellCenterNotificationRow(row)).toBe(true);
      expect(BELL_SOCIAL_NOTIFICATION_KINDS).toContain(kind);
      expect(notificationDisplayTimestamp(row)).toBe(eventAt);
      expect(resolveNotificationRoute(kind, { conversation_id: conversationId })).toBe(route);
      for (const translationsForLocale of translations) {
        const dictionary = translationsForLocale as unknown as Record<string, string>;
        const present = presentNotification(row, (key) => dictionary[key] ?? key);
        expect(present.isSocial).toBe(true);
        expect(present.line).toContain("Linda2");
        expect(present.line).not.toContain("in_app_notif.");
        expect(present.route).toBe(route);
      }
    });
    it(`opens ${kind} push in the correct conversation and suppresses duplicate foreground display`, () => {
      const payload = readPushPayload({
        data: { kind, conversationId },
      } as unknown as PushNotificationSchema);
      expect(payload.kind).toBe(kind);
      expect(resolvePushRoute(payload)).toBe(route);
      expect(shouldSuppressForegroundPush(route, payload)).toBe(true);
      expect(shouldSuppressForegroundPush("/move", payload)).toBe(false);
    });
  }

  it("preserves existing confirmation and counter routes", () => {
    expect(resolveNotificationRoute("meetup_confirmed", {})).toBe("/mes-rencontres?tab=confirmed");
    expect(resolveNotificationRoute("activity_counter", { conversation_id: conversationId })).toBe(route);
  });
});
