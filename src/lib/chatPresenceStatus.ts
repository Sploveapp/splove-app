import { CHAT_COMPOSER_WEB_BOTTOM_CLEARANCE } from "../constants/appBottomNavLayout";

export type ChatPresenceStatusKind = "online" | "minutes" | "today" | "recent" | null;

/** Clearance web uniquement — ne jamais cumuler avec l'inset natif SwiftUI. */
export const CHAT_COMPOSER_BOTTOM_NAV_CLEARANCE = CHAT_COMPOSER_WEB_BOTTOM_CLEARANCE;

/**
 * Statut de présence dérivé uniquement de `last_active_at` (pas de faux système).
 * Sans timestamp fiable → null (rien affiché).
 */
export function resolveChatPresenceStatus(
  lastActiveAt: string | null | undefined,
  nowMs: number = Date.now(),
): { kind: ChatPresenceStatusKind; minutesAgo?: number; timeLabel?: string } {
  if (!lastActiveAt?.trim()) return { kind: null };
  const t = new Date(lastActiveAt).getTime();
  if (!Number.isFinite(t) || t > nowMs + 60_000) return { kind: null };

  const ageMs = nowMs - t;
  if (ageMs <= 20 * 60_000) {
    return { kind: "online" };
  }

  const minutesAgo = Math.max(1, Math.floor(ageMs / 60_000));
  if (minutesAgo < 180) {
    return { kind: "minutes", minutesAgo };
  }

  const activeDay = new Date(t);
  const now = new Date(nowMs);
  const sameDay =
    activeDay.getFullYear() === now.getFullYear() &&
    activeDay.getMonth() === now.getMonth() &&
    activeDay.getDate() === now.getDate();

  if (sameDay) {
    const hh = String(activeDay.getHours()).padStart(2, "0");
    const mm = String(activeDay.getMinutes()).padStart(2, "0");
    return { kind: "today", timeLabel: `${hh}:${mm}` };
  }

  return { kind: "recent" };
}

export function formatChatPresenceLabel(
  lastActiveAt: string | null | undefined,
  t: (key: string, vars?: Record<string, string | number>) => string,
  nowMs: number = Date.now(),
): string | null {
  const status = resolveChatPresenceStatus(lastActiveAt, nowMs);
  if (status.kind === "online") return t("chat_presence_online");
  if (status.kind === "minutes" && status.minutesAgo != null) {
    return t("chat_presence_minutes", { minutes: status.minutesAgo });
  }
  if (status.kind === "today" && status.timeLabel) {
    return t("chat_presence_today", { time: status.timeLabel });
  }
  if (status.kind === "recent") return t("chat_presence_recent");
  return null;
}

export const CHAT_BACK_TO_MOVE_PATH = "/move" as const;

export const CHAT_HEADER_SAFE_AREA_PADDING_TOP =
  "calc(env(safe-area-inset-top, 0px) + 8px)" as const;

export const CHAT_COMPOSER_INNER_PADDING_BOTTOM = "8px" as const;

/** Marge visuelle entre le dernier message et le composer (px). */
export const CHAT_MESSAGES_SCROLL_SAFETY_MARGIN_PX = 12;

export const CHAT_KEYBOARD_OPEN_THRESHOLD_PX = 50;

export function isChatKeyboardOpenInset(keyboardInsetPx: number): boolean {
  return keyboardInsetPx >= CHAT_KEYBOARD_OPEN_THRESHOLD_PX;
}

export type ChatConversationInsets = {
  /** Réserve sous le shell pour bottom nav ou clavier (flex — une seule couche). */
  shellPaddingBottomPx: number;
  composerPaddingBottom: string;
  /** Marge interne sous le fil (composer hors scroll en flex). */
  messagesScrollPaddingBottomPx: number;
};

/**
 * Layout conversation — pas de clearance bottom nav (barre absente sur `/chat/:id`).
 * shellPaddingBottomPx = clavier uniquement ; safe area via composerPaddingBottom.
 */
export function resolveChatConversationInsets(input: {
  keyboardOpen: boolean;
  keyboardHeightPx: number;
}): ChatConversationInsets {
  const keyboardOpen = input.keyboardOpen;

  return {
    shellPaddingBottomPx: keyboardOpen ? Math.max(0, input.keyboardHeightPx) : 0,
    composerPaddingBottom: keyboardOpen
      ? CHAT_COMPOSER_INNER_PADDING_BOTTOM
      : `max(${CHAT_COMPOSER_INNER_PADDING_BOTTOM}, env(safe-area-inset-bottom, 0px))`,
    messagesScrollPaddingBottomPx: CHAT_MESSAGES_SCROLL_SAFETY_MARGIN_PX,
  };
}

/** @deprecated Utiliser {@link resolveChatConversationInsets}. */
export function resolveChatComposerBottomOffset(keyboardInsetPx: number): {
  composerPaddingBottom: string;
  conversationPaddingBottom: string;
} {
  const keyboardOpen = isChatKeyboardOpenInset(keyboardInsetPx);
  return {
    composerPaddingBottom: CHAT_COMPOSER_INNER_PADDING_BOTTOM,
    conversationPaddingBottom: keyboardOpen ? `${keyboardInsetPx}px` : "0px",
  };
}
