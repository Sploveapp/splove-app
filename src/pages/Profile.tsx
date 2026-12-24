import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { ACTIVITY_PROPOSALS_REFRESH_EVENT } from "../constants";
import { fetchActivityProposalsPendingActionCount } from "../lib/activityProposalPendingAction";
import { ACCESSIBILITY_PREF_BOTH_REQUIRED } from "../constants/copy";
import { VerifiedBadge } from "../components/VerifiedBadge";
import {
  collectPhotoRejectionUserMessages,
  hasProfilePhotosModerationValidated,
  isIdentityVerified,
} from "../lib/profileVerification";
import { bioPublicTextViolatesPolicy } from "../lib/contentModeration";
import {
  APP_BG,
  APP_BORDER,
  APP_CARD,
  APP_TEXT,
  APP_TEXT_MUTED,
  BRAND_BG,
  CTA_DISABLED_BG,
  TEXT_ON_BRAND,
} from "../constants/theme";
import { supabase } from "../lib/supabase";
import { getCurrentPositionCoords } from "../utils/geolocation";
import {
  formatCitySuggestionListLabel,
  reverseGeocodeCity,
  searchCitiesApprox,
  type CitySearchSuggestion,
} from "../lib/geocoding";
import { formatCityDisplay } from "../lib/formatCityDisplay";
import { resolveProfileLocationSave, updateProfileLocation } from "../lib/profileLocation";
import { dismissKeyboardAndBlurInputs } from "../lib/dismissKeyboardFocus";
import { IconProfileAvatarPlaceholder, IconSignOut } from "../components/ui/Icon";

const SPORT_PHRASE_MAX_LEN = 120;

const SPORT_PHRASE_SAVED_FLAG = "__phrase_saved__";
const ACCESSIBILITY_SAVE_SUCCESS = "Preferences enregistrees.";

import { useTranslation } from "../i18n/useTranslation";
import { buildAuthReferralLink, fetchGrowthProfileFields, type GrowthProfileRow } from "../services/referral.service";
import { ProfileScreenSkeleton } from "../components/skeletons/ProfileScreenSkeleton";
import {
  logPhotoDebug,
  useProfilePhotoDisplaySrc,
  useProfilePhotoIosDisplayLayer,
} from "../hooks/useProfilePhotoDisplaySrc";
import { buildIosAwareProfilePhotoImgHandlers } from "../lib/profilePhotoIosImgHandlers";
import { useBrokenProfilePhotoReuploadHint } from "../hooks/useBrokenProfilePhotoReuploadHint";
import { snapshotProfilePhotoFields, photoUrlPrefix } from "../lib/profilePhotoPipelineLog";
import {
  auditProfilePhotoDisplaySrcHttpFetch,
  auditSrcKindOrPrefix,
  logProfilePhotoComponentFound,
} from "../lib/profilePhotoComponentFoundAudit";
import { classifyImgSrcForIosDebug } from "../lib/photoIosDebug";
import {
  decideProfileAvatarImgError,
  decideProfileAvatarImgLoad,
  fingerprintProfileAvatarImgSrc,
  profileAvatarImgReactKey,
  shouldUnlockPreferDirectHttps,
} from "../lib/profileAvatarImgRender";
import { fetchProfileScreenFields, mergeProfileScreenRowPreservingPhotos } from "../lib/profileScreenHydrate";
import { normalizeProfileRowCanonicalPhotos } from "../lib/onboardingProfilePhotos";
import { PhotoFlowLog, photoFlowFieldsFromRow } from "../lib/photoFlowLog";
import {
  logProfilePhotoUiDecision,
} from "../lib/profilePhotoDisplayUrl";
import { mergeStickyPhotoHandlers, useStickyPhotoDisplaySrc } from "../lib/profilePhotoStickyDisplay";
import { chainPhotoRenderHandlers, PhotoRenderLog } from "../lib/photoRenderLog";
import {
  extractIosDataOrBlobSrc,
  resolveSelfProfileAvatarImgSrc,
} from "../lib/profilePhotoIosDisplay";
import LanguageSwitcher from "../components/LanguageSwitcher";
import {
  SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK,
  SPLOVE_BOTTOM_NAV_HEIGHT_VAR,
} from "../constants/appBottomNavLayout";
import { MeetingAgeRangePreferencesPanel } from "../components/MeetingAgeRangePreferencesPanel";
import { ProfileMoveVisibilitySection } from "../components/profile/ProfileMoveVisibilitySection";
import { normalizeDiscoveryRadiusKm } from "../constants/discoverGeo";
import { normalizePreferredAgeRange } from "../lib/profileAge";
import { sportPictogramForSlug } from "../lib/onboardingSportsQuickPick";
import { normalizeSportPracticeLevel, sportPracticeLevelDots, type SportPracticeLevel } from "../lib/sportPracticeLevel";

const PROFILE_AVATAR_SIZE_PX = 96;

type ProfileBootPhotoFields = {
  portrait_url: string | null;
  main_photo_url: string | null;
  avatar_url: string | null;
  fullbody_url: string | null;
};

type ProfileAvatarPhotoFields = {
  portrait_url?: string | null;
  main_photo_url?: string | null;
  avatar_url?: string | null;
  fullbody_url?: string | null;
};

function trimProfilePhotoRef(value: unknown): string | null {
  const t = typeof value === "string" ? value.trim() : "";
  return t || null;
}

function extractBootPhotoFields(row: Record<string, unknown>): ProfileBootPhotoFields {
  return {
    portrait_url: trimProfilePhotoRef(row.portrait_url),
    main_photo_url: trimProfilePhotoRef(row.main_photo_url),
    avatar_url: trimProfilePhotoRef(row.avatar_url),
    fullbody_url: trimProfilePhotoRef(row.fullbody_url),
  };
}

/** Bulle Profil : portrait → main uniquement (jamais fullbody / avatar secondaire). */
function buildProfileAvatarRefCandidates(
  fields: ProfileAvatarPhotoFields | null | undefined,
): { refs: string[]; fieldByRef: Record<string, string> } {
  const fieldOrder = ["portrait_url", "main_photo_url", "avatar_url"] as const;
  const refs: string[] = [];
  const fieldByRef: Record<string, string> = {};
  const seen = new Set<string>();
  for (const key of fieldOrder) {
    const t = trimProfilePhotoRef(fields?.[key]);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    refs.push(t);
    fieldByRef[t] = key;
  }
  return { refs, fieldByRef };
}

type ProfileSportDisplay = {
  id: string | number;
  name: string;
  slug: string | null;
  level: SportPracticeLevel | null;
};

export default function Profile() {
  const { t, language } = useTranslation();
  const navigate = useNavigate();
  const { user, profile, refetchProfile, commitProfileRow, signOut, isSigningOut } = useAuth();
  const brokenPhotoHint = useBrokenProfilePhotoReuploadHint(user?.id ?? null);
  const [screenReady, setScreenReady] = useState(false);
  const [bootPhotoFields, setBootPhotoFields] = useState<ProfileBootPhotoFields | null>(null);
  const [preferDirectHttps, setPreferDirectHttps] = useState(false);
  const lastIosDataUrlRef = useRef<string | null>(null);
  const httpsFallbackLockFpRef = useRef<string | null>(null);
  const activeAvatarSrcRef = useRef<string | null>(null);
  const avatarImgDomRef = useRef<HTMLImageElement | null>(null);
  const [avatarImgRevision, setAvatarImgRevision] = useState(0);
  const [avatarImgHadError, setAvatarImgHadError] = useState(false);
  const [avatarImgTrackedSrc, setAvatarImgTrackedSrc] = useState<string | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const avatarPhotoFields = useMemo((): ProfileAvatarPhotoFields => {
    const boot = bootPhotoFields;
    const fromProfile = profile
      ? (normalizeProfileRowCanonicalPhotos(profile as Record<string, unknown>, supabase) ??
        (profile as Record<string, unknown>))
      : null;
    return {
      portrait_url:
        boot?.portrait_url ??
        trimProfilePhotoRef(fromProfile?.portrait_url ?? profile?.portrait_url),
      main_photo_url:
        boot?.main_photo_url ??
        trimProfilePhotoRef(fromProfile?.main_photo_url ?? profile?.main_photo_url),
      avatar_url:
        boot?.avatar_url ??
        trimProfilePhotoRef(fromProfile?.avatar_url ?? profile?.avatar_url),
      fullbody_url:
        boot?.fullbody_url ??
        trimProfilePhotoRef(fromProfile?.fullbody_url ?? profile?.fullbody_url),
    };
  }, [
    bootPhotoFields,
    profile?.portrait_url,
    profile?.main_photo_url,
    profile?.avatar_url,
    profile?.fullbody_url,
  ]);

  const avatarRefCandidates = useMemo(
    () => buildProfileAvatarRefCandidates(avatarPhotoFields),
    [avatarPhotoFields],
  );

  const avatarPhotoLogContext = useMemo(
    () => ({
      userId: user?.id ?? null,
      profileId: profile?.id ?? user?.id ?? null,
      source: "profile.screen.avatar",
      fieldByRef: avatarRefCandidates.fieldByRef,
    }),
    [user?.id, profile?.id, avatarRefCandidates.fieldByRef],
  );

  const avatarPhoto = useProfilePhotoDisplaySrc(avatarRefCandidates.refs, {
    logContext: avatarPhotoLogContext,
  });

  const primaryStoredRef = avatarPhoto.activeRef ?? avatarRefCandidates.refs[0] ?? null;
  const avatarIosLayer = useProfilePhotoIosDisplayLayer(avatarPhoto, primaryStoredRef);

  const avatarSourceDecision = useMemo(
    () =>
      resolveSelfProfileAvatarImgSrc({
        iosLayerDisplaySrc: avatarIosLayer.displaySrc,
        iosRawDisplaySrc: avatarIosLayer.ios.displaySrc,
        portraitUrl: avatarPhotoFields.portrait_url,
        mainPhotoUrl: avatarPhotoFields.main_photo_url,
        avatarUrl: avatarPhotoFields.avatar_url,
        hookSrc: avatarPhoto.src,
        preferDirectHttps,
      }),
    [
      avatarIosLayer.displaySrc,
      avatarIosLayer.ios.displaySrc,
      avatarPhotoFields.portrait_url,
      avatarPhotoFields.main_photo_url,
      avatarPhotoFields.avatar_url,
      avatarPhoto.src,
      preferDirectHttps,
    ],
  );

  useEffect(() => {
    const ios =
      extractIosDataOrBlobSrc(avatarIosLayer.displaySrc) ??
      extractIosDataOrBlobSrc(avatarIosLayer.ios.displaySrc);
    const decision = shouldUnlockPreferDirectHttps({
      nextIosDataUrl: ios,
      previousIosDataUrl: lastIosDataUrlRef.current,
      httpsFallbackLockedForFingerprint: httpsFallbackLockFpRef.current,
    });
    lastIosDataUrlRef.current = decision.nextPrevious;
    if (decision.clearLock) {
      httpsFallbackLockFpRef.current = null;
    }
    if (decision.unlock) {
      setPreferDirectHttps(false);
    }
  }, [avatarIosLayer.displaySrc, avatarIosLayer.ios.displaySrc]);

  const avatarStickyScope = `${user?.id ?? "anon"}:${primaryStoredRef ?? "none"}:${avatarSourceDecision.sourceKind}`;
  const avatarSticky = useStickyPhotoDisplaySrc(avatarSourceDecision.src, avatarStickyScope);
  const finalAvatarImgSrc = avatarSticky.displaySrc ?? avatarSourceDecision.src;
  const showAvatarImgStable = Boolean(finalAvatarImgSrc);
  const showAvatarPlaceholder =
    !finalAvatarImgSrc && (avatarPhoto.isLoading || avatarIosLayer.ios.isResolving);
  const profileAvatarDisplaySrc = avatarIosLayer.displaySrc;
  const avatarImgSrc = finalAvatarImgSrc;
  const trimmedFinalAvatarSrc = finalAvatarImgSrc?.trim() || null;
  // Source active synchrone au rendu — un onError d’un ancien <img> voit déjà la nouvelle source.
  if (activeAvatarSrcRef.current !== trimmedFinalAvatarSrc) {
    activeAvatarSrcRef.current = trimmedFinalAvatarSrc;
  }
  if (trimmedFinalAvatarSrc !== avatarImgTrackedSrc) {
    setAvatarImgTrackedSrc(trimmedFinalAvatarSrc);
    setAvatarImgHadError(false);
    setAvatarImgRevision((r) => r + 1);
  }
  const avatarImgReactKey = profileAvatarImgReactKey(trimmedFinalAvatarSrc, avatarImgRevision);
  const activeAvatarFingerprint = trimmedFinalAvatarSrc
    ? fingerprintProfileAvatarImgSrc(trimmedFinalAvatarSrc)
    : null;

  // Audit rendu : clé React, source active, décision fallback.
  useEffect(() => {
    if (!showAvatarImgStable || !trimmedFinalAvatarSrc) return;
    const img = avatarImgDomRef.current;
    console.log("[PROFILE_IMG_RENDER_AUDIT]", {
      component: "Profile",
      reactKey: avatarImgReactKey,
      activeSrcKind: classifyImgSrcForIosDebug(trimmedFinalAvatarSrc),
      activeSrcLength: trimmedFinalAvatarSrc.length,
      eventSrcKind: null,
      naturalWidth: img?.naturalWidth ?? null,
      naturalHeight: img?.naturalHeight ?? null,
      preferDirectHttps,
      avatarImgHadError,
      fallbackDecision: null,
      fallbackReason: null,
      httpsFallbackLocked: Boolean(httpsFallbackLockFpRef.current),
    });
  }, [
    showAvatarImgStable,
    trimmedFinalAvatarSrc,
    preferDirectHttps,
    avatarImgReactKey,
    avatarImgHadError,
  ]);

  // Identification du composant qui dessine l’avatar « Mon profil » (glyph WKWebView « ? »).
  useEffect(() => {
    if (!showAvatarImgStable || !finalAvatarImgSrc) return;
    logProfilePhotoComponentFound({
      component: "Profile",
      "props.photo": auditSrcKindOrPrefix(primaryStoredRef),
      displaySrc: auditSrcKindOrPrefix(finalAvatarImgSrc),
      "img.src": null,
      onLoad: null,
      onError: null,
      naturalWidth: null,
      naturalHeight: null,
    });
    // Audit temporaire : même URL que displaySrc / <img src>, via fetch() WKWebView.
    void auditProfilePhotoDisplaySrcHttpFetch(finalAvatarImgSrc);
  }, [finalAvatarImgSrc, primaryStoredRef, showAvatarImgStable]);

  useEffect(() => {
    if (!finalAvatarImgSrc?.trim()) return;
    let latestUploaded: string | null = null;
    try {
      latestUploaded = sessionStorage.getItem("__splove_diag_last_portrait_upload");
    } catch {
      latestUploaded = null;
    }
    const src = finalAvatarImgSrc.trim();
    const uploaded = typeof latestUploaded === "string" ? latestUploaded.trim() : "";
    // Ignore cache-buster ?v=… — compare only the stable object URL.
    const withoutCacheBuster = (url: string) => url.split(/[?#]/)[0];
    const sourceMatchesLatestUploadedPortrait = Boolean(
      uploaded && withoutCacheBuster(src) === withoutCacheBuster(uploaded),
    );
    const selectedField =
      (primaryStoredRef && avatarRefCandidates.fieldByRef[primaryStoredRef]) ||
      avatarPhoto.activeField ||
      null;
    console.log("[PROFILE_FINAL_PHOTO_AFTER_UPLOAD]", {
      selectedField,
      sourcePresent: true,
      sourceMatchesLatestUploadedPortrait,
      sourceKind: avatarSourceDecision.sourceKind,
    });

    if (!src.startsWith("http://") && !src.startsWith("https://")) return;
    let cancelled = false;
    void fetch(src, { method: "HEAD" })
      .then((res) => {
        if (cancelled) return;
        console.log("[PROFILE_FINAL_PHOTO_HTTP]", {
          status: res.status,
          ok: res.ok,
          contentType: res.headers.get("content-type"),
          contentLengthPresent: Boolean(res.headers.get("content-length")),
        });
      })
      .catch(() => {
        if (cancelled) return;
        console.log("[PROFILE_FINAL_PHOTO_HTTP]", {
          status: null,
          ok: false,
          contentType: null,
          contentLengthPresent: false,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [
    finalAvatarImgSrc,
    primaryStoredRef,
    avatarRefCandidates.fieldByRef,
    avatarPhoto.activeField,
    avatarSourceDecision.sourceKind,
  ]);

  const syncProfileForScreen = useCallback(async () => {
    if (!user?.id) return;
    const authUserId = user.id;
    const row = await fetchProfileScreenFields(authUserId);
    if (!row) {
      PhotoFlowLog.screenProfileRow({
        userId: authUserId,
        screen: "Profile",
        source: "syncProfileForScreen",
        row: null,
        error: "fetchProfileScreenFields_returned_null",
      });
      return;
    }
    PhotoFlowLog.screenProfileRow({
      userId: authUserId,
      screen: "Profile",
      source: "syncProfileForScreen",
      row,
      candidateRefs: buildProfileAvatarRefCandidates(extractBootPhotoFields(row)).refs,
    });
    setBootPhotoFields(extractBootPhotoFields(row));
    const base = profileRef.current;
    if (base?.id) {
      commitProfileRow(mergeProfileScreenRowPreservingPhotos(base as Record<string, unknown>, row));
    } else if (typeof row.id === "string") {
      commitProfileRow(row);
    }
  }, [user?.id, commitProfileRow]);

  useEffect(() => {
    let cancelled = false;
    setScreenReady(false);
    void (async () => {
      await syncProfileForScreen();
      if (!cancelled) setScreenReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [syncProfileForScreen]);

  useEffect(() => {
    if (!user?.id) return;
    if (showAvatarImgStable && avatarImgSrc) {
      PhotoFlowLog.profilePhotoResolved({
        userId: user.id,
        profileId: profile?.id ?? user.id,
        screen: "Profile",
        photoField: avatarPhoto.activeField,
        storedRef: primaryStoredRef,
        displayUrl: avatarImgSrc,
        candidateIndex: avatarPhoto.urlIndex,
      });
      PhotoFlowLog.uiPhotoDecision({
        context: "profile.screen",
        slot: "primary",
        profileId: profile?.id ?? user.id,
        main_photo_url: profile?.main_photo_url ?? null,
        portrait_url: profile?.portrait_url ?? null,
        avatar_url: typeof profile?.avatar_url === "string" ? profile.avatar_url : null,
        fullbody_url: profile?.fullbody_url ?? null,
        photo1_status: (profile as Record<string, unknown> | undefined)?.photo1_status as string | null,
        photo2_status: (profile as Record<string, unknown> | undefined)?.photo2_status as string | null,
        displaySrc: avatarImgSrc,
      });
      return;
    }

    let reason: Parameters<typeof PhotoFlowLog.placeholderShown>[0]["reason"] = "unknown";
    if (avatarRefCandidates.refs.length === 0) {
      reason = "no_photo_refs_in_profile";
    } else if (avatarPhoto.isLoading) {
      reason = "resolving_urls";
    } else if (avatarIosLayer.ios.isResolving) {
      reason = "ios_capacitor_resolving";
    } else if (avatarPhoto.isFailed && !avatarPhoto.src) {
      reason = "url_resolution_failed";
    } else if (!profileAvatarDisplaySrc) {
      reason = "no_display_src";
    } else if (avatarIosLayer.ios.resolutionFailed && !avatarIosLayer.ios.usingDataUrl) {
      reason = "ios_capacitor_failed";
    }

    PhotoFlowLog.placeholderShown({
      screen: "Profile",
      slot: "avatar",
      userId: user.id,
      profileId: profile?.id ?? user.id,
      reason,
      photoFields: photoFlowFieldsFromRow(profile as Record<string, unknown> | undefined),
      storedRef: primaryStoredRef,
      resolvedUrl: avatarPhoto.src,
      extra: {
        candidateRefCount: avatarRefCandidates.refs.length,
        isLoading: avatarPhoto.isLoading,
        isFailed: avatarPhoto.isFailed,
        iosResolving: avatarIosLayer.ios.isResolving,
        iosResolutionFailed: avatarIosLayer.ios.resolutionFailed,
        iosUsingDataUrl: avatarIosLayer.ios.usingDataUrl,
        hookUrlIndex: avatarPhoto.urlIndex,
      },
    });
  }, [
    user?.id,
    profile,
    showAvatarImgStable,
    avatarImgSrc,
    primaryStoredRef,
    avatarRefCandidates.refs,
    avatarPhoto.isLoading,
    avatarPhoto.isFailed,
    avatarPhoto.src,
    avatarPhoto.activeField,
    avatarPhoto.urlIndex,
    avatarIosLayer.ios.isResolving,
    avatarIosLayer.ios.resolutionFailed,
    avatarIosLayer.ios.usingDataUrl,
  ]);

  useEffect(() => {
    if (!user?.id) return;
    logProfilePhotoUiDecision("profile.screen", profile, profileAvatarDisplaySrc, "primary");
    PhotoRenderLog.displaySrc({
      screen: "Profile",
      displaySrc: profileAvatarDisplaySrc,
      resolvedUrl: avatarPhoto.src,
      profile,
      extra: {
        profileId: profile?.id ?? user.id,
        slot: "primary",
        view: "avatar",
        iosCapacitorDataUrl: avatarIosLayer.ios.usingDataUrl,
      },
    });
    PhotoRenderLog.resolvedUrl({
      screen: "Profile",
      displaySrc: profileAvatarDisplaySrc,
      resolvedUrl: avatarPhoto.src,
      profile,
      extra: {
        profileId: profile?.id ?? user.id,
        slot: "primary",
        view: "avatar",
        urlIndex: avatarPhoto.urlIndex,
        iosCapacitorDataUrl: avatarIosLayer.ios.usingDataUrl,
      },
    });
    console.log("[ProfileAvatar] render_decision", {
      displaySrc: photoUrlPrefix(profileAvatarDisplaySrc),
      showAvatarImg: showAvatarImgStable,
      isLoading: avatarPhoto.isLoading,
      isFailed: avatarPhoto.isFailed,
      iosResolving: avatarIosLayer.ios.isResolving,
      iosUsingDataUrl: avatarIosLayer.ios.usingDataUrl,
    });
    console.log("[SPLovePhoto][connected-profile] profile_snapshot", {
      userId: user.id,
      profileId: profile?.id ?? user.id,
      source: "profile.screen.avatar",
      photos: snapshotProfilePhotoFields(profile as Record<string, unknown> | null | undefined),
      bootPhotos: bootPhotoFields,
      activeField: avatarPhoto.activeField,
      hasDisplaySrc: Boolean(profileAvatarDisplaySrc),
      isLoading: avatarPhoto.isLoading,
      isFailed: avatarPhoto.isFailed,
    });
    logPhotoDebug("screen.render", {
      screen: "Profile",
      userId: user.id,
      profileId: profile?.id ?? user.id,
      storedRef: primaryStoredRef,
      displaySrc: avatarImgSrc,
      photoFields: avatarPhotoFields,
      isLoading: avatarPhoto.isLoading,
      isFailed: avatarPhoto.isFailed,
      extra: {
        showAvatarImgStable,
        showAvatarPlaceholder,
        hookSrc: avatarPhoto.src,
        iosResolving: avatarIosLayer.ios.isResolving,
        iosResolutionFailed: avatarIosLayer.ios.resolutionFailed,
        iosUsingDataUrl: avatarIosLayer.ios.usingDataUrl,
        mountImg: avatarIosLayer.mountImg,
        candidateRefCount: avatarRefCandidates.refs.length,
        activeField: avatarPhoto.activeField,
        urlIndex: avatarPhoto.urlIndex,
      },
    });
  }, [
    user?.id,
    profile?.id,
    profile?.main_photo_url,
    profile?.portrait_url,
    profile?.fullbody_url,
    profile?.avatar_url,
    bootPhotoFields,
    avatarIosLayer.ios.usingDataUrl,
    avatarIosLayer.ios.resolutionFailed,
    avatarPhoto.activeField,
    profileAvatarDisplaySrc,
    avatarPhoto.src,
    avatarPhoto.urlIndex,
    avatarPhoto.isLoading,
    avatarPhoto.isFailed,
    profile,
    showAvatarImgStable,
    avatarImgSrc,
    primaryStoredRef,
    avatarPhotoFields,
    showAvatarPlaceholder,
  ]);

  const profileAvatarImgHandlers = useMemo(() => {
    const base = chainPhotoRenderHandlers(
      {
        screen: "Profile",
        displaySrc: avatarImgSrc,
        resolvedUrl: avatarPhoto.src,
        profile,
        extra: {
          profileId: profile?.id ?? user?.id ?? null,
          slot: "primary",
          view: "avatar",
          iosCapacitorDataUrl: avatarIosLayer.ios.usingDataUrl,
        },
      },
      mergeStickyPhotoHandlers(avatarSticky, buildIosAwareProfilePhotoImgHandlers({
        iosOnError: avatarIosLayer.ios.onImageError,
        photoOnError: avatarPhoto.onImageError,
        photoOnLoad: avatarPhoto.onImageLoad,
        iosResolutionFailed: avatarIosLayer.ios.resolutionFailed,
        displaySrc: avatarImgSrc,
        screen: "Profile",
      })),
    );
    return {
      onLoad: () => {
        logPhotoDebug("screen.img_onload", {
          screen: "Profile",
          userId: user?.id ?? null,
          profileId: profile?.id ?? user?.id ?? null,
          storedRef: primaryStoredRef,
          displaySrc: avatarImgSrc,
          photoFields: avatarPhotoFields,
          isLoading: avatarPhoto.isLoading,
          isFailed: avatarPhoto.isFailed,
        });
        base.onLoad();
      },
      onError: () => {
        logPhotoDebug("screen.img_onerror", {
          screen: "Profile",
          userId: user?.id ?? null,
          profileId: profile?.id ?? user?.id ?? null,
          storedRef: primaryStoredRef,
          displaySrc: avatarImgSrc,
          photoFields: avatarPhotoFields,
          isLoading: avatarPhoto.isLoading,
          isFailed: avatarPhoto.isFailed,
          error: "img_element_onerror",
        });
        base.onError();
      },
    };
  }, [
    avatarImgSrc,
    avatarPhoto.src,
    avatarPhoto.isLoading,
    avatarPhoto.isFailed,
    avatarPhoto.onImageError,
    avatarPhoto.onImageLoad,
    avatarPhotoFields,
    avatarIosLayer.ios.onImageError,
    avatarIosLayer.ios.resolutionFailed,
    avatarIosLayer.ios.usingDataUrl,
    avatarSticky,
    primaryStoredRef,
    profile,
    user?.id,
  ]);
  const [growth, setGrowth] = useState<GrowthProfileRow | null>(null);
  const [growthLinkCopied, setGrowthLinkCopied] = useState(false);
  const [needsAdaptedActivities, setNeedsAdaptedActivities] = useState(false);
  const [prefOpenToStandard, setPrefOpenToStandard] = useState(true);
  const [prefOpenToAdapted, setPrefOpenToAdapted] = useState(true);
  const [accessibilitySaving, setAccessibilitySaving] = useState(false);
  const [accessibilityMessage, setAccessibilityMessage] = useState<string | null>(null);
  const [locCity, setLocCity] = useState("");
  const [locRadius, setLocRadius] = useState("");
  const [locSaving, setLocSaving] = useState(false);
  const [locMessage, setLocMessage] = useState<string | null>(null);
  const [locSuggestions, setLocSuggestions] = useState<CitySearchSuggestion[]>([]);
  const [locConfirmed, setLocConfirmed] = useState<CitySearchSuggestion | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [phraseDraft, setPhraseDraft] = useState("");
  const [phraseSaving, setPhraseSaving] = useState(false);
  const [phraseMessage, setPhraseMessage] = useState<string | null>(null);
  const [profileSports, setProfileSports] = useState<ProfileSportDisplay[]>([]);
  const [activityPendingCount, setActivityPendingCount] = useState(0);
  const locCityInputRef = useRef<HTMLInputElement>(null);
  const locRadiusSelectRef = useRef<HTMLSelectElement>(null);

  const syncAccessibilityFromProfile = useCallback(() => {
    if (!profile) return;
    setNeedsAdaptedActivities(!!profile.needs_adapted_activities);
    setPrefOpenToStandard(true);
    setPrefOpenToAdapted(true);
  }, [profile]);

  useEffect(() => {
    syncAccessibilityFromProfile();
  }, [syncAccessibilityFromProfile]);

  useEffect(() => {
    let cancelled = false;
    async function loadProfileSports(): Promise<void> {
      if (!user?.id) {
        setProfileSports([]);
        return;
      }
      const { data, error } = await supabase
        .from("profile_sports")
        .select("sport_id, level, sports(id, label, slug)")
        .eq("profile_id", user.id);
      if (cancelled || error) return;
      const rows = (data ?? [])
        .map((row) => {
          const sportsJoin = row.sports as { id?: string | number; label?: string | null; slug?: string | null } | null;
          const name = String(sportsJoin?.label ?? "").trim();
          if (!name) return null;
          const item: ProfileSportDisplay = {
            id: sportsJoin?.id ?? row.sport_id,
            name,
            slug: typeof sportsJoin?.slug === "string" ? sportsJoin.slug : null,
            level: normalizeSportPracticeLevel(typeof row.level === "string" ? row.level : null),
          };
          return item;
        })
        .filter((x): x is ProfileSportDisplay => x != null);
      setProfileSports(rows);
    }
    void loadProfileSports();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const loadActivityPendingCount = useCallback(async () => {
    if (!user?.id) {
      setActivityPendingCount(0);
      return;
    }
    const n = await fetchActivityProposalsPendingActionCount(user.id);
    setActivityPendingCount(n);
  }, [user?.id]);

  useEffect(() => {
    void loadActivityPendingCount();
  }, [loadActivityPendingCount]);

  useEffect(() => {
    const onRefresh = () => {
      void loadActivityPendingCount();
    };
    window.addEventListener(ACTIVITY_PROPOSALS_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(ACTIVITY_PROPOSALS_REFRESH_EVENT, onRefresh);
  }, [loadActivityPendingCount]);

  useEffect(() => {
    if (!profile) return;
    const pr = profile as Record<string, unknown>;
    setPhraseDraft(typeof pr.sport_phrase === "string" ? pr.sport_phrase : "");
  }, [profile]);

  useEffect(() => {
    if (!profile) return;
    const pr = profile as Record<string, unknown>;
    setLocCity(typeof pr.city === "string" ? formatCityDisplay(pr.city) || pr.city.trim() : "");
    setLocConfirmed(null);
    setLocSuggestions([]);
    const normalizedR = normalizeDiscoveryRadiusKm(pr.discovery_radius_km);
    setLocRadius(String(normalizedR ?? 25));
  }, [profile]);

  useEffect(() => {
    const q = locCity.trim();
    const savedField = profile ? (profile as Record<string, unknown>).city : null;
    const savedRaw = typeof savedField === "string" ? savedField : "";
    const saved = formatCityDisplay(savedRaw) || savedRaw.trim();
    const confirmedName = (locConfirmed?.locality && locConfirmed.locality.trim()) || "";
    if (
      q.length < 2 ||
      q === saved ||
      (confirmedName.length > 0 && confirmedName === q)
    ) {
      setLocSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void searchCitiesApprox(q, language).then((rows) => {
        if (!cancelled) setLocSuggestions(rows);
      });
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [language, locCity, locConfirmed, profile]);

  const preferredMeetingAgeBounds = useMemo(
    () => normalizePreferredAgeRange(profile?.preferred_age_min, profile?.preferred_age_max),
    [profile?.preferred_age_min, profile?.preferred_age_max],
  );

  const meetingAgePrefsRevisionKey = useMemo(() => {
    const pr = profile as Record<string, unknown> | undefined;
    const ua = pr ? String(pr.updated_at ?? "") : "";
    return `profile-meet-age-${user?.id ?? ""}-${ua}-${preferredMeetingAgeBounds.min}-${preferredMeetingAgeBounds.max}`;
  }, [user?.id, profile, preferredMeetingAgeBounds.min, preferredMeetingAgeBounds.max]);

  useEffect(() => {
    if (accessibilityMessage !== ACCESSIBILITY_SAVE_SUCCESS) return;
    const t = window.setTimeout(() => setAccessibilityMessage(null), 1500);
    return () => window.clearTimeout(t);
  }, [accessibilityMessage]);

  useEffect(() => {
    if (phraseMessage !== SPORT_PHRASE_SAVED_FLAG) return;
    const timer = window.setTimeout(() => setPhraseMessage(null), 2000);
    return () => window.clearTimeout(timer);
  }, [phraseMessage]);

  // Disabled temporarily: active meeting mode caused profile reload loop
  // (meetup mode tick interval + is_active_mode Supabase sync + refetch removed)

  useEffect(() => {
    if (!user?.id) return;
    void fetchGrowthProfileFields(user.id).then(setGrowth);
  }, [user?.id]);

  async function handleLogout() {
    if (isSigningOut) return;
    await signOut();
  }

  const redirectToMoveAfterSave = useCallback(() => {
    navigate("/move", { replace: true });
  }, [navigate]);

  async function handleSaveSportPhrase() {
    if (!user?.id) return;
    const phraseText = phraseDraft.trim();
    if (phraseText.length > 0 && bioPublicTextViolatesPolicy(phraseText)) {
      setPhraseMessage(t("safety_content_refusal"));
      return;
    }
    setPhraseSaving(true);
    setPhraseMessage(null);
    try {
      console.log("[PROFILE_QUERY_SAFE]", {
        sport_phrase: phraseText.length > 0 ? phraseText.slice(0, SPORT_PHRASE_MAX_LEN) : null,
      });
      const { error } = await supabase
        .from("profiles")
        .update({
          sport_phrase: phraseText.length > 0 ? phraseText.slice(0, SPORT_PHRASE_MAX_LEN) : null,
        })
        .eq("id", user.id);
      if (error) {
        setPhraseMessage(error.message || t("action_impossible"));
        return;
      }
      await refetchProfile();
      await syncProfileForScreen();
      redirectToMoveAfterSave();
    } finally {
      setPhraseSaving(false);
    }
  }

  async function handleSaveLocation() {
    if (!user?.id || !profile) return;
    dismissKeyboardAndBlurInputs([locCityInputRef, locRadiusSelectRef]);
    setLocMessage(null);
    setLocSaving(true);
    try {
      const pr = profile as Record<string, unknown>;
      const decision = resolveProfileLocationSave({
        typedCity: locCity,
        savedCity: typeof pr.city === "string" ? pr.city : null,
        savedLatitude: pr.latitude,
        savedLongitude: pr.longitude,
        radiusKm: Number(locRadius),
        confirmed: locConfirmed
          ? {
              city: (locConfirmed.locality && locConfirmed.locality.trim()) || locCity,
              latitude: locConfirmed.lat,
              longitude: locConfirmed.lng,
            }
          : null,
      });
      if (!decision.ok) {
        setLocMessage(t("location_city_pick_list_prompt"));
        return;
      }
      const { error } = await updateProfileLocation(supabase, user.id, decision.patch);
      if (error) {
        setLocMessage(error.message || t("action_impossible"));
        return;
      }
      await refetchProfile();
      await syncProfileForScreen();
      redirectToMoveAfterSave();
    } finally {
      setLocSaving(false);
    }
  }

  async function handleUseMyLocation() {
    if (!user?.id || !profile) return;
    dismissKeyboardAndBlurInputs([locCityInputRef, locRadiusSelectRef]);
    setLocMessage(null);
    setGeoLoading(true);
    try {
      const c = await getCurrentPositionCoords();
      if (!c) {
        setLocMessage("Position indisponible. Verifie les autorisations ou saisis ta ville.");
        return;
      }
      const radiusFinal = normalizeDiscoveryRadiusKm(Number(locRadius)) ?? 25;
      const cityLabel = await reverseGeocodeCity(c.lat, c.lng);
      const resolvedCity = (cityLabel ?? locCity.trim()) || null;
      const { error } = await updateProfileLocation(supabase, user.id, {
        discovery_radius_km: radiusFinal,
        coordinates: {
          city: resolvedCity ?? locCity.trim(),
          latitude: c.lat,
          longitude: c.lng,
          source: "device",
        },
      });
      if (error) {
        setLocMessage(error.message || t("action_impossible"));
        return;
      }
      if (resolvedCity) {
        setLocCity(formatCityDisplay(resolvedCity) || resolvedCity);
      }
      setLocConfirmed(null);
      setLocSuggestions([]);
      await refetchProfile();
      await syncProfileForScreen();
      requestAnimationFrame(() => {
        dismissKeyboardAndBlurInputs([locCityInputRef, locRadiusSelectRef]);
      });
      redirectToMoveAfterSave();
    } finally {
      setGeoLoading(false);
    }
  }

  async function handleSaveAccessibility() {
    if (!user?.id) return;
    if (!prefOpenToStandard && !prefOpenToAdapted) {
      setAccessibilityMessage(ACCESSIBILITY_PREF_BOTH_REQUIRED);
      return;
    }
    setAccessibilityMessage(null);
    setAccessibilitySaving(true);
    try {
      console.log("[PROFILE_QUERY_SAFE]", { needs_adapted_activities: needsAdaptedActivities });
      const { error } = await supabase
        .from("profiles")
        .update({
          needs_adapted_activities: needsAdaptedActivities,
        })
        .eq("id", user.id);
      if (error) {
        setAccessibilityMessage(error.message || t("action_impossible"));
        return;
      }
      await refetchProfile();
      await syncProfileForScreen();
      redirectToMoveAfterSave();
    } finally {
      setAccessibilitySaving(false);
    }
  }

  if (!screenReady) {
    return <ProfileScreenSkeleton />;
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        background: APP_BG,
        fontFamily:
          "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
      }}
    >
      <main
        style={{
          padding: "24px",
          paddingBottom: `calc(24px + var(${SPLOVE_BOTTOM_NAV_HEIGHT_VAR}, ${SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK}))`,
          maxWidth: "420px",
          margin: "0 auto",
          boxSizing: "border-box",
        }}
      >
        <h1
          style={{
            margin: "0 0 20px 0",
            fontSize: "14px",
            fontWeight: 600,
            color: APP_TEXT_MUTED,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
          }}
        >
          {t("profile_title")}
        </h1>

        {brokenPhotoHint.messageKey ? (
          <div
            style={{
              marginBottom: 16,
              padding: "12px 14px",
              borderRadius: 12,
              border: `1px solid ${APP_BORDER}`,
              background: APP_CARD,
              color: APP_TEXT,
              fontSize: 13,
              lineHeight: 1.45,
            }}
          >
            <p style={{ margin: 0 }}>{t(brokenPhotoHint.messageKey)}</p>
            <button
              type="button"
              onClick={() => navigate("/profile/edit")}
              style={{
                marginTop: 10,
                border: "none",
                borderRadius: 10,
                background: BRAND_BG,
                color: TEXT_ON_BRAND,
                padding: "10px 14px",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t("edit_profile")}
            </button>
          </div>
        ) : null}

        <div
          style={{
            display: "flex",
            justifyContent: "center",
            marginBottom: "24px",
          }}
        >
          <div
            style={{
              position: "relative",
              width: PROFILE_AVATAR_SIZE_PX,
              height: PROFILE_AVATAR_SIZE_PX,
              borderRadius: "50%",
              overflow: "hidden",
              flexShrink: 0,
              border: `2px solid ${APP_BORDER}`,
              background: APP_CARD,
            }}
            aria-hidden={!finalAvatarImgSrc}
          >
            {showAvatarImgStable ? (
              <img
                ref={avatarImgDomRef}
                key={avatarImgReactKey}
                src={finalAvatarImgSrc!}
                alt=""
                onLoad={(e) => {
                  const img = e.currentTarget;
                  const eventSrc = img.getAttribute("src") || img.currentSrc || img.src || null;
                  const activeSrc = activeAvatarSrcRef.current;
                  const loadDecision = decideProfileAvatarImgLoad({
                    naturalWidth: img.naturalWidth,
                    naturalHeight: img.naturalHeight,
                    eventSrc,
                    activeSrc,
                  });
                  console.log("[PROFILE_IMG_RENDER_AUDIT]", {
                    event: "onLoad",
                    reactKey: avatarImgReactKey,
                    activeSrcKind: classifyImgSrcForIosDebug(activeSrc),
                    eventSrcKind: classifyImgSrcForIosDebug(eventSrc),
                    naturalWidth: img.naturalWidth,
                    naturalHeight: img.naturalHeight,
                    fallbackDecision: loadDecision.acceptAsLoaded
                      ? "accept_loaded"
                      : loadDecision.treatAsError
                        ? "treat_as_error"
                        : "ignore",
                    fallbackReason: loadDecision.reason,
                  });
                  if (loadDecision.acceptAsLoaded) {
                    setAvatarImgHadError(false);
                    logProfilePhotoComponentFound({
                      component: "Profile",
                      "props.photo": auditSrcKindOrPrefix(primaryStoredRef),
                      displaySrc: auditSrcKindOrPrefix(finalAvatarImgSrc),
                      "img.src": auditSrcKindOrPrefix(eventSrc),
                      onLoad: true,
                      onError: false,
                      naturalWidth: img.naturalWidth,
                      naturalHeight: img.naturalHeight,
                    });
                    profileAvatarImgHandlers.onLoad();
                    return;
                  }
                  if (!loadDecision.treatAsError) return;
                  // naturalWidth/Height 0 → même chemin qu’onError (source active uniquement).
                  const errDecision = decideProfileAvatarImgError({
                    eventSrc,
                    activeSrc,
                    sourceKind: avatarSourceDecision.sourceKind,
                    preferDirectHttpsAlready: preferDirectHttps,
                    httpsFallbackLockedForFingerprint: httpsFallbackLockFpRef.current,
                    activeFingerprint: activeAvatarFingerprint,
                  });
                  console.log("[PROFILE_IMG_RENDER_AUDIT]", {
                    event: "onLoad_as_error",
                    reactKey: avatarImgReactKey,
                    activeSrcKind: classifyImgSrcForIosDebug(activeSrc),
                    eventSrcKind: classifyImgSrcForIosDebug(eventSrc),
                    naturalWidth: img.naturalWidth,
                    naturalHeight: img.naturalHeight,
                    fallbackDecision: errDecision.applyPreferDirectHttps
                      ? "prefer_direct_https"
                      : errDecision.callHandlersOnError
                        ? "handlers_on_error"
                        : "ignore",
                    fallbackReason: errDecision.reason,
                  });
                  if (errDecision.reason === "stale_error_ignored") return;
                  setAvatarImgHadError(true);
                  if (errDecision.lockHttpsFallback && activeAvatarFingerprint) {
                    httpsFallbackLockFpRef.current = activeAvatarFingerprint;
                  }
                  if (errDecision.applyPreferDirectHttps) {
                    setPreferDirectHttps(true);
                    return;
                  }
                  if (errDecision.callHandlersOnError) {
                    profileAvatarImgHandlers.onError();
                  }
                }}
                onError={(e) => {
                  const img = e.currentTarget;
                  const eventSrc = img.getAttribute("src") || img.currentSrc || img.src || null;
                  const activeSrc = activeAvatarSrcRef.current;
                  const errDecision = decideProfileAvatarImgError({
                    eventSrc,
                    activeSrc,
                    sourceKind: avatarSourceDecision.sourceKind,
                    preferDirectHttpsAlready: preferDirectHttps,
                    httpsFallbackLockedForFingerprint: httpsFallbackLockFpRef.current,
                    activeFingerprint: activeAvatarFingerprint,
                  });
                  console.log("[PROFILE_IMG_RENDER_AUDIT]", {
                    event: "onError",
                    reactKey: avatarImgReactKey,
                    activeSrcKind: classifyImgSrcForIosDebug(activeSrc),
                    eventSrcKind: classifyImgSrcForIosDebug(eventSrc),
                    naturalWidth: img.naturalWidth,
                    naturalHeight: img.naturalHeight,
                    fallbackDecision: errDecision.applyPreferDirectHttps
                      ? "prefer_direct_https"
                      : errDecision.callHandlersOnError
                        ? "handlers_on_error"
                        : "ignore",
                    fallbackReason: errDecision.reason,
                  });
                  logProfilePhotoComponentFound({
                    component: "Profile",
                    "props.photo": auditSrcKindOrPrefix(primaryStoredRef),
                    displaySrc: auditSrcKindOrPrefix(finalAvatarImgSrc),
                    "img.src": auditSrcKindOrPrefix(eventSrc),
                    onLoad: false,
                    onError: true,
                    naturalWidth: img.naturalWidth,
                    naturalHeight: img.naturalHeight,
                  });
                  if (errDecision.reason === "stale_error_ignored") return;
                  setAvatarImgHadError(true);
                  if (errDecision.lockHttpsFallback && activeAvatarFingerprint) {
                    httpsFallbackLockFpRef.current = activeAvatarFingerprint;
                  }
                  if (errDecision.applyPreferDirectHttps) {
                    setPreferDirectHttps(true);
                    return;
                  }
                  if (errDecision.callHandlersOnError) {
                    profileAvatarImgHandlers.onError();
                  }
                }}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: "block",
                  zIndex: 2,
                }}
              />
            ) : showAvatarPlaceholder ? (
              <div
                aria-busy
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 1,
                  background: "linear-gradient(165deg, #18181B 0%, #2A2A2E 100%)",
                }}
              />
            ) : (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <IconProfileAvatarPlaceholder className="text-app-muted/70" size={52} />
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate("/mes-rencontres")}
          style={{
            width: "100%",
            marginBottom: "20px",
            padding: "14px 16px",
            borderRadius: "14px",
            border: `1px solid ${APP_BORDER}`,
            background: APP_CARD,
            color: APP_TEXT,
            fontSize: "15px",
            fontWeight: 600,
            cursor: "pointer",
            textAlign: "left",
            position: "relative",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            {t("my_meetups")}
            {activityPendingCount > 0 ? (
              <span
                aria-hidden
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  backgroundColor: "#FF3B3B",
                  flexShrink: 0,
                }}
              />
            ) : null}
          </span>
        </button>

        <button
          type="button"
          onClick={() => navigate("/invite")}
          style={{
            width: "100%",
            marginBottom: "20px",
            padding: "14px 16px",
            borderRadius: "14px",
            border: `1px solid ${APP_BORDER}`,
            background: APP_CARD,
            color: APP_TEXT,
            fontSize: "15px",
            fontWeight: 600,
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          {t("invite_friend_header")}
        </button>

        <button
          type="button"
          onClick={() => navigate("/profile/edit")}
          style={{
            width: "100%",
            marginBottom: "20px",
            padding: "14px 16px",
            borderRadius: "14px",
            border: `1px solid ${APP_BORDER}`,
            background: APP_CARD,
            color: APP_TEXT,
            fontSize: "15px",
            fontWeight: 600,
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          {t("edit_profile")}
        </button>

        {user && (
          <>
          <div
            style={{
              background: APP_CARD,
              borderRadius: "20px",
              padding: "24px",
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              marginBottom: "20px",
            }}
          >
            <span
              style={{
                display: "block",
                margin: "0 0 12px 0",
                fontSize: "16px",
                fontWeight: 600,
                color: APP_TEXT,
              }}
            >
              {t("profile_verification.title")}
            </span>
            <div>
              {profile && isIdentityVerified(profile) ? (
                <>
                  <div
                    style={{
                      marginBottom: "10px",
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >
                    <VerifiedBadge />
                  </div>
                  <p
                    style={{
                      margin: 0,
                      fontSize: "15px",
                      fontWeight: 500,
                      color: APP_TEXT_MUTED,
                      lineHeight: 1.5,
                    }}
                  >
                    {t("profile_verification.verified_body")}
                  </p>
                </>
              ) : profile && hasProfilePhotosModerationValidated(profile) ? (
                <p
                  style={{
                    margin: 0,
                    fontSize: "14px",
                    fontWeight: 500,
                    color: APP_TEXT_MUTED,
                    lineHeight: 1.5,
                  }}
                >
                  {t("profile_verification.photo_validated_hint")}
                </p>
              ) : (
                <div>
                  {(() => {
                    const s = (profile?.photo_status ?? "").toLowerCase();
                    if (s === "rejected") {
                      const lines = profile ? collectPhotoRejectionUserMessages(profile) : [];
                      return (
                        <>
                          <p
                            style={{
                              margin: "0 0 10px 0",
                              fontSize: "15px",
                              fontWeight: 500,
                              color: APP_TEXT_MUTED,
                              lineHeight: 1.5,
                            }}
                          >
                            Photos refusées — renvoie des images perso, visage + silhouette visibles.
                          </p>
                          {lines.length > 0 ? (
                            <ul
                              style={{
                                margin: 0,
                                paddingLeft: "1.1rem",
                                fontSize: "14px",
                                color: APP_TEXT_MUTED,
                                lineHeight: 1.5,
                              }}
                            >
                              {lines.map((line) => (
                                <li key={line} style={{ marginBottom: "6px" }}>
                                  {line}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </>
                      );
                    }
                    if (s === "review" || s === "pending" || s === "") {
                      return (
                        <p
                          style={{
                            margin: 0,
                            fontSize: "15px",
                            fontWeight: 500,
                            color: APP_TEXT_MUTED,
                            lineHeight: 1.5,
                          }}
                        >
                          {t("profile_verification.pending")}
                        </p>
                      );
                    }
                    return (
                      <p
                        style={{
                          margin: 0,
                          fontSize: "15px",
                          fontWeight: 500,
                          color: APP_TEXT_MUTED,
                          lineHeight: 1.5,
                        }}
                      >
                        {t("profile_verification.not_verified_body")}
                      </p>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>

          {profileSports.length > 0 ? (
            <div
              style={{
                background: APP_CARD,
                borderRadius: "20px",
                padding: "24px",
                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                marginBottom: "20px",
              }}
            >
              <h2
                style={{
                  margin: "0 0 14px 0",
                  fontSize: "16px",
                  fontWeight: 600,
                  color: APP_TEXT,
                }}
              >
                {t("profile_sports_levels_title")}
              </h2>
              <div style={{ display: "grid", gap: 10 }}>
                {profileSports.map((sport) => (
                  <div
                    key={String(sport.id)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        fontSize: "15px",
                        fontWeight: 600,
                        color: APP_TEXT,
                      }}
                    >
                      <span style={{ fontSize: "1.15rem", lineHeight: 1, flexShrink: 0 }} aria-hidden>
                        {sportPictogramForSlug(sport.slug)}
                      </span>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {sport.name}
                      </span>
                    </span>
                    <span
                      aria-hidden
                      style={{
                        flexShrink: 0,
                        fontSize: "14px",
                        letterSpacing: "0.06em",
                        color: APP_TEXT,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {sportPracticeLevelDots(sport.level)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div
            style={{
              background: APP_CARD,
              borderRadius: "20px",
              padding: "24px",
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              marginBottom: "20px",
            }}
          >
            <h2
              style={{
                margin: "0 0 8px 0",
                fontSize: "16px",
                fontWeight: 600,
                color: APP_TEXT,
              }}
            >
              {t("sport_phrase.title")}
            </h2>
            <p
              style={{
                margin: "0 0 12px 0",
                fontSize: "13px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                lineHeight: 1.45,
              }}
            >
              {t("sport_phrase.description")}
            </p>
            <textarea
              value={phraseDraft}
              onChange={(e) => {
                setPhraseDraft(e.target.value.slice(0, SPORT_PHRASE_MAX_LEN));
                setPhraseMessage(null);
              }}
              rows={3}
              maxLength={SPORT_PHRASE_MAX_LEN}
              placeholder={t("sport_phrase.placeholder")}
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "12px 14px",
                borderRadius: "12px",
                border: `1px solid ${APP_BORDER}`,
                background: APP_BG,
                color: APP_TEXT,
                fontSize: "15px",
                fontFamily: "inherit",
                resize: "vertical",
                minHeight: "88px",
              }}
            />
            <p style={{ margin: "6px 0 12px 0", fontSize: "12px", color: APP_TEXT_MUTED }}>
              {phraseDraft.length}/{SPORT_PHRASE_MAX_LEN}
            </p>
            <button
              type="button"
              onClick={() => void handleSaveSportPhrase()}
              disabled={phraseSaving}
              style={{
                width: "100%",
                padding: "12px 16px",
                borderRadius: "12px",
                border: "none",
                fontSize: "15px",
                fontWeight: 600,
                cursor: phraseSaving ? "wait" : "pointer",
                background: phraseSaving ? CTA_DISABLED_BG : BRAND_BG,
                color: TEXT_ON_BRAND,
              }}
            >
              {phraseSaving ? t("loading") : t("sport_phrase.save")}
            </button>
            {phraseMessage ? (
              <p style={{ margin: "10px 0 0 0", fontSize: "14px", color: APP_TEXT_MUTED }}>
                {phraseMessage === SPORT_PHRASE_SAVED_FLAG ? t("sport_phrase.saved") : phraseMessage}
              </p>
            ) : null}
          </div>

          <div
            style={{
              background: APP_CARD,
              borderRadius: "20px",
              padding: "20px 24px",
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              marginBottom: "20px",
            }}
          >
            <h2
              style={{
                margin: "0 0 8px 0",
                fontSize: "16px",
                fontWeight: 600,
                color: APP_TEXT,
              }}
            >
              {t("profile_meetings_title")}
            </h2>
            <p
              style={{
                margin: "0 0 14px 0",
                fontSize: "13px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                lineHeight: 1.45,
              }}
            >
              {t("meetups.preferences_description")}
            </p>
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "10px",
                marginBottom: "14px",
                fontSize: "14px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={needsAdaptedActivities}
                onChange={(e) => {
                  setNeedsAdaptedActivities(e.target.checked);
                  setAccessibilityMessage(null);
                }}
                style={{ marginTop: "3px", width: "16px", height: "16px", flexShrink: 0 }}
              />
              <span>{t("meetups.mobility_adapted")}</span>
            </label>
            <p
              style={{
                margin: "0 0 8px 0",
                fontSize: "12px",
                fontWeight: 600,
                letterSpacing: "0.04em",
                textTransform: "uppercase",
                color: APP_TEXT_MUTED,
              }}
            >
              {t("profile_who_interests")}
            </p>
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "10px",
                marginBottom: "10px",
                fontSize: "14px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={prefOpenToStandard}
                onChange={(e) => {
                  setPrefOpenToStandard(e.target.checked);
                  setAccessibilityMessage(null);
                }}
                style={{ marginTop: "3px", width: "16px", height: "16px", flexShrink: 0 }}
              />
              <span>{t("meetups.interested_classic_profiles")}</span>
            </label>
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "10px",
                marginBottom: "14px",
                fontSize: "14px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={prefOpenToAdapted}
                onChange={(e) => {
                  setPrefOpenToAdapted(e.target.checked);
                  setAccessibilityMessage(null);
                }}
                style={{ marginTop: "3px", width: "16px", height: "16px", flexShrink: 0 }}
              />
              <span>{t("meetups.interested_adapted_profiles")}</span>
            </label>
            {accessibilityMessage && accessibilityMessage !== ACCESSIBILITY_SAVE_SUCCESS ? (
              <p
                style={{
                  margin: "0 0 12px 0",
                  fontSize: "13px",
                  fontWeight: 500,
                  lineHeight: 1.45,
                  color: "rgb(251 191 36)",
                }}
              >
                {accessibilityMessage}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => void handleSaveAccessibility()}
              disabled={accessibilitySaving}
              style={{
                width: "100%",
                padding: "10px 14px",
                borderRadius: "12px",
                border: "none",
                background: accessibilitySaving ? CTA_DISABLED_BG : BRAND_BG,
                color: TEXT_ON_BRAND,
                fontSize: "14px",
                fontWeight: 600,
                cursor: accessibilitySaving ? "wait" : "pointer",
                transition: "transform 0.15s ease, opacity 0.15s ease",
              }}
            >
              {accessibilitySaving
                ? t("loading")
                : accessibilityMessage === ACCESSIBILITY_SAVE_SUCCESS
                  ? t("saved_check")
                  : t("save_preferences")}
            </button>
          </div>

          {/* Disabled temporarily: active meeting mode caused profile reload loop — whole "Mode rencontre active" card (title, description, toggle, countdown, error). */}

          {user?.id ? (
            <ProfileMoveVisibilitySection userId={user.id} />
          ) : null}

          {user?.id ? (
            <MeetingAgeRangePreferencesPanel
              userId={user.id}
              revisionKey={meetingAgePrefsRevisionKey}
              preferredMinResolved={preferredMeetingAgeBounds.min}
              preferredMaxResolved={preferredMeetingAgeBounds.max}
              onAfterSuccessfulSave={async (min, max) => {
                if (profile) {
                  commitProfileRow({
                    ...profile,
                    preferred_age_min: min,
                    preferred_age_max: max,
                  });
                }
                await refetchProfile();
                await syncProfileForScreen();
                redirectToMoveAfterSave();
              }}
            />
          ) : null}

          <div
            style={{
              background: APP_CARD,
              borderRadius: "20px",
              padding: "20px 24px",
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              marginBottom: "20px",
            }}
          >
            <h2
              style={{
                margin: "0 0 8px 0",
                fontSize: "16px",
                fontWeight: 600,
                color: APP_TEXT,
              }}
            >
              {t("location")}
            </h2>
            <p
              style={{
                margin: "0 0 14px 0",
                fontSize: "13px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                lineHeight: 1.45,
              }}
            >
              {t("location_profile_hint")}
            </p>
            <p
              style={{
                margin: "0 0 14px 0",
                fontSize: "13px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                lineHeight: 1.45,
              }}
            >
              {t("onboarding_manual_city_notice")}
            </p>
            <label
              style={{
                display: "block",
                marginBottom: "8px",
                fontSize: "13px",
                fontWeight: 600,
                color: APP_TEXT,
              }}
            >
              {t("city")}
            </label>
            <input
              ref={locCityInputRef}
              type="text"
              value={locCity}
              onChange={(e) => {
                setLocCity(e.target.value);
                setLocConfirmed(null);
                setLocMessage(null);
              }}
              placeholder={t("city_example")}
              autoComplete="address-level2"
              style={{
                width: "100%",
                marginBottom: locSuggestions.length > 0 ? "8px" : "14px",
                padding: "10px 12px",
                borderRadius: "12px",
                border: "1px solid #2A2A2E",
                background: APP_BG,
                fontSize: "15px",
                color: APP_TEXT,
                boxSizing: "border-box",
              }}
            />
            {locSuggestions.length > 0 ? (
              <ul
                style={{
                  margin: "0 0 14px 0",
                  padding: 0,
                  listStyle: "none",
                  borderRadius: "12px",
                  border: "1px solid #2A2A2E",
                  background: APP_CARD,
                  maxHeight: "160px",
                  overflowY: "auto",
                }}
              >
                {locSuggestions.map((sug, sugIdx) => (
                  <li key={`${sug.lat}-${sug.lng}-${String(sug.country ?? "")}-${sugIdx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        const short =
                          (sug.locality && sug.locality.trim()) ||
                          formatCityDisplay(sug.label) ||
                          sug.label;
                        setLocCity(short);
                        setLocConfirmed(sug);
                        setLocSuggestions([]);
                        setLocMessage(null);
                      }}
                      style={{
                        width: "100%",
                        padding: "10px 12px",
                        border: "none",
                        background: "transparent",
                        color: APP_TEXT,
                        fontSize: "14px",
                        fontWeight: 600,
                        textAlign: "left",
                        cursor: "pointer",
                      }}
                    >
                      {formatCitySuggestionListLabel(locSuggestions, sugIdx)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <label
              style={{
                display: "block",
                marginBottom: "8px",
                fontSize: "13px",
                fontWeight: 600,
                color: APP_TEXT,
              }}
            >
              {t("search_radius_km")}
            </label>
            <select
              ref={locRadiusSelectRef}
              value={locRadius}
              onChange={(e) => {
                setLocRadius(e.target.value);
                setLocMessage(null);
              }}
              style={{
                width: "100%",
                marginBottom: "14px",
                padding: "10px 12px",
                borderRadius: "12px",
                border: "1px solid #2A2A2E",
                background: APP_BG,
                fontSize: "15px",
                color: APP_TEXT,
                boxSizing: "border-box",
              }}
            >
              <option value="10">{t("distance_10_km")}</option>
              <option value="25">{t("distance_25_km")}</option>
              <option value="50">{t("distance_50_km")}</option>
              <option value="100">{t("distance_100_km")}</option>
            </select>
            <button
              type="button"
              disabled={geoLoading}
              onClick={() => void handleUseMyLocation()}
              style={{
                width: "100%",
                marginBottom: "10px",
                padding: "10px 14px",
                borderRadius: "12px",
                border: `1px solid #2A2A2E`,
                background: APP_BG,
                color: APP_TEXT,
                fontSize: "14px",
                fontWeight: 600,
                cursor: geoLoading ? "wait" : "pointer",
              }}
            >
              {geoLoading ? t("loading") : t("use_current_location")}
            </button>
            <button
              type="button"
              disabled={locSaving}
              onClick={() => void handleSaveLocation()}
              style={{
                width: "100%",
                padding: "10px 14px",
                borderRadius: "12px",
                border: "none",
                background: locSaving ? CTA_DISABLED_BG : BRAND_BG,
                color: TEXT_ON_BRAND,
                fontSize: "14px",
                fontWeight: 600,
                cursor: locSaving ? "wait" : "pointer",
              }}
            >
              {locSaving ? t("loading") : t("save_location")}
            </button>
            {locMessage ? (
              <p
                style={{
                  margin: "12px 0 0 0",
                  fontSize: "13px",
                  fontWeight: 500,
                  color: locMessage.includes("Enregistr") ? "rgb(52 211 153)" : APP_TEXT_MUTED,
                  lineHeight: 1.45,
                }}
              >
                {locMessage}
              </p>
            ) : null}
          </div>

          {growth?.referral_code ? (
            <div
              id="growth_invite"
              style={{
                background: APP_CARD,
                borderRadius: "20px",
                padding: "20px 24px",
                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                marginBottom: "20px",
                border: `1px solid ${APP_BORDER}`,
              }}
            >
              <h2
                style={{
                  margin: "0 0 6px 0",
                  fontSize: "16px",
                  fontWeight: 600,
                  color: APP_TEXT,
                }}
              >
                {t("growth_invite_title")}
              </h2>
              <p
                style={{
                  margin: "0 0 14px 0",
                  fontSize: "13px",
                  fontWeight: 500,
                  color: APP_TEXT_MUTED,
                  lineHeight: 1.45,
                }}
              >
                {t("growth_invite_sub")}
              </p>
              <p style={{ margin: "0 0 4px 0", fontSize: "12px", fontWeight: 600, color: APP_TEXT_MUTED }}>
                {t("growth_your_code")}
              </p>
              <p
                style={{
                  margin: "0 0 12px 0",
                  fontSize: "20px",
                  fontWeight: 700,
                  letterSpacing: "0.12em",
                  color: APP_TEXT,
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                {growth.referral_code}
              </p>
              {typeof growth.rewind_credits === "number" ? (
                <p style={{ margin: "0 0 12px 0", fontSize: "13px", color: APP_TEXT_MUTED }}>
                  {t("growth_rewinds")}: {growth.rewind_credits}
                </p>
              ) : null}
              <button
                type="button"
                onClick={async () => {
                  if (!growth.referral_code) return;
                  const link = buildAuthReferralLink(growth.referral_code);
                  try {
                    await navigator.clipboard.writeText(link);
                    setGrowthLinkCopied(true);
                    window.setTimeout(() => setGrowthLinkCopied(false), 2000);
                  } catch {
                    setGrowthLinkCopied(false);
                  }
                }}
                style={{
                  width: "100%",
                  padding: "10px 14px",
                  borderRadius: "12px",
                  border: "none",
                  background: growthLinkCopied ? CTA_DISABLED_BG : BRAND_BG,
                  color: TEXT_ON_BRAND,
                  fontSize: "14px",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {growthLinkCopied ? t("rl_session_link_copied") : t("growth_copy_link")}
              </button>
            </div>
          ) : null}

          <div
            style={{
              background: APP_CARD,
              borderRadius: "20px",
              padding: "20px 24px",
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
              marginBottom: "20px",
            }}
          >
            <h2
              style={{
                margin: "0 0 8px 0",
                fontSize: "16px",
                fontWeight: 600,
                color: APP_TEXT,
              }}
            >
              {t("security")}
            </h2>
            <p
              style={{
                margin: "0 0 10px 0",
                fontSize: "13px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                lineHeight: 1.45,
              }}
            >
              {t("security_intro")}
            </p>
            <ul
              style={{
                margin: 0,
                paddingLeft: "1.1rem",
                fontSize: "13px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                lineHeight: 1.55,
              }}
            >
              <li style={{ marginBottom: "6px" }}>{t("report_behavior")}</li>
              <li>{t("hide_user")}</li>
            </ul>
            <button
              type="button"
              onClick={() => navigate("/account-settings")}
              style={{
                marginTop: "16px",
                width: "100%",
                padding: "10px 14px",
                borderRadius: "12px",
                border: "none",
                background: BRAND_BG,
                color: TEXT_ON_BRAND,
                fontSize: "14px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t("manage_account")}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={isSigningOut}
            aria-busy={isSigningOut}
            style={{
              width: "100%",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              padding: "11px 14px",
              borderRadius: "12px",
              border: "1px solid #2A2A2E",
              background: "transparent",
              color: APP_TEXT_MUTED,
              fontSize: "14px",
              fontWeight: 500,
              cursor: isSigningOut ? "not-allowed" : "pointer",
              opacity: isSigningOut ? 0.6 : 1,
            }}
          >
            <IconSignOut size={18} color="currentColor" />
            {isSigningOut
              ? language === "en"
                ? "Signing out…"
                : "Déconnexion…"
              : t("logout")}
          </button>
          <div
            style={{
              marginTop: "12px",
              background: APP_CARD,
              borderRadius: "14px",
              padding: "14px",
              border: `1px solid ${APP_BORDER}`,
            }}
          >
            <p style={{ margin: "0 0 10px 0", fontSize: "13px", fontWeight: 600, color: APP_TEXT_MUTED }}>
              {t("language")}
            </p>
            <LanguageSwitcher />
          </div>
          </>
        )}
      </main>
    </div>
  );
}
