import { supabase } from "../lib/supabase";
import { getPublicAppOrigin, isNativeCapacitorApp } from "../lib/authRedirect";
import { normalizeReferralCode, selectReferralCandidate, parseReferralStatus, type ReferralStatus } from "../lib/referralPolicy";

export type { ReferralStatus };
export const PENDING_REFERRAL_STORAGE_KEY = "splove_pending_referral_code";
const OWNER_KEY = "splove_pending_referral_owner";
const handledKey = (userId: string) => `splove_referral_handled:${userId}`;
let memoryCode: string | null = null;
let memoryOwner: string | null = null;

function readPending(): { code: string | null; owner: string | null } {
  try {
    const code = normalizeReferralCode(localStorage.getItem(PENDING_REFERRAL_STORAGE_KEY));
    if (code) return { code, owner: localStorage.getItem(OWNER_KEY) };
    const legacy = normalizeReferralCode(sessionStorage.getItem(PENDING_REFERRAL_STORAGE_KEY));
    if (legacy) {
      localStorage.setItem(PENDING_REFERRAL_STORAGE_KEY, legacy);
      sessionStorage.removeItem(PENDING_REFERRAL_STORAGE_KEY);
      return { code: legacy, owner: null };
    }
  } catch { /* Private browsing/storage unavailable: retain in-memory copy. */ }
  return { code: memoryCode, owner: memoryOwner };
}

function storePending(code: string | null, owner: string | null) {
  memoryCode = code;
  memoryOwner = owner;
  try {
    if (code) localStorage.setItem(PENDING_REFERRAL_STORAGE_KEY, code);
    else localStorage.removeItem(PENDING_REFERRAL_STORAGE_KEY);
    if (owner) localStorage.setItem(OWNER_KEY, owner);
    else localStorage.removeItem(OWNER_KEY);
    sessionStorage.removeItem(PENDING_REFERRAL_STORAGE_KEY);
  } catch { /* Best effort; email signup also carries the code in user metadata. */ }
}

export function stashPendingReferralCodeFromSearch(refParam: string | null): void {
  const code = normalizeReferralCode(refParam);
  if (!code || readPending().code === code) return;
  storePending(code, null);
}

/** Only an unbound invitation may accompany a new email signup. */
export function readReferralCodeForSignUp(): string | null {
  const pending = readPending();
  return pending.owner ? null : pending.code;
}

export function bindReferralCodeToSignup(userId: string, code: string | null): void {
  const pending = readPending();
  if (code && pending.code === code && (!pending.owner || pending.owner === userId)) {
    storePending(code, userId);
  }
}

type ReferralResult = { ok: boolean; error?: string };
const definitiveClaimErrors = new Set([
  "registration_closed", "invalid_code", "not_found", "self_referral", "referrer_ineligible",
]);
const handledInMemory = new Map<string, string>();
const reservationsInFlight = new Map<string, Promise<ReferralResult>>();

async function reserve(userId: string): Promise<ReferralResult> {
  const { data: { session }, error } = await supabase.auth.getSession();
  const pending = readPending();
  if (error || session?.user.id !== userId) return { ok: false, error: "session" };
  let handled = handledInMemory.get(userId) ?? null;
  try { handled = localStorage.getItem(handledKey(userId)) ?? handled; } catch { /* noop */ }
  const code = selectReferralCandidate(pending, userId, session.user.user_metadata?.splove_referral_code, handled);
  if (!code) return { ok: true };

  if (pending.code === code && (!pending.owner || pending.owner === userId)) storePending(code, userId);
  const result = await supabase.rpc("claim_referral_invite", { p_code: code });
  if (result.error) {
    console.warn("[referral] claim_referral_invite", result.error.message);
    return { ok: false, error: result.error.message };
  }
  const claim = result.data as { ok?: boolean; error?: string } | null;
  if (claim?.ok === true || (claim?.error && definitiveClaimErrors.has(claim.error))) {
    // Successful reservations live in the DB. Invalid or late links never block normal registration.
    handledInMemory.set(userId, code);
    try { localStorage.setItem(handledKey(userId), code); } catch { /* noop */ }
    const latest = readPending();
    if (latest.code === code && (!latest.owner || latest.owner === userId)) storePending(null, null);
    return { ok: true };
  }
  return { ok: false, error: claim?.error ?? "reservation_failed" };
}

/** Must run before the first completion flag is written. One request per account at a time. */
export function reservePendingReferral(userId: string): Promise<ReferralResult> {
  const existing = reservationsInFlight.get(userId);
  if (existing) return existing;
  const task = reserve(userId)
    .catch(() => ({ ok: false, error: "reservation_failed" }))
    .finally(() => reservationsInFlight.delete(userId));
  reservationsInFlight.set(userId, task);
  return task;
}

/** Never grant client-side: the server checks the saved reservation and the completed profile. */
export async function tryCompletePendingReferral(userId: string): Promise<ReferralResult> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user.id !== userId) return { ok: false, error: "session" };
    const { data, error } = await supabase.rpc("complete_referral", {
      p_user_id: userId,
      p_referral_code: null,
    });
    if (error) {
      console.warn("[referral] complete_referral", error.message);
      return { ok: false, error: error.message };
    }
    const result = data as { ok?: boolean; error?: string } | null;
    return { ok: result?.ok === true, error: result?.error };
  } catch { return { ok: false, error: "completion_failed" }; }
}

export async function getMyReferralStatus(userId: string): Promise<ReferralStatus | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user.id !== userId) return null;
    const { data, error } = await supabase.rpc("get_my_referral_status");
    if (error) {
      console.warn("[referral] get_my_referral_status", error.message);
      return null;
    }
    return parseReferralStatus(data);
  } catch { return null; }
}

/** Compatibility for the real-life session share button; no generated code fallback. */
export async function fetchGrowthProfileFields(userId: string): Promise<{ referral_code: string | null } | null> {
  const status = await getMyReferralStatus(userId);
  return status ? { referral_code: status.code } : null;
}

/** Use the actual SPA auth entry, not an unverified marketing redirect. */
export function buildAuthReferralLink(referralCode: string): string {
  const localWeb = typeof window !== "undefined" && !isNativeCapacitorApp()
    && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const origin = localWeb ? window.location.origin : getPublicAppOrigin();
  const base = (import.meta.env.BASE_URL ?? "/").replace(/\/?$/, "/");
  return `${origin.replace(/\/$/, "")}${base}#/auth?mode=signup&ref=${encodeURIComponent(referralCode)}`;
}

export const buildPublicSploveInviteLink = buildAuthReferralLink;
