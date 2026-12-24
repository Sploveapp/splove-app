import { fetchTotalUnreadMessagesCount } from "../services/globalUnreadMessages.service";
import {
  countUnreadBellSocialNotifications,
  mergeHeaderNotificationBadgeCount,
} from "./headerNotificationBadge";

/** @deprecated Préférer fetchTotalUnreadMessagesCount. */
export async function countUnreadMessageConversations(userId: string): Promise<number> {
  if (!userId) return 0;
  const total = await fetchTotalUnreadMessagesCount(userId);
  return total > 0 ? 1 : 0;
}

/** Badge icône app = cloche social + messages non lus (sans double `new_message`). */
export async function computeIconBadgeCount(userId: string): Promise<number> {
  if (!userId) return 0;
  const [bellSocial, inbox] = await Promise.all([
    countUnreadBellSocialNotifications(),
    fetchTotalUnreadMessagesCount(userId),
  ]);
  return mergeHeaderNotificationBadgeCount(bellSocial, inbox);
}
