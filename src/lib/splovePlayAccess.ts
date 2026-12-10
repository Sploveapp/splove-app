import { isSplovePlayMonetizationEnabled, ENABLE_PLAY_PACK } from "../constants/splovePlayFlags";
import { hasPremiumAccess } from "../services/premium.service";
import { userHasFeature } from "../services/features.service";
import { FeatureKey } from "../types/features.types";
import { CAN_READ_RECEIVED_PLAYS_RPC, isMissingRpcError } from "./receivedPlayVisibility";
import { supabase } from "./supabase";
import { isPremiumSplovePlay, type SplovePlayType } from "./splovePlay";

export type SplovePlayAccess = {
  canSendPremiumPlays: boolean;
  canReadReceivedPlays: boolean;
  viaSplovePlus: boolean;
  viaPlayPack: boolean;
  /** Quota essai serveur (futur) — `null` = non actif côté serveur. */
  trialQuotaRemaining: number | null;
};

export const SPLOVE_PLAY_OPEN_ACCESS: SplovePlayAccess = {
  canSendPremiumPlays: true,
  canReadReceivedPlays: true,
  viaSplovePlus: true,
  viaPlayPack: false,
  trialQuotaRemaining: null,
};

const LOCKED_ACCESS: SplovePlayAccess = {
  canSendPremiumPlays: false,
  canReadReceivedPlays: false,
  viaSplovePlus: false,
  viaPlayPack: false,
  trialQuotaRemaining: null,
};

/**
 * Quota d’essai Play (futur, côté serveur — pas basé sur l’e-mail).
 * Retourne `null` tant qu’aucun endpoint n’est branché.
 */
export async function resolveSplovePlayTrialQuota(
  _userId: string,
): Promise<number | null> {
  void _userId;
  return null;
}

/** Masque l'intention tant que Play ou SPLove+ n'est pas confirmé. */
export function shouldMaskPlaySentNotification(
  access: SplovePlayAccess | null | undefined,
): boolean {
  if (!access) return true;
  return access.canReadReceivedPlays !== true;
}

async function readSharedPlayRight(): Promise<boolean | "missing"> {
  const { data, error } = await supabase.rpc(CAN_READ_RECEIVED_PLAYS_RPC);
  if (error) {
    if (isMissingRpcError(error)) return "missing";
    console.warn("[splovePlayAccess] shared right", error.message);
    return false;
  }
  return data === true;
}

function accessFromSharedRight(allowed: boolean, trialQuotaRemaining: number | null): SplovePlayAccess {
  return {
    canSendPremiumPlays: allowed,
    canReadReceivedPlays: allowed,
    viaSplovePlus: allowed,
    viaPlayPack: false,
    trialQuotaRemaining,
  };
}

/** Résout les droits Play premium via la fonction SQL partagée avec le push. */
export async function resolveSplovePlayAccess(userId: string | null | undefined): Promise<SplovePlayAccess> {
  if (!userId) return LOCKED_ACCESS;

  const trialQuotaRemaining = await resolveSplovePlayTrialQuota(userId);
  const shared = await readSharedPlayRight();
  if (shared !== "missing") {
    return accessFromSharedRight(shared === true, trialQuotaRemaining);
  }

  const plus = await hasPremiumAccess(userId);
  if (plus) {
    return {
      canSendPremiumPlays: true,
      canReadReceivedPlays: true,
      viaSplovePlus: true,
      viaPlayPack: false,
      trialQuotaRemaining,
    };
  }

  const playEntitled = await userHasFeature(FeatureKey.play);
  if (playEntitled) {
    return {
      canSendPremiumPlays: true,
      canReadReceivedPlays: true,
      viaSplovePlus: false,
      viaPlayPack: true,
      trialQuotaRemaining,
    };
  }

  if (ENABLE_PLAY_PACK && isSplovePlayMonetizationEnabled()) {
    const pack = await userHasFeature(FeatureKey.playPack);
    if (pack) {
      return {
        canSendPremiumPlays: true,
        canReadReceivedPlays: true,
        viaSplovePlus: false,
        viaPlayPack: true,
        trialQuotaRemaining,
      };
    }
  }

  if (trialQuotaRemaining != null && trialQuotaRemaining > 0) {
    return {
      canSendPremiumPlays: true,
      canReadReceivedPlays: true,
      viaSplovePlus: false,
      viaPlayPack: false,
      trialQuotaRemaining,
    };
  }

  return { ...LOCKED_ACCESS, trialQuotaRemaining };
}

export function canSelectSplovePlay(play: SplovePlayType, access: SplovePlayAccess): boolean {
  if (!isPremiumSplovePlay(play)) return true;
  return access.canSendPremiumPlays;
}
