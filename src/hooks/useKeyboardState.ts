import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { useEffect, useState } from "react";
import { CHAT_KEYBOARD_OPEN_THRESHOLD_PX } from "../lib/chatConversationKeyboardShell";

export type KeyboardState = {
  keyboardOpen: boolean;
  keyboardHeight: number;
};

export type UseKeyboardStateOptions = {
  /** Attendre keyboardDidHide avant de retirer le padding — évite le saut visuel à la fermeture. */
  hideOnDidHide?: boolean;
};

/** Détection clavier — Capacitor Keyboard sur natif, visualViewport en fallback web. */
export function useKeyboardState(options: UseKeyboardStateOptions = {}): KeyboardState {
  const { hideOnDidHide = false } = options;
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) {
      const viewport = window.visualViewport;
      if (!viewport) return;

      const sync = () => {
        const gap = Math.max(
          0,
          Math.round(window.innerHeight - viewport.height - viewport.offsetTop),
        );
        const open = gap >= CHAT_KEYBOARD_OPEN_THRESHOLD_PX;
        setKeyboardOpen(open);
        setKeyboardHeight(open ? gap : 0);
      };

      sync();
      viewport.addEventListener("resize", sync);
      viewport.addEventListener("scroll", sync);
      window.addEventListener("resize", sync);
      return () => {
        viewport.removeEventListener("resize", sync);
        viewport.removeEventListener("scroll", sync);
        window.removeEventListener("resize", sync);
      };
    }

    const handles: PluginListenerHandle[] = [];
    let disposed = false;

    const applyShow = (height: number) => {
      const safe = Math.max(0, Math.round(height));
      setKeyboardOpen(true);
      setKeyboardHeight(safe);
    };

    const applyHide = () => {
      setKeyboardOpen(false);
      setKeyboardHeight(0);
    };

    void (async () => {
      if (disposed) return;

      handles.push(
        await Keyboard.addListener("keyboardWillShow", (info) => {
          applyShow(info.keyboardHeight);
        }),
      );
      handles.push(
        await Keyboard.addListener("keyboardDidShow", (info) => {
          applyShow(info.keyboardHeight);
        }),
      );

      if (hideOnDidHide) {
        handles.push(
          await Keyboard.addListener("keyboardDidHide", () => {
            applyHide();
          }),
        );
      } else {
        handles.push(
          await Keyboard.addListener("keyboardWillHide", () => {
            applyHide();
          }),
        );
        handles.push(
          await Keyboard.addListener("keyboardDidHide", () => {
            applyHide();
          }),
        );
      }
    })();

    return () => {
      disposed = true;
      void Promise.all(handles.map((handle) => handle.remove()));
    };
  }, [hideOnDidHide]);

  return { keyboardOpen, keyboardHeight };
}
