import { describe, expect, it } from "vitest";
import { validateOutgoingChatMessage } from "./messageBodySafetyRules";

const authId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const otherId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

describe("messageBodySafetyRules", () => {
  it("rejette un expéditeur falsifié", () => {
    expect(
      validateOutgoingChatMessage({
        body: "Salut",
        senderId: otherId,
        authUserId: authId,
      }),
    ).toEqual({ ok: false, reason: "sender_mismatch" });
  });

  it("rejette un message vide", () => {
    expect(
      validateOutgoingChatMessage({ body: "   ", senderId: authId, authUserId: authId }),
    ).toEqual({ ok: false, reason: "empty" });
  });

  it("rejette un message trop long", () => {
    expect(
      validateOutgoingChatMessage({
        body: "a".repeat(2001),
        senderId: authId,
        authUserId: authId,
      }),
    ).toEqual({ ok: false, reason: "too_long" });
  });

  it("rejette un lien interdit", () => {
    expect(
      validateOutgoingChatMessage({
        body: "voir https://evil.com",
        senderId: authId,
        authUserId: authId,
      }),
    ).toEqual({ ok: false, reason: "forbidden_content" });
  });

  it("rejette un réseau social explicite", () => {
    expect(
      validateOutgoingChatMessage({
        body: "mon instagram c'est jane",
        senderId: authId,
        authUserId: authId,
      }),
    ).toEqual({ ok: false, reason: "forbidden_content" });
  });

  it("accepte un message sportif valide", () => {
    expect(
      validateOutgoingChatMessage({
        body: "On se fait un footing samedi ?",
        senderId: authId,
        authUserId: authId,
      }),
    ).toEqual({ ok: true, body: "On se fait un footing samedi ?" });
  });
});
