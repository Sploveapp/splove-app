/** Ouverture d’une notif Play : révéler l’intention ou payer, sans exposer le type. */

export const PLAY_SENT_NOTIFICATION_EMOJI = "👀";
export const PLAY_SENT_FROM_QUERY = "fromPlaySent";
export const PLAY_UNLOCK_QUERY = "unlockPlayIntent";

const INTENTION_LEAK_MARKERS = [
  "échauffement",
  "echauffement",
  "entraînement",
  "entrainement",
  "warmup",
  "training",
  "victoire",
  "victory",
  "play :",
  "play:",
  "🩵",
  "💚",
  "🧡",
  "💜",
] as const;

export function likesYouPlayRevealRoute(actorId: string): string {
  const id = actorId.trim();
  if (!id) return "/likes-you";
  return `/likes-you?liker=${encodeURIComponent(id)}`;
}

export function likesYouPlaySentPushRoute(actorId: string | null | undefined): string {
  const base = likesYouPlayRevealRoute(actorId?.trim() || "");
  const join = base.includes("?") ? "&" : "?";
  return `${base}${join}${PLAY_SENT_FROM_QUERY}=1`;
}

export function playUnlockPaywallRoute(
  actorId: string | null | undefined,
  actorName: string | null | undefined,
): string {
  const params = new URLSearchParams();
  params.set("highlight", "play");
  params.set(PLAY_UNLOCK_QUERY, "1");
  const id = actorId?.trim();
  if (id) params.set("liker", id);
  const name = actorName?.trim();
  if (name) params.set("fromName", name);
  return `/splove-plus?${params.toString()}`;
}

export function resolvePlaySentOpenPath(input: {
  canReadReceivedPlays: boolean;
  actorId?: string | null;
  actorName?: string | null;
}): string {
  if (input.canReadReceivedPlays) {
    return likesYouPlayRevealRoute(input.actorId?.trim() || "");
  }
  return playUnlockPaywallRoute(input.actorId, input.actorName);
}

export function parsePlayUnlockSearch(search: string): {
  unlockPlayIntent: boolean;
  highlightPlay: boolean;
  likerId: string | null;
  fromName: string | null;
} {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const fromName = params.get("fromName")?.trim() || null;
  return {
    unlockPlayIntent: params.get(PLAY_UNLOCK_QUERY) === "1",
    highlightPlay: params.get("highlight") === "play",
    likerId: params.get("liker")?.trim() || null,
    fromName,
  };
}

export function isPlaySentFromQuery(search: string): boolean {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return params.get(PLAY_SENT_FROM_QUERY) === "1";
}

/** Texte / emoji visibles : aucun type, couleur ou cœur Play. */
export function playSentVisibleCopyLeaksIntention(text: string): boolean {
  const hay = text.toLowerCase();
  return INTENTION_LEAK_MARKERS.some((marker) => hay.includes(marker));
}
