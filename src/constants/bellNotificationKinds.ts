/** Each granted lifetime referral role has its own bell event. */
export const REFERRAL_REWARD_NOTIFICATION_KINDS = [
  "referral_sponsor_reward",
  "referral_referee_reward",
] as const;

export function isReferralRewardNotificationKind(kind: string): kind is typeof REFERRAL_REWARD_NOTIFICATION_KINDS[number] {
  return (REFERRAL_REWARD_NOTIFICATION_KINDS as readonly string[]).includes(kind);
}

/** Centre cloche : likes, Play, matchs, 1er message, activités, cadeaux de parrainage. */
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
  "meetup_reschedule_accepted",
  "meetup_reschedule_declined",
  ...REFERRAL_REWARD_NOTIFICATION_KINDS,
] as const;

/** Kinds cloche hors messages — évite le double comptage avec unreadMessagesCount. */
export const BELL_SOCIAL_NOTIFICATION_KINDS = BELL_NOTIFICATION_KINDS.filter(
  (kind) => kind !== "new_message",
);
