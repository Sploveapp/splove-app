/**
 * Règle d’attache SPLove+ Apple : une ligne `subscriptions` ne peut être
 * écrite que si `profile_id` est exactement l’utilisateur courant.
 * `profile_id` NULL = compte supprimé (ON DELETE SET NULL) — jamais réattribuée.
 */

export function appleSubscriptionMayBindToUser(
  rowProfileId: string | null | undefined,
  userId: string,
): boolean {
  return typeof rowProfileId === "string" && rowProfileId.length > 0 && rowProfileId === userId;
}
