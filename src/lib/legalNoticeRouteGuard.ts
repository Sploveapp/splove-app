/** Route protégée affichée comme écran d’attente pendant la reconnaissance juridique. */
export const LEGAL_NOTICE_HOLD_ROUTE = "/move";

const LEGAL_NOTICE_PUBLIC_DOCUMENT_PATHS = new Set(["/cgu", "/privacy"]);

export function isLegalNoticePublicDocumentPath(pathname: string): boolean {
  return LEGAL_NOTICE_PUBLIC_DOCUMENT_PATHS.has(pathname);
}

/** Redirige toute route protégée non autorisée vers l’écran d’attente. */
export function shouldRedirectProtectedRouteForLegalNotice(
  pathname: string,
  needsNotice: boolean,
): boolean {
  if (!needsNotice) return false;
  if (pathname === LEGAL_NOTICE_HOLD_ROUTE) return false;
  return true;
}

/** Masque la barre native iOS pendant le parcours juridique obligatoire. */
export function shouldSuppressNativeBottomNavForLegalNotice(needsNotice: boolean): boolean {
  return needsNotice;
}
