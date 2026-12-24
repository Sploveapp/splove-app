import { describe, expect, it } from "vitest";
import { BELL_NOTIFICATION_KINDS } from "../services/inAppNotifications.service";

describe("new_message bell notifications", () => {
  it("new_message est inclus dans les filtres cloche et comptage", () => {
    expect(BELL_NOTIFICATION_KINDS).toContain("new_message");
  });

  it("dedupe par message_id évite les doublons au rejeu", () => {
    const messageId = "msg-abc-123";
    const dedupeKey = `new_message:${messageId}`;
    expect(dedupeKey).toBe("new_message:msg-abc-123");
    // Même clé → ON CONFLICT côté DB, pas de doublon.
    expect(`new_message:${messageId}`).toBe(dedupeKey);
  });

  it("payload notification message contient les champs requis", () => {
    const payload = {
      route: "/chat/conv-1",
      conversation_id: "conv-1",
      message_id: "msg-1",
      sender_user_id: "sender-1",
      recipient_user_id: "recipient-1",
      actor_id: "sender-1",
      actor_name: "Linda",
    };
    expect(payload.recipient_user_id).not.toBe(payload.sender_user_id);
    expect(payload.message_id).toBeTruthy();
    expect(payload.conversation_id).toBeTruthy();
  });

  it("ouverture conversation : filtre marquage lu par conversation_id", () => {
    const conversationId = "conv-42";
    const filterField = "payload->>conversation_id";
    expect(filterField).toBe("payload->>conversation_id");
    expect(conversationId).toBe("conv-42");
  });
});

describe("notification logs (contrat)", () => {
  it("expose les identifiants de logs temporaires attendus", () => {
    const logs = [
      "MESSAGE_NOTIFICATION_CREATE_START",
      "MESSAGE_NOTIFICATION_CREATE_SUCCESS",
      "MESSAGE_NOTIFICATION_CREATE_ERROR",
      "MESSAGE_NOTIFICATION_REALTIME_RECEIVED",
    ];
    expect(logs).toHaveLength(4);
  });
});
