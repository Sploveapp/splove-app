import { SPLOVE_IAP_PRODUCT_IDS } from "../types/sploveCommerce.types";

/** Produit App Store déjà créé pour le Mode discret à l’unité. */
export const SPLOVE_GHOST_24H_PRODUCT_ID = SPLOVE_IAP_PRODUCT_IDS.ghost24h;

export type GhostUnitAccess = "existing" | "purchase";

/**
 * Un crédit ghost_mode ou un accès inclus (SPLove+, entitlement) active sans achat.
 * Sinon seulement le parcours d’achat, après validation serveur.
 */
export function ghostUnitAccessKind(input: {
  creditQty: number;
  includedAccess: boolean;
}): GhostUnitAccess {
  if (input.creditQty >= 1 || input.includedAccess) return "existing";
  return "purchase";
}

/** La carte et son bouton partagent une seule ouverture. Un second appel est ignoré. */
export function claimGhostConfirm(alreadyOpen: boolean): boolean {
  return !alreadyOpen;
}

export type GhostGrantOutcome = "activated" | "credited" | "replayed";

/** StoreKit n’est terminé qu’après une activation, un crédit, ou un rejeu déjà réglé. */
export function ghostGrantMayFinish(outcome: string | undefined): outcome is GhostGrantOutcome {
  return outcome === "activated" || outcome === "credited" || outcome === "replayed";
}

/**
 * Achat d'un crédit, ou récupération d'une transaction déjà payée.
 * Une fenêtre déjà active ne bloque pas : l'achat n'en crée pas une nouvelle.
 */
export function ghostAppleNextStep(input: {
  grantReady: boolean;
  pendingCount: number;
}): "stop" | "recover" | "purchase" {
  if (!input.grantReady) return "stop";
  if (input.pendingCount > 0) return "recover";
  return "purchase";
}

export function describeGhostSettlement(outcomes: GhostGrantOutcome[]): GhostGrantOutcome {
  if (outcomes.includes("activated")) return "activated";
  if (outcomes.includes("credited")) return "credited";
  return "replayed";
}
