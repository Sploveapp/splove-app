/**
 * Feature flags SPLove Play (legacy / tests).
 * L’accès Play en production passe par SPLove+ (`hasPremiumAccess`)
 * ou l’entitlement `play` (abonnement `splove_play_monthly`).
 * - ENABLE_SPLOVE_PLUS : flag historique
 * - ENABLE_PLAY_PACK : ancien achat unique `play_pack` (non branché StoreKit)
 */
export const ENABLE_SPLOVE_PLUS =
  import.meta.env.VITE_ENABLE_SPLOVE_PLUS === "true" ||
  import.meta.env.VITE_ENABLE_SPLOVE_PLUS === "1";

export const ENABLE_PLAY_PACK =
  import.meta.env.VITE_ENABLE_PLAY_PACK === "true" ||
  import.meta.env.VITE_ENABLE_PLAY_PACK === "1";

/** Au moins un mode monétisation activé côté build. */
export function isSplovePlayMonetizationEnabled(): boolean {
  return ENABLE_SPLOVE_PLUS || ENABLE_PLAY_PACK;
}
