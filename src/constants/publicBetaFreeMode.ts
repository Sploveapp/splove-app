/**
 * Bêta publique entièrement gratuite — aucune monétisation active côté client.
 * Désactivé avant soumission App Store (IAP / abonnements réels).
 */
export const PUBLIC_BETA_FREE_MODE = false;

export const PUBLIC_BETA_FREE_NOTICE = {
  fr: "Fonctionnalité incluse gratuitement pendant la bêta SPLove.",
  en: "Feature included free during the SPLove beta.",
} as const;

/** True lorsque prix, achats simulés et RPC wallet doivent être désactivés. */
export function isPublicBetaFreeMode(): boolean {
  return PUBLIC_BETA_FREE_MODE;
}
