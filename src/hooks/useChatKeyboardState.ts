import { useKeyboardState, type KeyboardState } from "./useKeyboardState";

export type ChatKeyboardState = KeyboardState;

/** Détection clavier — Capacitor Keyboard sur iOS natif, visualViewport en fallback web. */
export function useChatKeyboardState(): ChatKeyboardState {
  return useKeyboardState();
}
