import { describe, expect, it } from "vitest";
import {
  readPushPayload,
  resolvePushRoute,
  shouldSuppressForegroundPush,
} from "./pushNotificationRoutes";

describe("readPushPayload", () => {
  it("reads extended APNs custom fields", () => {
    const payload = readPushPayload({
      id: "1",
      data: {
        route: "/chat/abc",
        kind: "activity_proposed",
        conversationId: "abc",
        profileId: "user-1",
        proposalId: "prop-1",
      },
    });
    expect(payload.kind).toBe("activity_proposed");
    expect(payload.conversationId).toBe("abc");
    expect(payload.profileId).toBe("user-1");
    expect(payload.proposalId).toBe("prop-1");
  });

  it("keeps a ghost_ending notification and opens Move visibility", () => {
    const payload = readPushPayload({
      id: "3",
      data: { kind: "ghost_ending", route: "/profile?focus=move-visibility" },
    });
    expect(payload.kind).toBe("ghost_ending");
    expect(resolvePushRoute(payload)).toBe("/profile?focus=move-visibility");
  });

  it("maps play_sent kind without requiring play type in displayed data", () => {
    const payload = readPushPayload({
      id: "2",
      data: { kind: "play_sent", actorId: "liker-1" },
    });
    expect(payload.kind).toBe("play_sent");
    expect(payload.playType).toBeNull();
    expect(payload.profileId).toBe("liker-1");
  });
});

describe("resolvePushRoute", () => {
  it("falls back to likes-you for play_sent with liker deep link", () => {
    expect(
      resolvePushRoute({
        route: "/likes-you",
        kind: "play_sent",
        conversationId: null,
        profileId: null,
        actorId: "liker-1",
        proposalId: null,
        playType: "training",
      }),
    ).toBe("/likes-you?liker=liker-1&fromPlaySent=1");
  });

  it("opens chat for activity events", () => {
    expect(
      resolvePushRoute({
        route: null,
        kind: "activity_counter",
        conversationId: "conv-9",
        profileId: null,
        actorId: null,
        proposalId: null,
        playType: null,
      }),
    ).toBe("/chat/conv-9");
  });

  it("opens mes-rencontres for meetup_confirmed", () => {
    expect(
      resolvePushRoute({
        route: null,
        kind: "meetup_confirmed",
        conversationId: "conv-1",
        profileId: null,
        actorId: null,
        proposalId: null,
        playType: null,
      }),
    ).toBe("/mes-rencontres?tab=confirmed");
  });

  it("opens profile visibility for ghost_ending", () => {
    expect(
      resolvePushRoute({
        route: "/profile?focus=move-visibility",
        kind: "ghost_ending",
        conversationId: null,
        profileId: null,
        actorId: null,
        proposalId: null,
        playType: null,
      }),
    ).toBe("/profile?focus=move-visibility");
    expect(
      resolvePushRoute({
        route: null,
        kind: "ghost_ending",
        conversationId: null,
        profileId: null,
        actorId: null,
        proposalId: null,
        playType: null,
      }),
    ).toBe("/profile?focus=move-visibility");
  });
  it("opens second-chances for coup_franc", () => {
    expect(
      resolvePushRoute({
        route: null,
        kind: "coup_franc",
        conversationId: null,
        profileId: null,
        actorId: null,
        proposalId: null,
        playType: null,
      }),
    ).toBe("/second-chances");
  });
});

describe("shouldSuppressForegroundPush", () => {
  it("suppresses play_sent on likes-you", () => {
    expect(
      shouldSuppressForegroundPush("/likes-you", {
        route: null,
        kind: "play_sent",
        conversationId: null,
      }),
    ).toBe(true);
  });

  it("suppresses activity on matching chat", () => {
    expect(
      shouldSuppressForegroundPush("/chat/xyz", {
        route: null,
        kind: "activity_proposed",
        conversationId: "xyz",
      }),
    ).toBe(true);
  });
});
