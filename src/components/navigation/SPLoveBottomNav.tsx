import { type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import likesOrbitSvg from "../../assets/nav/splove-likes-orbit.svg?raw";
import { formatBadge, formatNavMessagesBadge } from "../../lib/formatBadge";
import { resolveBottomNavActiveTab } from "../../lib/bottomNavActiveTab";
import { useTranslation } from "../../i18n/useTranslation";
import {
  useDiscoverUndoNavState,
  type DiscoverUndoNavState,
} from "../../contexts/DiscoverUndoNavContext";
import {
  SPLOVE_BOTTOM_NAV_PILL_HEIGHT_PX,
} from "../../constants/appBottomNavLayout";

const ACTIVE = "#FF3B3B";
const INACTIVE = "#6B6B76";
/**
 * Chrome flottant discret SPLove — fond presque opaque, blur faible.
 * La photo / le profil restent le focus ; la barre ne doit pas « crier » glass Instagram.
 */
const NAV_PILL_BG = "rgba(12, 12, 16, 0.86)";
const NAV_PILL_BORDER = "rgba(255, 255, 255, 0.06)";
const NAV_PILL_SHADOW = "0 2px 12px rgba(0, 0, 0, 0.22)";
const NAV_PILL_BLUR_PX = 5;
/** Badges compteur : discret en production, rouge réservé à l’onglet actif */
const BADGE_BG = "rgba(255,59,59,0.16)";
const BADGE_TEXT = "#FCA5A5";
/** Badge Messages — même logique visuelle que la cloche header. */
const NAV_MSG_BADGE_ACCENT = "#E11D2E";
const NAV_MSG_BADGE_RING = "rgba(12, 12, 16, 0.9)";
const UNDO_ACCENT = "#C77DFF";
const UNDO_BADGE_BG = "rgba(199,125,255,0.22)";
const UNDO_BADGE_TEXT = "#E9D4FF";
const UNDO_BADGE_BORDER = "rgba(199,125,255,0.45)";

/** Pictogrammes — alignés sur iOS `BottomNavigationBar` (icon 28 / label 11 / pilule 50). */
const ICON_PX = 28;
const STROKE = 1.65;
/** Libellé compact sous l’icône. */
const NAV_LABEL_CLASS =
  "max-w-full truncate text-center text-[11px] font-medium leading-none tracking-tight transition-colors duration-150";
/** Item — hauteur héritée de la pilule, pas de min-height forcé. */
const NAV_ITEM_CLASS =
  "splove-bottom-nav__item flex min-w-0 flex-1 flex-col items-center justify-center";

export type SPLoveBottomNavProps = {
  unreadMessagesCount: number;
  likesCount: number;
  profileNeedsAction: boolean;
  activityProposalsNeedAction?: boolean;
  onProfileTabClick: () => void;
};

export function SPLoveBottomNav({
  unreadMessagesCount,
  likesCount,
  profileNeedsAction,
  activityProposalsNeedAction = false,
  onProfileTabClick,
}: SPLoveBottomNavProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const discoverUndoNav = useDiscoverUndoNavState();

  // Onglet actif = pathname courant uniquement (jamais un state mémorisé).
  const activeTab = resolveBottomNavActiveTab(pathname);
  const isDiscover = activeTab === "move";
  const isMessages = activeTab === "messages";
  const isLikes = activeTab === "likes";
  const isProfile = activeTab === "profile";

  const msgBadgeShown = unreadMessagesCount > 0;
  const likesBadgeShown = likesCount > 0;

  const navLabel = t("nav_main_label");

  return (
    <nav
      id="splove-bottom-nav"
      className="splove-bottom-nav pointer-events-none w-full"
      role="navigation"
      aria-label={navLabel}
      data-floating="true"
    >
      {/* Surface : safe area + fond jusqu’au bord bas ; zone cliquable = pilule seule. */}
      <div className="splove-bottom-nav__surface pointer-events-none mx-auto w-full max-w-lg">
        <div
          data-splove-bottom-nav-pill
          className="splove-bottom-nav__pill pointer-events-auto flex w-full items-center justify-between gap-0.5 overflow-hidden border"
          style={{
            background: NAV_PILL_BG,
            borderColor: NAV_PILL_BORDER,
            boxShadow: NAV_PILL_SHADOW,
            backdropFilter: `blur(${NAV_PILL_BLUR_PX}px)`,
            WebkitBackdropFilter: `blur(${NAV_PILL_BLUR_PX}px)`,
            ["--splove-bottom-nav-pill-content-height" as string]: `${SPLOVE_BOTTOM_NAV_PILL_HEIGHT_PX}px`,
          }}
        >
          <BottomItem
            label={t("nav_tab_discover")}
            ariaLabel={t("nav_tab_discover")}
            active={isDiscover}
            icon={(c) => <DiscoverIcon color={c} />}
            onActivate={() => navigate("/move")}
          />
          <UndoBottomItem undo={discoverUndoNav} label={t("nav_tab_undo")} />
          <BottomItem
            label={t("nav_tab_likes")}
            ariaLabel={
              likesCount <= 0
                ? t("nav_tab_likes")
                : likesCount > 9
                  ? `${t("nav_tab_likes")}, 9+`
                  : `${t("nav_tab_likes")}, ${likesCount}`
            }
            active={isLikes}
            badge={likesBadgeShown ? formatBadge(likesCount) : null}
            icon={(c) => <LikesNavIcon color={c} />}
            onActivate={() => navigate("/likes-you")}
          />
          <BottomItem
            label={t("messages_title")}
            ariaLabel={
              unreadMessagesCount <= 0
                ? t("messages_title")
                : unreadMessagesCount > 9
                  ? `${t("messages_title")}, 9+`
                  : `${t("messages_title")}, ${unreadMessagesCount}`
            }
            active={isMessages}
            badge={msgBadgeShown ? formatNavMessagesBadge(unreadMessagesCount) : null}
            navBadge
            icon={(c) => <MessagesIcon color={c} />}
            onActivate={() => navigate("/messages")}
          />
          <BottomItem
            label={t("nav_tab_profile")}
            ariaLabel={
              profileNeedsAction
                ? `${t("nav_tab_profile")}, ${t("nav_profile_action_aria")}`
                : activityProposalsNeedAction
                  ? `${t("nav_tab_profile")}, ${t("to_confirm")}`
                  : t("nav_tab_profile")
            }
            active={isProfile}
            icon={(c) => <ProfileIcon color={c} />}
            indicator={profileNeedsAction || activityProposalsNeedAction}
            onActivate={() => {
              console.log("[REAL_PROFILE_CLICK]", {
                currentPath: pathname,
                targetPath: "/profile",
                activityProposalsNeedAction,
                handler: "SPLoveBottomNav.profileTab",
              });
              onProfileTabClick();
            }}
          />
        </div>
      </div>
    </nav>
  );
}

type BottomItemProps = {
  label: string;
  ariaLabel: string;
  active: boolean;
  icon: (color: string) => ReactNode;
  badge?: string | null;
  /** Badge compact ancré sur l’icône (onglet Messages). */
  navBadge?: boolean;
  indicator?: boolean;
  onActivate: () => void;
};

/** Retour : −12 % taille, trait légèrement affiné pour aligner Messages / Profil. */
const UNDO_OPTICAL_SCALE = 0.88;
const UNDO_STROKE = 1.45;

function UndoRewindIcon({ color }: { color: string }) {
  return (
    <svg aria-hidden width={ICON_PX} height={ICON_PX} viewBox="0 0 24 24" fill="none">
      <g transform={`translate(12 12) scale(${UNDO_OPTICAL_SCALE}) translate(-12 -12)`}>
        <path
          d="M17.95 17.42A7.4 7.4 0 0 1 7.6 7.16 7.4 7.4 0 0 1 14.4 3.4"
          stroke={color}
          strokeWidth={UNDO_STROKE}
          strokeLinecap="round"
        />
        <path
          d="M15.2 3.15h3.9v3.9"
          stroke={color}
          strokeWidth={UNDO_STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}

function UndoBottomItem({
  undo,
  label,
}: {
  undo: DiscoverUndoNavState;
  label: string;
}) {
  const highlighted = undo.undoAvailable && !undo.undoBusy;
  const tappable = undo.undoNavTapEnabled && !undo.undoBusy;
  const stroke = highlighted ? UNDO_ACCENT : INACTIVE;
  const labelColor = highlighted ? UNDO_ACCENT : INACTIVE;
  const badge = undo.undoBadgeText?.trim();

  const ariaBusy = undo.undoBusy;
  let ariaLabel = label;
  if (badge) ariaLabel = `${label}, ${badge}`;

  return (
    <button
      type="button"
      disabled={undo.undoBusy || !undo.undoNavTapEnabled}
      style={{
        WebkitTapHighlightColor: "transparent",
        background: "transparent",
        border: "none",
        cursor: tappable ? "pointer" : "not-allowed",
        opacity: undo.undoBusy ? 0.65 : undo.undoNavTapEnabled ? 1 : 0.45,
        color: labelColor,
      }}
      aria-label={ariaLabel}
      aria-busy={ariaBusy ? "true" : undefined}
      className={`${NAV_ITEM_CLASS} transition-[transform,opacity] duration-150 ease-out active:scale-[0.94] disabled:active:scale-100 [&:focus-visible]:outline [&:focus-visible]:outline-2 [&:focus-visible]:outline-offset-[-2px] [&:focus-visible]:outline-[#C77DFF]/35`}
      onClick={() => {
        undo.triggerUndo();
      }}
    >
      <span className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center">
        <UndoRewindIcon color={stroke} />
        {badge ? (
          <span
            className="pointer-events-none absolute -right-1 -top-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full border px-1 text-[10px] font-semibold leading-none"
            style={{
              backgroundColor: UNDO_BADGE_BG,
              borderColor: UNDO_BADGE_BORDER,
              color: UNDO_BADGE_TEXT,
            }}
            aria-hidden
          >
            {badge}
          </span>
        ) : null}
      </span>
      <span className={NAV_LABEL_CLASS} style={{ color: labelColor }}>
        {label}
      </span>
    </button>
  );
}

function BottomItem({
  label,
  ariaLabel,
  active,
  icon,
  badge = null,
  navBadge = false,
  indicator = false,
  onActivate,
}: BottomItemProps) {
  const stroke = active ? ACTIVE : INACTIVE;
  const labelColor = active ? ACTIVE : INACTIVE;
  const badgeNeedsWidePadding = badge != null && badge.length > 1;

  const iconSlot = navBadge ? (
    <span
      className="shrink-0"
      style={{
        position: "relative",
        width: ICON_PX,
        height: ICON_PX,
        flexShrink: 0,
        flexGrow: 0,
        padding: 0,
        lineHeight: 0,
      }}
    >
      <span aria-hidden style={{ display: "block", width: ICON_PX, height: ICON_PX, lineHeight: 0 }}>
        {icon(stroke)}
      </span>
      {badge ? (
        <span
          className="pointer-events-none absolute flex items-center justify-center rounded-full text-[11px] font-bold leading-none text-white"
          style={{
            top: -6,
            right: -2,
            minWidth: 18,
            height: 18,
            paddingLeft: badgeNeedsWidePadding ? 4 : 0,
            paddingRight: badgeNeedsWidePadding ? 4 : 0,
            backgroundColor: NAV_MSG_BADGE_ACCENT,
            boxShadow: `0 0 0 2px ${NAV_MSG_BADGE_RING}`,
          }}
          aria-hidden
        >
          {badge}
        </span>
      ) : null}
    </span>
  ) : (
    <span className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center">
      <span aria-hidden>{icon(stroke)}</span>
      {badge ? (
        <span
          className={`pointer-events-none absolute flex items-center justify-center rounded-full border font-semibold leading-none text-[10px] ${
            badgeNeedsWidePadding ? "px-1" : ""
          }`}
          style={{
            top: -4,
            right: -6,
            minWidth: 17,
            height: 17,
            paddingLeft: badgeNeedsWidePadding ? 5 : 0,
            paddingRight: badgeNeedsWidePadding ? 5 : 0,
            backgroundColor: BADGE_BG,
            borderColor: "rgba(255,59,59,0.35)",
            color: BADGE_TEXT,
          }}
          aria-hidden
        >
          {badge}
        </span>
      ) : null}
      {!badge && indicator ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-[rgba(20,20,25,0.9)]"
          style={{
            backgroundColor: ACTIVE,
            boxShadow: `0 0 0 1px rgba(255,59,59,0.45)`,
          }}
        />
      ) : null}
    </span>
  );

  return (
    <button
      type="button"
      className={`${NAV_ITEM_CLASS} transition-[transform,color] duration-150 ease-out active:scale-[0.94] [&:focus-visible]:outline [&:focus-visible]:outline-2 [&:focus-visible]:outline-offset-[-2px] [&:focus-visible]:outline-white/30`}
      style={{
        WebkitTapHighlightColor: "transparent",
        background: "transparent",
        border: "none",
        cursor: "pointer",
        color: labelColor,
      }}
      aria-current={active ? "page" : undefined}
      aria-label={ariaLabel}
      onClick={onActivate}
    >
      {iconSlot}
      <span className={NAV_LABEL_CLASS} style={{ color: labelColor }}>
        {label}
      </span>
    </button>
  );
}

function IconFrame({ children, color }: { children: ReactNode; color: string }) {
  return (
    <svg
      aria-hidden
      width={ICON_PX}
      height={ICON_PX}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

function DiscoverIcon({ color }: { color: string }) {
  return (
    <svg aria-hidden width={ICON_PX} height={ICON_PX} viewBox="0 0 24 24" fill="none">
      <circle
        cx="12"
        cy="12"
        r="8.25"
        stroke={color}
        strokeWidth={STROKE}
        strokeLinecap="round"
      />
      <path d="M12 3.75v1.5M12 18.75v1.5M18.75 12h1.5M3.75 12h1.5" stroke={color} strokeWidth={STROKE} strokeLinecap="round" />
      <path
        d="M13.15 7.85 15.55 12.15 12.85 16.15 10.45 11.85Z"
        stroke={color}
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 11.85c0-.12.1-.22.2-.22.08 0 .14.05.17.1.03-.05.09-.1.17-.1.1 0 .2.1.2.22 0 .15-.2.32-.37.47-.17-.15-.37-.32-.37-.47z"
        fill={color}
      />
    </svg>
  );
}

/** Pictogramme Likes — fichier `splove-likes-orbit.svg` tel quel (`currentColor`). */
function LikesNavIcon({ color }: { color: string }) {
  const svg = likesOrbitSvg.replace(
    'width="64" height="64"',
    `width="${ICON_PX}" height="${ICON_PX}"`,
  );

  return (
    <span
      aria-hidden
      style={{
        color,
        display: "block",
        width: ICON_PX,
        height: ICON_PX,
        lineHeight: 0,
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

function MessagesIcon({ color }: { color: string }) {
  return (
    <svg aria-hidden width={ICON_PX} height={ICON_PX} viewBox="0 0 24 24" fill="none">
      <path
        d="M5.5 6.5h13a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H12l-3.5 2.5v-2.5H5.5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"
        stroke={color}
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9" cy="12" r="0.65" fill={color} />
      <circle cx="12" cy="12" r="0.65" fill={color} />
      <circle cx="15" cy="12" r="0.65" fill={color} />
    </svg>
  );
}

function ProfileIcon({ color }: { color: string }) {
  return (
    <IconFrame color={color}>
      <circle cx="12" cy="12" r="8.25" />
      <circle cx="12" cy="9.5" r="2.2" />
      <path d="M7.2 17.2c.8-2.1 2.7-3.4 4.8-3.4s4 1.3 4.8 3.4" />
    </IconFrame>
  );
}
