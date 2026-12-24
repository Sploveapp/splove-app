import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useLegalNotice } from "../contexts/LegalNoticeContext";
import { isNativeBottomNavVisibleRoute } from "../lib/bottomNavActiveTab";
import { syncNativeBottomNavShell } from "../lib/nativeShellBridge";

/** Masque la barre d’onglets native iOS hors session ou hors écrans principaux. */
export function NativeShellVisibilityBridge() {
  const { user, isAuthInitialized, isProfileComplete } = useAuth();
  const { needsNotice } = useLegalNotice();
  const { pathname } = useLocation();

  useEffect(() => {
    const sync = () => {
      const routeVisible =
        isAuthInitialized &&
        Boolean(user?.id) &&
        isProfileComplete &&
        isNativeBottomNavVisibleRoute(pathname);
      const visible = routeVisible && !needsNotice;
      syncNativeBottomNavShell({ visible, activePath: pathname });
    };

    sync();
    return () => {};
  }, [user?.id, isAuthInitialized, isProfileComplete, pathname, needsNotice]);

  return null;
}
