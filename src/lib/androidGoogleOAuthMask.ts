import { Capacitor, registerPlugin } from "@capacitor/core";

interface SploveAndroidOAuthMaskPlugin {
  showConnecting(): Promise<void>;
  hide(): Promise<void>;
}

const SploveAndroidOAuthMask = registerPlugin<SploveAndroidOAuthMaskPlugin>(
  "SploveAndroidOAuthMask",
);

function isAndroidNative(): boolean {
  return Capacitor.getPlatform() === "android";
}

/** Masque natif Android uniquement. Aucun appel sur iOS. */
export async function showAndroidGoogleOAuthMask(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await SploveAndroidOAuthMask.showConnecting();
  } catch {
    /* plugin absent */
  }
}

/** Retire le masque Android. Aucun appel sur iOS. */
export async function hideAndroidGoogleOAuthMask(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await SploveAndroidOAuthMask.hide();
  } catch {
    /* plugin absent */
  }
}
