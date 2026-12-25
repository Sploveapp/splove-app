export type ReferralStatus = {
  code: string | null;
  successfulReferrals: number;
  rewardReceived: boolean;
  /** null only when an older server has not yet installed the referee reward migration. */
  refereeRewardReceived: boolean | null;
};

export function normalizeReferralCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{4,64}$/.test(code) ? code : null;
}

/** Metadata belongs to the account; a browser-stored code may not cross accounts. */
export function selectReferralCandidate(
  pending: { code: string | null; owner: string | null },
  userId: string,
  metadata: unknown,
  handled: string | null,
): string | null {
  const bound = !pending.owner || pending.owner === userId ? normalizeReferralCode(pending.code) : null;
  const accountCode = normalizeReferralCode(metadata);
  if (accountCode && accountCode !== handled) return accountCode;
  return bound === handled ? null : bound;
}

export function parseReferralStatus(value: unknown): ReferralStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (row.ok !== true || typeof row.reward_received !== "boolean"
      || typeof row.successful_referrals !== "number"
      || !Number.isSafeInteger(row.successful_referrals) || row.successful_referrals < 0) return null;
  const code = normalizeReferralCode(row.code);
  if (row.code !== null && !code) return null;
  if (row.referee_reward_received !== undefined && typeof row.referee_reward_received !== "boolean") return null;
  return {
    code,
    successfulReferrals: row.successful_referrals,
    rewardReceived: row.reward_received,
    refereeRewardReceived: typeof row.referee_reward_received === "boolean" ? row.referee_reward_received : null,
  };
}
