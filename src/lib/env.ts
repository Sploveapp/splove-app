function trimEnv(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v || undefined;
}

/** Résolution explicite — build production (Capacitor iOS) ≠ dev web local par défaut. */
export function resolveAppEnv(): string {
  const explicit = trimEnv(import.meta.env.VITE_APP_ENV);
  if (explicit) return explicit;
  return import.meta.env.PROD ? "production" : "local";
}

export const env = {
  supabaseUrl: trimEnv(import.meta.env.VITE_SUPABASE_URL),
  supabaseAnonKey: trimEnv(import.meta.env.VITE_SUPABASE_ANON_KEY),
  appEnv: resolveAppEnv(),
  veriffPublicKey: import.meta.env.VITE_VERIFF_PUBLIC_KEY ?? null,
  googleIosClientId: trimEnv(import.meta.env.VITE_GOOGLE_IOS_CLIENT_ID),
  googleWebClientId: trimEnv(import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID),
} as const;

export const hasSupabaseEnv = Boolean(env.supabaseUrl && env.supabaseAnonKey);

export const hasGoogleNativeIosEnv = Boolean(env.googleIosClientId && env.googleWebClientId);

/** Android native Google : Client ID Web (audience idToken pour Supabase) — pas de secret. */
export const hasGoogleNativeAndroidEnv = Boolean(env.googleWebClientId);
