import { isCommerceSuspended } from "../constants/suspendedCommerce";
import { fetchCommerceSuspensionFlags, viewerMayUseSuspendedFeature } from "./suspendedCommerceAccess";
import { hasPremiumAccess } from "../services/premium.service";
import { userHasFeature } from "../services/features.service";
import { FeatureKey } from "../types/features.types";

export type TravelDestinationAccess = {
  entitled: boolean;
  viaSplovePlus: boolean;
  viaDestinationOption: boolean;
  commerciallySuspended: boolean;
};

const LOCKED: TravelDestinationAccess = {
  entitled: false,
  viaSplovePlus: false,
  viaDestinationOption: false,
  commerciallySuspended: true,
};

/** Destination accessible via SPLove+ ou option Destination active. */
export async function resolveTravelDestinationAccess(
  userId: string | null | undefined,
): Promise<TravelDestinationAccess> {
  if (!userId) return { ...LOCKED, commerciallySuspended: isCommerceSuspended("destination") };

  const flags = await fetchCommerceSuspensionFlags();
  const suspended = isCommerceSuspended("destination", flags);
  if (suspended) {
    const kept = await viewerMayUseSuspendedFeature(userId, "destination", flags);
    return kept
      ? { entitled: true, viaSplovePlus: false, viaDestinationOption: true, commerciallySuspended: true }
      : { ...LOCKED, commerciallySuspended: true };
  }

  const plus = await hasPremiumAccess(userId);
  if (plus) {
    return { entitled: true, viaSplovePlus: true, viaDestinationOption: false, commerciallySuspended: false };
  }

  const option = await userHasFeature(FeatureKey.destination);
  if (option) {
    return { entitled: true, viaSplovePlus: false, viaDestinationOption: true, commerciallySuspended: false };
  }

  return { ...LOCKED, commerciallySuspended: false };
}
