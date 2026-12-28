import { useAppleUndoPurchaseStatus } from "../lib/appleUndoPurchaseStatus";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { APP_BG } from "../constants/theme";
import { useLegalNotice } from "../contexts/LegalNoticeContext";
import { GlobalHeader } from "./GlobalHeader";
import { WelcomeDialog } from "./account/WelcomeDialog";
import { SPLoveBottomNav } from "./navigation/SPLoveBottomNav";
import { DiscoverUndoNavProvider } from "../contexts/DiscoverUndoNavContext";
import { useAuth } from "../contexts/AuthContext";
import { fetchIncomingNonBlockedLikesCount } from "../services/likes.service";
import {
  ACTIVITY_PROPOSALS_REFRESH_EVENT,
  INBOX_REFRESH_EVENT,
  IN_APP_NOTIFICATIONS_REFRESH_EVENT,
} from "../constants";
import { fetchActivityProposalsPendingActionCount } from "../lib/activityProposalPendingAction";
import { CHAT_MESSAGES_TABLE, supabase } from "../lib/supabase";
import { deferSecondaryWork } from "../lib/deferSecondaryWork";
import { withBadgeRefreshTimeout } from "../lib/safeBadgeRefresh";
import { runPostLoginOptionalBatch } from "../lib/postLoginPerf";
import {
  ensureNewMessageBellNotification,
  pulseInAppNotifications,
  refreshInAppNotificationBadge,
} from "../services/inAppNotifications.service";
import { useGlobalUnreadMessagesCount } from "../hooks/useGlobalUnreadMessagesCount";
import {
  countUnreadBellSocialNotifications,
  mergeHeaderNotificationBadgeCount,
} from "../lib/headerNotificationBadge";
import { syncNativeIconBadge } from "../lib/pushBadgeSync";
import {
  SPLOVE_BOTTOM_NAV_HEIGHT_VAR,
  SPLOVE_BOTTOM_NAV_PILL_HEIGHT_VAR,
  SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK,
} from "../constants/appBottomNavLayout";
import { isChatConversationRoute } from "../lib/chatConversationRoute";
import { matchActiveMove } from "../lib/bottomNavActiveTab";
import {
  usesNativeBottomNavigation,
} from "../lib/nativeBottomNav";
import { logMoveLayoutDiagnostics } from "../lib/moveLayoutDiagnostics";

const USER_PROFILE_PATH = "/profile";

export function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { needsNotice } = useLegalNotice();
  const { isProfileComplete, isProfileLoading, user } = useAuth();
  const undoPurchase = useAppleUndoPurchaseStatus(user?.id);
  const unreadMessagesCount = useGlobalUnreadMessagesCount(user?.id);
  const [likesCount, setLikesCount] = useState(0);
  const [inAppUnread, setInAppUnread] = useState(0);
  const [activityPendingCount, setActivityPendingCount] = useState(0);
  const isChatConversation = isChatConversationRoute(location.pathname);
  /** Agenda autonome : pas de bandeau global ; fond clair sur tout le shell (évite l’encadrement sombre type Discover). */
  const isMesRencontres = /^\/mes-rencontres\/?$/.test(location.pathname);
  const isOnboarding = location.pathname === "/onboarding";

  const pulseAppNotifications = useCallback(async () => {
    const uid = user?.id;
    await withBadgeRefreshTimeout("pulse_in_app", () => pulseInAppNotifications(uid), 0);
    const n = await withBadgeRefreshTimeout(
      "bell_social",
      () => countUnreadBellSocialNotifications(),
      0,
    );
    setInAppUnread(n);
    if (uid) void syncNativeIconBadge(uid);
  }, [user?.id]);

  const refreshAppNotificationBadge = useCallback(async () => {
    const uid = user?.id;
    const n = await withBadgeRefreshTimeout(
      "bell_social_refresh",
      () => refreshInAppNotificationBadge(uid),
      0,
    );
    setInAppUnread(n);
  }, [user?.id]);

  useEffect(() => {
    console.log("BOOT_APP_LAYOUT_MOUNTED", { path: location.pathname });
  }, [location.pathname]);

  useEffect(() => {
    if (!user?.id) {
      setInAppUnread(0);
      return;
    }
    return deferSecondaryWork(() => {
      void refreshAppNotificationBadge();
    }, 2_000);
  }, [user?.id, refreshAppNotificationBadge]);

  const loadLikesBadgeCount = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.id) {
      setLikesCount(0);
      return;
    }
    const n = await fetchIncomingNonBlockedLikesCount(user.id);
    setLikesCount(n);
  }, []);

  const loadActivityPendingCount = useCallback(async () => {
    const uid = user?.id;
    if (!uid) {
      setActivityPendingCount(0);
      return;
    }
    const n = await fetchActivityProposalsPendingActionCount(uid);
    setActivityPendingCount(n);
  }, [user?.id]);

  useEffect(() => {
    return deferSecondaryWork(() => {
      void loadLikesBadgeCount();
      void loadActivityPendingCount();
    }, 3_500);
  }, [location.pathname, loadLikesBadgeCount, loadActivityPendingCount]);

  useEffect(() => {
    const onRefresh = () => {
      void loadLikesBadgeCount();
    };
    window.addEventListener(INBOX_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(INBOX_REFRESH_EVENT, onRefresh);
  }, [loadLikesBadgeCount]);

  useEffect(() => {
    const onRefresh = () => {
      void loadActivityPendingCount();
    };
    window.addEventListener(ACTIVITY_PROPOSALS_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(ACTIVITY_PROPOSALS_REFRESH_EVENT, onRefresh);
  }, [loadActivityPendingCount]);

  useEffect(() => {
    return deferSecondaryWork(() => {
      void runPostLoginOptionalBatch("app-layout-notifications", async () => {
        await pulseAppNotifications();
      });
    }, 3_500);
  }, [location.pathname, pulseAppNotifications]);

  useEffect(() => {
    let intervalId: number | undefined;
    const cancelDefer = deferSecondaryWork(() => {
      intervalId = window.setInterval(() => {
        void pulseAppNotifications();
      }, 120_000);
    }, 1500);
    return () => {
      cancelDefer();
      if (intervalId != null) window.clearInterval(intervalId);
    };
  }, [pulseAppNotifications]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void pulseAppNotifications();
      }
    };
    const cancelDefer = deferSecondaryWork(() => {
      document.addEventListener("visibilitychange", onVis);
    }, 1500);
    return () => {
      cancelDefer();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pulseAppNotifications]);

  useEffect(() => {
    const onRefresh = () => {
      void refreshAppNotificationBadge();
    };
    const cancelDefer = deferSecondaryWork(() => {
      window.addEventListener(IN_APP_NOTIFICATIONS_REFRESH_EVENT, onRefresh);
    }, 1500);
    return () => {
      cancelDefer();
      window.removeEventListener(IN_APP_NOTIFICATIONS_REFRESH_EVENT, onRefresh);
    };
  }, [refreshAppNotificationBadge]);

  useEffect(() => {
    const onInboxRefresh = () => {
      void refreshAppNotificationBadge();
    };
    window.addEventListener(INBOX_REFRESH_EVENT, onInboxRefresh);
    return () => window.removeEventListener(INBOX_REFRESH_EVENT, onInboxRefresh);
  }, [refreshAppNotificationBadge]);

  const inboxRealtimeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const notifRealtimeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const bottomNavMeasureRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isChatConversation && !isOnboarding) return;
    document.documentElement.style.setProperty(SPLOVE_BOTTOM_NAV_HEIGHT_VAR, "0px");
    document.documentElement.style.setProperty(SPLOVE_BOTTOM_NAV_PILL_HEIGHT_VAR, "0px");
  }, [isChatConversation, isOnboarding]);

  useEffect(() => {
    const el = bottomNavMeasureRef.current;
    if (!el || isChatConversation) return;

    const syncNavHeight = () => {
      const pillEl = el.querySelector<HTMLElement>("[data-splove-bottom-nav-pill]");
      const layoutTop = el.getBoundingClientRect().top;
      const layoutHeight = Math.max(0, Math.round(window.innerHeight - layoutTop));
      const pillHeight = Math.max(0, pillEl?.offsetHeight ?? 0);
      document.documentElement.style.setProperty(
        SPLOVE_BOTTOM_NAV_HEIGHT_VAR,
        `${layoutHeight}px`,
      );
      document.documentElement.style.setProperty(
        SPLOVE_BOTTOM_NAV_PILL_HEIGHT_VAR,
        `${pillHeight}px`,
      );
    };

    syncNavHeight();
    const ro = new ResizeObserver(syncNavHeight);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty(SPLOVE_BOTTOM_NAV_HEIGHT_VAR);
      document.documentElement.style.removeProperty(SPLOVE_BOTTOM_NAV_PILL_HEIGHT_VAR);
    };
  }, [isChatConversation, location.pathname]);

  useEffect(() => {
    let cancelled = false;
    const cancelDefer = deferSecondaryWork(() => {
      void (async () => {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user?.id || cancelled) return;
        const uid = user.id;
        const ch = supabase
          .channel(`inbox-messages:${uid}`)
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: CHAT_MESSAGES_TABLE },
            (payload) => {
              const row = payload.new as Record<string, unknown> | null | undefined;
              const senderId = typeof row?.sender_id === "string" ? row.sender_id : "";
              if (senderId && senderId !== uid) {
                const messageId = typeof row?.id === "string" ? row.id : "";
                const conversationId =
                  typeof row?.conversation_id === "string" ? row.conversation_id : "";
                const bodyPreview = typeof row?.body === "string" ? row.body : "";
                const createdAt = typeof row?.created_at === "string" ? row.created_at : null;
                if (messageId && conversationId) {
                  void ensureNewMessageBellNotification({
                    recipientUserId: uid,
                    messageId,
                    conversationId,
                    senderId,
                    createdAt,
                    bodyPreview,
                  });
                }
                window.dispatchEvent(new CustomEvent(INBOX_REFRESH_EVENT));
                void refreshAppNotificationBadge();
              }
            },
          )
          .on(
            "postgres_changes",
            { event: "UPDATE", schema: "public", table: CHAT_MESSAGES_TABLE },
            () => {
              window.dispatchEvent(new CustomEvent(INBOX_REFRESH_EVENT));
            },
          )
          .subscribe();
        if (cancelled) {
          void supabase.removeChannel(ch);
          return;
        }
        inboxRealtimeChannelRef.current = ch;
      })();
    }, 2000);

    return () => {
      cancelled = true;
      cancelDefer();
      const ch = inboxRealtimeChannelRef.current;
      inboxRealtimeChannelRef.current = null;
      if (ch) void supabase.removeChannel(ch);
    };
  }, [refreshAppNotificationBadge]);

  useEffect(() => {
    let cancelled = false;
    const cancelDefer = deferSecondaryWork(() => {
      void (async () => {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user?.id || cancelled) return;

        const ch = supabase
          .channel(`in-app-notifications:${user.id}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "in_app_notifications",
              filter: `user_id=eq.${user.id}`,
            },
            (payload) => {
              const row = payload.new as Record<string, unknown> | null | undefined;
              if (row?.kind === "new_message") {
                const pl = row.payload as Record<string, unknown> | null | undefined;
                console.log("[MESSAGE_NOTIFICATION_REALTIME_RECEIVED]", {
                  notificationId: row.id ?? null,
                  conversationId: pl?.conversation_id ?? null,
                  messageId: pl?.message_id ?? null,
                });
              }
              void pulseAppNotifications();
            },
          )
          .subscribe();

        if (cancelled) {
          void supabase.removeChannel(ch);
          return;
        }
        notifRealtimeChannelRef.current = ch;
      })();
    }, 2000);

    return () => {
      cancelled = true;
      cancelDefer();
      const ch = notifRealtimeChannelRef.current;
      notifRealtimeChannelRef.current = null;
      if (ch) void supabase.removeChannel(ch);
    };
  }, [pulseAppNotifications]);

  const shellBg = isMesRencontres ? "#F4F6F8" : APP_BG;
  const nativeBottomNav = usesNativeBottomNavigation();
  const legalNoticeHold = needsNotice;
  /** Move/Discover — colonne structurée (main + barre), sans overlay fixed sur le contenu. */
  const isMoveLayout =
    matchActiveMove(location.pathname) && !isChatConversation && !legalNoticeHold;
  /** iOS : WebView redimensionnée par Swift VStack — jamais de barre React ni slot duplicate. */
  const showWebBottomNav =
    !nativeBottomNav && !legalNoticeHold && !isChatConversation && !isOnboarding;
  const shellClassName = [
    "splove-app-shell",
    isMoveLayout ? "splove-app-shell--move-layout" : "",
    isMoveLayout && nativeBottomNav ? "splove-app-shell--native-move" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const headerNotificationCount = mergeHeaderNotificationBadgeCount(
    inAppUnread,
    unreadMessagesCount,
  );

  const handleProfileTabClick = useCallback(() => {
    const currentPath = location.pathname;
    const targetPath = USER_PROFILE_PATH;
    console.log("[REAL_PROFILE_CLICK]", {
      currentPath,
      targetPath,
      activityPendingCount,
      activityProposalsNeedAction: activityPendingCount > 0,
      handler: "AppLayout.handleProfileTabClick",
    });
    const leavingMeetups =
      currentPath === "/mes-rencontres" || currentPath.startsWith("/mes-rencontres/");
    navigate(targetPath, { replace: leavingMeetups });
  }, [activityPendingCount, location.pathname, navigate]);

  useEffect(() => {
    if (!isMoveLayout || !nativeBottomNav) return;
    const run = () => logMoveLayoutDiagnostics("AppLayout.move");
    run();
    window.addEventListener("splove-native-bottom-nav-metrics", run);
    window.addEventListener("resize", run);
    const t = window.setTimeout(run, 800);
    return () => {
      window.removeEventListener("splove-native-bottom-nav-metrics", run);
      window.removeEventListener("resize", run);
      window.clearTimeout(t);
    };
  }, [isMoveLayout, nativeBottomNav, location.pathname]);

  return (
    <DiscoverUndoNavProvider>
      <div
        className={shellClassName}
        style={
          {
            background: shellBg,
            [SPLOVE_BOTTOM_NAV_HEIGHT_VAR]: nativeBottomNav || isOnboarding
              ? "0px"
              : SPLOVE_BOTTOM_NAV_HEIGHT_FALLBACK,
          } as CSSProperties
        }
      >
        {undoPurchase?.phase === "confirmed" && !legalNoticeHold ? (
          <div
            role="status"
            className="shrink-0 border-b border-white/15 bg-[#211622] px-4 py-2 text-center text-sm text-white"
          >
            {undoPurchase.isFr
              ? "Achat confirmé. Ton crédit Retour est en cours d’ajout."
              : "Purchase confirmed. Your Rewind credit is being added."}
          </div>
        ) : null}

        {!isChatConversation && !isMesRencontres && !legalNoticeHold ? (
          <GlobalHeader
            inAppUnreadCount={headerNotificationCount}
            showAppNavigation={!isOnboarding}
            debugSource="AppLayout-GlobalHeader"
          />
        ) : null}

        <div
          className={
            nativeBottomNav
              ? `splove-app-shell__main splove-app-shell__main--native-nav${isChatConversation ? " splove-app-shell__main--chat" : ""}${isOnboarding ? " splove-app-shell__main--onboarding" : ""}${isMoveLayout ? " splove-app-shell__main--move-layout" : ""}`
              : `splove-app-shell__main${isChatConversation ? " splove-app-shell__main--chat" : ""}${isOnboarding ? " splove-app-shell__main--onboarding" : ""}${isMoveLayout ? " splove-app-shell__main--move-layout" : ""}`
          }
        >
          {legalNoticeHold ? <div className="min-h-[50vh] bg-app-bg" aria-hidden="true" /> : <Outlet />}
        </div>

        {showWebBottomNav ? (
          <div ref={bottomNavMeasureRef} className="splove-app-shell__bottom-nav">
            <SPLoveBottomNav
              unreadMessagesCount={unreadMessagesCount}
              likesCount={likesCount}
              profileNeedsAction={!isProfileLoading && !isProfileComplete}
              activityProposalsNeedAction={activityPendingCount > 0}
              onProfileTabClick={handleProfileTabClick}
            />
          </div>
        ) : null}
        {!legalNoticeHold &&
          isProfileComplete &&
          user?.id &&
          location.pathname === "/move" &&
          location.state?.sploveWelcomeForUserId === user.id ? (
            <WelcomeDialog
              onDismiss={() =>
                navigate(location.pathname + location.search + location.hash, {
                  replace: true,
                  state: null,
                })
              }
            />
          ) : null}
      </div>
    </DiscoverUndoNavProvider>
  );
}
