/** Centre cloche : likes, Play, matchs, 1er message, activités. */
export const BELL_NOTIFICATION_KINDS = [
  "new_like",
  "play_sent",
  "new_match",
  "new_message",
  "coup_franc_received",
  "activity_proposed",
  "activity_accepted",
  "activity_counter",
  "meetup_confirmed",
] as const;

/** Kinds cloche hors messages — évite le double comptage avec unreadMessagesCount. */
export const BELL_SOCIAL_NOTIFICATION_KINDS = BELL_NOTIFICATION_KINDS.filter(
  (kind) => kind !== "new_message",
);
