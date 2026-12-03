/**
 * Feature flag Coup franc (carte Discover).
 * Désactivé par défaut — activer via VITE_COUP_FRANC_ENABLED=true en build.
 */
export const COUP_FRANC_ENABLED =
  import.meta.env.VITE_COUP_FRANC_ENABLED === "true" ||
  import.meta.env.VITE_COUP_FRANC_ENABLED === "1";

export function isCoupFrancEnabled(): boolean {
  return COUP_FRANC_ENABLED;
}
