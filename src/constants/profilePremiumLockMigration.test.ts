import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration154 = readFileSync(
  resolve("supabase/migrations/154_suspend_public_commerce_destination_boost_priority.sql"),
  "utf8",
);
const migration155 = readFileSync(
  resolve("supabase/migrations/155_lock_profile_premium_columns_and_ghost_entitlement.sql"),
  "utf8",
);
const rollback155 = readFileSync(
  resolve(
    "supabase/rollbacks/155_lock_profile_premium_columns_and_ghost_entitlement_rollback.sql",
  ),
  "utf8",
);
const rollback154 = readFileSync(
  resolve("supabase/rollbacks/154_suspend_public_commerce_destination_boost_priority_rollback.sql"),
  "utf8",
);

describe("migration 155 — champs premium et Mode discret", () => {
  it("fige les champs SPLove+ et parrainage pour le client, pas pour le serveur", () => {
    expect(migration155).toMatch(/current_user NOT IN \('authenticated', 'anon'\)/);
    expect(migration155).not.toMatch(/auth\.role\(\) IN \('authenticated'/);
    expect(migration155).toMatch(/'beta_splove_plus_unlocked'/);
    expect(migration155).toMatch(/'referral_plus_until'/);
    expect(migration155).toMatch(/'referred_by_user_id'/);
    expect(migration155).toMatch(/'boost_credits'/);
    expect(migration155).toMatch(/'rewind_credits'/);
    expect(migration155).toMatch(/'undo_swipe_credits'/);
    expect(migration155).toMatch(/'second_chance_credits'/);
    expect(migration155).toMatch(/jsonb_populate_record/);
    expect(migration155).toMatch(/trg_profiles_protect_premium_columns/);
    expect(migration155).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(migration155).not.toMatch(/\bUPDATE\s+public\.subscriptions\b/);
  });

  it("n'active le Mode discret qu'avec un droit, et laisse la désactivation ouverte", () => {
    expect(migration155).toMatch(/IF NOT public\.viewer_may_activate_ghost_mode\(v_uid\)/);
    expect(migration155).toMatch(/discover_user_has_splove_plus\(p_uid\)/);
    expect(migration155).toMatch(/credit_type = 'ghost_mode'/);
    expect(migration155).toMatch(/FOR UPDATE/);
    expect(migration155).toMatch(/SET quantity = quantity - 1/);
    expect(migration155).toMatch(/quantity >= 1/);
    expect(migration155).toMatch(/ghost_already_active/);
    expect(migration155).toMatch(/feature_key IN \('ghost_mode', 'ghost'\)/);
    const ghostFn = migration155.slice(
      migration155.indexOf("CREATE OR REPLACE FUNCTION public.splove_set_ghost_mode"),
    );
    const deactivation = ghostFn.indexOf("COALESCE(p_active, false) IS NOT TRUE");
    const activationGuard = ghostFn.indexOf("viewer_may_activate_ghost_mode(v_uid)");
    const creditLock = ghostFn.indexOf("FOR UPDATE");
    const alreadyActive = ghostFn.indexOf("ghost_already_active");
    const creditDebit = ghostFn.indexOf("SET quantity = quantity - 1");
    const activationInsert = ghostFn.indexOf("INSERT INTO public.feature_activations");
    expect(creditLock).toBeGreaterThan(activationGuard);
    expect(alreadyActive).toBeGreaterThan(creditLock);
    expect(creditDebit).toBeGreaterThan(alreadyActive);
    expect(activationInsert).toBeGreaterThan(creditDebit);
    expect(deactivation).toBeGreaterThan(-1);
    expect(activationGuard).toBeGreaterThan(deactivation);
    expect(migration155).toMatch(
      /REVOKE ALL ON FUNCTION public\.viewer_may_activate_ghost_mode\(uuid\) FROM authenticated/,
    );
    expect(migration155).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.viewer_may_activate_ghost_mode\(uuid\) TO authenticated/,
    );
    expect(migration155).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.splove_set_ghost_mode\(boolean, int\) TO authenticated/,
    );
  });

  it("ne réécrit pas Move, Destination, Retour, Play ni la migration 154", () => {
    expect(migration155).not.toMatch(/CREATE OR REPLACE FUNCTION public\.user_has_feature/);
    expect(migration155).not.toMatch(/CREATE OR REPLACE FUNCTION public\.get_discover_feed_alive/);
    expect(migration155).not.toMatch(/CREATE OR REPLACE FUNCTION public\.discover_candidate_splove_ranking_flags/);
    expect(migration155).not.toMatch(/CREATE OR REPLACE FUNCTION public\.splove_set_travel_location/);
    expect(migration155).not.toMatch(/CREATE[\s\S]{0,40}FUNCTION public\.splove_beta_simulate/);
    expect(migration154).toMatch(/REVOKE ALL ON FUNCTION %s FROM authenticated/);
    expect(migration154).not.toMatch(/CREATE OR REPLACE FUNCTION public\.splove_set_ghost_mode/);
  });
});

describe("retour arrière 155", () => {
  it("retire le verrou et restaure le Mode discret précédent, sans rouvrir les simulations", () => {
    expect(rollback155).toMatch(/DROP TRIGGER IF EXISTS trg_profiles_protect_premium_columns/);
    expect(rollback155).toMatch(/DROP FUNCTION IF EXISTS public\.protect_profile_premium_columns/);
    expect(rollback155).toMatch(/DROP FUNCTION IF EXISTS public\.viewer_may_activate_ghost_mode/);
    expect(rollback155).toMatch(/CREATE OR REPLACE FUNCTION public\.splove_set_ghost_mode/);
    expect(rollback155).not.toMatch(/IF NOT public\.viewer_may_activate_ghost_mode/);
    expect(rollback155).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.splove_beta_simulate/);
    expect(rollback154).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.splove_beta_simulate_feature_activation/);
    expect(rollback154).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.splove_beta_simulate_splove_plus_pack\(\) TO authenticated/,
    );
  });
});
