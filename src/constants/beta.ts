/**
 * Pipeline Discover / scoring tolérant au schéma (`VITE_BETA_MODE`).
 * Ne contrôle pas la monétisation — voir `PUBLIC_BETA_FREE_MODE`.
 */
export const BETA_MODE =
  import.meta.env.VITE_BETA_MODE === "true" ||
  import.meta.env.VITE_BETA_MODE === "1";
