import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeSportPracticeLevel } from "./sportPracticeLevel";

export type ProfileSportWriteRow = {
  profile_id: string;
  sport_id: string;
  level: string | null;
};

const SPORT_ID_PATTERN = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function buildEditProfileSportRows(
  profileId: string,
  sportIds: readonly string[],
  levelsById: Record<string, string>,
): ProfileSportWriteRow[] {
  return sportIds.map((sportId) => ({
    profile_id: profileId,
    sport_id: sportId,
    level: normalizeSportPracticeLevel(levelsById[sportId]),
  }));
}

export function profileSportIdsSafeForFilter(sportIds: readonly string[]): string[] {
  return sportIds.filter((id) => SPORT_ID_PATTERN.test(id));
}

/**
 * Remplace les sports sans fenêtre vide :
 * 1) upsert des sports conservés / ajoutés
 * 2) suppression uniquement des sports retirés
 * Un échec d'upsert laisse les sports précédents intacts.
 */
export async function replaceOwnProfileSports(
  client: Pick<SupabaseClient, "from">,
  profileId: string,
  rows: readonly ProfileSportWriteRow[],
): Promise<void> {
  const keepIds = profileSportIdsSafeForFilter(rows.map((row) => row.sport_id));
  if (rows.length > 0 && keepIds.length !== rows.length) {
    throw new Error("profile_sports_invalid_sport_id");
  }

  if (rows.length > 0) {
    const { error: upsertError } = await client
      .from("profile_sports")
      .upsert([...rows], { onConflict: "profile_id,sport_id" });
    if (upsertError) {
      throw upsertError;
    }
  }

  const deletion = client.from("profile_sports").delete().eq("profile_id", profileId);
  const { error: deleteError } =
    keepIds.length > 0
      ? await deletion.not("sport_id", "in", `(${keepIds.join(",")})`)
      : await deletion;
  if (deleteError) {
    throw deleteError;
  }
}
