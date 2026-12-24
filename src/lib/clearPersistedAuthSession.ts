const AUTH_STORAGE_KEY = "splove-auth";

function removeWebAuthKeys(): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
    window.localStorage.removeItem(`${AUTH_STORAGE_KEY}-code-verifier`);
    return true;
  } catch {
    return false;
  }
}

function isNativeCapacitorRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/**
 * Efface la session persistée (localStorage et, sur iOS/Android, Capacitor Preferences).
 * À appeler après une suppression Auth confirmée, même si `signOut` renvoie une erreur.
 */
export async function clearPersistedAuthSession(): Promise<boolean> {
  const webOk = removeWebAuthKeys();
  if (!isNativeCapacitorRuntime()) return webOk;

  try {
    const { Preferences } = await import("@capacitor/preferences");
    const { keys } = await Preferences.keys();
    const matches = keys.filter((key) => key.includes(AUTH_STORAGE_KEY));
    await Promise.all(matches.map((key) => Preferences.remove({ key })));
    await Preferences.remove({ key: AUTH_STORAGE_KEY });
    await Preferences.remove({ key: `${AUTH_STORAGE_KEY}-code-verifier` });
    return webOk;
  } catch (error) {
    console.warn("[accountDeletion] Preferences clear failed", error);
    return false;
  }
}
