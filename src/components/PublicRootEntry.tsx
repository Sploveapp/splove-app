import { useEffect } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { logBootDecision, resolveBootRoute } from "../lib/bootRouteDecision";
import { ProfileReadRetry } from "./AuthBootstrapError";
import { RouteBootLoader } from "./RouteBootLoader";
import { isPasswordRecoveryFlowActive } from "../lib/passwordRecoveryDeepLink";

/** Point d’entrée `#/` : splash → une seule redirection auth / onboarding / move. */
export function PublicRootEntry() {
  const auth = useAuth();
  const decision = resolveBootRoute(auth);

  useEffect(() => {
    logBootDecision(decision, "/");
  }, [decision]);

  if (isPasswordRecoveryFlowActive()) {
    return <Navigate to="/reset-password" replace />;
  }

  if (decision.status === "retry") {
    return <ProfileReadRetry />;
  }

  if (decision.status === "loading") {
    return <RouteBootLoader />;
  }

  if (decision.route === "/auth") {
    console.log("AUTH_NO_SESSION");
    return <Navigate to="/auth" replace />;
  }

  if (decision.route === "/account-settings") {
    return <Navigate to="/account-settings" replace />;
  }

  if (decision.route === "/onboarding") {
    console.log("AUTH_REDIRECT_ONBOARDING");
    return <Navigate to="/onboarding" replace />;
  }

  console.log("AUTH_REDIRECT_MOVE");
  return <Navigate to="/move" replace />;
}
