import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { NAV_ICON_HOVER } from "../constants/theme";
import { useTranslation } from "../i18n/useTranslation";
import { navigateToMoveHome } from "../lib/chatConversationRoute";
import { HeaderNotificationButton } from "./HeaderNotificationButton";
import {
  ONBOARDING_HEADER_DEBUG,
  onboardingHeaderDebugOutline,
} from "../lib/onboardingHeaderDebug";

type GlobalHeaderProps = {
  /** En-tête plus bas pour parcours longs (ex. onboarding). */
  variant?: "default" | "compact";
  /** Compteur notifications in-app (cloche header). */
  inAppUnreadCount?: number;
  /** Pendant l’inscription, conserve la marque et la déconnexion, sans navigation. */
  showAppNavigation?: boolean;
  /** Marqueur debug DOM (diagnostic doublon header onboarding). */
  debugSource?: string;
};

/**
 * En-tête global : marque + déconnexion ; onglets Découvrir / SPLove+ sur les routes concernées.
 * Le logo SPLove renvoie toujours vers Move (`/move`) lorsqu’il est affiché.
 */
export function GlobalHeader({
  variant = "default",
  inAppUnreadCount = 0,
  showAppNavigation = true,
  debugSource = "GlobalHeader",
}: GlobalHeaderProps) {
  const { t, language } = useTranslation();
  const { signOut, isSigningOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const compact = variant === "compact";

  const showPrimaryNav =
    showAppNavigation &&
    !compact &&
    (location.pathname === "/discover" || location.pathname === "/splove-plus");

  const isDiscover = location.pathname === "/discover";
  const isSplovePlus = location.pathname === "/splove-plus";
  const logoShortcut = !compact && showAppNavigation;

  async function handleLogout() {
    if (isSigningOut) return;
    await signOut();
  }

  function goToMove() {
    const path = location.pathname.split("?")[0] ?? location.pathname;
    if (path === "/move" || path.startsWith("/move/")) return;
    navigateToMoveHome(navigate);
  }

  const headerSafePaddingTop = compact
    ? "calc(env(safe-area-inset-top) + 6px)"
    : "calc(env(safe-area-inset-top) + 8px)";

  const logoAria = `SPLove, ${t("nav_tab_discover")}`;

  const brandMark = (
    <>
      <img
        src="/logo.png"
        alt=""
        aria-hidden
        className={
          compact
            ? "h-auto max-w-[40px] shrink-0 object-contain"
            : "h-9 w-auto max-w-[100px] shrink-0 object-contain"
        }
      />
      <span
        className={`truncate font-semibold tracking-tight ${compact ? "text-[17px]" : "text-[18px] text-app-text"}`}
        style={{ color: compact ? NAV_ICON_HOVER : undefined }}
      >
        SPLove
      </span>
    </>
  );

  return (
    <header
      data-debug-source={ONBOARDING_HEADER_DEBUG ? debugSource : undefined}
      className={`sticky top-0 z-30 w-full border-b border-app-border/30 bg-app-bg/95 backdrop-blur-md ${
        compact ? "px-4 pb-1.5" : showPrimaryNav ? "px-4 pb-2.5" : "px-6 pb-3"
      }`}
      style={{
        paddingTop: headerSafePaddingTop,
        ...onboardingHeaderDebugOutline("red"),
      }}
    >
      <div className="mx-auto flex w-full max-w-md flex-col gap-1">
        {/* Niveau 1 — marque (raccourci → Move) */}
        <div className="flex w-full items-center justify-between gap-3">
          {logoShortcut ? (
            <button
              type="button"
              onClick={goToMove}
              aria-label={logoAria}
              className="flex min-w-0 items-center gap-2.5 rounded-lg text-left transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/25 active:opacity-80"
            >
              {brandMark}
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">{brandMark}</div>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            {showAppNavigation ? (
              <HeaderNotificationButton unreadCount={inAppUnreadCount} />
            ) : null}
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={isSigningOut}
              aria-label={t("auth.logout")}
              aria-busy={isSigningOut}
              className={`shrink-0 rounded-lg font-medium text-app-muted transition-colors hover:bg-white/[0.04] hover:text-app-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/25 disabled:cursor-not-allowed disabled:opacity-60 ${
                compact ? "px-2 py-1 text-[11px]" : "px-2 py-1.5 text-[11px]"
              }`}
            >
              {isSigningOut
                ? language === "en"
                  ? "Signing out…"
                  : "Déconnexion…"
                : t("auth.logout")}
            </button>
          </div>
        </div>

        {/* Niveau 2 — navigation (Découvrir / SPLove+) */}
        {showPrimaryNav ? (
          <nav
            className="flex w-full items-stretch gap-8 pt-1"
            aria-label={`${t("discover_profiles")} / ${t("premium_title")}`}
          >
            <Link
              to="/discover"
              className={`min-w-0 flex-1 pb-2.5 pt-1 text-center text-[13px] font-semibold tracking-tight transition-[color,border-color] ${
                isDiscover
                  ? "border-b-2 border-app-text text-app-text"
                  : "border-b-2 border-transparent text-app-muted hover:text-app-text/90"
              }`}
            >
              {t("discover_profiles")}
            </Link>
            <Link
              to="/splove-plus"
              className={`min-w-0 flex-1 pb-2.5 pt-1 text-center text-[13px] font-semibold tracking-tight transition-[color,border-color] ${
                isSplovePlus
                  ? "border-b-2 border-app-text text-app-text"
                  : "border-b-2 border-transparent text-app-muted hover:text-app-text/90"
              }`}
            >
              SPLove+
            </Link>
          </nav>
        ) : null}
      </div>
    </header>
  );
}
