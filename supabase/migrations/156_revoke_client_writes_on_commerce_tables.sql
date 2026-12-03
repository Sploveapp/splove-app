-- Retire aux clients les écritures héritées des privilèges par défaut Supabase.
-- Ne modifie aucune ligne. Ne retire pas SELECT à authenticated.
-- Ne retire rien à service_role : les achats Apple passent par ce rôle.
-- Les fonctions SECURITY DEFINER (parrainage, crédits, Coup franc, Retour, Mode discret)
-- s'exécutent comme leur propriétaire et ne dépendent pas de ces GRANT clients.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE
  public.feature_activations,
  public.user_credits,
  public.user_entitlements,
  public.feature_purchases,
  public.purchases,
  public.subscriptions
FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.credit_ledger') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.credit_ledger
    FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- Futures tables : retirer les écritures client seulement pour un rôle
-- dont la session SQL est membre. L'éditeur Supabase (postgres) ne peut pas
-- modifier les privilèges par défaut de supabase_admin ; ce rôle est ignoré.
-- service_role n'est pas modifié. Une table écrite par l'application
-- continue de recevoir un GRANT explicite.
DO $$
DECLARE
  v_role oid;
  v_grantor text;
BEGIN
  FOR v_role, v_grantor IN
    SELECT d.defaclrole, pg_get_userbyid(d.defaclrole)
    FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid = d.defaclnamespace
    WHERE n.nspname = 'public'
      AND d.defaclobjtype = 'r'
  LOOP
    IF v_grantor IS NULL OR NOT pg_has_role(v_role, 'MEMBER') THEN
      RAISE NOTICE 'privilèges par défaut laissés inchangés pour le rôle %',
        COALESCE(v_grantor, v_role::text);
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLES FROM PUBLIC, anon, authenticated',
      v_grantor
    );
  END LOOP;
END $$;
