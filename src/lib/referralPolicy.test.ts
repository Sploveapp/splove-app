import { describe, expect, it } from "vitest";
import { normalizeReferralCode, selectReferralCandidate, parseReferralStatus } from "./referralPolicy";

describe("referral client policy", () => {
  it("normalizes a valid code and rejects invalid input", () => {
    expect(normalizeReferralCode(" sploveabcd ")).toBe("SPLOVEABCD");
    expect(normalizeReferralCode("bad?code")).toBeNull();
  });
  it("never carries a reserved browser code to another account", () => {
    expect(selectReferralCandidate({ code: "SPLOVEABCD", owner: "a" }, "b", null, null)).toBeNull();
  });
  it("supports email verification on another device and avoids reclaims", () => {
    const empty = { code: null, owner: null };
    expect(selectReferralCandidate(empty, "a", "SPLOVEABCD", null)).toBe("SPLOVEABCD");
    expect(selectReferralCandidate(empty, "a", "SPLOVEABCD", "SPLOVEABCD")).toBeNull();
    expect(selectReferralCandidate({ code: "SPLOVENEW", owner: null }, "a", "SPLOVEABCD", "SPLOVEABCD"))
      .toBe("SPLOVENEW");
  });
  it("uses only server-provided reward state and code", () => {
    expect(parseReferralStatus({ ok: true, code: "SPLOVEABCD", successful_referrals: 2, reward_received: true }))
      .toEqual({ code: "SPLOVEABCD", successfulReferrals: 2, rewardReceived: true, refereeRewardReceived: null });
    expect(parseReferralStatus({ ok: true, successful_referrals: 0, reward_received: false })).toBeNull();
    expect(parseReferralStatus({ ok: true, code: null, successful_referrals: 0, reward_received: false }))
      .toEqual({ code: null, successfulReferrals: 0, rewardReceived: false, refereeRewardReceived: null });
  });
  it("keeps the sponsor and referee lifetime rewards independent", () => {
    const row = { ok: true, code: "SPLOVEABCD", successful_referrals: 0 };
    expect(parseReferralStatus({ ...row, reward_received: false, referee_reward_received: true }))
      .toEqual({ code: "SPLOVEABCD", successfulReferrals: 0, rewardReceived: false, refereeRewardReceived: true });
    expect(parseReferralStatus({ ...row, reward_received: true, referee_reward_received: true }))
      .toEqual({ code: "SPLOVEABCD", successfulReferrals: 0, rewardReceived: true, refereeRewardReceived: true });
    expect(parseReferralStatus({ ...row, reward_received: true, referee_reward_received: "true" })).toBeNull();
  });
});
