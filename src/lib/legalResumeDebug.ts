import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from "../constants/legalDocuments";
import {
  explainLegalNoticeDecision,
  snapshotLegalFieldsFromProfile,
} from "./legalNoticeDebug";
import { readLegalAcceptanceFromProfile } from "./legalDocumentAcceptance";
import type { BootDecisionInput } from "./bootRouteDecision";
import { resolveLegalNoticeRequirement } from "./legalNoticeRequirement";

const PREFIX = "[LEGAL_RESUME_DEBUG]";

/** Identifiant build — visible dans Xcode dès le boot si le bundle est à jour. */
export const LEGAL_TRACE_BUILD_MARKER = "legal-trace-v2-2026-08-17";

type ProfileSnapshot = ReturnType<typeof snapshotLegalFieldsFromProfile>;

let resumeProfileBefore: ProfileSnapshot | null = null;
let resumeListenersInstalled = false;

/** console.error pour visibilité Xcode (Capacitor ⚡️ [error]). */
function log(event: string, payload: Record<string, unknown>): void {
  console.error(PREFIX, event, payload);
}

export function logLegalProfilesSelect(input: {
  logContext: string;
  userId: string;
  usedSelect: string | null;
  profileSource: "supabase" | "auth_cache" | "discover_viewer";
  updatesAuthProfile: boolean;
  row: Record<string, unknown> | null;
}): void {
  const select = input.usedSelect ?? "";
  log("profiles_select", {
    buildMarker: LEGAL_TRACE_BUILD_MARKER,
    logContext: input.logContext,
    userId: input.userId.slice(0, 8),
    profileSource: input.profileSource,
    updatesAuthProfile: input.updatesAuthProfile,
    selectIncludesLegalVersions:
      select.includes("accepted_terms_version") &&
      select.includes("accepted_privacy_version"),
    usedSelectSample: select.slice(0, 160),
    rowLegalFields: snapshotLegalFieldsFromProfile(input.row),
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
  });
}

export function captureLegalResumeProfileBefore(
  profile: Record<string, unknown> | null | undefined,
  source: string,
): void {
  resumeProfileBefore = snapshotLegalFieldsFromProfile(profile ?? null);
  log("profile before resume", {
    source,
    snapshot: resumeProfileBefore,
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
  });
}

export function logLegalResumeProfileAfter(
  profile: Record<string, unknown> | null | undefined,
  source: string,
): void {
  const after = snapshotLegalFieldsFromProfile(profile ?? null);
  log("profile after resume", {
    source,
    before: resumeProfileBefore,
    after,
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
    termsVersionLost:
      Boolean(resumeProfileBefore?.accepted_terms_version) &&
      !after?.accepted_terms_version,
    privacyVersionLost:
      Boolean(resumeProfileBefore?.accepted_privacy_version) &&
      !after?.accepted_privacy_version,
    termsKeyLost:
      resumeProfileBefore?.profile_has_terms_key && !after?.profile_has_terms_key,
    privacyKeyLost:
      resumeProfileBefore?.profile_has_privacy_key && !after?.profile_has_privacy_key,
  });
  resumeProfileBefore = after;
}

export function logLegalResumeRequirement(auth: BootDecisionInput, phase: string): void {
  const profileRow = auth.profile as Record<string, unknown> | null | undefined;
  const acceptance = readLegalAcceptanceFromProfile(profileRow);
  const requirement = resolveLegalNoticeRequirement(auth);
  const decision = explainLegalNoticeDecision({
    userId: auth.session?.user?.id,
    acceptance,
  });

  log("legal requirement", {
    phase,
    profileBootstrapSettled: auth.profileBootstrapSettled ?? null,
    isProfileLoading: auth.isProfileLoading,
    sessionReady: requirement.sessionReady,
    needsNotice: requirement.needsNotice,
    acceptedTermsVersion: acceptance?.acceptedTermsVersion ?? null,
    acceptedPrivacyVersion: acceptance?.acceptedPrivacyVersion ?? null,
    profileLegalFields: snapshotLegalFieldsFromProfile(profileRow),
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
  });

  log("modal decision", {
    phase,
    shouldShowLegalNoticeModal: decision.shouldShow,
    reason: decision.reason,
    reasonDetail: decision.detail,
    needsNotice: requirement.needsNotice,
    presentationWouldShow: requirement.sessionReady && requirement.needsNotice,
  });
}

type ResumeObserver = (phase: "background" | "foreground", source: string) => void;

const resumeObservers = new Set<ResumeObserver>();

export function subscribeLegalResumeDebug(observer: ResumeObserver): () => void {
  resumeObservers.add(observer);
  return () => resumeObservers.delete(observer);
}

function notifyResumeObservers(phase: "background" | "foreground", source: string): void {
  for (const observer of resumeObservers) {
    try {
      observer(phase, source);
    } catch (e) {
      console.warn(PREFIX, "observer_error", e);
    }
  }
}

/** Écoute foreground/background (Capacitor + visibility) — diagnostic cycle de vie légal. */
export function installLegalResumeDebugListeners(): void {
  if (resumeListenersInstalled || typeof window === "undefined") return;
  resumeListenersInstalled = true;

  log("listeners_installed", {
    buildMarker: LEGAL_TRACE_BUILD_MARKER,
    native: Capacitor.isNativePlatform(),
    platform: Capacitor.getPlatform(),
  });

  const onForeground = (source: string) => {
    log("appState", { source, phase: "foreground", visibility: document.visibilityState });
    notifyResumeObservers("foreground", source);
  };

  const onBackground = (source: string) => {
    log("appState", { source, phase: "background", visibility: document.visibilityState });
    notifyResumeObservers("background", source);
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      onForeground("visibilitychange");
    } else if (document.visibilityState === "hidden") {
      onBackground("visibilitychange");
    }
  });

  if (Capacitor.isNativePlatform()) {
    void App.addListener("appStateChange", ({ isActive }) => {
      if (isActive) {
        onForeground("capacitor.appStateChange");
      } else {
        onBackground("capacitor.appStateChange");
      }
    });
  }
}
