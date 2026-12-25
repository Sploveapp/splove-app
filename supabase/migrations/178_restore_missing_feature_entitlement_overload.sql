-- 154 deliberately relied on the production-only user_has_feature(uuid,text).
-- Fresh/reconciled local databases can lack it. Restore the documented 080
-- entitlement rule ONLY if missing. Never replace an existing implementation
-- or the 154 public wrapper/suspension checks. No balance or entitlement writes.
DO $install$
BEGIN
  IF to_regprocedure('public.user_has_feature(uuid,text)') IS NOT NULL THEN
    RAISE NOTICE 'Existing user_has_feature(uuid,text) preserved';
    RETURN;
  END IF;

  IF to_regprocedure('public.user_has_feature(text)') IS NULL
     OR to_regprocedure('public.discover_user_has_splove_plus(uuid)') IS NULL
     OR to_regprocedure('public.commerce_feature_is_suspended(text)') IS NULL
     OR to_regclass('public.features') IS NULL
     OR to_regclass('public.user_entitlements') IS NULL THEN
    RAISE EXCEPTION 'Missing prerequisite for restoring feature entitlement helper';
  END IF;

  EXECUTE $definition$
    CREATE FUNCTION public.user_has_feature(p_uid uuid, p_feature_key text)
    RETURNS boolean
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, auth
    AS $body$
    BEGIN
      IF p_uid IS NULL OR NULLIF(btrim(p_feature_key), '') IS NULL THEN
        RETURN false;
      END IF;

      -- 080: no entitlement can enable an unknown/inactive catalogue feature.
      IF NOT EXISTS (
        SELECT 1 FROM public.features f
        WHERE f.key = p_feature_key AND f.is_active IS TRUE
      ) THEN
        RETURN false;
      END IF;

      -- 154: do not bypass the commercial suspension on direct trusted calls.
      IF public.commerce_feature_is_suspended(p_feature_key) THEN
        RETURN COALESCE(public.viewer_keeps_suspended_commerce(p_uid, p_feature_key), false);
      END IF;

      IF public.discover_user_has_splove_plus(p_uid) IS TRUE THEN
        RETURN true;
      END IF;

      -- A consumable balance is NOT an unlimited entitlement.
      RETURN EXISTS (
        SELECT 1 FROM public.user_entitlements e
        WHERE e.user_id = p_uid
          AND e.feature_key = p_feature_key
          AND (e.expires_at IS NULL OR e.expires_at > now())
      );
    END;
    $body$
  $definition$;

  ALTER FUNCTION public.user_has_feature(uuid,text) OWNER TO postgres;
  REVOKE ALL ON FUNCTION public.user_has_feature(uuid,text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.user_has_feature(uuid,text) TO postgres, service_role;
  COMMENT ON FUNCTION public.user_has_feature(uuid,text) IS
    'Missing-schema compatibility for 154; trusted callers only. 080 active feature + Plus or valid entitlement; respects suspension. Does not grant credits.';

  RAISE NOTICE 'Restored missing private entitlement helper';
END;
$install$;
