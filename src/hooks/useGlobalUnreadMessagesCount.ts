import { useCallback, useEffect, useState } from "react";
import { CHAT_MESSAGES_TABLE, supabase } from "../lib/supabase";
import { INBOX_REFRESH_EVENT } from "../constants";
import { fetchTotalUnreadMessagesCount } from "../services/globalUnreadMessages.service";
import { syncNativeBottomNavBadges } from "../lib/nativeShellBridge";
import { deferSecondaryWork } from "../lib/deferSecondaryWork";
import { withBadgeRefreshTimeout } from "../lib/safeBadgeRefresh";

/** Compteur global messages non lus — badge bottom nav + sync native iOS. Non bloquant au boot. */
export function useGlobalUnreadMessagesCount(userId: string | undefined): number {
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!userId) {
      setCount(0);
      syncNativeBottomNavBadges({ unreadMessagesCount: 0 });
      return;
    }
    const total = await withBadgeRefreshTimeout(
      "global_unread_messages",
      () => fetchTotalUnreadMessagesCount(userId),
      0,
    );
    setCount(total);
    syncNativeBottomNavBadges({ unreadMessagesCount: total });
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setCount(0);
      syncNativeBottomNavBadges({ unreadMessagesCount: 0 });
      return;
    }

    const cancelDefer = deferSecondaryWork(() => {
      void refresh();
    }, 2_000);

    const onRefresh = () => {
      void refresh();
    };
    window.addEventListener(INBOX_REFRESH_EVENT, onRefresh);

    const onVis = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVis);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelChannelDefer = deferSecondaryWork(() => {
      channel = supabase
        .channel(`global-unread-messages:${userId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: CHAT_MESSAGES_TABLE },
          () => {
            void refresh();
          },
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: CHAT_MESSAGES_TABLE },
          () => {
            void refresh();
          },
        )
        .subscribe();
    }, 2_500);

    return () => {
      cancelDefer();
      cancelChannelDefer();
      window.removeEventListener(INBOX_REFRESH_EVENT, onRefresh);
      document.removeEventListener("visibilitychange", onVis);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [refresh, userId]);

  return count;
}
