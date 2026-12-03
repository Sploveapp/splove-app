/**
 * Coup franc — flux `send_message_via_coup_franc` (Discover / Move).
 *
 * INDÉPENDANT de la messagerie match (`canUserSendChatTextMessage`, `chatFirstMessagePolicy`).
 * Ne jamais brancher un crédit Coup franc sur `canSendFreeMessage` global.
 *
 * Parcours :
 *   tap menu → get_coup_franc_access → composer (si crédit) | achat (sinon)
 *   → send_coup_franc RPC (INSERT second_chance_requests + débit atomique)
 *
 * Un Coup franc = un seul message via `second_chance_requests` (contrainte UNIQUE couple).
 * Pas de conversation ouverte tant qu'il n'y a pas de match / acceptation.
 */

import {
  resolveCoupFrancClickIntent,
  type CoupFrancAccess,
  type CoupFrancAccessReason,
} from "./coupFrancAccess";

/** Action UI autorisée — strictement limitée au flux Coup franc Discover. */
export type CoupFrancUiAction =
  | { type: "send_message_via_coup_franc" }
  | { type: "open_purchase" }
  | { type: "already_sent" }
  | { type: "blocked"; reason: CoupFrancAccessReason };

export function resolveCoupFrancUiAction(
  access: CoupFrancAccess | null | undefined,
  opts?: { accessPending?: boolean },
): CoupFrancUiAction {
  if (opts?.accessPending && access == null) {
    return { type: "send_message_via_coup_franc" };
  }

  const intent = resolveCoupFrancClickIntent(access);
  if (intent.type === "open_composer") {
    return { type: "send_message_via_coup_franc" };
  }
  if (intent.type === "open_no_credits") {
    return { type: "open_purchase" };
  }
  if (intent.type === "already_sent") {
    return { type: "already_sent" };
  }
  return { type: "blocked", reason: intent.reason };
}

/** Source backend — alignée sur second_chance_requests.request_source. */
export const COUP_FRANC_REQUEST_SOURCE = "coup_franc" as const;
