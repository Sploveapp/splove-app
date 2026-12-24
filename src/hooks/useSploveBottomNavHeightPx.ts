import { useEffect, useState } from "react";
import {
  SPLOVE_BOTTOM_NAV_HEIGHT_VAR,
  SPLOVE_NATIVE_BOTTOM_NAV_LAYOUT_HEIGHT_VAR,
} from "../constants/appBottomNavLayout";
import { CHAT_KEYBOARD_SHELL_EVENT } from "../lib/chatConversationKeyboardShell";
import {
  isNativeBottomNavViewportInsetActive,
  usesNativeBottomNavigation,
} from "../lib/nativeBottomNav";

function readCssPxVar(name: string, el: Element = document.documentElement): number {
  const raw = getComputedStyle(el).getPropertyValue(name).trim();
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Occupation basse réelle de la barre web (top → bas viewport), 0 si masquée ou native inset. */
export function measureSploveBottomNavOccupiedPx(): number {
  if (isNativeBottomNavViewportInsetActive()) return 0;

  const host = document.querySelector<HTMLElement>(".splove-app-shell__bottom-nav");
  if (host) {
    const cs = getComputedStyle(host);
    const hidden =
      cs.display === "none" ||
      cs.visibility === "hidden" ||
      Number.parseFloat(cs.opacity) < 0.05 ||
      cs.pointerEvents === "none";
    if (!hidden) {
      const rect = host.getBoundingClientRect();
      if (rect.height > 0 && rect.top < window.innerHeight) {
        return Math.max(0, Math.round(window.innerHeight - rect.top));
      }
    }
  }

  const fromRoot = readCssPxVar(SPLOVE_BOTTOM_NAV_HEIGHT_VAR);
  if (fromRoot > 0) return fromRoot;

  const shell = document.querySelector(".splove-app-shell");
  if (shell) {
    const fromShell = readCssPxVar(SPLOVE_BOTTOM_NAV_HEIGHT_VAR, shell);
    if (fromShell > 0) return fromShell;
  }

  const navEl = document.getElementById("splove-bottom-nav");
  if (navEl && navEl.offsetHeight > 0) return navEl.offsetHeight;

  return readCssPxVar(SPLOVE_NATIVE_BOTTOM_NAV_LAYOUT_HEIGHT_VAR);
}

/** @deprecated Préférer {@link measureSploveBottomNavOccupiedPx}. */
export function readSploveBottomNavLayoutHeightPx(): number {
  return measureSploveBottomNavOccupiedPx();
}

export function readSploveBottomNavClearancePx(): number {
  if (isNativeBottomNavViewportInsetActive()) return 0;
  return measureSploveBottomNavOccupiedPx();
}

function syncBottomNavLayoutState(): {
  clearancePx: number;
  nativeViewportBottomInsetActive: boolean;
} {
  const nativeViewportBottomInsetActive = isNativeBottomNavViewportInsetActive();
  return {
    nativeViewportBottomInsetActive,
    clearancePx: nativeViewportBottomInsetActive ? 0 : measureSploveBottomNavOccupiedPx(),
  };
}

export function useSploveBottomNavHeightPx(): number {
  return useSploveBottomNavLayout().clearancePx;
}

export function useSploveBottomNavLayout(): {
  clearancePx: number;
  nativeViewportBottomInsetActive: boolean;
} {
  const [state, setState] = useState(() =>
    typeof document === "undefined"
      ? { clearancePx: 0, nativeViewportBottomInsetActive: false }
      : syncBottomNavLayoutState(),
  );

  useEffect(() => {
    const sync = () => setState(syncBottomNavLayoutState());
    sync();

    window.addEventListener("resize", sync);
    window.addEventListener(CHAT_KEYBOARD_SHELL_EVENT, sync);
    window.addEventListener("splove-native-bottom-nav-metrics", sync);

    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", sync);
    viewport?.addEventListener("scroll", sync);

    const navHost = document.querySelector<HTMLElement>(".splove-app-shell__bottom-nav");
    let ro: ResizeObserver | null = null;
    if (navHost && !usesNativeBottomNavigation()) {
      ro = new ResizeObserver(sync);
      ro.observe(navHost);
    }

    const styleObserver = new MutationObserver(sync);
    styleObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });

    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener(CHAT_KEYBOARD_SHELL_EVENT, sync);
      window.removeEventListener("splove-native-bottom-nav-metrics", sync);
      viewport?.removeEventListener("resize", sync);
      viewport?.removeEventListener("scroll", sync);
      ro?.disconnect();
      styleObserver.disconnect();
    };
  }, []);

  return state;
}
