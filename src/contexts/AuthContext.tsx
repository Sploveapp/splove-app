import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import {
  isServerAccountDeletedStatus,
  readAccountDeletionStatus,
  shouldBlockProfileRecreation,
} from "../lib/accountDeletionGuard";
import { clearPersistedAuthSession } from "../lib/clearPersistedAuthSession";
import { ensureProfileRowForAuthUserId } from "../lib/authProfileSync";
import { normalizeProfileRowCanonicalPhotos } from "../lib/onboardingProfilePhotos";
import { isNativeCapacitorApp } from "../lib/authRedirect";
import {
  AUTH_BOOTSTRAP_MAX_MS,
  AUTH_PROFILE_BOOTSTRAP_MAX_MS,
  AUTH_PROFILE_FETCH_MAX_ATTEMPTS,
  PROFILE_FETCH_FAST_MS,
  PROFILE_LOAD_TIERS_FAST_AUTH,
  mergeOptionalProfileFields,
  selectProfilesFirstMatch,
} from "../lib/profileSelect";
import { onMovePhotoAuthSessionChange } from "../lib/moveProfilePhotoSession";
import {
  isRedundantSessionRefreshEvent,
  isRetryableNetworkError,
  sameAuthUserId,
} from "../lib/authNetwork";
import { mergeAdaptedOpennessFields } from "../lib/profileAdaptedOpenness";
import { registerAuthSessionSyncHandler } from "../lib/authSessionSyncBridge";
import {
  mergeAuthProfileRow,
  mergeProfileScreenRowPreservingPhotos,
} from "../lib/profileScreenHydrate";
import { deferSecondaryWork } from "../lib/deferSecondaryWork";
import { resolveAppShellState, type AppShellState } from "../lib/appShellState";
import {
  resolveProfileReadAvailability,
  shouldCreateEmptyProfile,
} from "../lib/bootRouteDecision";
import type { AppProfile } from "../lib/appProfile";
import { isProfileRecord } from "../lib/appProfile";
import { isProfileReadyForDiscover } from "../lib/onboardingDiscoverReadiness";
import { DISCOVER_BETA_SIMPLE_PIPELINE } from "../lib/discoverBetaPipeline";

import type { User, Session } from "@supabase/supabase-js";
import { clearAllOAuthSessionLocks, isOAuthCallbackInProgress, isOauthProcessingLocked } from "../lib/oauthCallbackLock";
import { formatAuthStateChangeLog } from "../lib/oauthLogSanitize";
import { tryExitOAuthLoadingAfterProfileReady } from "../lib/oauthProfileReadyExit";
import {
  logOAuthSessionReceived,
  logOAuthUserReceived,
} from "../lib/oauthSessionRecoveryDiag";
import { isPasswordRecoveryFlowActive, markPasswordRecoveryFlowActive } from "../lib/passwordRecoveryDeepLink";

export type Profile = {
  id: string;
  first_name: string | null;
  birth_date?: string | null;
  gender?: string | null;
  looking_for?: string | null;
  meet_pref?: string | null;
  intent?: string | null;
  accepted_terms_at?: string | null;
  accepted_privacy_at?: string | null;
  portrait_url?: string | null;
  fullbody_url?: string | null;
  main_photo_url?: string | null;
  profile_completed: boolean;
  /** Voir migration `008_profiles_photo_verification` — mis à jour via Veriff / équipe. */
  is_photo_verified?: boolean | null;
  /** Détail par photo — migration `043_profile_photo_validation_statuses`. */
  portrait_photo_status?: string | null;
  body_photo_status?: string | null;
  photo_status?: string | null;
  identity_verified?: boolean | null;
  veriff_status?: string | null;
  portrait_rejection_code?: string | null;
  body_rejection_code?: string | null;
  /** Âge préféré pour Discover — migrations `101_profiles_preferred_age_range.sql`. */
  preferred_age_min?: number | null;
  preferred_age_max?: number | null;
  /** Modération automatique (slots 1 = portrait, 2 = corps) — migration 058. */
  photo1_status?: string | null;
  photo2_status?: string | null;
  photo_moderation_overall?: string | null;
  is_under_review?: boolean | null;
  moderation_strikes_count?: number | null;
  /** Activités adaptées — optionnel, voir migrations 005, 094. */
  needs_adapted_activities?: boolean | null;
  /** Ouverture à une pratique adaptée (codes onboarding), migration 094. */
  open_to_adapted_activities?: string | null;
  [key: string]: unknown;
};

type AuthState = {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  isProfileComplete: boolean;
  profileIncompleteReason: string | null;
  /** True after the first bootstrap (getSession + optional OAuth wait) — distinct from « no user ». */
  isAuthInitialized: boolean;
  isLoading: boolean;
  /** True while the initial / refetch of `profile` is in flight. Never used for session/auth. */
  isProfileLoading: boolean;
  /** True après le premier fetch profil terminé (succès ou absence confirmée). */
  profileBootstrapSettled: boolean;
  error: string | null;
  /** Recharge le profil depuis Supabase ; n’efface pas le profil en cache si la lecture échoue. */
  /** État shell global (splash / skeleton / contenu). */
  appShell: AppShellState;
  refetchProfile: () => Promise<Profile | null>;
  /** Met à jour le profil depuis une ligne serveur (ex. retour d’upsert onboarding), avec flushSync. */
  commitProfileRow: (row: unknown) => void;
  /** Re-lit la session Supabase et met à jour `user` / `session` de façon synchrone. Retourne false si aucun utilisateur. */
  syncAuthSession: () => Promise<boolean>;
  isSigningOut: boolean;
  signOut: (options?: { scope?: "global" | "local" | "others" }) => Promise<void>;
  /**
   * Après suppression Auth confirmée : vide la session React et le stockage local,
   * sans redirection vers `/` (l’écran de connexion affiche le résultat).
   */
  finishDeletedAccountSession: () => Promise<{ storageCleared: boolean }>;
  /** Compte encore actif, profil absent à cause d’une suppression non aboutie. */
  accountDeletionHold: boolean;
  /** Lecture profil échouée. La session reste en place, l’onboarding ne s’ouvre pas. */
  profileReadFailed: boolean;
  retryProfileLoad: () => void;
  profileLoadError: string | null;
};

const AuthContext = createContext<AuthState | null>(null);

/** Même promesse : sync session client (getSession) dans `syncAuthSession`. */
const SESSION_SYNC_RACE_MS = 6_000;

function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve) => {
    const t = window.setTimeout(() => resolve("timeout"), ms);
    void promise.then(
      (v) => {
        window.clearTimeout(t);
        resolve(v);
      },
      () => {
        window.clearTimeout(t);
        resolve("timeout");
      },
    );
  });
}

function profileRowToProfile(row: AppProfile): Profile {
  return {
    ...row,
    profile_completed: row.profile_completed === true,
    is_photo_verified: !!(row as { is_photo_verified?: boolean | null }).is_photo_verified,
  } as Profile;
}

/**
 * Lecture `profiles` en cascade (tiers) : schéma Render partiel → pas de 400 bloquant,
 * la décision auth repose sur un noyau présent dans les paliers bas (flags + id).
 */
type ProfileLoad = {
  profile: Profile | null;
  deletionHold: boolean;
  availability: "loaded" | "confirmed_missing" | "read_failed";
};

function profileLoad(
  profile: Profile | null,
  deletionHold = false,
  availability: ProfileLoad["availability"] = profile ? "loaded" : "confirmed_missing",
): ProfileLoad {
  return { profile, deletionHold, availability };
}

async function fetchProfileCore(
  userId: string,
  tiers: string[],
  logLabel: string,
  isCancelled: () => boolean = () => false,
): Promise<ProfileLoad> {
  const runTiers = () => selectProfilesFirstMatch(supabase, userId, tiers, logLabel);

  let { data, usedSelect, lastError } = await runTiers();

  const availability = resolveProfileReadAvailability({
    hasRow: Boolean(data),
    readError: Boolean(lastError),
    timedOut: isCancelled(),
  });
  if (!shouldCreateEmptyProfile(availability)) {
    if (availability === "read_failed") {
      console.warn("[AuthContext] fetchProfile: lecture interrompue, profil non recréé", {
        timedOut: isCancelled(),
        code: lastError?.code ?? null,
      });
      return profileLoad(null, false, "read_failed");
    }
  } else if (!data) {
    const deletionStatus = await readAccountDeletionStatus(userId);
    if (isServerAccountDeletedStatus(deletionStatus)) {
      console.warn("[AuthContext] fetchProfile — compte déjà supprimé, fermeture de session");
      try {
        await supabase.auth.stopAutoRefresh();
      } catch {
        /* client sans refresh actif */
      }
      await clearPersistedAuthSession();
      await supabase.auth.signOut({ scope: "local" });
      await clearPersistedAuthSession();
      return profileLoad(null, false);
    }
    if (shouldBlockProfileRecreation(deletionStatus)) {
      console.warn("[AuthContext] fetchProfile — suppression incomplète, profil non recréé");
      return profileLoad(null, true);
    }
    if (isCancelled()) {
      return profileLoad(null, false, "read_failed");
    }
    const created = await ensureProfileRowForAuthUserId(userId);
    if (created && !isCancelled()) {
      const again = await runTiers();
      data = again.data;
      usedSelect = again.usedSelect;
      lastError = again.lastError;
    }
  }

  if (!data) {
    if (lastError || isCancelled()) {
      console.warn("[AuthContext] fetchProfile: lecture en échec, profil non recréé", {
        code: lastError?.code ?? null,
      });
      return profileLoad(null, false, "read_failed");
    }
    if (import.meta.env.DEV) {
      console.log("[PROFILE_CORE_LOAD_FAILED]", {
        context: "[AuthContext] fetchProfile",
        userId: userId.slice(0, 8) + "…",
        message: "no_row",
        code: null,
      });
    }
    console.warn("[AuthContext] fetchProfile: no row after cascade", {
      lastError: null,
      code: null,
    });
    return profileLoad(null, false, "confirmed_missing");
  }

  if (import.meta.env.DEV) {
    console.log("[PROFILE_CORE_LOAD_OK]", {
      context: "[AuthContext] fetchProfile",
      userId: userId.slice(0, 8) + "…",
    });
  }

  console.debug("[AuthContext] fetchProfile tier used", {
    usedSelectSample: usedSelect ? usedSelect.slice(0, 100) + (usedSelect.length > 100 ? "…" : "") : null,
  });

  if (!isProfileRecord(data)) {
    if (import.meta.env.DEV) {
      console.log("[PROFILE_CORE_LOAD_FAILED]", {
        context: "[AuthContext] fetchProfile invalid row shape",
        userId: userId.slice(0, 8) + "…",
      });
    }
    console.warn("[AuthContext] fetchProfile: unexpected profile row shape");
    return profileLoad(null, false);
  }

  const normalized =
    normalizeProfileRowCanonicalPhotos(data as Record<string, unknown>, supabase) ??
    (data as Record<string, unknown>);

  return profileLoad(profileRowToProfile(normalized as AppProfile), false);
}

async function enrichProfileOptionalFields(userId: string, base: Profile): Promise<Profile> {
  try {
    const raced = await Promise.race([
      Promise.all([
        mergeOptionalProfileFields(supabase, userId),
        mergeAdaptedOpennessFields(supabase, userId),
      ]),
      new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 2_000);
      }),
    ]);
    if (raced === null) {
      console.warn("[AuthContext] enrichProfileOptionalFields timeout — skipped");
      return base;
    }
    const [extra, adapted] = raced;
    const merged = { ...base };
    if (extra && typeof extra === "object") {
      Object.assign(merged, extra);
    }
    if (adapted && typeof adapted === "object") {
      Object.assign(merged, adapted);
    }
    return merged;
  } catch (e) {
    console.warn("[AuthContext] enrichProfileOptionalFields error — skipped", e);
    return base;
  }
}

async function fetchProfileFastWithTimeout(userId: string): Promise<ProfileLoad> {
  let timedOut = false;
  const raced = await Promise.race([
    fetchProfileCore(
      userId,
      PROFILE_LOAD_TIERS_FAST_AUTH,
      "[AuthContext] fetchProfile fast",
      () => timedOut,
    ),
    new Promise<ProfileLoad>((resolve) => {
      window.setTimeout(() => {
        timedOut = true;
        resolve(profileLoad(null, false, "read_failed"));
      }, PROFILE_FETCH_FAST_MS);
    }),
  ]);
  return raced;
}

async function fetchProfileFastWithRetry(userId: string): Promise<ProfileLoad> {
  let last = profileLoad(null, false, "read_failed");
  for (let attempt = 1; attempt <= AUTH_PROFILE_FETCH_MAX_ATTEMPTS; attempt++) {
    try {
      last = await fetchProfileFastWithTimeout(userId);
      if (last.profile?.id || last.deletionHold || last.availability === "confirmed_missing") {
        return last;
      }
    } catch (e) {
      last = profileLoad(null, false, "read_failed");
      console.warn("[AuthContext] profile fetch retry", {
        attempt,
        userId: userId.slice(0, 8),
        retryable: isRetryableNetworkError(e),
      });
    }
    if (last.availability !== "read_failed" || attempt >= AUTH_PROFILE_FETCH_MAX_ATTEMPTS) {
      return last;
    }
    await new Promise((r) => window.setTimeout(r, 400));
  }
  return last;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAuthInitialized, setIsAuthInitialized] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const [isProfileLoading, setIsProfileLoading] = useState(false);
  const [profileBootstrapSettled, setProfileBootstrapSettled] = useState(false);
  /** Incrémenté à chaque loadProfile — ignore les réponses obsolètes. */
  const profileLoadGenRef = useRef(0);
  /** Évite les fetch profil concurrents / boucles. */
  const fetchProfileInFlightRef = useRef(false);
  /** Dernier utilisateur pour lequel un profil non vide a été chargé avec succès (garde boucle session). */
  const lastLoadedUserIdRef = useRef<string | null>(null);
  /** Copie synchrone de `profile` pour les gardes dans les effets (évite re-fetch si déjà OK). */
  const profileRef = useRef<Profile | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const signOutInFlightRef = useRef(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [accountDeletionHold, setAccountDeletionHold] = useState(false);
  const [profileReadFailed, setProfileReadFailed] = useState(false);

  useEffect(() => {
    console.log("[AuthContext] global loading", isLoading ? "start" : "end");
  }, [isLoading]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const loadProfile = useCallback((userId: string) => {
    if (!userId) {
      setIsProfileLoading(false);
      setProfile(null);
      lastLoadedUserIdRef.current = null;
      return;
    }
    if (fetchProfileInFlightRef.current) return;

    fetchProfileInFlightRef.current = true;
    const gen = ++profileLoadGenRef.current;
    setProfileReadFailed(false);
    setProfileLoadError(null);
    setProfileBootstrapSettled(false);
    setIsProfileLoading(false);

    void (async () => {
      try {
        const loaded = await fetchProfileFastWithRetry(userId);
        if (gen !== profileLoadGenRef.current) return;
        setAccountDeletionHold(loaded.deletionHold);
        const fast = loaded.profile;
        const keepCachedProfile = profileRef.current?.id === userId;
        const readFailed = loaded.availability === "read_failed" && !fast?.id && !keepCachedProfile;
        setProfileReadFailed(readFailed);
        setProfileLoadError(readFailed ? "profile_read_failed" : null);
        if (loaded.deletionHold) {
          setProfile(null);
          lastLoadedUserIdRef.current = null;
        }

        if (fast?.id) {
          setProfileLoadError(null);
          lastLoadedUserIdRef.current = fast.id;
          setProfile((prev) =>
            profileRowToProfile(
              mergeAuthProfileRow(
                prev as Record<string, unknown> | null,
                fast as unknown as Record<string, unknown>,
              ) as AppProfile,
            ),
          );
          console.log("AUTH_PROFILE_READY", { userId: fast.id.slice(0, 8) });
          void tryExitOAuthLoadingAfterProfileReady(
            fast as unknown as Record<string, unknown>,
            userId,
          );
        }
        if (!DISCOVER_BETA_SIMPLE_PIPELINE && fast?.id) {
          deferSecondaryWork(() => {
            void enrichProfileOptionalFields(userId, fast)
              .then((enriched) => {
                if (gen !== profileLoadGenRef.current) return;
                setProfile((prev) =>
                  profileRowToProfile(
                    mergeAuthProfileRow(
                      prev as Record<string, unknown> | null,
                      enriched as unknown as Record<string, unknown>,
                    ) as AppProfile,
                  ),
                );
              })
              .catch(() => undefined);
          }, 5_000);
        }
      } catch (e) {
        console.warn("[AuthContext] profile load error", e);
        if (gen === profileLoadGenRef.current && profileRef.current?.id !== userId) {
          setProfileReadFailed(true);
          setProfileLoadError("profile_read_failed");
        }
      } finally {
        fetchProfileInFlightRef.current = false;
        setProfileBootstrapSettled(true);
        setIsProfileLoading(false);
      }
    })();
  }, []);

  const commitProfileRow = useCallback((row: unknown) => {
    if (!isProfileRecord(row)) {
      console.error("[AuthContext] commitProfileRow: valeur invalide (pas un profil)", row);
      return;
    }
    const normalized = profileRowToProfile(row);
    if (normalized.id) {
      lastLoadedUserIdRef.current = normalized.id;
    }
    flushSync(() => {
      setProfile((prev) => {
        if (!prev?.id || prev.id !== normalized.id) {
          return normalized;
        }
        const merged = mergeProfileScreenRowPreservingPhotos(
          prev as Record<string, unknown>,
          normalized as Record<string, unknown>,
        );
        return profileRowToProfile(merged as AppProfile);
      });
    });
  }, []);

  const refetchProfile = useCallback(async (): Promise<Profile | null> => {
    if (!user?.id) return null;
    if (fetchProfileInFlightRef.current) {
      if (import.meta.env.DEV) {
        console.log("[AuthContext] fetchProfile skipped in-flight");
      }
      return null;
    }
    fetchProfileInFlightRef.current = true;
    setProfileReadFailed(false);
    setProfileLoadError(null);
    setProfileBootstrapSettled(false);
    setIsProfileLoading(true);
    try {
      const loaded = await fetchProfileFastWithTimeout(user.id);
      setAccountDeletionHold(loaded.deletionHold);
      const p = loaded.profile;
      const keepCachedProfile = profileRef.current?.id === user.id;
      const readFailed = loaded.availability === "read_failed" && !p?.id && !keepCachedProfile;
      setProfileReadFailed(readFailed);
      setProfileLoadError(readFailed ? "profile_read_failed" : null);
      if (loaded.deletionHold) {
        setProfile(null);
        lastLoadedUserIdRef.current = null;
      }
      if (p?.id) {
        lastLoadedUserIdRef.current = p.id;
      }
      if (p) {
        flushSync(() => {
          setProfile((prev) =>
            profileRowToProfile(
              mergeAuthProfileRow(
                prev as Record<string, unknown> | null,
                p as unknown as Record<string, unknown>,
              ) as AppProfile,
            ),
          );
        });
      } else if (import.meta.env.DEV) {
        console.log("[PROFILE_CORE_LOAD_FAILED]", {
          context: "[AuthContext] refetchProfile — keeping cached profile",
          userId: user.id.slice(0, 8) + "…",
        });
      }
      return p;
    } catch (e) {
      console.warn("[AuthContext] refetchProfile error", e);
      if (profileRef.current?.id !== user.id) {
        setProfileReadFailed(true);
        setProfileLoadError("profile_read_failed");
      }
      throw e;
    } finally {
      fetchProfileInFlightRef.current = false;
      setProfileBootstrapSettled(true);
      setIsProfileLoading(false);
    }
  }, [user?.id]);

  const syncAuthSession = useCallback(async (): Promise<boolean> => {
    const r = await raceWithTimeout(supabase.auth.getSession(), SESSION_SYNC_RACE_MS);
    if (r === "timeout") {
      console.warn("[AuthContext] syncAuthSession: getSession timeout", SESSION_SYNC_RACE_MS, "ms");
      flushSync(() => {
        setIsLoading(false);
        setIsAuthInitialized(true);
      });
      return false;
    }
    const {
      data: { session: next },
    } = r;
    flushSync(() => {
      setSession(next);
      setUser(next?.user ?? null);
      setIsLoading(false);
      setIsAuthInitialized(true);
    });
    return Boolean(next?.user?.id);
  }, []);

  useEffect(() => {
    registerAuthSessionSyncHandler(syncAuthSession);
    return () => registerAuthSessionSyncHandler(null);
  }, [syncAuthSession]);

  const signOut = useCallback(async (options?: { scope?: "global" | "local" | "others" }) => {
    if (signOutInFlightRef.current) {
      console.log("[Logout] skipped duplicate");
      return;
    }
    signOutInFlightRef.current = true;
    setIsSigningOut(true);
    console.log("[Logout] start");
    setError(null);

    profileLoadGenRef.current += 1;
    fetchProfileInFlightRef.current = false;
    lastLoadedUserIdRef.current = null;
    onMovePhotoAuthSessionChange(null, sessionRef.current?.user?.id ?? null, "signOut");
    flushSync(() => {
      setUser(null);
      setSession(null);
      setProfile(null);
      setAccountDeletionHold(false);
      setProfileReadFailed(false);
      setIsProfileLoading(false);
      setProfileBootstrapSettled(false);
      setIsLoading(false);
      setIsAuthInitialized(true);
    });
    console.log("[Logout] local state cleared");
    clearAllOAuthSessionLocks();

    try {
      const { error: signOutError } = await supabase.auth.signOut(options);
      if (signOutError) {
        console.error("[Logout] signOut error", signOutError);
        setError(signOutError.message);
        return;
      }
      console.log("[Logout] signOut done");
      navigate("/", { replace: true });
      console.log("[Logout] redirected /");
    } catch (e) {
      console.error("[Logout] error", e);
    } finally {
      signOutInFlightRef.current = false;
      setIsSigningOut(false);
    }
  }, [navigate]);

  const finishDeletedAccountSession = useCallback(async (): Promise<{ storageCleared: boolean }> => {
    signOutInFlightRef.current = true;
    setIsSigningOut(true);
    try {
      await supabase.auth.stopAutoRefresh();
    } catch {
      /* ignore */
    }
    profileLoadGenRef.current += 1;
    fetchProfileInFlightRef.current = false;
    lastLoadedUserIdRef.current = null;
    onMovePhotoAuthSessionChange(null, sessionRef.current?.user?.id ?? null, "signOut");
    flushSync(() => {
      setUser(null);
      setSession(null);
      setProfile(null);
      setAccountDeletionHold(false);
      setProfileReadFailed(false);
      setIsProfileLoading(false);
      setProfileBootstrapSettled(true);
      setIsLoading(false);
      setIsAuthInitialized(true);
      setError(null);
    });
    clearAllOAuthSessionLocks();
    try {
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      if (signOutError) {
        console.error("[accountDeletion] local signOut error", signOutError);
      }
    } catch (error) {
      console.error("[accountDeletion] local signOut threw", error);
    }
    const storageCleared = await clearPersistedAuthSession();
    signOutInFlightRef.current = false;
    setIsSigningOut(false);
    return { storageCleared };
  }, []);

  const retryProfileLoad = useCallback(() => {
    const uid = sessionRef.current?.user?.id;
    if (!uid) return;
    setProfileLoadError(null);
    lastLoadedUserIdRef.current = null;
    loadProfile(uid);
  }, [loadProfile]);

  /**
   * Session: une seule init (getSession) + un seul onAuthStateChange.
   * `isLoading` repasse jamais true pour le profil — le profil se charge en arrière-plan.
   */
  useEffect(() => {
    let mounted = true;

    async function init() {
      console.log("AUTH_INIT_START");
      setError(null);
      try {
        if (isOAuthCallbackInProgress()) {
          console.log("[AuthContext] init deferred — OAuth callback in progress");
          const raced = await raceWithTimeout(supabase.auth.getSession(), 2_000);
          if (raced !== "timeout") {
            const { data: early, error: earlyErr } = raced;
            if (!earlyErr && early.session?.user?.id) {
              console.log("AUTH_SESSION_READY", {
                userId: early.session.user.id.slice(0, 8),
              });
              console.log("AUTH_SESSION_RESTORED", {
                userId: early.session.user.id.slice(0, 8),
                source: "oauth_init_getSession",
              });
              sessionRef.current = early.session;
              setSession(early.session);
              setUser(early.session.user);
            }
          }
          return;
        }
        const sessionTimeoutMs = isNativeCapacitorApp() ? 5_000 : AUTH_BOOTSTRAP_MAX_MS;
        const raced = await raceWithTimeout(supabase.auth.getSession(), sessionTimeoutMs);
        if (!mounted) return;
        if (raced === "timeout") {
          console.warn("[AuthContext] getSession timeout", AUTH_BOOTSTRAP_MAX_MS);
          return;
        }
        const { data, error: sessionError } = raced;
        if (sessionError) {
          console.error("[AuthContext] getSession error:", sessionError);
          setError(sessionError.message);
          setSession(null);
          setUser(null);
          sessionRef.current = null;
          return;
        }
        if (data.session?.user?.id) {
          console.log("AUTH_SESSION_READY", {
            userId: data.session.user.id.slice(0, 8),
          });
          console.log("AUTH_SESSION_RESTORED", {
            userId: data.session.user.id.slice(0, 8),
            source: "getSession",
          });
        } else {
          console.log("AUTH_NO_SESSION");
        }
        sessionRef.current = data.session;
        onMovePhotoAuthSessionChange(
          data.session?.user?.id ?? null,
          null,
          "INITIAL_SESSION",
        );
        setSession(data.session);
        setUser(data.session?.user ?? null);
      } finally {
        if (mounted) {
          setIsLoading(false);
          setIsAuthInitialized(true);
        }
      }
    }

    void init();

    const bootstrapSafetyTimer = window.setTimeout(() => {
      if (!mounted) return;
      setIsLoading(false);
      setIsAuthInitialized(true);
      setIsProfileLoading(false);
      fetchProfileInFlightRef.current = false;
    }, AUTH_BOOTSTRAP_MAX_MS);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      console.log("[AuthContext] state change", formatAuthStateChangeLog(event, nextSession));
      if (!mounted) return;

      if (event === "PASSWORD_RECOVERY" || isPasswordRecoveryFlowActive()) {
        console.log("[PASSWORD_RECOVERY] auth event =", event);
        if (event === "PASSWORD_RECOVERY") {
          markPasswordRecoveryFlowActive(true);
          console.log("[PASSWORD_RECOVERY] recovery detected = true (auth event)");
        }
        console.log("[AuthContext] PASSWORD_RECOVERY — skip post-login routing");
        sessionRef.current = nextSession;
        setSession(nextSession);
        setUser(nextSession?.user ?? null);
        setError(null);
        setIsLoading(false);
        setIsAuthInitialized(true);
        return;
      }

      if (isOauthProcessingLocked() && !nextSession?.user?.id) {
        console.log("[AuthContext] ignore null session during oauth lock", event);
        return;
      }

      const prevSession = sessionRef.current;
      if (isRedundantSessionRefreshEvent(event, prevSession, nextSession)) {
        sessionRef.current = nextSession;
        if (prevSession?.access_token !== nextSession?.access_token) {
          setSession(nextSession);
        }
        console.log("[AuthContext] skip redundant session refresh", { event });
        return;
      }

      if (event === "INITIAL_SESSION" && !nextSession) {
        if (isOAuthCallbackInProgress()) {
          console.log("[AuthContext] ignore INITIAL_SESSION null during OAuth callback");
          return;
        }
        if (sessionRef.current?.user?.id) {
          console.log("[AuthContext] ignore INITIAL_SESSION null — session already present");
          return;
        }
      }

      if (event === "SIGNED_OUT") {
        if (isOauthProcessingLocked()) {
          console.log("[AuthContext] ignore SIGNED_OUT during oauth lock");
          return;
        }
        console.log("[AuthContext] SIGNED_OUT");
        console.log("AUTH_NO_SESSION");
        onMovePhotoAuthSessionChange(null, prevSession?.user?.id ?? null, "SIGNED_OUT");
        profileLoadGenRef.current += 1;
        fetchProfileInFlightRef.current = false;
        lastLoadedUserIdRef.current = null;
        sessionRef.current = null;
        flushSync(() => {
          setSession(null);
          setUser(null);
          setProfile(null);
          setAccountDeletionHold(false);
      setProfileReadFailed(false);
          setIsProfileLoading(false);
          setError(null);
        });
        setIsLoading(false);
        console.log("[AuthContext] loading false");
        return;
      }

      sessionRef.current = nextSession;
      const nextUid = nextSession?.user?.id ?? null;
      const prevUid = prevSession?.user?.id ?? null;
      if (sameAuthUserId(prevSession, nextSession)) {
        if (prevSession?.access_token !== nextSession?.access_token) {
          setSession(nextSession);
        }
        setError(null);
        setIsLoading(false);
        setIsAuthInitialized(true);
        return;
      }

      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setError(null);
      if (nextUid !== prevUid) {
        onMovePhotoAuthSessionChange(nextUid, prevUid, event);
      }
      if (nextUid && nextUid !== prevUid) {
        lastLoadedUserIdRef.current = null;
      }
      if (nextSession?.user?.id) {
        console.log("AUTH_SESSION_READY", {
          userId: nextSession.user.id.slice(0, 8),
          event,
        });
        logOAuthSessionReceived("onAuthStateChange", nextSession, null);
        logOAuthUserReceived("onAuthStateChange", nextSession.user, null);
        if (event === "SIGNED_IN") {
          console.log("[OAuthRecovery/onAuthStateChange] OAUTH_SUCCESS", { event });
        }
        setIsLoading(false);
        setIsAuthInitialized(true);
      }
    });

    return () => {
      mounted = false;
      window.clearTimeout(bootstrapSafetyTimer);
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid) {
      lastLoadedUserIdRef.current = null;
      setIsProfileLoading(false);
      setProfile(null);
      setProfileReadFailed(false);
      setProfileLoadError(null);
      return;
    }

    if (isPasswordRecoveryFlowActive()) {
      setIsProfileLoading(false);
      return;
    }

    if (
      lastLoadedUserIdRef.current === uid &&
      profileRef.current?.id === uid
    ) {
      if (import.meta.env.DEV) {
        console.log("[AuthContext] fetchProfile skipped same user");
      }
      setIsProfileLoading(false);
      return;
    }

    setIsProfileLoading(false);
    loadProfile(uid);
  }, [session?.user?.id, loadProfile]);

  /** Ne jamais bloquer Discover sur un enrichissement optionnel / fetch lent. */
  useEffect(() => {
    if (!session?.user?.id || !isProfileLoading) return;
    const timer = window.setTimeout(() => {
      console.warn("[AuthContext] profile load safety timeout", {
        ms: AUTH_PROFILE_BOOTSTRAP_MAX_MS,
      });
      fetchProfileInFlightRef.current = false;
      setIsProfileLoading(false);
    }, AUTH_PROFILE_BOOTSTRAP_MAX_MS);
    return () => window.clearTimeout(timer);
  }, [session?.user?.id, isProfileLoading]);

  const ghostProfileLoggedRef = useRef<string | null>(null);

  /** Garde navigation : drapeaux BDD d’abord, puis audit données si besoin. */
  const isProfileComplete = useMemo(() => {
    if (profile == null || typeof profile.id !== "string" || profile.id.length === 0) {
      return false;
    }
    const row = profile as unknown as Record<string, unknown>;
    if (profile.profile_completed === true) return true;
    if (row.onboarding_completed === true) return true;
    if (row.onboarding_done === true) return true;

    const sportsCount = Number(row.onboarding_sports_count ?? 0);
    return isProfileReadyForDiscover(
      row,
      Number.isFinite(sportsCount) ? sportsCount : 0,
    );
  }, [profile]);

  const profileIncompleteReason = isProfileComplete ? null : "profile_not_completed";

  const appShell = useMemo(
    (): AppShellState =>
      resolveAppShellState({
        isAuthInitialized,
        isLoading,
        sessionUserId: session?.user?.id,
        profileId: profile?.id,
      }),
    [isAuthInitialized, isLoading, session?.user?.id, profile?.id],
  );

  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid || profile?.id !== uid) return;
    void tryExitOAuthLoadingAfterProfileReady(profile as unknown as Record<string, unknown>, uid);
  }, [session?.user?.id, profile]);

  useEffect(() => {
    if (!import.meta.env.DEV || profile == null) return;
    if (profile.profile_completed !== true || isProfileComplete) return;
    if (ghostProfileLoggedRef.current === profile.id) return;
    ghostProfileLoggedRef.current = profile.id;
    console.warn("[AuthContext] ghost profile detected — profile_completed true but audit failed", {
      profile_id: profile.id,
      gender: profile.gender ?? null,
      looking_for: (profile as { looking_for?: unknown }).looking_for ?? null,
      city: (profile as { city?: unknown }).city ?? null,
      latitude: (profile as { latitude?: unknown }).latitude ?? null,
      longitude: (profile as { longitude?: unknown }).longitude ?? null,
    });
  }, [profile, isProfileComplete]);

  const value: AuthState = {
    user,
    session,
    profile,
    isProfileComplete,
    profileIncompleteReason,
    isAuthInitialized,
    isLoading,
    isProfileLoading,
    profileBootstrapSettled,
    appShell,
    error,
    refetchProfile,
    commitProfileRow,
    syncAuthSession,
    isSigningOut,
    signOut,
    finishDeletedAccountSession,
    accountDeletionHold,
    profileReadFailed,
    retryProfileLoad,
    profileLoadError,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);

  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }

  return ctx;
}