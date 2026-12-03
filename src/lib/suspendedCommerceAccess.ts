import {
  keepsSuspendedCommerceAccess,
  LOCAL_COMMERCE_SUSPENSIONS,
  suspendedCommerceFeatureFromKey,
  type CommerceSuspensionFlags,
  type SuspendedAccessFacts,
  type SuspendedCommerceFeature,
} from "../constants/suspendedCommerce";
import { getActiveSubscription } from "../services/premium.service";
import { supabase } from "./supabase";

const EMPTY_FACTS: SuspendedAccessFacts = {
  betaUnlocked: false,
  referralPlusUntil: null,
  subscriptionActive: false,
  subscriptionStartedAt: null,
  entitlementActive: false,
  creditBalance: 0,
  activationEndsAt: null,
  destinationEnabled: false,
};

export type CommerceSuspensionEffectiveAt = Record<SuspendedCommerceFeature, string | null>;

export type CommerceSuspensionSnapshot = {
  flags: CommerceSuspensionFlags;
  effectiveAt: CommerceSuspensionEffectiveAt;
};

const EMPTY_EFFECTIVE_AT: CommerceSuspensionEffectiveAt = {
  destination: null,
  boost: null,
  priority: null,
};

let cachedSnapshot: CommerceSuspensionSnapshot | null = null;

function emptySnapshot(): CommerceSuspensionSnapshot {
  return {
    flags: { ...LOCAL_COMMERCE_SUSPENSIONS },
    effectiveAt: { ...EMPTY_EFFECTIVE_AT },
  };
}

/** Table serveur si elle est déjà en place. Sinon, interrupteurs locaux : tout reste suspendu. */
export async function fetchCommerceSuspensionSnapshot(): Promise<CommerceSuspensionSnapshot> {
  if (cachedSnapshot) return cachedSnapshot;
  const snapshot = emptySnapshot();
  try {
    const { data, error } = await supabase
      .from("commerce_suspensions")
      .select("feature_key, suspended, effective_at");
    if (error || !Array.isArray(data)) {
      cachedSnapshot = snapshot;
      return snapshot;
    }
    for (const row of data) {
      const feature = suspendedCommerceFeatureFromKey(
        typeof row.feature_key === "string" ? row.feature_key : null,
      );
      if (!feature) continue;
      snapshot.flags[feature] = row.suspended === true;
      snapshot.effectiveAt[feature] =
        typeof row.effective_at === "string" && row.effective_at.trim() ? row.effective_at : null;
    }
  } catch {
    cachedSnapshot = snapshot;
    return snapshot;
  }
  cachedSnapshot = snapshot;
  return snapshot;
}

export async function fetchCommerceSuspensionFlags(): Promise<CommerceSuspensionFlags> {
  return (await fetchCommerceSuspensionSnapshot()).flags;
}

export function resetCommerceSuspensionCacheForTests(): void {
  cachedSnapshot = null;
}

function creditTypeFor(feature: SuspendedCommerceFeature): string | null {
  if (feature === "boost") return "boost_visibility";
  if (feature === "priority") return "priority_meet";
  return null;
}

export async function loadSuspendedAccessFacts(
  userId: string,
  feature: SuspendedCommerceFeature,
): Promise<SuspendedAccessFacts> {
  const facts: SuspendedAccessFacts = { ...EMPTY_FACTS };
  const creditType = creditTypeFor(feature);

  const [profileRes, entitlementRes, subscription, creditRes, activationRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("beta_splove_plus_unlocked, referral_plus_until, travel_location_enabled, boost_credits")
      .eq("id", userId)
      .maybeSingle(),
    supabase
      .from("user_entitlements")
      .select("feature_key, expires_at")
      .eq("user_id", userId)
      .in("feature_key", [feature, creditType].filter((key): key is string => Boolean(key))),
    getActiveSubscription(userId),
    creditType
      ? supabase
          .from("user_credits")
          .select("quantity")
          .eq("user_id", userId)
          .eq("credit_type", creditType)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    creditType
      ? supabase
          .from("feature_activations")
          .select("ends_at")
          .eq("user_id", userId)
          .eq("feature_type", creditType)
          .order("ends_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const profile = profileRes.data as {
    beta_splove_plus_unlocked?: boolean | null;
    referral_plus_until?: string | null;
    travel_location_enabled?: boolean | null;
    boost_credits?: number | null;
  } | null;
  facts.betaUnlocked = profile?.beta_splove_plus_unlocked === true;
  facts.referralPlusUntil = profile?.referral_plus_until ?? null;
  facts.destinationEnabled = feature === "destination" && profile?.travel_location_enabled === true;
  if (feature === "boost" && typeof profile?.boost_credits === "number" && profile.boost_credits > 0) {
    facts.creditBalance = profile.boost_credits;
  }

  const now = Date.now();
  const entitlements = (entitlementRes.data ?? []) as { feature_key?: string; expires_at?: string | null }[];
  facts.entitlementActive = entitlements.some((row) => {
    if (!row.expires_at) return true;
    const ends = new Date(row.expires_at).getTime();
    return Number.isFinite(ends) && ends > now;
  });

  if (subscription) {
    facts.subscriptionActive = true;
    facts.subscriptionStartedAt = subscription.started_at ?? null;
  }

  const quantity = (creditRes.data as { quantity?: number } | null)?.quantity;
  if (typeof quantity === "number" && quantity > facts.creditBalance) {
    facts.creditBalance = quantity;
  }

  const endsAt = (activationRes.data as { ends_at?: string | null } | null)?.ends_at ?? null;
  facts.activationEndsAt = endsAt;
  return facts;
}

export async function viewerMayUseSuspendedFeature(
  userId: string | null | undefined,
  feature: SuspendedCommerceFeature,
  flags?: CommerceSuspensionFlags,
): Promise<boolean> {
  const snapshot = await fetchCommerceSuspensionSnapshot();
  const resolved = flags ?? snapshot.flags;
  if (!resolved[feature]) return true;
  if (!userId) return false;
  const facts = await loadSuspendedAccessFacts(userId, feature);
  return keepsSuspendedCommerceAccess(
    feature,
    facts,
    resolved,
    Date.now(),
    snapshot.effectiveAt[feature],
  );
}
