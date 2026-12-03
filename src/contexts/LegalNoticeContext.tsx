import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { purgeLegacyGlobalLegalNoticeKeys, persistLegalDocumentAcceptance } from "../lib/legalNoticeAcknowledgment";
import {
  endLegalNoticeDocumentFlow,
  isLegalDocumentPath,
  isLegalNoticeDocumentFlowActive,
  resolveLegalNoticePresentation,
  type LegalNoticePresentation,
} from "../lib/legalNoticeFlow";
import { resolveLegalNoticeRequirement } from "../lib/legalNoticeRequirement";
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from "../constants/legalDocuments";
import { logLegalAcknowledgeResult, logLegalDebug, snapshotLegalFieldsFromProfile } from "../lib/legalNoticeDebug";
import { installLegalResumeDebugListeners, logLegalResumeRequirement, subscribeLegalResumeDebug } from "../lib/legalResumeDebug";
import { supabase } from "../lib/supabase";

type LegalNoticeContextValue = {
  userId: string | null;
  sessionReady: boolean;
  needsNotice: boolean;
  presentation: LegalNoticePresentation;
  ackError: boolean;
  showHub: boolean;
  acknowledge: () => void;
  consultDocuments: () => void;
  backToModal: () => void;
};

const LegalNoticeContext = createContext<LegalNoticeContextValue | null>(null);

export function LegalNoticeProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const location = useLocation();
  const userId = auth.session?.user?.id?.trim() ?? null;

  const [ackError, setAckError] = useState(false);
  const [showHub, setShowHub] = useState(false);
  const [documentFlowActive, setDocumentFlowActive] = useState(false);

  useEffect(() => {
    purgeLegacyGlobalLegalNoticeKeys();
    installLegalResumeDebugListeners();
  }, []);

  useEffect(() => {
    setAckError(false);
    setShowHub(false);
    setDocumentFlowActive(false);
  }, [userId]);

  useEffect(() => {
    const flowActive = isLegalNoticeDocumentFlowActive();
    setDocumentFlowActive(flowActive);
    if (flowActive && !isLegalDocumentPath(location.pathname)) {
      setShowHub(false);
    }
  }, [location.pathname]);

  const requirement = useMemo(
    () =>
      resolveLegalNoticeRequirement({
        isAuthInitialized: auth.isAuthInitialized,
        isLoading: auth.isLoading,
        isProfileLoading: auth.isProfileLoading,
        profileBootstrapSettled: auth.profileBootstrapSettled,
        session: auth.session,
        profile: auth.profile,
        isProfileComplete: auth.isProfileComplete,
      }),
    [
      auth.isAuthInitialized,
      auth.isLoading,
      auth.isProfileLoading,
      auth.profileBootstrapSettled,
      auth.session,
      auth.profile,
      auth.isProfileComplete,
    ],
  );

  useEffect(() => {
    logLegalResumeRequirement(
      {
        isAuthInitialized: auth.isAuthInitialized,
        isLoading: auth.isLoading,
        isProfileLoading: auth.isProfileLoading,
        profileBootstrapSettled: auth.profileBootstrapSettled,
        session: auth.session,
        profile: auth.profile,
        isProfileComplete: auth.isProfileComplete,
      },
      "LegalNoticeContext.requirement_change",
    );
  }, [
    auth.isAuthInitialized,
    auth.isLoading,
    auth.isProfileLoading,
    auth.profileBootstrapSettled,
    auth.session,
    auth.profile,
    auth.isProfileComplete,
    requirement.needsNotice,
    requirement.sessionReady,
  ]);

  useEffect(() => {
    return subscribeLegalResumeDebug((phase) => {
      if (phase !== "foreground") return;
      logLegalResumeRequirement(
        {
          isAuthInitialized: auth.isAuthInitialized,
          isLoading: auth.isLoading,
          isProfileLoading: auth.isProfileLoading,
          profileBootstrapSettled: auth.profileBootstrapSettled,
          session: auth.session,
          profile: auth.profile,
          isProfileComplete: auth.isProfileComplete,
        },
        "LegalNoticeContext.foreground",
      );
    });
  }, [
    auth.isAuthInitialized,
    auth.isLoading,
    auth.isProfileLoading,
    auth.profileBootstrapSettled,
    auth.session,
    auth.profile,
    auth.isProfileComplete,
  ]);

  const needsNotice = requirement.sessionReady && requirement.needsNotice;

  useEffect(() => {
    if (!needsNotice) {
      setShowHub(false);
      setAckError(false);
    }
  }, [needsNotice]);

  const presentation = resolveLegalNoticePresentation({
    needsNotice,
    showHub,
    pathname: location.pathname,
    documentFlowActive,
  });

  useEffect(() => {
    logLegalDebug("LegalNoticeContext.state", {
      userId,
      sessionReady: requirement.sessionReady,
      needsNotice,
      presentation,
      profileBootstrapSettled: auth.profileBootstrapSettled,
      isProfileLoading: auth.isProfileLoading,
      pathname: location.pathname,
    });
  }, [
    userId,
    requirement.sessionReady,
    needsNotice,
    presentation,
    auth.profileBootstrapSettled,
    auth.isProfileLoading,
    location.pathname,
  ]);

  const acknowledge = useCallback(() => {
    if (!userId) return;
    void (async () => {
      console.error("[LEGAL_RESUME_DEBUG]", "acknowledge.click", {
        userId: userId.slice(0, 8),
        profileBeforeClick: snapshotLegalFieldsFromProfile(
          auth.profile as Record<string, unknown> | null,
        ),
        CURRENT_TERMS_VERSION,
        CURRENT_PRIVACY_VERSION,
      });
      logLegalDebug("acknowledge.click", { userId });
      const result = await persistLegalDocumentAcceptance(supabase, userId);
      if (!result.ok) {
        logLegalAcknowledgeResult({
          userId,
          persistOk: false,
          persistError: result.error,
          persistMessage: result.message,
          row: null,
        });
        setAckError(true);
        return;
      }
      logLegalAcknowledgeResult({
        userId,
        persistOk: true,
        row: result.row,
      });
      auth.commitProfileRow(result.row);
      setAckError(false);
      setShowHub(false);
      endLegalNoticeDocumentFlow();
      setDocumentFlowActive(false);
    })();
  }, [userId, auth]);

  const consultDocuments = useCallback(() => {
    setShowHub(true);
  }, []);

  const backToModal = useCallback(() => {
    setShowHub(false);
  }, []);

  const value = useMemo(
    () => ({
      userId,
      sessionReady: requirement.sessionReady,
      needsNotice,
      presentation,
      ackError,
      showHub,
      acknowledge,
      consultDocuments,
      backToModal,
    }),
    [
      userId,
      requirement.sessionReady,
      needsNotice,
      presentation,
      ackError,
      showHub,
      acknowledge,
      consultDocuments,
      backToModal,
    ],
  );

  return <LegalNoticeContext.Provider value={value}>{children}</LegalNoticeContext.Provider>;
}

export function useLegalNotice(): LegalNoticeContextValue {
  const ctx = useContext(LegalNoticeContext);
  if (!ctx) {
    throw new Error("useLegalNotice must be used within LegalNoticeProvider");
  }
  return ctx;
}
