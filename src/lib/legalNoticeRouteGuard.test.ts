import { describe, expect, it } from "vitest";
import {
  isLegalNoticePublicDocumentPath,
  LEGAL_NOTICE_HOLD_ROUTE,
  shouldRedirectProtectedRouteForLegalNotice,
  shouldSuppressNativeBottomNavForLegalNotice,
} from "./legalNoticeRouteGuard";

describe("legalNoticeRouteGuard", () => {
  it("autorise les CGU et la Politique pendant la reconnaissance", () => {
    expect(isLegalNoticePublicDocumentPath("/cgu")).toBe(true);
    expect(isLegalNoticePublicDocumentPath("/privacy")).toBe(true);
    expect(isLegalNoticePublicDocumentPath("/move")).toBe(false);
  });

  it("redirige les routes protégées vers l’écran d’attente", () => {
    expect(shouldRedirectProtectedRouteForLegalNotice("/messages", true)).toBe(true);
    expect(shouldRedirectProtectedRouteForLegalNotice("/profile", true)).toBe(true);
    expect(shouldRedirectProtectedRouteForLegalNotice(LEGAL_NOTICE_HOLD_ROUTE, true)).toBe(false);
    expect(shouldRedirectProtectedRouteForLegalNotice("/messages", false)).toBe(false);
  });

  it("masque la barre native iOS tant que la reconnaissance est requise", () => {
    expect(shouldSuppressNativeBottomNavForLegalNotice(true)).toBe(true);
    expect(shouldSuppressNativeBottomNavForLegalNotice(false)).toBe(false);
  });
});
