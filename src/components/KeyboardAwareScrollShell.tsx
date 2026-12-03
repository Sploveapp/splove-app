import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useKeyboardState } from "../hooks/useKeyboardState";
import {
  ensureActiveFormFieldVisibleInKeyboard,
  ensureFormFieldVisibleInKeyboard,
} from "../lib/ensureFormFieldVisibleInKeyboard";

type KeyboardAwareScrollShellProps = {
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
};

/**
 * Conteneur scrollable qui remonte le contenu quand le clavier s'ouvre (Capacitor + web).
 * Centré au repos ; scroll léger + champ actif visible pendant la saisie.
 */
export function KeyboardAwareScrollShell({
  children,
  style,
  className,
}: KeyboardAwareScrollShellProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { keyboardOpen, keyboardHeight } = useKeyboardState({ hideOnDidHide: true });

  useEffect(() => {
    if (keyboardOpen) return;
    const container = scrollRef.current;
    if (!container) return;
    container.scrollTop = 0;
  }, [keyboardOpen]);

  useEffect(() => {
    if (!keyboardOpen || keyboardHeight <= 0) return;
    const container = scrollRef.current;
    if (!container) return;

    const frame = requestAnimationFrame(() => {
      ensureActiveFormFieldVisibleInKeyboard(container, keyboardHeight);
    });
    return () => cancelAnimationFrame(frame);
  }, [keyboardOpen, keyboardHeight]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;

      const run = () => {
        const height = keyboardOpen ? keyboardHeight : 0;
        if (height > 0) {
          ensureFormFieldVisibleInKeyboard(container, target, height);
        }
      };

      requestAnimationFrame(run);
      window.setTimeout(run, 120);
    };

    container.addEventListener("focusin", onFocusIn);
    return () => container.removeEventListener("focusin", onFocusIn);
  }, [keyboardOpen, keyboardHeight]);

  return (
    <div
      ref={scrollRef}
      className={className}
      style={{
        minHeight: "100dvh",
        width: "100%",
        maxWidth: "100%",
        minWidth: 0,
        boxSizing: "border-box",
        overflowY: keyboardOpen ? "auto" : "hidden",
        overflowX: "hidden",
        paddingBottom: keyboardOpen ? keyboardHeight : undefined,
        WebkitOverflowScrolling: "touch",
        ...style,
      }}
    >
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          boxSizing: "border-box",
        }}
      >
        {children}
      </div>
    </div>
  );
}
