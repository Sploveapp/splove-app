import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve("supabase/migrations/154_suspend_public_commerce_destination_boost_priority.sql"),
  "utf8",
);
const rollback = readFileSync(
  resolve("supabase/rollbacks/154_suspend_public_commerce_destination_boost_priority_rollback.sql"),
  "utf8",
);

describe("migration 154 — contrat avant application", () => {
  it("reste un seul script, sans transaction interne", () => {
    expect(migration).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(migration).not.toMatch(/\bVACUUM\b/);
    expect(migration).not.toMatch(/CONCURRENTLY/);
  });

  it("lit le jeton auth.uid et auth.role, sans les remplacer par le propriétaire", () => {
    expect(migration).toMatch(/v_uid := auth\.uid\(\)/);
    expect(migration).toMatch(/RETURN public\.viewer_keeps_suspended_commerce\(v_uid, p_feature_key\)/);
    expect(migration).toMatch(/auth\.uid\(\) IS DISTINCT FROM p_uid/);
    expect(migration).toMatch(/COALESCE\(auth\.role\(\), ''\) IS DISTINCT FROM 'service_role'/);
    expect(migration).toMatch(/SET search_path = public/);
    expect(migration).toMatch(/SET search_path TO 'public'/);
  });

  it("enregistre le seuil au moment de l'insertion, sans date fixe", () => {
    expect(migration).not.toMatch(/2026-10-11/);
    expect(migration).not.toMatch(/timestamptz\s+'/);
    expect(migration).toMatch(/effective_at timestamptz NOT NULL/);
    expect(migration).toMatch(
      /INSERT INTO public\.commerce_suspensions \(feature_key, suspended, effective_at\)/,
    );
    expect(migration).toMatch(/clock_timestamp\(\)/);
    expect(migration).toMatch(/ON CONFLICT \(feature_key\) DO NOTHING/);
    expect(migration).toMatch(
      /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public\.commerce_suspensions\s+FROM PUBLIC, anon, authenticated/,
    );
    expect(migration).toMatch(/s\.plan = 'plus'/);
    expect(migration).toMatch(/s\.started_at IS NOT NULL/);
    expect(migration).not.toMatch(/OR s\.started_at IS NULL/);
    expect(migration).toMatch(/s\.started_at < v_effective/);
    const keeps = migration.slice(
      migration.indexOf("CREATE OR REPLACE FUNCTION public.viewer_keeps_suspended_commerce"),
    );
    const subscriptionFrom = keeps.indexOf("FROM public.subscriptions");
    expect(keeps.lastIndexOf("v_canon = 'destination'", subscriptionFrom)).toBeGreaterThan(0);
    expect(keeps.indexOf("v_canon = 'boost'", subscriptionFrom)).toBeGreaterThan(subscriptionFrom);
  });

  it("ne remplace que user_has_feature(text) et laisse Move, le Mode discret et les achats absents", () => {
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.user_has_feature\(p_feature_key text\)/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.user_has_feature\(uid uuid/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.user_has_feature\(p_uid uuid/);
    expect(migration).not.toMatch(/CREATE[\s\S]{0,40}FUNCTION public\.splove_activate_feature/);
    expect(migration).not.toMatch(/CREATE[\s\S]{0,40}FUNCTION public\.splove_complete_mock_purchase/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.discover_candidate_splove_ranking_flags/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.get_discover_feed_alive/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.splove_set_ghost_mode/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.discover_user_has_splove_plus/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.splove_beta_simulate/);
    expect(migration).toMatch(/'splove_beta_simulate_feature_activation'/);
    expect(migration).toMatch(/'splove_beta_simulate_splove_plus_pack'/);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION %s FROM anon/);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION %s FROM authenticated/);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION %s TO service_role/);
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.feature_activations/i);
    expect(migration).not.toMatch(/DROP FUNCTION public\.user_has_feature/i);
  });

  it("conserve bêta, parrainage, abonnement antérieur, crédits et fenêtre sur les deux colonnes", () => {
    expect(migration).toMatch(/beta_splove_plus_unlocked/);
    expect(migration).toMatch(/referral_plus_until/);
    expect(migration).toMatch(/v_ref > now\(\)/);
    expect(migration).toMatch(/COALESCE\(fa\.ends_at, fa\.expires_at\) > now\(\)/);
    expect(migration).toMatch(/COALESCE\(fa\.status, 'active'\) = 'active'/);
    expect(migration).not.toMatch(/ed780a92/);
    expect(migration).not.toMatch(/98197128/);
  });

  it("laisse Play, Coup franc, Retour et Mode discret sur le relais de production", () => {
    expect(migration).toMatch(/IF public\.commerce_feature_is_suspended\(p_feature_key\) THEN/);
    expect(migration).toMatch(/RETURN public\.user_has_feature\(v_uid, p_feature_key\)/);
    expect(migration).not.toMatch(/IF public\.discover_user_has_splove_plus\(v_uid\) THEN/);
    expect(migration).not.toMatch(/'play'/);
    expect(migration).not.toMatch(/'second_chance'/);
    expect(migration).not.toMatch(/'undo_swipe'/);
    expect(migration).not.toMatch(/'ghost_mode'/);
  });

  it("interdit la lecture des droits d'un autre compte", () => {
    expect(migration).toMatch(/auth\.uid\(\) IS DISTINCT FROM p_uid/);
    expect(migration).toMatch(/IS DISTINCT FROM 'service_role'/);
    expect(migration).toMatch(
      /REVOKE ALL ON FUNCTION public\.viewer_keeps_suspended_commerce\(uuid, text\) FROM PUBLIC/,
    );
    expect(migration).toMatch(
      /REVOKE ALL ON FUNCTION public\.viewer_keeps_suspended_commerce\(uuid, text\) FROM authenticated/,
    );
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.viewer_keeps_suspended_commerce\(uuid, text\) TO service_role/,
    );
    expect(migration).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.viewer_keeps_suspended_commerce\(uuid, text\) TO authenticated/,
    );
    expect(migration).toMatch(/ALTER FUNCTION public\.viewer_keeps_suspended_commerce\(uuid, text\) OWNER TO postgres/);
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.viewer_keeps_suspended_commerce\(uuid, text\) TO postgres/,
    );
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.commerce_feature_is_suspended\(text\) TO postgres/,
    );
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.user_has_feature\(text\) TO authenticated/);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.user_has_feature\(text\) FROM anon/);
  });

  it("ne réécrit aucun profil, abonnement, crédit, entitlement ni activation", () => {
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(migration).not.toMatch(/\bUPDATE\s+public\.profiles\b/);
    expect(migration).not.toMatch(/\bUPDATE\s+public\.subscriptions\b/);
    expect(migration).not.toMatch(/\bUPDATE\s+public\.user_entitlements\b/);
    expect(migration).not.toMatch(/\bUPDATE\s+public\.user_credits\b/);
    expect(migration).not.toMatch(/\bUPDATE\s+public\.feature_activations\b/);
    expect(migration).not.toMatch(/\bINSERT\s+INTO\s+public\.purchases\b/i);
  });
});

describe("retour arrière 154", () => {
  it("restaure seulement user_has_feature(text) et ne recrée aucune fonction absente", () => {
    expect(rollback).toMatch(/CREATE OR REPLACE FUNCTION public\.user_has_feature\(p_feature_key text\)/);
    expect(rollback).toMatch(/LANGUAGE sql/);
    expect(rollback).toMatch(/SELECT public\.user_has_feature\(auth\.uid\(\), p_feature_key\)/);
    expect(rollback).toMatch(/API client\. user_has_feature\(auth\.uid\(\), clé\)\. Même règle que la signature uuid\./);
    expect(rollback).not.toMatch(/REVOKE ALL ON FUNCTION public\.user_has_feature\(text\) FROM service_role/);
    expect(rollback).toMatch(/GRANT EXECUTE ON FUNCTION public\.user_has_feature\(text\) TO postgres/);
    expect(rollback).toMatch(/GRANT ALL ON FUNCTION public\.user_has_feature\(text\) TO authenticated/);
    expect(rollback).toMatch(/GRANT ALL ON FUNCTION public\.user_has_feature\(text\) TO service_role/);
    expect(rollback).not.toMatch(/discover_user_has_splove_plus/);
    expect(rollback).not.toMatch(/commerce_feature_is_suspended\(p_feature_key\)/);
    expect(rollback).not.toMatch(/CREATE[\s\S]{0,40}FUNCTION public\.splove_activate_feature/);
    expect(rollback).not.toMatch(/CREATE[\s\S]{0,40}FUNCTION public\.splove_complete_mock_purchase/);
    expect(rollback).not.toMatch(/CREATE OR REPLACE FUNCTION public\.discover_candidate_splove_ranking_flags/);
    expect(rollback).not.toMatch(/DROP FUNCTION public\.user_has_feature/i);
    expect(rollback).toMatch(/UPDATE public\.commerce_suspensions/);
    expect(rollback).toMatch(/SET suspended = false/);
    expect(rollback).toMatch(/DROP FUNCTION IF EXISTS public\.viewer_keeps_suspended_commerce/);
    expect(rollback).toMatch(/DROP FUNCTION IF EXISTS public\.commerce_suspension_effective_at/);
    expect(rollback).toMatch(/DROP FUNCTION IF EXISTS public\.commerce_feature_canon/);
    expect(rollback).toMatch(/DROP FUNCTION IF EXISTS public\.commerce_feature_is_suspended/);
    expect(rollback).toMatch(/DROP TABLE IF EXISTS public\.commerce_suspensions/);
    expect(rollback).not.toMatch(/\bDELETE\s+FROM\s+public\.(profiles|subscriptions|user_entitlements|user_credits)/i);
    expect(rollback).not.toMatch(/INSERT\s+INTO\s+public\.feature_activations/i);
    expect(rollback).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.splove_beta_simulate_feature_activation/);
    expect(rollback).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.splove_beta_simulate_splove_plus_pack\(\) TO authenticated/);
    expect(rollback).not.toMatch(
      /GRANT\s+(ALL|INSERT|UPDATE|DELETE|TRUNCATE)\s+ON\s+TABLE/i,
    );
    expect(rollback).not.toMatch(
      /GRANT\s+(INSERT|UPDATE|DELETE|TRUNCATE)\s+ON\s+/i,
    );
  });
});
