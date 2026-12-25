import type { SupabaseClient } from "@supabase/supabase-js";
import { isRecoverableUnknownColumnError } from "./profileSelect";

/**
 * Reprise étape 8 : la colonne texte actuelle est la source de vérité.
 * Ne pas utiliser le cache des colonnes optionnelles ni préférer l'ancien booléen.
 */
export async function readOnboardingAdaptedAnswers(
  client: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown>> {
  async function read(column: string) {
    const { data, error } = await client
      .from("profiles")
      .select(column)
      .eq("id", userId)
      .maybeSingle();
    return {
      fields: !error && data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : {},
      missingColumn: isRecoverableUnknownColumnError(error),
    };
  }

  const [openness, needs] = await Promise.all([
    read("open_to_adapted_activities"),
    read("needs_adapted_activities"),
  ]);
  if (!openness.missingColumn) {
    return { ...openness.fields, ...needs.fields };
  }
  // Compatibilité ancienne BDD dépourvue de la colonne actuelle, pas en cas
  // d'erreur réseau ou de permission (évite d'inférer une réponse obsolète).
  const legacy = await read("pref_open_to_adapted_activity");
  return { ...legacy.fields, ...needs.fields };
}
