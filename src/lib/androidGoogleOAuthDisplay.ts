import { Capacitor } from "@capacitor/core";
import { isGoogleOAuthNativePlatform } from "./authRedirect";
import { isOauthProcessingLocked } from "./oauthCallbackLock";
import {
  beginPostOAuthSplash,
  isPostOAuthSplashActive,
  isPostOAuthSplashRequested,
} from "./postOAuthSplash";
import { isOAuthBrowserOpen } from "./oauthBrowserOpenState";
import {
  logOAuthMaskHide,
  logOAuthMaskShow,
  windowLocationHasTechnicalOAuthUrl,
} from "./oauthVisualMask";
import {
  awaitGoogleSignInOverlayPaint,
  hideGoogleSignInOverlay,
  isGoogleSignInOverlayMounted,
  showGoogleSignInOverlay,
} from "./googleSignInOverlay";
import {
  hideAndroidGoogleOAuthMask,
  showAndroidGoogleOAuthMask,
} from "./androidGoogleOAuthMask";
import { isAndroidGoogleNativeEnabled } from "./googleNativeSignIn";

/** Flux Google OAuth navigateur / deep link sur Capacitor Android (hors iOS, hors web). */
export function isAndroidGoogleOAuthBrowserFlow(): boolean {
  return isGoogleOAuthNativePlatform() && isAndroidGoogleNativeEnabled();
}

let androidOAuthConnectingVisible = false;

export function isAndroidGoogleOAuthConnectingVisible(): boolean {
  return androidOAuthConnectingVisible || isGoogleSignInOverlayMounted();
}

function shouldDeferAndroidOAuthMaskHide(_trigger: string): boolean {
  if (isOauthProcessingLocked()) return true;
  if (isOAuthBrowserOpen()) return true;
  if (windowLocationHasTechnicalOAuthUrl()) return true;
  if (isPostOAuthSplashRequested() || isPostOAuthSplashActive()) return true;
  return false;
}

/** Affiche « Connexion sécurisée… » dans SPLove avant OAuth (Android uniquement). */
export async function showAndroidGoogleOAuthConnectingOverlay(): Promise<void> {
  if (!isAndroidGoogleOAuthBrowserFlow()) return;
  androidOAuthConnectingVisible = true;
  beginPostOAuthSplash();
  logOAuthMaskShow("android_google_oauth_connecting");
  showGoogleSignInOverlay();
  await showAndroidGoogleOAuthMask();
  await awaitGoogleSignInOverlayPaint();
  console.log("ANDROID_GOOGLE_OAUTH_DISPLAY_SHOW");
}

type HideAndroidGoogleOAuthConnectingOverlayOptions = { force?: boolean };

/**
 * Masque l’overlay quand session / profil / route sont prêts (ou forçage erreur).
 */
export function hideAndroidGoogleOAuthConnectingOverlay(
  trigger: string,
  options?: HideAndroidGoogleOAuthConnectingOverlayOptions,
): void {
  if (Capacitor.getPlatform() !== "android" && !isAndroidGoogleNativeEnabled()) return;
  if (!options?.force && shouldDeferAndroidOAuthMaskHide(trigger)) {
    logOAuthMaskShow("hide_deferred_android", {
      trigger,
      oauthProcessingLocked: isOauthProcessingLocked(),
      oauthBrowserOpen: isOAuthBrowserOpen(),
      technicalOAuthUrl: windowLocationHasTechnicalOAuthUrl(),
      postOAuthSplashRequested: isPostOAuthSplashRequested(),
      postOAuthSplashActive: isPostOAuthSplashActive(),
    });
    return;
  }
  if (!androidOAuthConnectingVisible && !isGoogleSignInOverlayMounted()) return;
  androidOAuthConnectingVisible = false;
  if (options?.force) {
    hideGoogleSignInOverlay(trigger, { force: true });
  } else {
    hideGoogleSignInOverlay(trigger);
  }
  void hideAndroidGoogleOAuthMask();
  logOAuthMaskHide(trigger);
  console.log("ANDROID_GOOGLE_OAUTH_DISPLAY_HIDE", { trigger });
}

/** Test helper */
export function resetAndroidGoogleOAuthDisplayForTests(): void {
  androidOAuthConnectingVisible = false;
}