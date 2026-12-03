import {
  SPLOVE_NATIVE_BOTTOM_NAV_CONTENT_HEIGHT_VAR,
  SPLOVE_NATIVE_BOTTOM_NAV_LAYOUT_HEIGHT_VAR,
} from "../constants/appBottomNavLayout";
import { usesNativeBottomNavigation } from "./nativeBottomNav";

declare global {
  interface Window {
    __SPLOVE_WEBVIEW_FRAME_HEIGHT__?: number;
  }
}

function readCssPxVar(name: string): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

function rectSummary(el: Element | null | undefined) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    top: Math.round(r.top),
    bottom: Math.round(r.bottom),
    height: Math.round(r.height),
  };
}

/** Logs iOS Move layout — barre native SwiftUI vs cadre WebView vs dernier sport. */
export function logMoveLayoutDiagnostics(context: string): void {
  if (!usesNativeBottomNavigation()) return;

  const vv = window.visualViewport;
  const shell = document.querySelector<HTMLElement>(".splove-app-shell");
  const main = document.querySelector<HTMLElement>(".splove-app-shell__main");
  const moveRoot = document.querySelector<HTMLElement>("[data-move-layout-root]");
  const scrollHost = document.querySelector<HTMLElement>("[data-move-card-scroll]");
  const lastSportRow = scrollHost?.querySelector<HTMLElement>(
    "section:last-of-type .space-y-0\\.5 > *:last-child",
  );
  const reactBottomNav = document.getElementById("splove-bottom-nav");

  const payload = {
    context,
    navSource: reactBottomNav ? "react_splove_bottom_nav" : "swiftui_native_only",
    reactBottomNavVisible: Boolean(reactBottomNav),
    windowInnerHeight: window.innerHeight,
    visualViewportHeight: vv?.height ?? null,
    visualViewportOffsetTop: vv?.offsetTop ?? null,
    webViewFrameHeightPx: window.__SPLOVE_WEBVIEW_FRAME_HEIGHT__ ?? null,
    cssWebViewFrameHeightPx: readCssPxVar("--splove-webview-frame-height"),
    nativeNavFlag: window.__SPLOVE_NATIVE_BOTTOM_NAV__ ?? null,
    cssNativeNavLayoutHeightPx: readCssPxVar(SPLOVE_NATIVE_BOTTOM_NAV_LAYOUT_HEIGHT_VAR),
    cssNativeNavContentHeightPx: readCssPxVar(SPLOVE_NATIVE_BOTTOM_NAV_CONTENT_HEIGHT_VAR),
    safeAreaBottomPx: readCssPxVar("--safe-area-inset-bottom") || null,
    shellClass: shell?.className ?? null,
    rects: {
      shell: rectSummary(shell),
      main: rectSummary(main),
      moveRoot: rectSummary(moveRoot),
      scrollHost: rectSummary(scrollHost),
      lastSportRow: rectSummary(lastSportRow),
      reactBottomNav: rectSummary(reactBottomNav),
    },
    overlapPx:
      lastSportRow && vv
        ? Math.max(0, Math.round(lastSportRow.getBoundingClientRect().bottom - vv.height))
        : null,
  };

  console.log("[MOVE_LAYOUT_DIAG]", payload);
}
