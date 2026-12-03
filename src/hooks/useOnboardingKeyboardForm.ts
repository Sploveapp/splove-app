import { useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from "react";
import { useKeyboardState } from "./useKeyboardState";
import {
  ensureActiveFormFieldVisibleInKeyboard,
  ensureFormFieldVisibleInKeyboard,
} from "../lib/ensureFormFieldVisibleInKeyboard";

const KEYBOARD_FOCUS_RETRY_MS = [120, 280] as const;

function isKeyboardFormField(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return false;
  if (target.type === "checkbox" || target.type === "file" || target.type === "radio") return false;
  return true;
}

export type OnboardingKeyboardForm = {
  scrollRef: RefObject<HTMLDivElement>;
  footerKeyboardStyle: CSSProperties | undefined;
};

/**
 * Gestion clavier globale pour le formulaire onboarding (zone scroll + footer fixe).
 * Remonte le footer au-dessus du clavier et garde le champ actif visible dans le scroll.
 */
export function useOnboardingKeyboardForm(): OnboardingKeyboardForm {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { keyboardOpen, keyboardHeight } = useKeyboardState({ hideOnDidHide: true });
  const keyboardOpenRef = useRef(keyboardOpen);
  const keyboardHeightRef = useRef(keyboardHeight);
  keyboardOpenRef.current = keyboardOpen;
  keyboardHeightRef.current = keyboardHeight;

  useLayoutEffect(() => {
    if (!keyboardOpen || keyboardHeight <= 0) return;
    const container = scrollRef.current;
    if (!container) return;
    ensureActiveFormFieldVisibleInKeyboard(container, keyboardHeight);
  }, [keyboardOpen, keyboardHeight]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!isKeyboardFormField(target)) return;

      const scrollFocusedField = () => {
        const height = keyboardOpenRef.current ? keyboardHeightRef.current : 0;
        if (height <= 0) return;
        ensureFormFieldVisibleInKeyboard(container, target, height);
      };

      requestAnimationFrame(scrollFocusedField);
      for (const delay of KEYBOARD_FOCUS_RETRY_MS) {
        window.setTimeout(scrollFocusedField, delay);
      }
    };

    container.addEventListener("focusin", onFocusIn);
    return () => container.removeEventListener("focusin", onFocusIn);
  }, []);

  const footerKeyboardStyle =
    keyboardOpen && keyboardHeight > 0 ? { marginBottom: keyboardHeight } : undefined;

  return { scrollRef, footerKeyboardStyle };
}
