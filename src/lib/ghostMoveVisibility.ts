import {
  isFeatureActivationRowActive,
  isGhostModeEntitlementActive,
  resolveFeatureActivationEndMs,
  type FeatureActivationRow,
} from "./sploveGhostModeEntitlement";

export type GhostMoveToggleAccess = {
  /** Fenêtre ghost_mode encore ouverte dans feature_activations. */
  windowActive: boolean;
  /** Crédit ghost_mode en stock, fenêtre pas encore ouverte. */
  creditReady: boolean;
  /** Afficher et laisser utiliser la bascule Visible / Discret. */
  showToggle: boolean;
};

/**
 * La bascule s'affiche avec une fenêtre active, un crédit ghost_mode,
 * ou un accès inclus (SPLove+, entitlement).
 */
export function resolveGhostMoveToggleAccess(input: {
  activationRows: FeatureActivationRow[];
  nowMs?: number;
  includedAccess: boolean;
  creditQty?: number;
}): GhostMoveToggleAccess {
  const windowActive = isGhostModeEntitlementActive(
    input.activationRows,
    input.nowMs ?? Date.now(),
  );
  const creditQty = input.creditQty ?? 0;
  const creditReady = !windowActive && creditQty >= 1;
  return {
    windowActive,
    creditReady,
    showToggle: windowActive || input.includedAccess || creditQty >= 1,
  };
}

export type GhostVisibilityWrite = "start_window" | "visibility_only" | "denied";

/**
 * Sans fenêtre, un Discret qui a un crédit ouvre les 24 h, même si
 * ghost_move_visible est déjà false après une fenêtre expirée.
 * Une fenêtre déjà active ne change que la visibilité.
 */
export function planGhostVisibilityWrite(input: {
  windowActive: boolean;
  includedAccess: boolean;
  creditQty: number;
  nextVisible: boolean;
}): GhostVisibilityWrite {
  if (input.windowActive) return "visibility_only";
  if (!input.nextVisible && input.creditQty >= 1) return "start_window";
  if (input.includedAccess || input.creditQty >= 1) return "visibility_only";
  return "denied";
}

/** Le Discret déjà affiché doit quand même partir au serveur pour ouvrir une fenêtre. */
export function shouldSendGhostVisibilityChange(input: {
  storedVisible: boolean;
  nextVisible: boolean;
  creditReady: boolean;
}): boolean {
  if (input.nextVisible !== input.storedVisible) return true;
  return input.creditReady && input.nextVisible === false;
}

/** Le feed masque un profil seulement pendant la fenêtre, et seulement en Discret. */
export function ghostMoveFeedHidesCandidate(input: {
  windowActive: boolean;
  ghostMoveVisible: boolean;
}): boolean {
  return input.windowActive && input.ghostMoveVisible !== true;
}

/** Chaque arrivée sur Profil relit la fenêtre, y compris après l'achat. */
export function shouldRefreshGhostMoveOnProfileOpen(pathname: string): boolean {
  return pathname === "/profile";
}

export const GHOST_MOVE_VISIBILITY_FOCUS = "move-visibility";
export const GHOST_MOVE_VISIBILITY_ROUTE = "/profile?focus=move-visibility";

export const GHOST_EXPIRY_REMINDER_LEAD_MS = 30 * 60 * 1000;

export const GHOST_EXPIRY_PUSH = {
  kind: "ghost_ending",
  route: GHOST_MOVE_VISIBILITY_ROUTE,
  title: "Ton Mode discret touche à sa fin",
  body: "Il te reste environ 30 minutes. Ensuite, ton profil pourra de nouveau apparaître sur Move.",
} as const;

export type GhostExpiryReminderPlan =
  | "send"
  | "wait"
  | "skip_visible"
  | "skip_inactive"
  | "skip_already_sent"
  | "skip_no_window";

/** Fin de la fenêtre active la plus lointaine, lue depuis feature_activations. */
export function resolveActiveGhostWindowEndMs(
  rows: FeatureActivationRow[],
  nowMs: number = Date.now(),
): number | null {
  let best: number | null = null;
  for (const row of rows) {
    if (!isFeatureActivationRowActive(row, "ghost_mode", nowMs)) continue;
    const endMs = resolveFeatureActivationEndMs(row);
    if (endMs == null) continue;
    if (best == null || endMs > best) best = endMs;
  }
  return best;
}

/** Minutes entières restantes d'après la fin serveur. null si la fenêtre est finie. */
export function ghostWindowRemainingMinutes(endsAtMs: number, nowMs: number): number | null {
  if (!Number.isFinite(endsAtMs) || endsAtMs <= nowMs) return null;
  return Math.max(1, Math.ceil((endsAtMs - nowMs) / 60_000));
}

export function formatGhostWindowRemaining(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes} min`;
  if (minutes === 0) return `${hours} h`;
  return `${hours} h ${minutes} min`;
}

export function formatGhostWindowEndClock(endsAtMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(endsAtMs));
}

/** Fenêtre unitaire de référence pour la barre (24 h). */
export const GHOST_UNIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export type GhostProfileDurationDisplay = "unit_countdown" | "pack_included" | "none";

/**
 * Le pack SPLove+ actif prime sur une activation individuelle.
 * Le compte à rebours n'existe que pour une fenêtre ghost_mode encore valide.
 */
export function resolveGhostProfileDurationDisplay(input: {
  splovePlusActive: boolean;
  windowEndsAtMs: number | null;
  nowMs: number;
}): GhostProfileDurationDisplay {
  if (input.splovePlusActive) return "pack_included";
  if (
    input.windowEndsAtMs != null &&
    Number.isFinite(input.windowEndsAtMs) &&
    input.windowEndsAtMs > input.nowMs
  ) {
    return "unit_countdown";
  }
  return "none";
}

/** Millisecondes restantes d'après la fin serveur. null si la fenêtre est finie. */
export function ghostUnitRemainingMs(endsAtMs: number, nowMs: number): number | null {
  if (!Number.isFinite(endsAtMs) || endsAtMs <= nowMs) return null;
  return endsAtMs - nowMs;
}

/**
 * Heures et minutes à partir d'une heure restante.
 * Minutes et secondes en dessous.
 */
export function formatGhostUnitCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(1, Math.floor(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours >= 1) return `${hours}h ${minutes}min`;
  return `${minutes}min ${seconds}s`;
}

/** Part de la fenêtre de 24 h encore devant nous, entre 0 et 1. */
export function ghostUnitCountdownProgress(remainingMs: number): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 0;
  return Math.min(1, remainingMs / GHOST_UNIT_WINDOW_MS);
}

/** L'achat de 24 h supplémentaires n'est proposé que sans crédit, pendant une fenêtre active. */
export function shouldOfferGhostExtraHours(input: {
  windowActive: boolean;
  creditQty: number;
}): boolean {
  return input.windowActive && input.creditQty < 1;
}

/**
 * Un seul rappel, au plus 30 minutes avant la fin serveur.
 * Visible au moment de l'envoi, fenêtre finie ou crédit sans fenêtre : pas de rappel.
 */
export function planGhostExpiryReminder(input: {
  nowMs: number;
  windowEndsAtMs: number | null;
  discreet: boolean;
  alreadySent: boolean;
}): GhostExpiryReminderPlan {
  if (input.windowEndsAtMs == null) return "skip_no_window";
  if (input.alreadySent) return "skip_already_sent";
  if (input.windowEndsAtMs <= input.nowMs) return "skip_inactive";
  if (input.windowEndsAtMs - input.nowMs > GHOST_EXPIRY_REMINDER_LEAD_MS) return "wait";
  if (!input.discreet) return "skip_visible";
  return "send";
}
