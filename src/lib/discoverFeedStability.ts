/**
 * Règles pures de stabilité du feed Move.
 * Une carte déjà affichée reste en tête tant qu’elle est encore dans la liste éligible.
 * Une réponse de chargement ne s’applique que si sa génération est toujours la plus récente.
 */

export function discoverAgeFingerprint(min: unknown, max: unknown): string {
  const norm = (raw: unknown): string => {
    if (raw == null) return "ø";
    if (typeof raw === "number" && Number.isFinite(raw)) return String(Math.round(raw));
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (!trimmed) return "ø";
      const parsed = Number.parseFloat(trimmed);
      if (Number.isFinite(parsed)) return String(Math.round(parsed));
      return trimmed;
    }
    return "ø";
  };
  return `${norm(min)}:${norm(max)}`;
}

export type DiscoverAgeReloadDecision = "ignore" | "defer" | "reload";

/**
 * L’arrivée du profil auth avec les mêmes bornes que le feed déjà calculé ne relance pas Move.
 * Un vrai changement de tranche relance. Si le premier chargement est encore en vol, la décision attend son commit.
 */
export function decideDiscoverAgeReload(input: {
  previousFingerprint: string | null;
  nextFingerprint: string;
  appliedFingerprint: string | null;
  loadInFlight: boolean;
}): DiscoverAgeReloadDecision {
  if (input.previousFingerprint === null || input.previousFingerprint === input.nextFingerprint) {
    return "ignore";
  }
  if (input.appliedFingerprint === input.nextFingerprint) return "ignore";
  if (input.loadInFlight && input.appliedFingerprint === null) return "defer";
  return "reload";
}

export function shouldApplyDiscoverLoadResult(
  loadGeneration: number,
  currentGeneration: number,
): boolean {
  return loadGeneration === currentGeneration;
}

/** Place `headId` en position 0 s’il est encore dans la liste. Sinon la liste reste telle quelle. */
export function pinEligibleDiscoverHead<T extends { id: string }>(
  profiles: readonly T[],
  headId: string | null | undefined,
): T[] {
  if (!headId) return profiles as T[];
  const idx = profiles.findIndex((profile) => profile.id === headId);
  if (idx <= 0) return profiles as T[];
  const next = profiles.slice();
  const [head] = next.splice(idx, 1);
  next.unshift(head);
  return next;
}

/** Réordonne uniquement la file derrière la carte affichée. */
export function sortDiscoverTailPreservingHead<T>(
  profiles: readonly T[],
  compare: (a: T, b: T) => number,
): T[] {
  if (profiles.length <= 1) return profiles as T[];
  const rest = profiles.slice(1);
  rest.sort(compare);
  return [profiles[0], ...rest];
}

/**
 * Premier affichage : rotation de lancement froid.
 * Rafraîchissement avec une carte visible : cette carte reste en tête si elle est encore éligible.
 */
export function stabilizeDiscoverCommitOrder<T extends { id: string }>(input: {
  profiles: readonly T[];
  preserveVisibleHead: boolean;
  visibleHeadId: string | null;
  rotate: (profiles: T[]) => T[];
}): T[] {
  const list = input.profiles as T[];
  if (!input.preserveVisibleHead) return input.rotate(list);
  return pinEligibleDiscoverHead(list, input.visibleHeadId);
}
