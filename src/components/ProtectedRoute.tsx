import { useEffect } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useLegalNotice } from "../contexts/LegalNoticeContext";
import { logBootDecision, resolveBootRoute } from "../lib/bootRouteDecision";
import {
  LEGAL_NOTICE_HOLD_ROUTE,
  shouldRedirectProtectedRouteForLegalNotice,
} from "../lib/legalNoticeRouteGuard";
import { ProfileReadRetry } from "./AuthBootstrapError";
import { RouteBootLoader } from "./RouteBootLoader";

type Props = {
  children: React.ReactNode;
};

/** Session + profil résolus avant toute route protégée — une seule redirection. */
export function ProtectedRoute({ children }: Props) {
  const auth = useAuth();
  const location = useLocation();
  const { needsNotice, sessionReady } = useLegalNotice();
  const pathname = location.pathname || "/";
  const isOnboardingPath = pathname === "/onboarding";
  const decision = resolveBootRoute(auth);

  useEffect(() => {
    logBootDecision(decision, pathname);
  }, [decision, pathname]);

  if (decision.status === "retry") {
    return <ProfileReadRetry />;
  }

  if (decision.status === "loading") {
    return <RouteBootLoader />;
  }

  if (decision.route === "/auth") {
    return <Navigate to="/auth" replace />;
  }

  if (decision.route === "/account-settings" && pathname !== "/account-settings") {
    return <Navigate to="/account-settings" replace />;
  }

  if (decision.route === "/onboarding" && !isOnboardingPath) {
    return <Navigate to="/onboarding" replace />;
  }

  if (decision.route === "/move" && isOnboardingPath) {
    return <Navigate to="/move" replace />;
  }

  if (
    sessionReady &&
    needsNotice &&
    shouldRedirectProtectedRouteForLegalNotice(pathname, true)
  ) {
    return <Navigate to={LEGAL_NOTICE_HOLD_ROUTE} replace />;
  }

  return <>{children}</>;
}
