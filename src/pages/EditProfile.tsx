import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MeetingAgeRangePreferencesPanel } from "../components/MeetingAgeRangePreferencesPanel";
import { useAuth } from "../contexts/AuthContext";
import { supabase } from "../lib/supabase";
import {
  APP_BG,
  APP_BORDER,
  APP_CARD,
  APP_TEXT,
  APP_TEXT_MUTED,
  BRAND_BG,
  CTA_DISABLED_BG,
  PHOTO_PENDING_AMBER,
  TEXT_ON_BRAND,
} from "../constants/theme";
import { IconClock } from "../components/ui/Icon";
import {
  SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK,
  SPLOVE_BOTTOM_NAV_HEIGHT_VAR,
} from "../constants/appBottomNavLayout";
import { normalizePreferredAgeRange } from "../lib/profileAge";
import { parseSportMatchPreference, type SportMatchPreferenceDb } from "../lib/sportMatchPreference";
import { useTranslation } from "../i18n/useTranslation";
import { antiExitValidator } from "../lib/antiExitValidator";
import {
  logPhotoDebug,
  useProfilePhotoDisplaySrc,
  useProfilePhotoIosDisplayLayer,
} from "../hooks/useProfilePhotoDisplaySrc";
import { fetchProfileScreenFields, mergeProfileScreenRowPreservingPhotos } from "../lib/profileScreenHydrate";
import {
  logProfilePhotoUiDecision,
} from "../lib/profilePhotoDisplayUrl";
import { normalizeProfileRowCanonicalPhotos } from "../lib/onboardingProfilePhotos";
import { PhotoFlowLog, photoFlowFieldsFromRow } from "../lib/photoFlowLog";
import { PhotoRenderLog } from "../lib/photoRenderLog";
import { logPhotoComponent, logPhotoTrace } from "../lib/photoTraceLog";
import { invalidateProfilePhotoDisplayCaches } from "../lib/profilePhotoDisplayInvalidate";
import { coerceProfileHeightCm, parseHeightCmOptionalInput } from "../lib/profileHeightCm";
import { removeBrokenProfilePhotoObject } from "../lib/profilePhotoUploadVerify";
import { profilePhotoObjectPathFromStoredValue } from "../lib/profilePhotoSignedUrl";
import {
  buildOnboardingGalleryUpsertPayload,
  countPersistedGalleryPhotos,
  createEmptyOnboardingPhotoGallery,
  findRemovedGalleryPhotos,
  ONBOARDING_MIN_PHOTOS,
  orderedPhotoRefsFromProfileRow,
} from "../lib/onboardingPhotoGallery";
import {
  combineEditProfileModerationOutcomes,
  galleryStorageRefsSafeToDelete,
  interpretEditProfileModerationResult,
  mandatoryPhotoSlotsNeedingModeration,
  storagePathForMandatoryPhoto,
} from "../lib/editProfilePhotoModeration";
import { optionalPhotoChanges } from "../lib/optionalPhotoModeration";
import { submitOptionalPhoto, removeOptionalPhoto } from "../services/optionalPhotoModeration.service";
import { invokeModeratePhoto } from "../services/photoModeration.service";
import { photoModerationHeadline, photoModerationRejectedDetail } from "../lib/photoModerationUi";
import { EditProfilePhotoGallery } from "../components/profile/EditProfilePhotoGallery";
import { sportPictogramForSlug } from "../lib/onboardingSportsQuickPick";
import {
  SPORT_PRACTICE_LEVELS,
  hasValidSportPracticeLevel,
  normalizeSportPracticeLevel,
  sportPracticeLevelI18nKey,
} from "../lib/sportPracticeLevel";
import {
  buildEditProfileSportRows,
  replaceOwnProfileSports,
} from "../lib/editProfileSportsPersistence";
import {
  hydrateEditProfilePhotoStatus,
  isEditProfilePhotoAwaitingReview,
  omitUnpublishedMandatoryPhotoFields,
  type EditProfileMandatoryStatus,
  type OptionalPhotoStatusBySlot,
} from "../lib/editProfilePhotoStatus";

type SportOption = { id: string | number; name: string; slug?: string | null; category?: string | null };
type LookingForValue =
  | "women"
  | "men"
  | "trans_women"
  | "trans_men"
  | "non_binary"
  | "all";

const LOOKING_FOR_OPTIONS: { value: LookingForValue; label: string }[] = [
  { value: "women", label: "gender_preference.women" },
  { value: "men", label: "gender_preference.men" },
  { value: "trans_women", label: "gender_preference.trans_women" },
  { value: "trans_men", label: "gender_preference.trans_men" },
  { value: "non_binary", label: "gender_preference.non_binary" },
  { value: "all", label: "gender_preference.everyone" },
];

const INTENT_OPTIONS = [
  { value: "dating_feeling", label: "intentions.dating" },
  { value: "sport_social", label: "intentions.sport" },
  { value: "both", label: "intentions.both" },
] as const;

const EDIT_SPORT_MATCH_OPTIONS: readonly {
  value: SportMatchPreferenceDb;
  labelKey: string;
  descKey: string;
}[] = [
  { value: "same_sports", labelKey: "sport_match_pref_same_label", descKey: "sport_match_pref_same_desc" },
  {
    value: "open_to_different_sports",
    labelKey: "sport_match_pref_open_label",
    descKey: "sport_match_pref_open_desc",
  },
  { value: "both", labelKey: "sport_match_pref_both_label", descKey: "sport_match_pref_both_desc" },
];

type EditProfilePhotoFields = {
  portrait_url?: string | null;
  main_photo_url?: string | null;
  avatar_url?: string | null;
  fullbody_url?: string | null;
};

/** EditProfile : portrait d’abord (slot upload), puis repli main / avatar. */
function buildEditPrimaryPhotoCandidates(
  profile: EditProfilePhotoFields | null | undefined,
  localSavedUrl: string,
): { refs: string[]; fieldByRef: Record<string, string> } {
  const normalized = profile
    ? (normalizeProfileRowCanonicalPhotos(profile as Record<string, unknown>, supabase) ??
      (profile as Record<string, unknown>))
    : null;
  const fieldOrder = ["portrait_url", "main_photo_url", "avatar_url"] as const;
  const refs: string[] = [];
  const fieldByRef: Record<string, string> = {};
  const seen = new Set<string>();
  const push = (key: (typeof fieldOrder)[number], value: unknown) => {
    const t = typeof value === "string" ? value.trim() : "";
    if (!t || seen.has(t)) return;
    seen.add(t);
    refs.push(t);
    fieldByRef[t] = key;
  };
  for (const key of fieldOrder) {
    push(key, normalized?.[key]);
  }
  const local = localSavedUrl.trim();
  if (local && !seen.has(local)) {
    refs.push(local);
    fieldByRef[local] = "portrait_url";
  }
  return { refs, fieldByRef };
}

/** EditProfile : fullbody uniquement (+ URL locale post-upload). */
function buildEditSecondaryPhotoCandidates(
  profile: EditProfilePhotoFields | null | undefined,
  localSavedUrl: string,
): { refs: string[]; fieldByRef: Record<string, string> } {
  const normalized = profile
    ? (normalizeProfileRowCanonicalPhotos(profile as Record<string, unknown>, supabase) ??
      (profile as Record<string, unknown>))
    : null;
  const refs: string[] = [];
  const fieldByRef: Record<string, string> = {};
  const fullbody =
    typeof normalized?.fullbody_url === "string" ? normalized.fullbody_url.trim() : "";
  if (fullbody) {
    refs.push(fullbody);
    fieldByRef[fullbody] = "fullbody_url";
  }
  const local = localSavedUrl.trim();
  if (local && local !== fullbody) {
    refs.push(local);
    fieldByRef[local] = "fullbody_url";
  }
  return { refs, fieldByRef };
}

function mergeBlobPreviewWithSavedRefs(
  previewUrl: string,
  hasPendingFile: boolean,
  savedRefs: string[],
): string[] {
  if (!hasPendingFile || !previewUrl.trim()) return savedRefs;
  const blob = previewUrl.trim();
  return [blob, ...savedRefs.filter((r) => r !== blob)];
}

function mapDbIntentToUi(raw: unknown): (typeof INTENT_OPTIONS)[number]["value"] {
  const n = String(raw ?? "").trim().toLowerCase();
  if (n === "amical" || n === "friendly" || n === "sport_social") return "sport_social";
  if (n === "both") return "both";
  return "dating_feeling";
}

function mapUiIntentToDb(raw: (typeof INTENT_OPTIONS)[number]["value"]): string {
  if (raw === "sport_social") return "Amical";
  if (raw === "both") return "both";
  return "Amoureux";
}

function parseLookingFor(raw: unknown): LookingForValue[] {
  const list = Array.isArray(raw)
    ? raw.map((x) => String(x ?? ""))
    : String(raw ?? "")
        .split(",")
        .map((x) => x.trim());
  const out: LookingForValue[] = [];
  for (const item of list) {
    const n = item.toLowerCase();
    const mapped =
      n === "women" || n === "femme" || n === "femmes"
        ? "women"
        : n === "men" || n === "homme" || n === "hommes"
          ? "men"
          : n === "trans_women" || n === "femmes trans"
            ? "trans_women"
            : n === "trans_men" || n === "hommes trans"
              ? "trans_men"
              : n === "non_binary" || n === "non-binaire"
                ? "non_binary"
                : n === "all" || n === "tous"
                  ? "all"
                  : "";
    if (mapped && !out.includes(mapped as LookingForValue)) out.push(mapped as LookingForValue);
  }
  return out.includes("all") ? ["all"] : out;
}

export default function EditProfile() {
  console.error("[TRACE EXECUTED] EditProfile.tsx");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, profile, refetchProfile, commitProfileRow } = useAuth();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const [sportsCatalog, setSportsCatalog] = useState<SportOption[]>([]);
  const [selectedSports, setSelectedSports] = useState<SportOption[]>([]);
  const [sportLevelsById, setSportLevelsById] = useState<Record<string, string>>({});
  const [sportSearch, setSportSearch] = useState("");

  const [intent, setIntent] = useState<(typeof INTENT_OPTIONS)[number]["value"]>("dating_feeling");
  const [lookingFor, setLookingFor] = useState<LookingForValue[]>([]);
  const [sportMatchPreference, setSportMatchPreference] = useState<SportMatchPreferenceDb>("same_sports");
  const [heightCmInput, setHeightCmInput] = useState("");
  const [bio, setBio] = useState("");

  const [savedGalleryUrls, setSavedGalleryUrls] = useState<string[]>(createEmptyOnboardingPhotoGallery);
  const [draftGalleryUrls, setDraftGalleryUrls] = useState<string[]>(createEmptyOnboardingPhotoGallery);
  const [slot1Status, setSlot1Status] = useState<EditProfileMandatoryStatus | null>(null);
  const [slot2Status, setSlot2Status] = useState<EditProfileMandatoryStatus | null>(null);
  const [optionalStatusBySlot, setOptionalStatusBySlot] = useState<OptionalPhotoStatusBySlot>({});
  const [photoStatusReady, setPhotoStatusReady] = useState(false);
  const [photoUploadingSlotIndex, setPhotoUploadingSlotIndex] = useState<number | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const [portraitUrl, setPortraitUrl] = useState("");
  const [bodyUrl, setBodyUrl] = useState("");
  const [portraitFile, setPortraitFile] = useState<File | null>(null);
  const [bodyFile, setBodyFile] = useState<File | null>(null);
  const [portraitPreviewUrl, setPortraitPreviewUrl] = useState<string>("");
  const [bodyPreviewUrl, setBodyPreviewUrl] = useState<string>("");
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const galleryHydratedRef = useRef(false);

  const primaryEditCandidates = useMemo(
    () => buildEditPrimaryPhotoCandidates(profile, portraitUrl),
    [profile, portraitUrl],
  );
  const secondaryEditCandidates = useMemo(
    () => buildEditSecondaryPhotoCandidates(profile, bodyUrl),
    [profile, bodyUrl],
  );

  const portraitRefs = useMemo(
    () =>
      mergeBlobPreviewWithSavedRefs(
        portraitPreviewUrl,
        Boolean(portraitFile),
        primaryEditCandidates.refs,
      ),
    [portraitPreviewUrl, portraitFile, primaryEditCandidates.refs],
  );

  const bodyRefs = useMemo(
    () =>
      mergeBlobPreviewWithSavedRefs(bodyPreviewUrl, Boolean(bodyFile), secondaryEditCandidates.refs),
    [bodyPreviewUrl, bodyFile, secondaryEditCandidates.refs],
  );

  const primaryPhotoLogContext = useMemo(
    () => ({
      userId: user?.id ?? null,
      profileId: profile?.id ?? user?.id ?? null,
      source: "edit_profile.screen",
      fieldByRef: primaryEditCandidates.fieldByRef,
    }),
    [user?.id, profile?.id, primaryEditCandidates.fieldByRef],
  );

  const secondaryPhotoLogContext = useMemo(
    () => ({
      userId: user?.id ?? null,
      profileId: profile?.id ?? user?.id ?? null,
      source: "edit_profile.screen",
      fieldByRef: secondaryEditCandidates.fieldByRef,
    }),
    [user?.id, profile?.id, secondaryEditCandidates.fieldByRef],
  );

  const primaryPhoto = useProfilePhotoDisplaySrc(portraitRefs, {
    logContext: primaryPhotoLogContext,
  });
  const secondaryPhoto = useProfilePhotoDisplaySrc(bodyRefs, {
    logContext: secondaryPhotoLogContext,
  });

  const primaryStoredRef = primaryEditCandidates.refs[0] ?? null;
  const secondaryStoredRef = secondaryEditCandidates.refs[0] ?? null;

  const primaryIosLayer = useProfilePhotoIosDisplayLayer(primaryPhoto, primaryStoredRef, {
    disableIosFetch: Boolean(portraitFile),
    remoteBaseOverride: portraitFile ? portraitPreviewUrl || primaryPhoto.src || null : undefined,
  });
  const secondaryIosLayer = useProfilePhotoIosDisplayLayer(secondaryPhoto, secondaryStoredRef);

  const primaryImgSrc = primaryIosLayer.displaySrc;
  const secondaryImgSrc = secondaryIosLayer.displaySrc;

  const showPrimaryImg = primaryIosLayer.mountImg && Boolean(primaryImgSrc);
  const showSecondaryImg = secondaryIosLayer.mountImg && Boolean(secondaryImgSrc);

  useEffect(() => {
    logPhotoComponent("EditProfile.tsx");
  }, []);

  useEffect(() => {
    logPhotoTrace({
      screen: "Modifier mon profil",
      component: "EditProfile.tsx",
      userId: user?.id ?? null,
      portrait_url: profile?.portrait_url ?? portraitUrl ?? null,
      main_photo_url: typeof profile?.main_photo_url === "string" ? profile.main_photo_url : null,
      avatar_url: typeof profile?.avatar_url === "string" ? profile.avatar_url : null,
      portraitDisplayResolved: primaryPhoto.src,
      facePreviewSrc: primaryImgSrc ? "set" : "missing",
      finalImgSrc: primaryImgSrc,
      extra: {
        showPrimaryImg,
        showSecondaryImg,
        secondaryFinalImgSrc: secondaryImgSrc,
      },
    });
  }, [
    user?.id,
    profile?.portrait_url,
    profile?.main_photo_url,
    profile?.avatar_url,
    portraitUrl,
    primaryPhoto.src,
    primaryImgSrc,
    secondaryImgSrc,
    showPrimaryImg,
    showSecondaryImg,
  ]);

  useEffect(() => {
    if (!user?.id) return;

    const logSlot = (
      slot: "primary" | "secondary",
      showing: boolean,
      imgSrc: string | null,
      storedRef: string | null,
      photo: typeof primaryPhoto,
      refs: string[],
      iosResolving?: boolean,
      iosFailed?: boolean,
      iosDataUrl?: boolean,
    ) => {
      if (showing && imgSrc) {
        PhotoFlowLog.profilePhotoResolved({
          userId: user.id,
          profileId: profile?.id ?? user.id,
          screen: "EditProfile",
          photoField: photo.activeField,
          storedRef,
          displayUrl: imgSrc,
          candidateIndex: photo.urlIndex,
        });
        return;
      }
      let reason: Parameters<typeof PhotoFlowLog.placeholderShown>[0]["reason"] = "unknown";
      if (refs.length === 0) reason = "no_photo_refs_in_profile";
      else if (photo.isLoading && slot === "secondary") reason = "secondary_loading";
      else if (photo.isLoading) reason = "resolving_urls";
      else if (iosResolving) reason = "ios_capacitor_resolving";
      else if (photo.isFailed && !photo.src) reason = "url_resolution_failed";
      else if (!imgSrc) reason = "no_display_src";
      else if (iosFailed && !iosDataUrl) reason = "ios_capacitor_failed";
      PhotoFlowLog.placeholderShown({
        screen: "EditProfile",
        slot,
        userId: user.id,
        profileId: profile?.id ?? user.id,
        reason,
        photoFields: photoFlowFieldsFromRow(profile as Record<string, unknown> | undefined),
        storedRef,
        resolvedUrl: photo.src,
        extra: {
          candidateRefCount: refs.length,
          isLoading: photo.isLoading,
          isFailed: photo.isFailed,
        },
      });
    };

    logSlot(
      "primary",
      showPrimaryImg,
      primaryImgSrc,
      primaryStoredRef,
      primaryPhoto,
      portraitRefs,
      primaryIosLayer.ios.isResolving,
      primaryIosLayer.ios.resolutionFailed,
      primaryIosLayer.ios.usingDataUrl,
    );
    logSlot(
      "secondary",
      showSecondaryImg,
      secondaryImgSrc,
      secondaryStoredRef,
      secondaryPhoto,
      bodyRefs,
      secondaryIosLayer.ios.isResolving,
      secondaryIosLayer.ios.resolutionFailed,
      secondaryIosLayer.ios.usingDataUrl,
    );

    logProfilePhotoUiDecision("edit_profile.screen", profile, primaryImgSrc, "primary");
    logProfilePhotoUiDecision("edit_profile.screen", profile, secondaryImgSrc, "secondary");
    PhotoRenderLog.displaySrc({
      screen: "EditProfile",
      displaySrc: primaryImgSrc,
      resolvedUrl: primaryPhoto.src,
      profile,
      extra: { profileId: profile?.id ?? user?.id ?? null, slot: "primary" },
    });
    PhotoRenderLog.resolvedUrl({
      screen: "EditProfile",
      displaySrc: primaryImgSrc,
      resolvedUrl: primaryPhoto.src,
      profile,
      extra: { profileId: profile?.id ?? user?.id ?? null, slot: "primary", urlIndex: primaryPhoto.urlIndex },
    });
    PhotoRenderLog.displaySrc({
      screen: "EditProfile",
      displaySrc: secondaryImgSrc,
      resolvedUrl: secondaryPhoto.src,
      profile,
      extra: { profileId: profile?.id ?? user?.id ?? null, slot: "secondary" },
    });
    PhotoRenderLog.resolvedUrl({
      screen: "EditProfile",
      displaySrc: secondaryImgSrc,
      resolvedUrl: secondaryPhoto.src,
      profile,
      extra: { profileId: profile?.id ?? user?.id ?? null, slot: "secondary", urlIndex: secondaryPhoto.urlIndex },
    });
    logPhotoDebug("screen.render", {
      screen: "EditProfile",
      userId: user.id,
      profileId: profile?.id ?? user.id,
      storedRef: primaryStoredRef,
      displaySrc: primaryImgSrc,
      photoFields: {
        portrait_url: profile?.portrait_url ?? portraitUrl ?? null,
        avatar_url: typeof profile?.avatar_url === "string" ? profile.avatar_url : null,
        fullbody_url: profile?.fullbody_url ?? bodyUrl ?? null,
        main_photo_url: profile?.main_photo_url ?? null,
      },
      isLoading: primaryPhoto.isLoading,
      isFailed: primaryPhoto.isFailed,
      extra: {
        slot: "primary",
        showPrimaryImg,
        hookSrc: primaryPhoto.src,
        iosResolving: primaryIosLayer.ios.isResolving,
        iosResolutionFailed: primaryIosLayer.ios.resolutionFailed,
      },
    });
    logPhotoDebug("screen.render", {
      screen: "EditProfile",
      userId: user.id,
      profileId: profile?.id ?? user.id,
      storedRef: secondaryStoredRef,
      displaySrc: secondaryImgSrc,
      photoFields: {
        portrait_url: profile?.portrait_url ?? null,
        avatar_url: typeof profile?.avatar_url === "string" ? profile.avatar_url : null,
        fullbody_url: profile?.fullbody_url ?? bodyUrl ?? null,
        main_photo_url: profile?.main_photo_url ?? null,
      },
      isLoading: secondaryPhoto.isLoading,
      isFailed: secondaryPhoto.isFailed,
      extra: {
        slot: "secondary",
        showSecondaryImg,
        hookSrc: secondaryPhoto.src,
        iosResolving: secondaryIosLayer.ios.isResolving,
        iosResolutionFailed: secondaryIosLayer.ios.resolutionFailed,
      },
    });
  }, [
    user?.id,
    profile,
    showPrimaryImg,
    showSecondaryImg,
    primaryImgSrc,
    secondaryImgSrc,
    primaryStoredRef,
    secondaryStoredRef,
    portraitRefs,
    bodyRefs,
    primaryPhoto,
    secondaryPhoto,
    primaryIosLayer.ios.isResolving,
    primaryIosLayer.ios.resolutionFailed,
    primaryIosLayer.ios.usingDataUrl,
    secondaryIosLayer.ios.isResolving,
    secondaryIosLayer.ios.resolutionFailed,
    secondaryIosLayer.ios.usingDataUrl,
    primaryPhoto.src,
    secondaryPhoto.src,
    primaryPhoto.urlIndex,
    secondaryPhoto.urlIndex,
  ]);

  useEffect(() => {
    if (portraitFile) return;
    if (primaryIosLayer.ios.resolutionFailed && !primaryIosLayer.ios.usingDataUrl) {
      primaryPhoto.onImageError();
    }
  }, [
    portraitFile,
    primaryIosLayer.ios.resolutionFailed,
    primaryIosLayer.ios.usingDataUrl,
    primaryPhoto.onImageError,
  ]);

  useEffect(() => {
    if (secondaryIosLayer.ios.resolutionFailed && !secondaryIosLayer.ios.usingDataUrl) {
      secondaryPhoto.onImageError();
    }
  }, [
    secondaryIosLayer.ios.resolutionFailed,
    secondaryIosLayer.ios.usingDataUrl,
    secondaryPhoto.onImageError,
  ]);

  const syncProfileForScreen = useCallback(async () => {
    if (!user?.id) return;
    const row = await fetchProfileScreenFields(user.id);
    if (!row) {
      PhotoFlowLog.screenProfileRow({
        userId: user.id,
        screen: "EditProfile",
        source: "syncProfileForScreen",
        row: null,
        error: "fetchProfileScreenFields_returned_null",
      });
      return;
    }
    PhotoFlowLog.screenProfileRow({
      userId: user.id,
      screen: "EditProfile",
      source: "syncProfileForScreen",
      row,
      candidateRefs: [
        ...buildEditPrimaryPhotoCandidates(profileRef.current, "").refs,
        ...buildEditSecondaryPhotoCandidates(profileRef.current, "").refs,
      ],
    });
    const base = profileRef.current;
    if (base?.id) {
      commitProfileRow(mergeProfileScreenRowPreservingPhotos(base as Record<string, unknown>, row));
    } else if (typeof row.id === "string") {
      commitProfileRow(row);
    }
  }, [user?.id, commitProfileRow]);

  useEffect(() => {
    void syncProfileForScreen();
  }, [syncProfileForScreen]);

  useEffect(() => {
    let cancelled = false;
    async function loadCatalogAndSports() {
      const { data: sportsData } = await supabase
        .from("sports")
        .select("id, label, category, slug")
        .eq("active", true)
        .order("label", { ascending: true });
      if (cancelled) return;
      const catalog: SportOption[] = (sportsData ?? []).map((r) => ({
        id: r.id,
        name: String(r.label ?? "").trim(),
        slug: (r.slug as string | null) ?? null,
        category: (r.category as string | null) ?? null,
      }));
      setSportsCatalog(catalog);

      if (!user?.id) return;
      const { data: links } = await supabase
        .from("profile_sports")
        .select("sport_id, level")
        .eq("profile_id", user.id);
      if (cancelled || !links) return;
      const levels: Record<string, string> = {};
      const chosen = links
        .map((l) => {
          const normalized = normalizeSportPracticeLevel(
            typeof l.level === "string" ? l.level : null,
          );
          if (normalized) levels[String(l.sport_id)] = normalized;
          return catalog.find((c) => String(c.id) === String(l.sport_id));
        })
        .filter((x): x is SportOption => x != null)
        .slice(0, 3);
      setSelectedSports(chosen);
      setSportLevelsById(levels);
    }
    void loadCatalogAndSports();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    galleryHydratedRef.current = false;
    setPhotoStatusReady(false);
  }, [user?.id]);

  useEffect(() => {
    if (!profile) return;
    setIntent(mapDbIntentToUi(profile.intent));
    setLookingFor(parseLookingFor(profile.looking_for));
    const hCoerced = coerceProfileHeightCm((profile as Record<string, unknown>).height_cm);
    setHeightCmInput(hCoerced != null ? String(hCoerced) : "");
    setBio(String((profile as Record<string, unknown>).sport_phrase ?? ""));
    const galleryFromRow = orderedPhotoRefsFromProfileRow(profile as Record<string, unknown>);
    if (!galleryHydratedRef.current) {
      setSavedGalleryUrls(galleryFromRow);
      setDraftGalleryUrls(galleryFromRow);
      galleryHydratedRef.current = true;
    }
    if (!portraitFile) {
      const portraitFromDb = buildEditPrimaryPhotoCandidates(profile, "").refs[0] ?? "";
      setPortraitUrl(portraitFromDb);
    }
    if (!bodyFile) {
      const bodyFromDb = buildEditSecondaryPhotoCandidates(profile, "").refs[0] ?? "";
      setBodyUrl(bodyFromDb);
    }
    setSportMatchPreference(parseSportMatchPreference((profile as Record<string, unknown>).sport_match_preference));
    if (!user?.id) return;
    let cancelled = false;
    void hydrateEditProfilePhotoStatus(supabase, user.id, galleryFromRow)
      .then((snapshot) => {
        if (cancelled) return;
        setSlot1Status(snapshot.slot1.status);
        setSlot2Status(snapshot.slot2.status);
        setOptionalStatusBySlot(snapshot.optionalStatusBySlot);
        setSavedGalleryUrls(snapshot.gallery);
        setDraftGalleryUrls((current) => {
          const draftHasLocalEdit = current.some(
            (url, index) => url.trim() && url.trim() !== (galleryFromRow[index] ?? "").trim(),
          );
          return draftHasLocalEdit ? current : snapshot.gallery;
        });
        setPhotoStatusReady(true);
        if (
          isEditProfilePhotoAwaitingReview(snapshot.slot1.status) ||
          isEditProfilePhotoAwaitingReview(snapshot.slot2.status)
        ) {
          setMessage((current) => current ?? t("edit_profile_moderation_pending_banner"));
        }
      })
      .catch(() => {
        if (!cancelled) setPhotoStatusReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [profile, portraitFile, bodyFile, user?.id, t]);

  useEffect(() => {
    if (!portraitFile) {
      setPortraitPreviewUrl("");
      return;
    }
    const objectUrl = URL.createObjectURL(portraitFile);
    setPortraitPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [portraitFile]);

  useEffect(() => {
    if (!bodyFile) {
      setBodyPreviewUrl("");
      return;
    }
    const objectUrl = URL.createObjectURL(bodyFile);
    setBodyPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [bodyFile]);

  const searchMatches = useMemo(() => {
    const q = sportSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    return sportsCatalog
      .filter((s) => {
        const hay = `${s.name} ${s.category ?? ""}`.toLowerCase();
        const already = selectedSports.some((x) => String(x.id) === String(s.id));
        return !already && hay.includes(q);
      })
      .slice(0, 10);
  }, [sportSearch, sportsCatalog, selectedSports]);

  const meetingAgePrefsBounds = useMemo(
    () => normalizePreferredAgeRange(profile?.preferred_age_min, profile?.preferred_age_max),
    [profile?.preferred_age_min, profile?.preferred_age_max],
  );

  const meetingAgePrefsRevisionKey = useMemo(() => {
    const uid = user?.id ?? "";
    const pr = profile as Record<string, unknown> | undefined;
    const ua = pr ? String(pr.updated_at ?? "") : "";
    return `edit-meet-age-${uid}-${ua}-${meetingAgePrefsBounds.min}-${meetingAgePrefsBounds.max}`;
  }, [user?.id, profile, meetingAgePrefsBounds.min, meetingAgePrefsBounds.max]);

  function toggleSport(sport: SportOption): void {
    const sportKey = String(sport.id);
    setSelectedSports((prev) => {
      const exists = prev.some((x) => String(x.id) === sportKey);
      if (exists) {
        setSportLevelsById((levels) => {
          if (!(sportKey in levels)) return levels;
          const next = { ...levels };
          delete next[sportKey];
          return next;
        });
        return prev.filter((x) => String(x.id) !== sportKey);
      }
      if (prev.length >= 3) return prev;
      return [...prev, sport];
    });
  }

  function toggleLookingFor(value: LookingForValue): void {
    setLookingFor((prev) => {
      if (value === "all") return prev.includes("all") ? [] : ["all"];
      const withoutAll = prev.filter((x) => x !== "all");
      if (withoutAll.includes(value)) return withoutAll.filter((x) => x !== value);
      return [...withoutAll, value];
    });
  }

  async function handleSave(): Promise<void> {
    if (!user?.id) return;
    setLoading(true);
    setMessage(null);
    try {
      const bioTrim = bio.trim();
      if (bioTrim && antiExitValidator(bioTrim, "profile").isBlocked) {
        setMessage(t("safety_content_refusal"));
        setLoading(false);
        return;
      }

      const selectedSportIds = Array.from(
        new Set(
          selectedSports
            .map((s) => String(s.id).trim())
            .filter((id) => id.length > 0),
        ),
      );

      // Validate sports before any upload/update so we never abandon after writing photos.
      if (
        selectedSportIds.length > 0 &&
        !selectedSportIds.every((id) => hasValidSportPracticeLevel(sportLevelsById[id]))
      ) {
        setMessage(t("edit_profile_err_sport_level"));
        setLoading(false);
        return;
      }

      if (photoUploadingSlotIndex !== null) {
        setMessage(t("onboarding_photo_upload_progress"));
        setLoading(false);
        return;
      }

      if (countPersistedGalleryPhotos(draftGalleryUrls) < ONBOARDING_MIN_PHOTOS) {
        setMessage(t("edit_profile_photos_min_two"));
        setLoading(false);
        return;
      }

      const galleryPayload = buildOnboardingGalleryUpsertPayload(
        user.id,
        draftGalleryUrls,
        supabase,
        { syncExtraGalleryColumns: true },
      );
      if (!galleryPayload) {
        setMessage(t("edit_profile_photos_min_two"));
        setLoading(false);
        return;
      }

      const changedMandatorySlots = mandatoryPhotoSlotsNeedingModeration(
        savedGalleryUrls,
        draftGalleryUrls,
      );
      const moderationJobs: { slot: 1 | 2; storagePath: string }[] = [];
      for (const slot of changedMandatorySlots) {
        const storagePath = storagePathForMandatoryPhoto(draftGalleryUrls[slot - 1]);
        if (!storagePath) {
          setMessage(t("onboarding_error_photo_moderation_prep"));
          setLoading(false);
          return;
        }
        moderationJobs.push({ slot, storagePath });
      }

      const profileUpdate: Record<string, unknown> = {
        intent: mapUiIntentToDb(intent),
        looking_for: lookingFor.length ? lookingFor.join(",") : null,
        sport_phrase: bio.trim() || null,
        sport_match_preference: sportMatchPreference,
        height_cm: parseHeightCmOptionalInput(heightCmInput),
        updated_at: new Date().toISOString(),
      };

      const { id: _galleryId, ...galleryFields } = galleryPayload;
      Object.assign(profileUpdate, galleryFields);
      const safeProfileUpdate = omitUnpublishedMandatoryPhotoFields(profileUpdate);

      const { data: updatedRow, error: profileError } = await supabase
        .from("profiles")
        .update(safeProfileUpdate)
        .eq("id", user.id)
        .select("id, portrait_url, fullbody_url, photo_3_url, photo_4_url, photo_5_url, main_photo_url, avatar_url")
        .single();

      if (profileError || !updatedRow) {
        console.error("[EditProfile] profiles update error", {
          profileId: user.id,
          code: profileError?.code,
          message: profileError?.message,
          details: profileError?.details,
          hint: profileError?.hint,
          error: profileError,
          rowReturned: Boolean(updatedRow),
        });
        throw profileError ?? new Error(t("edit_profile_save_error"));
      }

      const moderationOutcomes: ReturnType<typeof interpretEditProfileModerationResult>[] = [];
      for (const job of moderationJobs) {
        const result = await invokeModeratePhoto({
          userId: user.id,
          photoSlot: job.slot,
          storagePath: job.storagePath,
        });
        moderationOutcomes.push(interpretEditProfileModerationResult(result));
      }
      const moderationOutcome = moderationJobs.length
        ? combineEditProfileModerationOutcomes(moderationOutcomes)
        : { kind: "approved" as const };

      let optionalPhotoNotice: string | null = null;
      for (const change of optionalPhotoChanges(savedGalleryUrls, draftGalleryUrls)) {
        try {
          if (change.remove) {
            await removeOptionalPhoto(change.slot);
            continue;
          }
          const storagePath = storagePathForMandatoryPhoto(change.ref);
          if (!storagePath) throw new Error("invalid_optional_photo");
          const result = await submitOptionalPhoto(user.id, change.slot, storagePath);
          if (result.error || !result.data) throw result.error ?? new Error("optional_photo_unavailable");
          if (result.data.status !== "approved" || !result.data.published_ref) {
            optionalPhotoNotice = t(result.data.status === "rejected" ? "optional_photo_rejected" : "optional_photo_pending");
          }
        } catch {
          optionalPhotoNotice = t("onboarding_error_photo_moderation_unavailable");
        }
      }

      const sportRows = buildEditProfileSportRows(user.id, selectedSportIds, sportLevelsById);
      try {
        await replaceOwnProfileSports(supabase, user.id, sportRows);
      } catch (sportsErr) {
        const err = sportsErr as {
          code?: string;
          message?: string;
          details?: string;
          hint?: string;
        };
        console.error("[EditProfile] profile_sports replace error", {
          profileId: user.id,
          selectedSportIds,
          rows: sportRows,
          code: err?.code,
          message: err?.message,
          details: err?.details,
          hint: err?.hint,
          error: sportsErr,
        });
        throw sportsErr;
      }

      const refetched = await refetchProfile();

      invalidateProfilePhotoDisplayCaches("edit_profile_gallery_save");

      const refetchedRow = (refetched ?? profile ?? { id: user.id }) as Record<string, unknown>;
      const liveRow = mergeProfileScreenRowPreservingPhotos(
        updatedRow as Record<string, unknown>,
        refetchedRow,
      );
      commitProfileRow(liveRow);

      const liveGallery = orderedPhotoRefsFromProfileRow(liveRow);
      const statusSnapshot = await hydrateEditProfilePhotoStatus(supabase, user.id, liveGallery);
      const removedRefs = galleryStorageRefsSafeToDelete(
        findRemovedGalleryPhotos(savedGalleryUrls, draftGalleryUrls),
        [...statusSnapshot.gallery, ...liveGallery],
      );
      for (const ref of removedRefs) {
        const objectPath = profilePhotoObjectPathFromStoredValue(ref);
        if (objectPath) {
          await removeBrokenProfilePhotoObject(supabase, objectPath);
        }
      }

      setSlot1Status(statusSnapshot.slot1.status);
      setSlot2Status(statusSnapshot.slot2.status);
      setOptionalStatusBySlot(statusSnapshot.optionalStatusBySlot);
      setPhotoStatusReady(true);
      setSavedGalleryUrls(statusSnapshot.gallery);
      setDraftGalleryUrls(statusSnapshot.gallery);
      setPortraitFile(null);
      setBodyFile(null);
      setPhotoError(null);

      if (moderationOutcome.kind === "api_error") {
        setMessage(t("onboarding_error_photo_moderation_unavailable"));
        return;
      }
      if (moderationOutcome.kind === "rejected") {
        const detail = photoModerationRejectedDetail(moderationOutcome.uiReasonCode);
        setMessage(
          detail
            ? `${photoModerationHeadline("rejected")} — ${detail}.`
            : photoModerationHeadline("rejected"),
        );
        return;
      }
      if (moderationOutcome.kind === "pending") {
        setMessage(t("edit_profile_moderation_pending_banner"));
        return;
      }

      if (optionalPhotoNotice) {
        setMessage(optionalPhotoNotice);
        return; // Other profile fields were saved; optional moderation does not block Move.
      }
      navigate("/move", { replace: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : t("edit_profile_save_error");
      setMessage(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: APP_BG, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" }}>
      <main
        style={{
          padding: "24px",
          paddingBottom: `calc(24px + var(${SPLOVE_BOTTOM_NAV_HEIGHT_VAR}, ${SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK}))`,
          maxWidth: "560px",
          margin: "0 auto",
          boxSizing: "border-box",
        }}
      >
        <h1 style={{ margin: "0 0 18px 0", fontSize: "22px", fontWeight: 700, color: APP_TEXT }}>{t("edit_profile")}</h1>

        {user?.id ? (
          <MeetingAgeRangePreferencesPanel
            userId={user.id}
            revisionKey={meetingAgePrefsRevisionKey}
            preferredMinResolved={meetingAgePrefsBounds.min}
            preferredMaxResolved={meetingAgePrefsBounds.max}
            onAfterSuccessfulSave={async (min, max) => {
              if (profile) {
                commitProfileRow({
                  ...profile,
                  preferred_age_min: min,
                  preferred_age_max: max,
                });
              }
              await syncProfileForScreen();
            }}
          />
        ) : null}

        <section style={{ background: APP_CARD, borderRadius: 16, border: `1px solid ${APP_BORDER}`, padding: 16, marginBottom: 14 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 15, color: APP_TEXT }}>{t("sport_match_pref_section_title")}</h2>
          <p style={{ margin: "0 0 12px", fontSize: 12, color: APP_TEXT_MUTED, lineHeight: 1.45 }}>{t("sport_match_pref_section_hint")}</p>
          <div style={{ display: "grid", gap: 8 }}>
            {EDIT_SPORT_MATCH_OPTIONS.map((opt) => {
              const active = sportMatchPreference === opt.value;
              return (
                <button key={opt.value} type="button" onClick={() => setSportMatchPreference(opt.value)} style={{ border: `1px solid ${active ? BRAND_BG : APP_BORDER}`, background: active ? BRAND_BG : APP_BG, color: active ? TEXT_ON_BRAND : APP_TEXT, borderRadius: 12, padding: "12px", textAlign: "left" }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{t(opt.labelKey)}</div>
                  <div
                    style={{
                      marginTop: 6,
                      fontSize: 11,
                      fontWeight: 500,
                      color: active ? TEXT_ON_BRAND : APP_TEXT_MUTED,
                      opacity: active ? 0.92 : 1,
                    }}
                  >
                    {t(opt.descKey)}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section style={{ background: APP_CARD, borderRadius: 16, border: `1px solid ${APP_BORDER}`, padding: 16, marginBottom: 14 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 15, color: APP_TEXT }}>{t("sports_limit")}</h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            {selectedSports.map((s) => (
              <button key={String(s.id)} type="button" onClick={() => toggleSport(s)} style={{ border: `1px solid ${BRAND_BG}`, background: BRAND_BG, color: TEXT_ON_BRAND, borderRadius: 999, padding: "6px 10px", fontSize: 12, fontWeight: 600 }}>
                {s.name} ×
              </button>
            ))}
          </div>
          {selectedSports.length > 0 ? (
            <div style={{ display: "grid", gap: 12, marginBottom: 12 }}>
              {selectedSports.map((s) => {
                const sportKey = String(s.id);
                const picto = sportPictogramForSlug(s.slug ?? null);
                const currentLevel = normalizeSportPracticeLevel(sportLevelsById[sportKey]);
                return (
                  <div
                    key={sportKey}
                    style={{
                      border: `1px solid ${APP_BORDER}`,
                      borderRadius: 14,
                      padding: 12,
                      background: APP_BG,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      <span style={{ fontSize: "1.15rem", lineHeight: 1 }} aria-hidden>
                        {picto}
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 600, color: APP_TEXT }}>{s.name}</span>
                    </div>
                    <p style={{ margin: "0 0 8px", fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: APP_TEXT_MUTED }}>
                      {t("sport_practice_level_label")}
                    </p>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 8 }}>
                      {SPORT_PRACTICE_LEVELS.map((level) => {
                        const active = currentLevel === level;
                        return (
                          <button
                            key={level}
                            type="button"
                            onClick={() => setSportLevelsById((prev) => ({ ...prev, [sportKey]: level }))}
                            style={{
                              border: `1px solid ${active ? BRAND_BG : APP_BORDER}`,
                              background: active ? BRAND_BG : APP_CARD,
                              color: active ? TEXT_ON_BRAND : APP_TEXT,
                              borderRadius: 12,
                              padding: "8px 10px",
                              fontSize: 13,
                              fontWeight: 600,
                              textAlign: "left",
                            }}
                            aria-pressed={active}
                          >
                            {t(sportPracticeLevelI18nKey(level))}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
          <input value={sportSearch} onChange={(e) => setSportSearch(e.target.value)} placeholder={t("search_sport")} style={{ width: "100%", boxSizing: "border-box", marginBottom: 8, padding: "10px 12px", borderRadius: 12, border: `1px solid ${APP_BORDER}`, background: APP_BG, color: APP_TEXT }} />
          {searchMatches.length > 0 ? (
            <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 8 }}>
              {searchMatches.map((s) => (
                <button key={String(s.id)} type="button" onClick={() => toggleSport(s)} style={{ border: `1px solid ${APP_BORDER}`, background: APP_BG, color: APP_TEXT_MUTED, borderRadius: 12, padding: "8px 10px", fontSize: 13, fontWeight: 600 }}>
                  {s.name}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <section style={{ background: APP_CARD, borderRadius: 16, border: `1px solid ${APP_BORDER}`, padding: 16, marginBottom: 14 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 15, color: APP_TEXT }}>{t("intentions.title")}</h2>
          <div style={{ display: "grid", gap: 8 }}>
            {INTENT_OPTIONS.map((opt) => {
              const active = intent === opt.value;
              return (
                <button key={opt.value} type="button" onClick={() => setIntent(opt.value)} style={{ border: `1px solid ${active ? BRAND_BG : APP_BORDER}`, background: active ? BRAND_BG : APP_BG, color: active ? TEXT_ON_BRAND : APP_TEXT, borderRadius: 12, padding: "10px 12px", fontSize: 14, fontWeight: 600 }}>
                  {t(opt.label)}
                </button>
              );
            })}
          </div>
        </section>

        <section style={{ background: APP_CARD, borderRadius: 16, border: `1px solid ${APP_BORDER}`, padding: 16, marginBottom: 14 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 15, color: APP_TEXT }}>{t("gender_preference.title")}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 8 }}>
            {LOOKING_FOR_OPTIONS.map((opt) => {
              const active = lookingFor.includes(opt.value);
              return (
                <button key={opt.value} type="button" onClick={() => toggleLookingFor(opt.value)} style={{ border: `1px solid ${active ? BRAND_BG : APP_BORDER}`, background: active ? BRAND_BG : APP_BG, color: active ? TEXT_ON_BRAND : APP_TEXT, borderRadius: 12, padding: "10px 8px", fontSize: 13, fontWeight: 600 }}>
                  {t(opt.label)}
                </button>
              );
            })}
          </div>
        </section>

        <section style={{ background: APP_CARD, borderRadius: 16, border: `1px solid ${APP_BORDER}`, padding: 16, marginBottom: 14 }}>
          <label style={{ margin: "0 0 6px", display: "block", fontSize: 15, fontWeight: 600, color: APP_TEXT }} htmlFor="edit-profile-height">
            {t("onboarding_height_label")}
          </label>
          <p style={{ margin: "0 0 10px", fontSize: 12, color: APP_TEXT_MUTED, lineHeight: 1.45 }}>{t("onboarding_step1_micro_height_hint")}</p>
          <input
            id="edit-profile-height"
            type="text"
            inputMode="numeric"
            value={heightCmInput}
            onChange={(e) => setHeightCmInput(e.target.value)}
            placeholder={t("onboarding_height_placeholder")}
            style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 12, border: `1px solid ${APP_BORDER}`, background: APP_BG, color: APP_TEXT }}
          />
        </section>

        <section style={{ background: APP_CARD, borderRadius: 16, border: `1px solid ${APP_BORDER}`, padding: 16, marginBottom: 14 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 15, color: APP_TEXT }}>{t("profile.bio_title")}</h2>
          <textarea value={bio} onChange={(e) => setBio(e.target.value.slice(0, 500))} rows={4} placeholder={t("profile.bio_placeholder")} style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 12, border: `1px solid ${APP_BORDER}`, background: APP_BG, color: APP_TEXT, resize: "vertical" }} />
        </section>

        <section style={{ background: APP_CARD, borderRadius: 16, border: `1px solid ${APP_BORDER}`, padding: 16, marginBottom: 18 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 15, color: APP_TEXT }}>{t("photos.title")}</h2>
          {user?.id ? (
            <EditProfilePhotoGallery
              key={user.id}
              userId={user.id}
              draftUrls={draftGalleryUrls}
              savedUrls={savedGalleryUrls}
              onDraftChange={setDraftGalleryUrls}
              uploadingSlotIndex={photoUploadingSlotIndex}
              onUploadingSlotChange={setPhotoUploadingSlotIndex}
              photoError={photoError}
              onPhotoError={setPhotoError}
              disabled={loading}
              slot1Status={slot1Status}
              slot2Status={slot2Status}
              optionalStatusBySlot={optionalStatusBySlot}
              photoStatusReady={photoStatusReady}
            />
          ) : null}
        </section>

        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            onClick={() => {
              setDraftGalleryUrls(savedGalleryUrls);
              setPhotoError(null);
              navigate("/profile", { replace: true });
            }}
            style={{ flex: 1, borderRadius: 12, border: `1px solid ${APP_BORDER}`, background: APP_CARD, color: APP_TEXT, padding: "12px 14px", fontWeight: 600 }}
          >
            {t("back")}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={loading || photoUploadingSlotIndex !== null}
            style={{ flex: 1, borderRadius: 12, border: "none", background: loading || photoUploadingSlotIndex !== null ? CTA_DISABLED_BG : BRAND_BG, color: TEXT_ON_BRAND, padding: "12px 14px", fontWeight: 700 }}
          >
            {loading ? t("loading") : t("save")}
          </button>
        </div>
        {message ? (
          message === t("edit_profile_moderation_pending_banner") ? (
            <p
              style={{
                margin: "10px 2px 0",
                color: PHOTO_PENDING_AMBER,
                fontSize: 13,
                fontWeight: 600,
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                lineHeight: 1.4,
              }}
            >
              <IconClock size={15} color={PHOTO_PENDING_AMBER} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{message}</span>
            </p>
          ) : (
            <p
              style={{
                margin: "10px 2px 0",
                color:
                  message === photoModerationHeadline("rejected") ||
                  message.startsWith(`${photoModerationHeadline("rejected")} —`)
                    ? BRAND_BG
                    : APP_TEXT_MUTED,
                fontSize: 13,
              }}
            >
              {message}
            </p>
          )
        ) : null}
      </main>
    </div>
  );
}

