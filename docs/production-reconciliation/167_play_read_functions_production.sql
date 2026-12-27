BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
CREATE OR REPLACE FUNCTION public.splove_i_can_read_received_plays()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN false
    ELSE public.splove_can_read_received_plays(auth.uid())
  END;
$$;

COMMENT ON FUNCTION public.splove_i_can_read_received_plays() IS
  'Même droit que splove_can_read_received_plays, limité à auth.uid().';

REVOKE ALL ON FUNCTION public.splove_i_can_read_received_plays() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_i_can_read_received_plays() FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_i_can_read_received_plays() TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_i_can_read_received_plays() TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Lecture groupée du type (un appel, pas un RPC par like)
--    L'expéditeur voit son envoi. Le destinataire ne le voit que s'il a le droit.
--    notification_kind ne nomme pas l'intention.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_visible_play_types(p_like_ids uuid[])
RETURNS TABLE (
  like_id uuid,
  play_type text,
  notification_kind text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.id,
    CASE
      WHEN l.liker_id = auth.uid() THEN NULLIF(btrim(l.play_type), '')
      WHEN l.liked_id = auth.uid() AND public.splove_can_read_received_plays(auth.uid())
        THEN NULLIF(btrim(l.play_type), '')
      ELSE NULL
    END,
    CASE
      WHEN lower(btrim(coalesce(l.play_type, ''))) IN ('warmup', 'training', 'match', 'victory')
        THEN 'play_sent'
      ELSE 'new_like'
    END
  FROM public.likes l
  WHERE auth.uid() IS NOT NULL
    AND cardinality(COALESCE(p_like_ids, ARRAY[]::uuid[])) > 0
    AND cardinality(COALESCE(p_like_ids, ARRAY[]::uuid[])) <= 200
    AND l.id = ANY(COALESCE(p_like_ids, ARRAY[]::uuid[]))
    AND (l.liker_id = auth.uid() OR l.liked_id = auth.uid());
$$;

COMMENT ON FUNCTION public.splove_visible_play_types(uuid[]) IS
  'Types visibles pour le compte connecté, au plus 200 likes dont il est partie. Destinataire non abonné : play_type NULL.';

REVOKE ALL ON FUNCTION public.splove_visible_play_types(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_visible_play_types(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_types(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_types(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.splove_visible_play_between(p_partner uuid)
RETURNS TABLE (
  play_type text,
  inbound boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT picked.play_type, picked.inbound
  FROM (
    SELECT
      CASE
        WHEN l.liker_id = auth.uid() THEN NULLIF(btrim(l.play_type), '')
        WHEN public.splove_can_read_received_plays(auth.uid()) THEN NULLIF(btrim(l.play_type), '')
        ELSE NULL
      END AS play_type,
      (l.liked_id = auth.uid()) AS inbound,
      l.created_at
    FROM public.likes l
    WHERE auth.uid() IS NOT NULL
      AND p_partner IS NOT NULL
      AND (
        (l.liker_id = auth.uid() AND l.liked_id = p_partner)
        OR (l.liker_id = p_partner AND l.liked_id = auth.uid())
      )
    ORDER BY (l.liked_id = auth.uid()) DESC, l.created_at DESC
    LIMIT 1
  ) picked
  WHERE picked.play_type IS NOT NULL
    AND lower(picked.play_type) <> 'classic';
$$;

COMMENT ON FUNCTION public.splove_visible_play_between(uuid) IS
  'Une paire, un appel. Inbound masqué sans droit. Outbound visible pour l''expéditeur.';

REVOKE ALL ON FUNCTION public.splove_visible_play_between(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_visible_play_between(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_between(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_between(uuid) TO service_role;

-- Reconstruit les notifications Play manquantes sans renvoyer le type au client.

COMMIT;
