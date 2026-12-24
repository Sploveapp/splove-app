import { beginAppleUndoPurchase, setAppleUndoPurchaseStatus } from "../../lib/appleUndoPurchaseStatus";
import { beginAppleGhostPurchase, endAppleGhostPurchase } from "../../lib/appleGhostPurchaseLock";
import {
  beginAppleSecondChancePurchase,
  endAppleSecondChancePurchase,
} from "../../lib/appleSecondChancePurchaseLock";
import {
  claimGhostConfirm,
  describeGhostSettlement,
  ghostAppleNextStep,
  ghostUnitAccessKind,
  SPLOVE_GHOST_24H_PRODUCT_ID,
  type GhostGrantOutcome,
} from "../../lib/ghostModeUnitPurchase";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n/useTranslation";
import type { TranslationKey } from "../../i18n";
import {
  formatSplovePrice,
  resolveSploveIndividualOptionCardUi,
  userHasSplovePlusIncludedOption,
  SPLOVE_INDIVIDUAL_OPTIONS,
  SPLOVE_PLUS_PACK_PRICE,
  SPLOVE_PLUS_PACK_SUBTITLE,
  type SploveIndividualOptionKey,
} from "../../constants/splovePlusPricing";
import {
  isOptionCommerciallySuspended,
  type CommerceSuspensionFlags,
  type SuspendedCommerceFeature,
} from "../../constants/suspendedCommerce";
import {
  fetchCommerceSuspensionFlags,
  viewerMayUseSuspendedFeature,
} from "../../lib/suspendedCommerceAccess";
import { useSplovePlusEntitlement } from "../../hooks/useSplovePlusEntitlement";
import { dispatchSploveEntitlementChanged } from "../../lib/sploveEntitlementEvents";
import { invalidateSplovePlayAccessCache } from "../../hooks/useSplovePlayAccess";
import { likesYouPlayRevealRoute, parsePlayUnlockSearch } from "../../lib/playSentNotificationOpen";
import {
  checkAppleBillingSupported,
  fetchSplovePlusMonthlyProduct,
  isAppleIapPlatform,
  type AppleIapStoreProduct,
} from "../../services/appleIap.service";
import {
  purchaseAndVerifySploveDestination,
  purchaseAndVerifySplovePlay,
  purchaseAndVerifySplovePlus,
  restoreAndVerifySplovePlus,
} from "../../services/appleIapSubscription.service";
import { purchaseAndVerifyAppleSecondChance } from "../../services/appleIapSecondChanceConsumable.service";
import {
  SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK,
  SPLOVE_BOTTOM_NAV_HEIGHT_VAR,
} from "../../constants/appBottomNavLayout";
import {
  activateDiscoverUndoCredit,
  getDiscoverUndoCreditCount,
  DISCOVER_UNDO_CREDIT_EVENT,
} from "../../lib/discoverUndoCredits";
import type { SploveCreditType, SploveTimedFeatureType } from "../../types/sploveCommerce.types";
import { activateFeature, setGhostMode } from "../../services/sploveCommerce.service";
import { userHasFeature } from "../../services/features.service";
import { FeatureKey } from "../../types/features.types";
import {
  SploveActivatingSpinner,
  SploveBoostIcon,
  SploveChatBubbleIcon,
  SploveDestinationIcon,
  SploveDiscreetIcon,
  SploveLightningIcon,
  SploveOrbitPulseIcon,
  SplovePinIcon,
  SploveSparkIcon,
  SploveUndoArrowIcon,
  type SploveIconRenderer,
} from "./SplovePlusIcons";

function pricingForOption(key: SploveIndividualOptionKey) {
  return SPLOVE_INDIVIDUAL_OPTIONS.find((o) => o.key === key)!;
}

export type SploveUiFeatureKey =
  | "visibility_boost"
  | "second_chance"
  | "undo_swipe_return"
  | "ghost_mode"
  | "priority_proposal"
  | "destination"
  | "common_places"
  | "smart_reminder";

type SploveFeaturePrice = { fr: string; en: string };

type SploveFeature = {
  key: SploveUiFeatureKey;
  icon: SploveIconRenderer;
  title: { fr: string; en: string };
  description: { fr: string; en: string };
  price: SploveFeaturePrice;
  recommended?: boolean;
  hero?: boolean;
  creditType?: SploveCreditType;
  /** Canonical UI duration shown in modal (minutes). */
  durationMinutesUi: number;
  timedSurface: boolean;
  comingSoon?: boolean;
};

function featureForOption(optionKey: SploveIndividualOptionKey): SploveFeature | null {
  if (optionKey === "play") return null;
  const uiKey =
    optionKey === "boost"
      ? "visibility_boost"
      : optionKey === "undo"
        ? "undo_swipe_return"
        : optionKey === "priority"
          ? "priority_proposal"
          : optionKey;
  if (uiKey === "visibility_boost") return HERO_FEATURE;
  return SECONDARY_FEATURES.find((f) => f.key === uiKey) ?? null;
}

function iconForOption(optionKey: SploveIndividualOptionKey): SploveIconRenderer {
  const feature = featureForOption(optionKey);
  if (feature) return feature.icon;
  return SploveSparkIcon;
}

const HERO_FEATURE: SploveFeature = {
  key: "visibility_boost",
  icon: SploveBoostIcon,
  title: pricingForOption("boost").title,
  description: pricingForOption("boost").description,
  price: pricingForOption("boost").price,
  recommended: true,
  hero: true,
  creditType: "boost_visibility",
  durationMinutesUi: 30,
  timedSurface: true,
};

const SECONDARY_FEATURES: SploveFeature[] = [
  {
    key: "second_chance",
    icon: SploveChatBubbleIcon,
    title: pricingForOption("second_chance").title,
    description: pricingForOption("second_chance").description,
    price: pricingForOption("second_chance").price,
    creditType: "second_chance",
    durationMinutesUi: 0,
    timedSurface: false,
  },
  {
    key: "undo_swipe_return",
    icon: SploveUndoArrowIcon,
    title: pricingForOption("undo").title,
    description: pricingForOption("undo").description,
    price: pricingForOption("undo").price,
    creditType: "undo_swipe",
    durationMinutesUi: 0,
    timedSurface: false,
  },
  {
    key: "ghost_mode",
    icon: SploveDiscreetIcon,
    title: pricingForOption("ghost_mode").title,
    description: pricingForOption("ghost_mode").description,
    price: pricingForOption("ghost_mode").price,
    creditType: "ghost_mode",
    durationMinutesUi: 24 * 60,
    timedSurface: true,
  },
  {
    key: "priority_proposal",
    icon: SploveLightningIcon,
    title: pricingForOption("priority").title,
    description: pricingForOption("priority").description,
    price: pricingForOption("priority").price,
    creditType: "priority_meet",
    durationMinutesUi: 24 * 60,
    timedSurface: true,
  },
  {
    key: "destination",
    icon: SploveDestinationIcon,
    title: pricingForOption("destination").title,
    description: pricingForOption("destination").description,
    price: pricingForOption("destination").price,
    durationMinutesUi: 0,
    timedSurface: false,
  },
  {
    key: "common_places",
    icon: SplovePinIcon,
    title: pricingForOption("common_places").title,
    description: pricingForOption("common_places").description,
    price: pricingForOption("common_places").price,
    durationMinutesUi: 0,
    timedSurface: false,
    comingSoon: true,
  },
  {
    key: "smart_reminder",
    icon: SploveOrbitPulseIcon,
    title: pricingForOption("smart_reminder").title,
    description: pricingForOption("smart_reminder").description,
    price: pricingForOption("smart_reminder").price,
    durationMinutesUi: 0,
    timedSurface: false,
    comingSoon: true,
  },
];

function effectTranslationKey(key: SploveUiFeatureKey): TranslationKey | null {
  switch (key) {
    case "visibility_boost":
      return "splove_plus_effect_visibility_boost";
    case "second_chance":
      return "splove_plus_effect_second_chance";
    case "undo_swipe_return":
      return "splove_plus_effect_undo_swipe_return";
    case "ghost_mode":
      return "splove_plus_effect_ghost_mode";
    case "priority_proposal":
      return "splove_plus_effect_priority_proposal";
    case "destination":
      return "splove_plus_effect_destination";
    default:
      return null;
  }
}

function timedFeatureFromCredit(ct: SploveCreditType): SploveTimedFeatureType | null {
  if (ct === "boost_visibility" || ct === "ghost_mode" || ct === "priority_meet") {
    return ct;
  }
  return null;
}

function describeDurationLine(minutes: number, isFr: boolean): string {
  if (minutes <= 0) return "";
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const days = minutes / 1440;
    return isFr ? `${days} jour${days > 1 ? "s" : ""}` : `${days} day${days > 1 ? "s" : ""}`;
  }
  if (minutes >= 60 && minutes % 60 === 0) {
    const h = minutes / 60;
    return `${h} h`;
  }
  return isFr ? `${minutes} min` : `${minutes} min`;
}

function remainingMinutesUntil(expiresIso: string, nowMs: number): number | null {
  const end = Date.parse(expiresIso);
  if (!Number.isFinite(end)) return null;
  const leftMs = end - nowMs;
  if (leftMs <= 0) return null;
  return Math.max(1, Math.ceil(leftMs / 60_000));
}

function maxExpiry(
  rows: Array<{ feature_type: string; ends_at: string; status?: string | null }>,
): Partial<Record<SploveTimedFeatureType, string>> {
  const out: Partial<Record<SploveTimedFeatureType, string>> = {};
  const now = Date.now();
  for (const row of rows) {
    const ft = row.feature_type as SploveTimedFeatureType;
    if (ft !== "boost_visibility" && ft !== "ghost_mode" && ft !== "priority_meet") continue;
    if (row.status != null && row.status !== "active") continue;
    const t = Date.parse(row.ends_at);
    if (!Number.isFinite(t) || t <= now) continue;
    const prev = out[ft];
    if (!prev || t > Date.parse(prev)) out[ft] = row.ends_at;
  }
  return out;
}

const ACTIVATION_MIN_LATENCY_MS = 700;

function formatActivationDuration(minutes: number, isFr: boolean): string {
  if (minutes <= 0) return isFr ? "la session" : "the session";
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const days = minutes / 1440;
    if (days === 1) return isFr ? "24 h" : "24h";
    return isFr ? `${days} jours` : `${days} days`;
  }
  if (minutes >= 60 && minutes % 60 === 0) {
    return `${minutes / 60} h`;
  }
  return `${minutes} min`;
}

export default function SplovePlusScreen() {
  const { language, t } = useTranslation();
  const { user, session } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const undoReturnCardRef = useRef<HTMLDivElement | null>(null);
  const commonPlacesCardRef = useRef<HTMLDivElement | null>(null);
  const destinationCardRef = useRef<HTMLDivElement | null>(null);
  const smartReminderCardRef = useRef<HTMLDivElement | null>(null);
  const playCardRef = useRef<HTMLDivElement | null>(null);
  const packSectionRef = useRef<HTMLElement | null>(null);
  const ghostConfirmClaimed = useRef(false);

  const [userId, setUserId] = useState<string | null>(null);
  /** Même clé utilisateur que Discover (`user?.id ?? session?.user?.id`). */
  const discoverUndoUserId = user?.id ?? session?.user?.id ?? userId;
  const [creditsQty, setCreditsQty] = useState<Partial<Record<SploveCreditType, number>>>({});
  const [timedExpiry, setTimedExpiry] = useState<Partial<Record<SploveTimedFeatureType, string>>>({});
  const [profileUndo, setProfileUndo] = useState(0);
  const [profileSecondChance, setProfileSecondChance] = useState(0);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [confirmFeatureKey, setConfirmFeatureKey] = useState<SploveUiFeatureKey | null>(null);
  /** Surlignage visuel : jamais prérempli à l'ouverture, uniquement après un choix de l'utilisateur. */
  const [selectedOptionKey, setSelectedOptionKey] = useState<SploveIndividualOptionKey | null>(null);
  const [activating, setActivating] = useState(false);
  const [appleStoreProduct, setAppleStoreProduct] = useState<AppleIapStoreProduct | null>(null);
  const [appleProductLoading, setAppleProductLoading] = useState(false);
  const [packPurchasing, setPackPurchasing] = useState(false);
  const [playPurchasing, setPlayPurchasing] = useState(false);
  const [destinationPurchasing, setDestinationPurchasing] = useState(false);
  const [secondChancePurchasing, setSecondChancePurchasing] = useState(false);
  const [packRestoring, setPackRestoring] = useState(false);
  const [playEntitlementActive, setPlayEntitlementActive] = useState(false);
  const [destinationEntitlementActive, setDestinationEntitlementActive] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const {
    splovePlusActive,
    refresh: refreshSplovePlusEntitlement,
  } = useSplovePlusEntitlement(userId);

  const isFr = language === "fr";
  const packOnAppleIap = isAppleIapPlatform();
  const packPriceDisplay =
    appleStoreProduct != null
      ? `${appleStoreProduct.priceString}${isFr ? "/mois" : "/month"}`
      : formatSplovePrice(SPLOVE_PLUS_PACK_PRICE, language);
  const packBusy = packPurchasing || playPurchasing || destinationPurchasing || packRestoring;
  const packButtonDisabled =
    !packOnAppleIap ||
    splovePlusActive ||
    packBusy ||
    appleProductLoading;
  const heroFeature = useMemo(() => HERO_FEATURE, []);
  const secondaryFeatures = useMemo(() => SECONDARY_FEATURES, []);
  const catalogOptions = useMemo(
    () => SPLOVE_INDIVIDUAL_OPTIONS.filter((option) => option.key !== "smart_reminder"),
    [],
  );
  const [suspensionFlags, setSuspensionFlags] = useState<CommerceSuspensionFlags | null>(null);
  const [keptSuspended, setKeptSuspended] = useState<Record<SuspendedCommerceFeature, boolean>>({
    destination: false,
    boost: false,
    priority: false,
  });
  const individualOptions = useMemo(
    () =>
      catalogOptions.filter((option) => {
        if (!isOptionCommerciallySuspended(option.key, suspensionFlags ?? undefined)) return true;
        const feature = option.key as SuspendedCommerceFeature;
        return feature === "destination" || feature === "boost" || feature === "priority"
          ? keptSuspended[feature]
          : false;
      }),
    [catalogOptions, keptSuspended, suspensionFlags],
  );
  const publicPackOptions = useMemo(
    () => catalogOptions.filter((option) => !isOptionCommerciallySuspended(option.key, suspensionFlags ?? undefined)),
    [catalogOptions, suspensionFlags],
  );
  useEffect(() => {
    let cancelled = false;
    void fetchCommerceSuspensionFlags().then((flags) => {
      if (!cancelled) setSuspensionFlags(flags);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void Promise.all(
      (["destination", "boost", "priority"] as const).map(async (feature) => [
        feature,
        await viewerMayUseSuspendedFeature(userId, feature),
      ] as const),
    ).then((rows) => {
      if (cancelled) return;
      setKeptSuspended({
        destination: rows.find((row) => row[0] === "destination")?.[1] === true,
        boost: rows.find((row) => row[0] === "boost")?.[1] === true,
        priority: rows.find((row) => row[0] === "priority")?.[1] === true,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const playUnlock = useMemo(
    () => parsePlayUnlockSearch(searchParams.toString()),
    [searchParams],
  );
  const playUnlockPrompt =
    playUnlock.unlockPlayIntent
      ? t("splovePlay.notif.unlockPrompt", {
          name: playUnlock.fromName || t("in_app_notif.someone"),
        })
      : null;

  function returnToLockedPlayIntentIfNeeded(): boolean {
    if (!playUnlock.unlockPlayIntent || !playUnlock.likerId) return false;
    navigate(likesYouPlayRevealRoute(playUnlock.likerId), { replace: true });
    return true;
  }

  const refreshWallet = useMemo(() => {
    return async (uid: string) => {
      const [credRes, actRes, profRes] = await Promise.all([
        supabase.from("user_credits").select("credit_type, quantity").eq("user_id", uid),
        supabase
          .from("feature_activations")
          .select("feature_type, ends_at, status")
          .eq("user_id", uid)
          .gte("ends_at", new Date().toISOString()),
        supabase
          .from("profiles")
          .select("undo_swipe_credits, second_chance_credits, beta_splove_plus_unlocked")
          .eq("id", uid)
          .maybeSingle(),
      ]);

      if (credRes.error) {
        console.warn("[SplovePlusScreen] user_credits", credRes.error);
      } else if (Array.isArray(credRes.data)) {
        const next: Partial<Record<SploveCreditType, number>> = {};
        for (const row of credRes.data as Array<{ credit_type?: string; quantity?: unknown }>) {
          const ct = typeof row.credit_type === "string" ? row.credit_type : "";
          const q = typeof row.quantity === "number" ? row.quantity : Number(row.quantity);
          if (ct === "boost_visibility" || ct === "ghost_mode" || ct === "undo_swipe" || ct === "second_chance" || ct === "priority_meet") {
            next[ct as SploveCreditType] = Number.isFinite(q) ? Math.max(0, Math.floor(q)) : 0;
          }
        }
        setCreditsQty(next);
      }

      if (actRes.error) {
        console.warn("[SplovePlusScreen] feature_activations", actRes.error);
      } else if (Array.isArray(actRes.data)) {
        setTimedExpiry(
          maxExpiry(
            actRes.data as Array<{ feature_type: string; ends_at: string; status?: string | null }>,
          ),
        );
      }

      if (profRes.error) {
        console.warn("[SplovePlusScreen] profiles bridge", profRes.error);
      } else {
        type ProfRow = {
          undo_swipe_credits?: unknown;
          second_chance_credits?: unknown;
          beta_splove_plus_unlocked?: unknown;
        };
        const p = profRes.data as ProfRow | null;
        const u =
          typeof p?.undo_swipe_credits === "number"
            ? p.undo_swipe_credits
            : Number.parseInt(String(p?.undo_swipe_credits ?? 0), 10);
        const s =
          typeof p?.second_chance_credits === "number"
            ? p.second_chance_credits
            : Number.parseInt(String(p?.second_chance_credits ?? 0), 10);
        setProfileUndo(Number.isFinite(u) ? Math.max(0, Math.floor(u)) : 0);
        setProfileSecondChance(Number.isFinite(s) ? Math.max(0, Math.floor(s)) : 0);
      }
      const [playEntitled, destinationEntitled] = await Promise.all([
        userHasFeature(FeatureKey.play),
        userHasFeature(FeatureKey.destination),
      ]);
      setPlayEntitlementActive(playEntitled === true);
      setDestinationEntitlementActive(destinationEntitled === true);
      await refreshSplovePlusEntitlement();
    };
  }, [refreshSplovePlusEntitlement]);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      const { data, error } = await supabase.auth.getUser();
      if (cancelled) return;
      if (error) {
        console.warn("[SplovePlusScreen] auth.getUser failed", error);
        return;
      }
      const uid = data.user?.id ?? null;
      setUserId(uid);
      if (uid) {
        await refreshWallet(uid);
        const localUndo = getDiscoverUndoCreditCount(uid);
        if (localUndo > 0) {
          setProfileUndo((prev) => Math.max(prev, localUndo));
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [refreshWallet]);

  useEffect(() => {
    if (!discoverUndoUserId) return;
    const syncLocalUndo = () => {
      setProfileUndo((prev) => Math.max(prev, getDiscoverUndoCreditCount(discoverUndoUserId)));
    };
    syncLocalUndo();
    window.addEventListener(DISCOVER_UNDO_CREDIT_EVENT, syncLocalUndo);
    return () => window.removeEventListener(DISCOVER_UNDO_CREDIT_EVENT, syncLocalUndo);
  }, [discoverUndoUserId]);

  useEffect(() => {
    setSelectedOptionKey(null);
  }, [location.key]);

  useEffect(() => {
    const st = location.state as { sploveHighlightFeature?: string } | null | undefined;
    const target = st?.sploveHighlightFeature;
    const highlightPlay = playUnlock.highlightPlay || target === "play";
    if (
      target !== "undo_swipe_return" &&
      target !== "destination" &&
      target !== "common_places" &&
      target !== "smart_reminder" &&
      !highlightPlay
    ) {
      return;
    }
    const id = window.setTimeout(() => {
      const ref = highlightPlay
        ? playCardRef
        : target === "undo_swipe_return"
          ? undoReturnCardRef
          : target === "destination"
            ? destinationCardRef
            : target === "common_places"
              ? commonPlacesCardRef
              : smartReminderCardRef;
      ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (target) {
        navigate(location.pathname + location.search, { replace: true, state: {} });
      }
    }, 80);
    return () => window.clearTimeout(id);
  }, [location.key, location.pathname, location.search, navigate, playUnlock.highlightPlay]);

  useEffect(() => {
    if (!playUnlock.unlockPlayIntent || !playUnlock.likerId) return;
    if (!splovePlusActive && !playEntitlementActive) return;
    navigate(likesYouPlayRevealRoute(playUnlock.likerId), { replace: true });
  }, [
    playUnlock.unlockPlayIntent,
    playUnlock.likerId,
    splovePlusActive,
    playEntitlementActive,
    navigate,
  ]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!isAppleIapPlatform()) return;
    let cancelled = false;
    void (async () => {
      setAppleProductLoading(true);
      try {
        const supported = await checkAppleBillingSupported();
        if (!supported || cancelled) return;
        const product = await fetchSplovePlusMonthlyProduct();
        if (!cancelled) setAppleStoreProduct(product);
      } catch (err) {
        console.warn("[SplovePlusScreen] Apple product load failed", err);
      } finally {
        if (!cancelled) setAppleProductLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function openDestinationSheetOnMove() {
    navigate("/move", { state: { openDestinationSheet: true } });
  }

  function handlePackSubscribeCta() {
    if (!userId) {
      setToastMessage(t("splove_plus_need_sign_in"));
      return;
    }
    if (packOnAppleIap && !splovePlusActive && !appleProductLoading && !packBusy) {
      void handlePackPurchase();
      return;
    }
    packSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function handlePackPurchase() {
    if (!userId || packBusy || !packOnAppleIap || splovePlusActive) return;
    setPackPurchasing(true);
    try {
      const result = await purchaseAndVerifySplovePlus(userId);
      if (!result.ok) {
        if (!result.userCancelled) {
          setToastMessage(t("splove_plus_purchase_failed"));
        }
        return;
      }
      if (!result.splovePlusActive) {
        setToastMessage(t("splove_plus_purchase_failed"));
        return;
      }
      dispatchSploveEntitlementChanged(userId, "splove_plus_pack");
      invalidateSplovePlayAccessCache();
      setPlayEntitlementActive(true);
      await refreshSplovePlusEntitlement();
      setToastMessage(t("splove_plus_pack_activated_toast"));
      returnToLockedPlayIntentIfNeeded();
    } catch (err) {
      console.warn("[SplovePlusScreen] handlePackPurchase failed", err);
      setToastMessage(t("splove_plus_purchase_failed"));
    } finally {
      setPackPurchasing(false);
    }
  }

  async function handlePlayPurchase() {
    if (
      !userId ||
      packBusy ||
      !packOnAppleIap ||
      splovePlusActive ||
      playEntitlementActive
    ) {
      return;
    }
    setPlayPurchasing(true);
    try {
      const result = await purchaseAndVerifySplovePlay(userId);
      if (!result.ok) {
        if (!result.userCancelled) {
          setToastMessage(t("splove_plus_purchase_failed"));
        }
        return;
      }
      if (!result.playActive) {
        setToastMessage(t("splove_plus_purchase_failed"));
        return;
      }
      setPlayEntitlementActive(true);
      invalidateSplovePlayAccessCache();
      dispatchSploveEntitlementChanged(userId, "play");
      await refreshSplovePlusEntitlement();
      setToastMessage(t("splove_plus_play_activated_toast"));
      returnToLockedPlayIntentIfNeeded();
    } catch (err) {
      console.warn("[SplovePlusScreen] handlePlayPurchase failed", err);
      setToastMessage(t("splove_plus_purchase_failed"));
    } finally {
      setPlayPurchasing(false);
    }
  }

  async function handleDestinationPurchase() {
    if (
      !userId ||
      packBusy ||
      !packOnAppleIap ||
      splovePlusActive ||
      destinationEntitlementActive
    ) {
      return;
    }
    setDestinationPurchasing(true);
    try {
      const result = await purchaseAndVerifySploveDestination(userId);
      if (!result.ok) {
        if (!result.userCancelled) {
          setToastMessage(t("splove_plus_purchase_failed"));
        }
        return;
      }
      if (!result.destinationActive) {
        setToastMessage(t("splove_plus_purchase_failed"));
        return;
      }
      setDestinationEntitlementActive(true);
      dispatchSploveEntitlementChanged(userId, "destination");
      await refreshSplovePlusEntitlement();
      setToastMessage(t("splove_plus_destination_activated_toast"));
    } catch (err) {
      console.warn("[SplovePlusScreen] handleDestinationPurchase failed", err);
      setToastMessage(t("splove_plus_purchase_failed"));
    } finally {
      setDestinationPurchasing(false);
    }
  }

  async function handleRestorePurchases() {
    if (!userId || packBusy || !isAppleIapPlatform()) return;
    setPackRestoring(true);
    try {
      const result = await restoreAndVerifySplovePlus();
      invalidateSplovePlayAccessCache();
      dispatchSploveEntitlementChanged(userId, "splove_plus_restore");
      setPlayEntitlementActive(result.playActive);
      setDestinationEntitlementActive(result.destinationActive);
      await refreshSplovePlusEntitlement();
      if (result.restoredCount === 0) {
        setToastMessage(t("splove_plus_restore_none"));
        return;
      }
      if (result.splovePlusActive) {
        setToastMessage(t("splove_plus_restore_success"));
      } else if (result.playActive) {
        setToastMessage(t("splove_plus_restore_success_play"));
      } else if (result.destinationActive) {
        setToastMessage(t("splove_plus_restore_success_destination"));
      } else {
        setToastMessage(t("splove_plus_restore_none"));
      }
      if (result.splovePlusActive || result.playActive) {
        returnToLockedPlayIntentIfNeeded();
      }
    } catch (err) {
      console.warn("[SplovePlusScreen] handleRestorePurchases failed", err);
      setToastMessage(t("splove_plus_purchase_failed"));
    } finally {
      setPackRestoring(false);
    }
  }

  async function handleSecondChanceConsumablePurchase() {
    if (!userId || secondChancePurchasing || !isAppleIapPlatform()) return;
    if (!beginAppleSecondChancePurchase(userId)) return;

    let appleConfirmed = false;
    setSecondChancePurchasing(true);
    try {
      const result = await purchaseAndVerifyAppleSecondChance(userId);
      if (!result.ok) {
        if (result.userCancelled) return;
        if (result.pending) {
          setToastMessage(t("splove_plus_purchase_pending"));
          return;
        }
        setToastMessage(t("splove_plus_purchase_failed"));
        return;
      }

      appleConfirmed = true;
      await refreshWallet(userId).catch((err) => {
        console.warn("[SplovePlusScreen] refreshWallet after second chance purchase", err);
      });
      setToastMessage(
        result.alreadyFulfilled
          ? isFr
            ? "Cet achat a déjà été pris en compte."
            : "This purchase was already applied."
          : t("splove_plus_second_chance_purchased_toast"),
      );
      if (result.acknowledged === false) {
        setToastMessage(
          isFr
            ? "Finalisation à vérifier. Ne relance pas l’achat."
            : "Purchase completion needs checking. Please do not buy again.",
        );
      }
    } catch (err) {
      console.warn("[SplovePlusScreen] handleSecondChanceConsumablePurchase failed", err);
      if (appleConfirmed) {
        await refreshWallet(userId).catch(() => undefined);
        setToastMessage(
          isFr
            ? "Finalisation à vérifier. Ne relance pas l’achat."
            : "Purchase completion needs checking. Please do not buy again.",
        );
      } else {
        setToastMessage(t("splove_plus_purchase_failed"));
      }
    } finally {
      endAppleSecondChancePurchase(userId);
      setSecondChancePurchasing(false);
    }
  }

  function timedExpiryIsoFor(feature: SploveFeature): string | undefined {
    if (!feature.creditType) return undefined;
    const tf = timedFeatureFromCredit(feature.creditType);
    if (!tf) return undefined;
    return timedExpiry[tf];
  }

  function isTimedWindowActive(feature: SploveFeature): boolean {
    if (!feature.timedSurface || !feature.creditType) return false;
    const iso = timedExpiryIsoFor(feature);
    if (!iso) return false;
    return remainingMinutesUntil(iso, nowTick) != null;
  }

  /** Green badge ONLY from feature_activations (timed, still running). */
  function greenBadgeMinutes(feature: SploveFeature): number | null {
    if (!feature.timedSurface) return null;
    const iso = timedExpiryIsoFor(feature);
    if (!iso) return null;
    return remainingMinutesUntil(iso, nowTick);
  }

  function greenBadgeLabel(minutesRemaining: number | null): string {
    if (minutesRemaining == null) return "";
    if (minutesRemaining >= 60) {
      const hours = Math.max(1, Math.ceil(minutesRemaining / 60));
      return t("splove_plus_badge_remain_hours", { n: hours });
    }
    return t("splove_plus_badge_remain_minutes", { n: minutesRemaining });
  }

  /** Block re-starting the same timed feature while `feature_activations` shows it still running. */
  function isTimedWindowBlocking(feature: SploveFeature): boolean {
    if (!feature.timedSurface || !feature.creditType) return false;
    return isTimedWindowActive(feature);
  }

  function openActivateConfirm(feature: SploveFeature) {
    setConfirmFeatureKey(feature.key);
  }

  function closeActivateConfirm() {
    ghostConfirmClaimed.current = false;
    setConfirmFeatureKey(null);
  }

  function openGhostCardConfirm() {
    if (!claimGhostConfirm(ghostConfirmClaimed.current || confirmFeatureKey != null)) {
      return;
    }
    ghostConfirmClaimed.current = true;
    const feature = featureForOption("ghost_mode");
    if (!feature) {
      ghostConfirmClaimed.current = false;
      return;
    }
    if (!userId) {
      ghostConfirmClaimed.current = false;
      setToastMessage(t("splove_plus_need_sign_in"));
      return;
    }
    const included = userHasSplovePlusIncludedOption(splovePlusActive, "ghost_mode");
    if (isTimedWindowActive(feature) || (isTimedWindowBlocking(feature) && !included)) {
      ghostConfirmClaimed.current = false;
      return;
    }
    openActivateConfirm(feature);
  }

  function ghostPurchaseUnavailableMessage(): string {
    return isFr
      ? "Achat Mode discret indisponible pour le moment."
      : "Discreet mode purchase is currently unavailable.";
  }

  function ghostSettlementMessage(outcome: GhostGrantOutcome, settledFeature: SploveFeature): string {
    if (outcome === "activated") return buildActivationToast(settledFeature);
    if (outcome === "credited") {
      return isFr
        ? "1 crédit Mode discret a été ajouté."
        : "1 Discreet mode credit was added.";
    }
    return isFr
      ? "Cet achat a déjà été pris en compte."
      : "This purchase was already applied.";
  }

  async function purchaseGhostModeOnApple(uid: string, feature: SploveFeature) {
    if (import.meta.env.VITE_APPLE_UNDO_SANDBOX !== "1" || !isAppleIapPlatform()) {
      setToastMessage(ghostPurchaseUnavailableMessage());
      return;
    }
    if (!beginAppleGhostPurchase(uid)) return;

    let appleConfirmed = false;
    try {
      const { data, error } = await supabase.functions.invoke<{
        ok: boolean;
        alreadyActive?: boolean;
      }>("verify-apple-ghost", { body: { action: "preflight" } });
      const grantReady = !error && data?.ok === true;
      if (!grantReady) {
        setToastMessage(ghostPurchaseUnavailableMessage());
        return;
      }

      const {
        purchaseAppleGhost,
        toAppleIapVerificationPayload,
        verifyAndFinishAppleGhost,
      } = await import("../../services/appleIap.service");
      const { NativePurchases } = await import("@capgo/native-purchases");
      const { transactions } = await NativePurchases.getUnfinishedTransactions();
      const pending = transactions.filter(
        (transaction) =>
          transaction.productIdentifier === SPLOVE_GHOST_24H_PRODUCT_ID &&
          transaction.appAccountToken?.toLowerCase() === uid.toLowerCase(),
      );
      const step = ghostAppleNextStep({
        grantReady: true,
        pendingCount: pending.length,
      });

      const finish = async (payload: Parameters<typeof verifyAndFinishAppleGhost>[0]) =>
        verifyAndFinishAppleGhost(payload);

      if (step === "recover") {
        appleConfirmed = true;
        const outcomes: GhostGrantOutcome[] = [];
        for (const transaction of pending) {
          const verified = await finish(toAppleIapVerificationPayload(transaction));
          outcomes.push(verified.outcome);
        }
        await refreshWallet(uid).catch(() => undefined);
        dispatchSploveEntitlementChanged(uid, "ghost_mode");
        setToastMessage(ghostSettlementMessage(describeGhostSettlement(outcomes), feature));
        return;
      }

      if (step !== "purchase") {
        setToastMessage(ghostPurchaseUnavailableMessage());
        return;
      }

      const result = await purchaseAppleGhost(uid);
      if (result.ok === false) {
        if (result.userCancelled) return;
        throw new Error(result.error);
      }

      appleConfirmed = true;
      const verified = await finish(result.transaction);
      await refreshWallet(uid).catch((refreshError) => {
        console.warn("[SplovePlusScreen] refreshWallet soft-fail", refreshError);
      });
      dispatchSploveEntitlementChanged(uid, "ghost_mode");
      setToastMessage(
        ghostSettlementMessage(verified.outcome, feature),
      );
    } catch (error) {
      console.warn("[SplovePlusScreen] Apple ghost purchase failed", error);
      if (appleConfirmed) {
        await refreshWallet(uid).catch(() => undefined);
        setToastMessage(
          isFr
            ? "Finalisation à vérifier. Ne relance pas l’achat."
            : "Purchase completion needs checking. Please do not buy again.",
        );
      } else {
        setToastMessage(ghostPurchaseUnavailableMessage());
      }
    } finally {
      endAppleGhostPurchase(uid);
    }
  }

  async function runGhostModeConfirmation(uid: string, feature: SploveFeature, startedAt: number) {
    const qty = creditsQty.ghost_mode ?? 0;
    let included = userHasSplovePlusIncludedOption(splovePlusActive, "ghost_mode");
    if (qty < 1 && !included) {
      const [ghostEntitled, legacyEntitled] = await Promise.all([
        userHasFeature("ghost_mode"),
        userHasFeature("ghost"),
      ]);
      included = ghostEntitled || legacyEntitled;
    }

    if (ghostUnitAccessKind({ creditQty: qty, includedAccess: included }) === "existing") {
      const res = await setGhostMode(uid, true, feature.durationMinutesUi);
      if (res.ok) {
        await refreshWallet(uid).catch((error) => {
          console.warn("[SplovePlusScreen] refreshWallet soft-fail", error);
        });
        dispatchSploveEntitlementChanged(uid, "ghost_mode");
        await waitMinLatency(startedAt);
        setToastMessage(buildActivationToast(feature));
        return;
      }
      setToastMessage(
        res.error === "ghost_already_active"
          ? isFr
            ? "Le Mode discret est déjà actif."
            : "Discreet mode is already active."
          : isFr
            ? "Le Mode discret n’a pas pu être activé."
            : "Discreet mode could not be activated.",
      );
      return;
    }

    await purchaseGhostModeOnApple(uid, feature);
  }

  const confirmFeatureDef =
    confirmFeatureKey != null
      ? confirmFeatureKey === heroFeature.key
        ? heroFeature
        : secondaryFeatures.find((f) => f.key === confirmFeatureKey) ?? null
      : null;

  async function handleConfirmActivation() {
    if (!confirmFeatureDef || !userId || activating) return;
    const feature = confirmFeatureDef;
    const creditType = feature.creditType;
    if (!creditType) return;

    setActivating(true);
    const startedAt = Date.now();

    if (feature.key === "ghost_mode") {
      try {
        await runGhostModeConfirmation(userId, feature, startedAt);
      } catch (error) {
        console.warn("[SplovePlusScreen] ghost confirmation failed", error);
        setToastMessage(
          isFr
            ? "Le Mode discret n’a pas pu être activé."
            : "Discreet mode could not be activated.",
        );
      } finally {
        setActivating(false);
        closeActivateConfirm();
      }
      return;
    }

    if (
      (feature.key === "undo_swipe_return" && profileUndo > 0) ||
      (feature.key === "second_chance" && profileSecondChance > 0)
    ) {
      setActivating(false);
      closeActivateConfirm();
      navigate("/move");
      return;
    }

    const walletQty = creditsQty[creditType] ?? 0;
    if (
      feature.key === "second_chance" &&
      walletQty < 1 &&
      isAppleIapPlatform()
    ) {
      closeActivateConfirm();
      setActivating(false);
      void handleSecondChanceConsumablePurchase();
      return;
    }

    let serverOk = false;
    try {
      const qty = creditsQty[creditType] ?? 0;
      if (
        import.meta.env.VITE_APPLE_UNDO_SANDBOX === "1" &&
        feature.key === "undo_swipe_return" &&
        qty < 1
      ) {
        const {
          isAppleIapPlatform,
          purchaseAppleUndo,
          toAppleIapVerificationPayload,
          verifyAndFinishAppleUndo,
        } = await import("../../services/appleIap.service");

        if (isAppleIapPlatform()) {
          if (!beginAppleUndoPurchase(userId, isFr)) {
            setActivating(false);
            closeActivateConfirm();
            return;
          }

          let appleConfirmed = false;
          try {
            const { data, error } = await supabase.functions.invoke<{ ok: boolean }>(
              "verify-apple-undo",
              { body: { action: "preflight" } },
            );
            if (error || data?.ok !== true) {
              throw error ?? new Error("apple_undo_sandbox_not_ready");
            }

            const { NativePurchases } = await import("@capgo/native-purchases");
            const { transactions } = await NativePurchases.getUnfinishedTransactions();
            const pendingUndo = transactions.filter((transaction) =>
              transaction.productIdentifier === "splove_undo_1" &&
              transaction.appAccountToken?.toLowerCase() === userId.toLowerCase()
            );

            if (pendingUndo.length > 0) {
              appleConfirmed = true;
              setAppleUndoPurchaseStatus(userId, { phase: "confirmed", isFr });
              closeActivateConfirm();
              for (const transaction of pendingUndo) {
                await verifyAndFinishAppleUndo(
                  toAppleIapVerificationPayload(transaction),
                );
              }
              await refreshWallet(userId).catch(() => undefined);
              setToastMessage(isFr
                ? "Achat Retour récupéré."
                : "Rewind purchase recovered.");
              return;
            }

            const result = await purchaseAppleUndo(userId);
            if (result.ok === false) {
              if (result.userCancelled) return;
              throw new Error(result.error);
            }

            appleConfirmed = true;
            setAppleUndoPurchaseStatus(userId, { phase: "confirmed", isFr });
            closeActivateConfirm();
            await verifyAndFinishAppleUndo(result.transaction);
            await refreshWallet(userId).catch((error) => {
              console.warn("[SplovePlusScreen] refreshWallet soft-fail", error);
            });
            setToastMessage(isFr ? "1 crédit Retour ajouté." : "1 Rewind credit added.");
          } catch (error) {
            console.warn("[SplovePlusScreen] Apple Undo purchase failed", error);
            if (appleConfirmed) {
              await refreshWallet(userId).catch(() => undefined);
              setToastMessage(isFr
                ? "Finalisation à vérifier. Ne relance pas l’achat."
                : "Purchase completion needs checking. Please do not buy again.");
            } else {
              setToastMessage(isFr
                ? "Achat Retour indisponible pour le moment."
                : "Rewind purchase is currently unavailable.");
            }
          } finally {
            setAppleUndoPurchaseStatus(userId, null);
            setActivating(false);
            if (!appleConfirmed) closeActivateConfirm();
          }
          return;
        }
      }
      const source: "credit" | "beta" = qty >= 1 ? "credit" : "beta";
      const res = await activateFeature(userId, creditType, feature.durationMinutesUi, source);
      serverOk = res.ok === true;
    } catch (err) {
      console.warn("[SplovePlusScreen] activateFeature failed", err);
    }

    if (serverOk) {
      await refreshWallet(userId).catch((err) => {
        console.warn("[SplovePlusScreen] refreshWallet soft-fail", err);
      });
      if (feature.key === "undo_swipe_return" && discoverUndoUserId) {
        activateDiscoverUndoCredit(discoverUndoUserId);
      }
      await waitMinLatency(startedAt);
      setToastMessage(buildActivationToast(feature));
    }

    setActivating(false);
    closeActivateConfirm();
  }

  function buildActivationToast(feature: SploveFeature): string {
    const duration = formatActivationDuration(feature.durationMinutesUi, isFr);
    switch (feature.key) {
      case "visibility_boost":
        return t("splove_plus_toast_boost_active", { duration });
      case "ghost_mode":
        return t("splove_plus_toast_ghost_active", { duration });
      case "priority_proposal":
        return t("splove_plus_toast_priority_active", { duration });
      case "second_chance":
        return t("splove_plus_toast_second_chance_ready");
      case "undo_swipe_return":
        return t("splove_plus_toast_undo_ready");
      default:
        return t("splove_plus_activated_toast");
    }
  }

  async function waitMinLatency(startedAt: number): Promise<void> {
    const elapsed = Date.now() - startedAt;
    if (elapsed >= ACTIVATION_MIN_LATENCY_MS) return;
    await new Promise((resolve) => setTimeout(resolve, ACTIVATION_MIN_LATENCY_MS - elapsed));
  }

  function walletSubtitle(feature: SploveFeature): string | null {
    if (!feature.creditType) return null;
    const n = creditsQty[feature.creditType] ?? 0;
    if (feature.creditType === "undo_swipe") {
      if (n > 0 || profileUndo > 0) {
        const parts = [n > 0 ? t("splove_plus_wallet_prefix", { n }) : null, profileUndo > 0 ? t("splove_plus_ready_undo", { n: profileUndo }) : null].filter(
          Boolean,
        ) as string[];
        return parts.join(" · ");
      }
      return null;
    }
    if (feature.creditType === "second_chance") {
      if (n > 0 || profileSecondChance > 0) {
        const parts = [
          n > 0 ? t("splove_plus_wallet_prefix", { n }) : null,
          profileSecondChance > 0 ? t("splove_plus_ready_second", { n: profileSecondChance }) : null,
        ].filter(Boolean) as string[];
        return parts.join(" · ");
      }
      return null;
    }
    if (n > 0) return t("splove_plus_wallet_prefix", { n });
    return null;
  }

  useEffect(() => {
    if (!confirmFeatureKey) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (confirmFeatureKey) closeActivateConfirm();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmFeatureKey]);

  return (
    <main
      className="min-h-screen bg-[#08080c] px-4 pt-7 text-white"
      style={{
        paddingBottom: `calc(24px + var(${SPLOVE_BOTTOM_NAV_HEIGHT_VAR}, ${SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK}))`,
      }}
    >
      <style>{`
        @keyframes sploveOrbitCometPulse {
          0%, 100% { transform: scale(1); opacity: 0.85; }
          50% { transform: scale(1.25); opacity: 1; }
        }
        @keyframes sploveActivatingSpin {
          to { transform: rotate(360deg); }
        }
        @media (prefers-reduced-motion: reduce) {
          [style*="sploveOrbitCometPulse"],
          [style*="sploveActivatingSpin"] { animation: none !important; }
        }
      `}</style>
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className="mx-auto w-full max-w-md space-y-6"
      >
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#ff6b74]">SPLove+</p>
          <h1 className="text-3xl font-semibold leading-tight text-white">
            {isFr
              ? "Parce qu'une vraie rencontre mérite plus qu'un simple like."
              : "Because a real connection deserves more than a simple like."}
          </h1>
          <p className="text-sm text-white/65">
            {isFr
              ? "Exprime ton intention avant même les premiers mots."
              : "Express your intention before the first words."}
          </p>
        </header>

        <section
          ref={packSectionRef}
          aria-labelledby="splove-plus-pack-title"
          className="rounded-3xl border border-[#ff2433]/55 bg-gradient-to-b from-[#221016] to-[#12121a] p-5 shadow-[0_18px_40px_rgba(255,36,51,0.18)]"
        >
          <h2 id="splove-plus-pack-title" className="text-2xl font-bold text-white">
            SPLove+
          </h2>
          <p className="mt-3 text-3xl font-semibold leading-none text-white">
            {packPriceDisplay}
          </p>
          <p className="mt-2 text-sm leading-snug text-white/70">
            {formatSplovePrice(SPLOVE_PLUS_PACK_SUBTITLE, language)}
          </p>
          <p className="mt-4 text-[12px] leading-snug text-white/52">
            {t("splove_plus_pack_includes_all")}
          </p>
          <ul className="mt-4 grid gap-2 text-[13px] text-white/88">
            {publicPackOptions.map((option) => (
              <li key={option.key} className="flex items-start gap-2">
                <span
                  className="mt-0.5 inline-flex shrink-0 text-[#ffb3bc]"
                  aria-hidden
                >
                  {option.key === "play" ? (
                    <span className="text-base leading-none">💜</span>
                  ) : (
                    iconForOption(option.key)({ color: "currentColor", size: 16 })
                  )}
                </span>
                <span>
                  <span className="font-semibold">{option.title[language]}</span>
                  <span className="text-white/62"> · </span>
                  <span className="text-white/70">{option.description[language]}</span>
                </span>
              </li>
            ))}
          </ul>

          <button
            type="button"
            disabled={packButtonDisabled}
            aria-busy={packPurchasing ? "true" : undefined}
            aria-label={t("splove_plus_subscribe_cta")}
            onClick={() => {
              if (!userId) {
                setToastMessage(t("splove_plus_need_sign_in"));
                return;
              }
              void handlePackPurchase();
            }}
            className={`mt-5 w-full rounded-2xl py-3.5 text-sm font-semibold tracking-tight text-white shadow-[0_12px_28px_rgba(255,36,51,0.32)] transition-transform duration-150 ease-out ${
              !packButtonDisabled
                ? "bg-[#ff2433] active:scale-[0.98]"
                : "cursor-not-allowed bg-white/15 text-white/55 shadow-none"
            }`}
          >
            {packPurchasing
              ? t("splove_plus_purchasing")
              : splovePlusActive
                ? t("splove_plus_pack_active_badge")
                : t("splove_plus_subscribe_cta")}
          </button>
          <p className="mt-2 text-center text-[10px] leading-snug text-white/45">
            {t("splove_plus_pack_auto_renew_note")}
          </p>
          {isAppleIapPlatform() ? (
            <button
              type="button"
              disabled={packBusy || appleProductLoading}
              onClick={() => void handleRestorePurchases()}
              className="mt-3 w-full py-1 text-center text-[12px] font-medium text-white/45 underline-offset-2 hover:text-white/65 hover:underline disabled:opacity-50"
            >
              {packRestoring ? t("splove_plus_restoring") : t("splove_plus_restore_purchases")}
            </button>
          ) : null}
        </section>

        <div className="flex items-center gap-3" role="separator" aria-orientation="horizontal">
          <span aria-hidden className="h-px flex-1 bg-white/10" />
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/45">
            {t("splove_plus_section_individual")}
          </span>
          <span aria-hidden className="h-px flex-1 bg-white/10" />
        </div>

        {playUnlockPrompt ? (
          <p className="text-center text-sm leading-snug text-white/80">{playUnlockPrompt}</p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {individualOptions.map((option, index) => {
            const feature = featureForOption(option.key);
            const purchasable = option.storeConfigured;
            const cardRef =
              option.key === "undo"
                ? undoReturnCardRef
                : option.key === "play"
                  ? playCardRef
                : option.key === "common_places"
                  ? commonPlacesCardRef
                  : option.key === "destination"
                    ? destinationCardRef
                    : option.key === "smart_reminder"
                    ? smartReminderCardRef
                    : undefined;
            const timedBlocking = feature ? isTimedWindowBlocking(feature) : false;
            const timedActive = feature != null && greenBadgeMinutes(feature) != null;
            const {
              includedForUser: includedInPack,
              showActivateCta,
              showBuyCta,
              showPackSubscribeCta,
              showSubscribeCta,
              showPlayActiveBadge,
              showDestinationActiveBadge,
              disabled,
            } = resolveSploveIndividualOptionCardUi({
              optionKey: option.key,
              splovePlusActive,
              purchasable,
              timedSurface: feature?.timedSurface ?? false,
              timedActive,
              timedBlocking,
              hasFeatureUi: feature != null,
              playEntitlementActive,
              destinationEntitlementActive,
            });
            const comingSoonOnly = option.key === "common_places" || option.key === "smart_reminder";

            return (
              <motion.div
                key={option.key}
                ref={cardRef}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.06 * index, duration: 0.35 }}
                className={`rounded-2xl border bg-[#111118] p-4 ${
                  selectedOptionKey === option.key
                    ? "border-[#ffb3bc]/55 ring-1 ring-[#ff2433]/20"
                    : "border-white/10"
                } ${
                  (option.key === "ghost_mode" &&
                    feature != null &&
                    greenBadgeMinutes(feature) == null) ||
                  (option.key === "destination" &&
                    (splovePlusActive || destinationEntitlementActive))
                    ? "cursor-pointer"
                    : ""
                }`}
                onClick={() => {
                  setSelectedOptionKey(option.key);
                  if (option.key === "ghost_mode") {
                    openGhostCardConfirm();
                    return;
                  }
                  if (
                    option.key === "destination" &&
                    (splovePlusActive || destinationEntitlementActive)
                  ) {
                    openDestinationSheetOnMove();
                  }
                }}
              >
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-white">
                  <span aria-hidden className="inline-flex text-[#ffb3bc]">
                    {option.key === "play" ? (
                      <span className="text-base leading-none">💜</span>
                    ) : (
                      iconForOption(option.key)({ color: "currentColor", size: 18 })
                    )}
                  </span>
                  <span>{option.title[language]}</span>
                  {feature?.recommended ? (
                    <span className="ml-1 rounded-md border border-[#ffb3bc]/35 bg-[#ff2433]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#ffd0d3]">
                      {t("splove_plus_badge_popular")}
                    </span>
                  ) : null}
                  {feature?.comingSoon ? (
                    <span className="ml-1 rounded-md border border-[#ffb3bc]/35 bg-[#ff2433]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#ffd0d3]">
                      {t("splove_plus_badge_new")}
                    </span>
                  ) : null}
                </p>
                <p className="mt-2 text-xs text-white/65">{option.description[language]}</p>
                {feature && walletSubtitle(feature) ? (
                  <p className="mt-1.5 text-[10px] text-white/52">{walletSubtitle(feature)}</p>
                ) : null}
                <div className="mt-3 flex items-end justify-between gap-2">
                  <span className="text-sm font-semibold text-[#ff9aa1]">
                    {formatSplovePrice(option.price, language)}
                  </span>
                  {option.key === "destination" && includedInPack ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedOptionKey(option.key);
                          openDestinationSheetOnMove();
                        }}
                        className="shrink-0 rounded-xl bg-[#ff2433] px-3 py-1 text-[11px] font-semibold text-white"
                      >
                        {t("destination.configure_cta")}
                      </button>
                  ) : showPlayActiveBadge ? (
                    <span className="shrink-0 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-200">
                      {t("splove_plus_play_active_badge")}
                    </span>
                  ) : showDestinationActiveBadge ? (
                    <span className="shrink-0 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-200">
                      {t("splove_plus_destination_active_badge")}
                    </span>
                  ) : showSubscribeCta ? (
                      <button
                        type="button"
                        disabled={packBusy || appleProductLoading || !packOnAppleIap}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedOptionKey(option.key);
                          if (!userId) {
                            setToastMessage(t("splove_plus_need_sign_in"));
                            return;
                          }
                          if (option.key === "destination") {
                            void handleDestinationPurchase();
                            return;
                          }
                          void handlePlayPurchase();
                        }}
                        className={`shrink-0 rounded-xl px-3 py-1 text-[11px] font-semibold ${
                          packBusy || appleProductLoading || !packOnAppleIap
                            ? "cursor-not-allowed bg-white/15 text-white/55"
                            : "bg-[#ff2433] text-white"
                        }`}
                      >
                        {(option.key === "destination" ? destinationPurchasing : playPurchasing)
                          ? t("splove_plus_purchasing")
                          : t("splove_plus_subscribe_cta")}
                      </button>
                  ) : (userId && (
                    (option.key === "undo" && profileUndo > 0) ||
                    (option.key === "second_chance" && profileSecondChance > 0)
                  )) ? (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        navigate("/move");
                      }}
                      className="shrink-0 rounded-xl bg-[#ff2433] px-3 py-1 text-[11px] font-semibold text-white"
                    >
                      {isFr ? "Utiliser" : "Use"}
                    </button>
                  ) : showPackSubscribeCta ? (
                      <button
                        type="button"
                        disabled={packBusy || appleProductLoading}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedOptionKey(option.key);
                          handlePackSubscribeCta();
                        }}
                        className={`shrink-0 rounded-xl px-3 py-1 text-[11px] font-semibold ${
                          packBusy || appleProductLoading
                            ? "cursor-not-allowed bg-white/15 text-white/55"
                            : "bg-[#ff2433] text-white"
                        }`}
                      >
                        {packPurchasing ? t("splove_plus_purchasing") : t("splove_plus_subscribe_cta")}
                      </button>
                  ) : timedActive ? (
                    <span className="max-w-[min(140px,calc(100%-4rem))] rounded-full border border-emerald-400/45 bg-emerald-500/20 px-2 py-0.5 text-center text-[10px] font-semibold leading-snug text-emerald-200">
                      {greenBadgeLabel(greenBadgeMinutes(feature!))}
                    </span>
                  ) : showActivateCta || showBuyCta ? (
                    <button
                      type="button"
                      disabled={
                        disabled ||
                        (showBuyCta && option.key === "second_chance" && secondChancePurchasing)
                      }
                      onClick={(event) => {
                        if (option.key === "ghost_mode") {
                          event.stopPropagation();
                          setSelectedOptionKey(option.key);
                          openGhostCardConfirm();
                          return;
                        }
                        if (showBuyCta && option.key === "second_chance" && isAppleIapPlatform()) {
                          event.stopPropagation();
                          setSelectedOptionKey(option.key);
                          if (!userId) {
                            setToastMessage(t("splove_plus_need_sign_in"));
                            return;
                          }
                          void handleSecondChanceConsumablePurchase();
                          return;
                        }
                        if (!purchasable || !feature) return;
                        if (!userId) {
                          setToastMessage(t("splove_plus_need_sign_in"));
                          return;
                        }
                        if (timedBlocking && !includedInPack) return;
                        openActivateConfirm(feature);
                      }}
                      className={`shrink-0 rounded-xl px-3 py-1 text-[11px] font-semibold text-white ${
                        disabled ||
                        (showBuyCta && option.key === "second_chance" && secondChancePurchasing)
                          ? "cursor-not-allowed bg-white/15 text-white/55"
                          : "bg-[#ff2433]"
                      }`}
                    >
                      {showBuyCta && option.key === "second_chance" && secondChancePurchasing
                        ? t("splove_plus_purchasing")
                        : showActivateCta
                          ? t("splove_plus_activate_cta")
                          : t("splove_plus_buy_cta")}
                    </button>
                  ) : comingSoonOnly ? (
                    <button
                      type="button"
                      disabled
                      className="shrink-0 cursor-not-allowed rounded-xl bg-white/15 px-3 py-1 text-[11px] font-semibold text-white/55"
                    >
                      {t("splove_plus_coming_soon")}
                    </button>
                  ) : null}
                </div>
                {option.key === "play" || option.key === "destination" ? (
                  <p className="mt-2 text-[10px] leading-snug text-white/45">
                    {t("splove_plus_option_auto_renew_note")}
                  </p>
                ) : null}
              </motion.div>
            );
          })}
        </div>
      </motion.section>

      {confirmFeatureKey && confirmFeatureDef && !confirmFeatureDef.comingSoon && confirmFeatureDef.creditType ? (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 p-4 pb-8 sm:items-center"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              if (!activating) closeActivateConfirm();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="splove-plus-confirm-title"
            className="w-full max-w-md rounded-3xl border border-white/14 bg-[#15151d] p-5 text-white shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2
              id="splove-plus-confirm-title"
              className="flex items-center gap-2 text-lg font-semibold leading-snug"
            >
              <span aria-hidden className="inline-flex text-[#ffb3bc]">
                {confirmFeatureDef.icon({ color: "currentColor", size: 22 })}
              </span>
              <span>{confirmFeatureDef.title[language]}</span>
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-white/76">
              {confirmFeatureDef.description[language]}
            </p>

            {(() => {
              const ek = effectTranslationKey(confirmFeatureDef.key);
              return ek ? (
                <div className="mt-3 rounded-2xl border border-white/10 bg-black/25 px-3 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#ffb3bc]">
                    {t("splove_plus_modal_effect_label")}
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-white/78">{t(ek)}</p>
                </div>
              ) : null;
            })()}

            <div className="mt-4 rounded-2xl border border-white/10 bg-black/25 px-3 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#ffb3bc]">
                {t("splove_plus_confirm_duration_prefix")}
              </p>
              {confirmFeatureDef.durationMinutesUi <= 0 ? (
                <p className="mt-1 text-sm font-medium text-white">
                  {t("splove_plus_confirm_duration_single_use")}
                </p>
              ) : (
                <p className="mt-1 text-sm font-medium text-white">
                  {describeDurationLine(confirmFeatureDef.durationMinutesUi, isFr)}
                </p>
              )}
            </div>

            <div className="mt-3 space-y-1.5 text-[12px] text-white/58">
              {confirmFeatureDef.creditType && (creditsQty[confirmFeatureDef.creditType] ?? 0) >= 1 ? (
                <p>{t("splove_plus_confirm_credit_hint")}</p>
              ) : null}
              {confirmFeatureDef.durationMinutesUi <= 0 ? (
                <p>{t("splove_plus_confirm_single_use_hint")}</p>
              ) : null}
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={activating}
                onClick={closeActivateConfirm}
                className="flex-1 rounded-2xl border border-white/18 bg-transparent py-3 text-sm font-semibold text-white/90 hover:bg-white/5 disabled:opacity-50"
              >
                {t("splove_plus_confirm_cancel")}
              </button>
              <button
                type="button"
                disabled={activating}
                aria-busy={activating ? "true" : undefined}
                onClick={() => void handleConfirmActivation()}
                className="flex-1 rounded-2xl bg-[#ff2433] py-3 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(255,36,51,0.35)] disabled:opacity-90"
              >
                {activating ? (
                  <span className="inline-flex items-center justify-center gap-2">
                    <SploveActivatingSpinner />
                    <span>{t("splove_plus_activating")}</span>
                  </span>
                ) : (
                  t("splove_plus_confirm_cta")
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toastMessage ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#15151d] px-4 py-3 text-center text-sm font-medium text-white">
            {toastMessage}
          </div>
        </div>
      ) : null}
    </main>
  );
}
