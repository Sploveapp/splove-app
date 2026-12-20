import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  "supabase/migrations/169_secure_play_entitlement_on_write.sql",
  "utf8",
);

describe("migration 169 — envoi Play premium", () => {
  it("expose splove_can_send_premium_play sans EXECUTE client (pas de sonde sur autres uid)", () => {
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.splove_can_send_premium_play(p_uid uuid)");
    expect(migration).toContain("splove_can_read_received_plays(p_uid)");
    expect(migration).toContain("f.key = 'play'");
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.splove_can_send_premium_play(uuid) FROM authenticated",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.splove_can_send_premium_play(uuid) TO service_role",
    );
    expect(migration).not.toContain(
      "GRANT EXECUTE ON FUNCTION public.splove_can_send_premium_play(uuid) TO authenticated",
    );
  });

  it("bloque INSERT/UPDATE premium, identités immuables, refus sans JWT user", () => {
    expect(migration).toContain("splove_like_play_type_is_premium");
    expect(migration).toContain("splove_enforce_premium_play_entitlement_on_like");
    expect(migration).toContain("CREATE TRIGGER trg_splove_enforce_premium_play_entitlement");
    expect(migration).toContain("BEFORE INSERT OR UPDATE");
    expect(migration).not.toContain("BEFORE INSERT OR UPDATE OF play_type");
    expect(migration).toContain("auth.jwt() ->> 'role', '') = 'service_role'");
    expect(migration).toContain("PLAY_LIKE_IDENTITY_IMMUTABLE");
    expect(migration).toContain("OLD.liker_id IS DISTINCT FROM NEW.liker_id");
    expect(migration).toContain("OLD.liked_id IS DISTINCT FROM NEW.liked_id");
    expect(migration).toContain("IF auth.uid() IS NULL THEN");
    expect(migration).toContain("v_liker IS NULL OR v_liker IS DISTINCT FROM auth.uid()");
    expect(migration).toContain("PLAY_ENTITLEMENT_REQUIRED");
    expect(migration).toContain("PLAY_TYPE_INVALID");
  });

  it("renforce likes_play_type_check et les privilèges EXECUTE", () => {
    expect(migration).toContain("DROP CONSTRAINT IF EXISTS likes_play_type_check");
    expect(migration).toContain("lower(btrim(play_type)) IN ('classic', 'warmup', 'training', 'match', 'victory')");
    expect(migration).toContain("SET search_path = public");
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.splove_like_play_type_is_premium(text) FROM PUBLIC",
    );
    expect(migration).not.toContain(
      "GRANT EXECUTE ON FUNCTION public.splove_like_play_type_is_premium(text) TO authenticated",
    );
  });

  it("vérifie le droit dans create_like avant toute écriture premium", () => {
    const guardAt = migration.indexOf(
      "IF v_play IS DISTINCT FROM 'classic' AND NOT public.splove_can_send_premium_play(me) THEN",
    );
    const profileAt = migration.indexOf("PROFILE_NOT_ALLOWED");
    expect(guardAt).toBeGreaterThan(0);
    expect(profileAt).toBeGreaterThan(guardAt);
    expect(migration).toContain("INSERT INTO public.likes (liker_id, liked_id)");
    expect(migration).toContain("'classic'");
    expect(migration).toContain("warmup");
    expect(migration).toContain("splove_upsert_notification");
  });

  it("ne touche pas au masquage 167", () => {
    expect(migration).not.toContain("167_redact");
    expect(migration).not.toContain("splove_visible_play_types");
    expect(migration).not.toContain("REVOKE SELECT ON TABLE public.likes");
    expect(migration).not.toContain("168_secure_profile_photo");
  });
});

describe("scénarios sécurité 169 (contrats SQL — exécution manuelle en base)", () => {
  /**
   * Matrice à valider après `supabase db push` / migration appliquée :
   *
   * | Acteur              | Action                                      | Attendu                        |
   * |---------------------|---------------------------------------------|--------------------------------|
   * | Gratuit             | RPC create_like classic                     | OK                             |
   * | Gratuit             | RPC create_like warmup                      | PLAY_ENTITLEMENT_REQUIRED      |
   * | Gratuit             | INSERT likes play_type=training             | PLAY_ENTITLEMENT_REQUIRED      |
   * | Gratuit             | UPDATE liker_id sur like premium            | PLAY_LIKE_IDENTITY_IMMUTABLE   |
   * | Gratuit             | INSERT play_type=CaseMix                      | normalisé ou CHECK/trigger     |
   * | Play actif          | RPC + INSERT premium                        | OK                             |
   * | SPLove+ actif       | RPC + INSERT premium                        | OK                             |
   * | Play expiré         | RPC premium (sans SPLove+)                  | PLAY_ENTITLEMENT_REQUIRED      |
   * | SPLove+ expiré      | RPC premium (sans entitlement play)         | PLAY_ENTITLEMENT_REQUIRED      |
   * | Gratuit destinataire| SELECT play_type / splove_visible_play_types| NULL type (167 inchangé)       |
   * | Historique          | likes premium existants                     | non modifiés                   |
   */
  it("documente la matrice de tests d'intégration attendue", () => {
    expect(migration).toContain("service_role exempt");
  });
});