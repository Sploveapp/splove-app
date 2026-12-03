import { describe, expect, it } from "vitest";
import {
  activityProposalNeedsUserAction,
  fetchActivityProposalsPendingActionCount,
} from "./activityProposalPendingAction";

describe("activityProposalNeedsUserAction", () => {
  const me = "user-me";
  const peer = "user-peer";
  const now = Date.parse("2026-07-30T12:00:00Z");

  it("requires action for a precise pending proposal from peer", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        {
          proposer_id: peer,
          status: "pending",
          time_slot: "30 juil. 2026, 18:00",
          scheduled_at: "2026-07-30T18:00:00Z",
          created_at: "2026-07-30T10:00:00Z",
        },
        now,
      ),
    ).toBe(true);
  });

  it("requires action for counter/reschedule from peer", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        {
          proposer_id: peer,
          status: "counter_proposed",
          time_slot: "30 juil. 2026, 18:00",
          scheduled_at: "2026-07-30T18:00:00Z",
          created_at: "2026-07-30T10:00:00Z",
        },
        now,
      ),
    ).toBe(true);
  });

  it("ignores a placeholder even when it is recent", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        {
          proposer_id: peer,
          status: "pending",
          time_slot: "À confirmer",
          created_at: "2026-07-30T11:00:00Z",
        },
        now,
      ),
    ).toBe(false);
  });

  it("ignores a dated label when scheduled_at is missing", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        {
          proposer_id: peer,
          status: "pending",
          time_slot: "30 juil. 2026, 18:00",
          created_at: "2026-07-30T11:00:00Z",
        },
        now,
      ),
    ).toBe(false);
  });

  it("ignores own proposals", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        { proposer_id: me, status: "pending", created_at: "2026-07-30T10:00:00Z" },
        now,
      ),
    ).toBe(false);
  });

  it("ignores a precise proposal once 24 hours have passed, even if expires_at is later", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        {
          proposer_id: peer,
          status: "pending",
          time_slot: "20 juil. 2026, 18:00",
          scheduled_at: "2026-07-20T18:00:00Z",
          created_at: "2026-07-20T10:00:00Z",
          expires_at: "2026-08-01T10:00:00Z",
        },
        now,
      ),
    ).toBe(false);
  });

  it("keeps a fresh precise proposal actionable even if expires_at is already past", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        {
          proposer_id: peer,
          status: "pending",
          time_slot: "30 juil. 2026, 18:00",
          scheduled_at: "2026-07-30T18:00:00Z",
          created_at: "2026-07-30T11:00:00Z",
          expires_at: "2026-07-30T11:30:00Z",
        },
        now,
      ),
    ).toBe(true);
  });

  it("ignores accepted proposals", () => {
    expect(
      activityProposalNeedsUserAction(
        me,
        { proposer_id: peer, status: "accepted", created_at: "2026-07-30T10:00:00Z" },
        now,
      ),
    ).toBe(false);
  });
});

describe("fetchActivityProposalsPendingActionCount", () => {
  it("is exported for AppLayout and Profile", () => {
    expect(typeof fetchActivityProposalsPendingActionCount).toBe("function");
  });
});
