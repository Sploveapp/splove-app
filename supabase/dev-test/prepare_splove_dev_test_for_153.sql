-- Environnement minimal pour tester la migration 153 sur splove-dev test.
-- Projet cible : mdutrpmgxxbisjhaygzh. Ne pas exécuter sur la production.
-- Ne pas utiliser supabase db push ni --linked.
--
-- Ce fichier n'est pas une migration. Ne pas le déplacer dans supabase/migrations.
-- Il n'applique pas la migration 153 et n'écrit rien dans schema_migrations.
-- Il n'insère aucune ligne et ne copie aucune donnée de production.
--
-- Seule modification d'une table existante : deux colonnes générées sur
-- public.matches, user_a et user_b, égales à profile_1_id et profile_2_id.
-- Les colonnes, clés et contraintes déjà présentes ne sont ni supprimées ni modifiées.
-- Si un contrôle préalable échoue, la transaction est annulée.

BEGIN;

DO $preflight$
DECLARE
  v_profiles_fk oid;
  v_match_fk_1 oid;
  v_match_fk_2 oid;
  v_conv_fk oid;
  v_conv_unique boolean;
BEGIN
  IF to_regclass('public.profiles') IS NULL
     OR to_regclass('public.matches') IS NULL
     OR to_regclass('public.conversations') IS NULL
  THEN
    RAISE EXCEPTION 'preflight_missing_parent_table';
  END IF;

  IF to_regclass('public.activity_proposals') IS NOT NULL THEN
    RAISE EXCEPTION 'preflight_activity_proposals_already_exists';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'set_activity_proposal_defaults',
        'set_updated_at_activity_proposals',
        'respond_to_activity_proposal',
        'activity_proposal_time_slot_is_vague',
        'activity_proposal_slot_is_precise',
        'activity_proposals_guard_response',
        'cancel_activity_proposal'
      )
  ) THEN
    RAISE EXCEPTION 'preflight_function_already_exists';
  END IF;

  IF (
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'id'
  ) IS DISTINCT FROM 'uuid'
  OR (
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'matches' AND column_name = 'id'
  ) IS DISTINCT FROM 'uuid'
  OR (
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'matches' AND column_name = 'profile_1_id'
  ) IS DISTINCT FROM 'uuid'
  OR (
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'matches' AND column_name = 'profile_2_id'
  ) IS DISTINCT FROM 'uuid'
  OR (
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'id'
  ) IS DISTINCT FROM 'uuid'
  OR (
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'match_id'
  ) IS DISTINCT FROM 'uuid'
  THEN
    RAISE EXCEPTION 'preflight_column_type_mismatch';
  END IF;

  SELECT c.confrelid
  INTO v_profiles_fk
  FROM pg_constraint AS c
  JOIN pg_class AS rel ON rel.oid = c.conrelid
  JOIN pg_namespace AS n ON n.oid = rel.relnamespace
  WHERE n.nspname = 'public'
    AND rel.relname = 'profiles'
    AND c.conname = 'profiles_id_fkey'
    AND c.contype = 'f';

  IF v_profiles_fk IS DISTINCT FROM 'auth.users'::regclass THEN
    RAISE EXCEPTION 'preflight_profiles_id_fkey_unexpected';
  END IF;

  SELECT c.confrelid
  INTO v_match_fk_1
  FROM pg_constraint AS c
  JOIN pg_class AS rel ON rel.oid = c.conrelid
  JOIN pg_namespace AS n ON n.oid = rel.relnamespace
  JOIN pg_attribute AS a ON a.attrelid = rel.oid AND a.attnum = ANY (c.conkey)
  WHERE n.nspname = 'public'
    AND rel.relname = 'matches'
    AND c.contype = 'f'
    AND a.attname = 'profile_1_id';

  SELECT c.confrelid
  INTO v_match_fk_2
  FROM pg_constraint AS c
  JOIN pg_class AS rel ON rel.oid = c.conrelid
  JOIN pg_namespace AS n ON n.oid = rel.relnamespace
  JOIN pg_attribute AS a ON a.attrelid = rel.oid AND a.attnum = ANY (c.conkey)
  WHERE n.nspname = 'public'
    AND rel.relname = 'matches'
    AND c.contype = 'f'
    AND a.attname = 'profile_2_id';

  IF v_match_fk_1 IS DISTINCT FROM 'public.profiles'::regclass
     OR v_match_fk_2 IS DISTINCT FROM 'public.profiles'::regclass
  THEN
    RAISE EXCEPTION 'preflight_matches_fk_unexpected';
  END IF;

  SELECT c.confrelid
  INTO v_conv_fk
  FROM pg_constraint AS c
  JOIN pg_class AS rel ON rel.oid = c.conrelid
  JOIN pg_namespace AS n ON n.oid = rel.relnamespace
  JOIN pg_attribute AS a ON a.attrelid = rel.oid AND a.attnum = ANY (c.conkey)
  WHERE n.nspname = 'public'
    AND rel.relname = 'conversations'
    AND c.contype = 'f'
    AND a.attname = 'match_id';

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint AS c
    JOIN pg_class AS rel ON rel.oid = c.conrelid
    JOIN pg_namespace AS n ON n.oid = rel.relnamespace
    JOIN pg_attribute AS a ON a.attrelid = rel.oid AND a.attnum = ANY (c.conkey)
    WHERE n.nspname = 'public'
      AND rel.relname = 'conversations'
      AND c.contype = 'u'
      AND a.attname = 'match_id'
      AND cardinality(c.conkey) = 1
  )
  INTO v_conv_unique;

  IF v_conv_fk IS DISTINCT FROM 'public.matches'::regclass OR NOT v_conv_unique THEN
    RAISE EXCEPTION 'preflight_conversations_match_id_unexpected';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_attribute AS a
    JOIN pg_class AS rel ON rel.oid = a.attrelid
    JOIN pg_namespace AS n ON n.oid = rel.relnamespace
    WHERE n.nspname = 'public'
      AND rel.relname = 'matches'
      AND a.attname IN ('user_a', 'user_b')
      AND a.attnum > 0
      AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'preflight_matches_user_columns_already_exist';
  END IF;
END
$preflight$;

ALTER TABLE public.matches
  ADD COLUMN user_a uuid GENERATED ALWAYS AS (profile_1_id) STORED,
  ADD COLUMN user_b uuid GENERATED ALWAYS AS (profile_2_id) STORED;

COMMENT ON COLUMN public.matches.user_a IS
  'Colonne de test, générée depuis profile_1_id, pour la migration 153. Ne remplace pas profile_1_id.';

COMMENT ON COLUMN public.matches.user_b IS
  'Colonne de test, générée depuis profile_2_id, pour la migration 153. Ne remplace pas profile_2_id.';

CREATE TABLE public.activity_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  proposer_id uuid NOT NULL,
  sport text NOT NULL,
  time_slot text NOT NULL,
  location text,
  note text,
  created_at timestamptz DEFAULT now(),
  scheduled_at timestamp without time zone,
  outcome text,
  status text DEFAULT 'pending',
  responded_by uuid,
  responded_at timestamptz,
  match_id uuid,
  expires_at timestamptz,
  reminder_6h_sent boolean NOT NULL DEFAULT false,
  reminder_18h_sent boolean NOT NULL DEFAULT false,
  expired_notified boolean NOT NULL DEFAULT false,
  updated_at timestamptz DEFAULT now(),
  meetup_confirmation text,
  place text,
  counter_of uuid,
  supersedes_proposal_id uuid,
  CONSTRAINT activity_proposals_status_check_v2 CHECK (
    status = ANY (ARRAY[
      'pending',
      'proposed',
      'accepted',
      'declined',
      'countered',
      'cancelled',
      'expired',
      'reschedule_requested',
      'alternative_requested',
      'replaced'
    ])
  ),
  CONSTRAINT activity_proposals_conversation_id_fkey
    FOREIGN KEY (conversation_id) REFERENCES public.conversations (id) ON DELETE CASCADE,
  CONSTRAINT activity_proposals_proposer_id_fkey
    FOREIGN KEY (proposer_id) REFERENCES public.profiles (id),
  CONSTRAINT activity_proposals_match_id_fkey
    FOREIGN KEY (match_id) REFERENCES public.matches (id) ON DELETE CASCADE,
  CONSTRAINT activity_proposals_counter_of_fkey
    FOREIGN KEY (counter_of) REFERENCES public.activity_proposals (id) ON DELETE SET NULL,
  CONSTRAINT activity_proposals_supersedes_proposal_id_fkey
    FOREIGN KEY (supersedes_proposal_id) REFERENCES public.activity_proposals (id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX uniq_pending_per_conversation
  ON public.activity_proposals (conversation_id)
  WHERE status = 'pending';

CREATE UNIQUE INDEX unique_pending_activity_proposal
  ON public.activity_proposals (conversation_id)
  WHERE status = 'pending';

CREATE INDEX idx_activity_proposals_conversation_id
  ON public.activity_proposals (conversation_id);

CREATE INDEX idx_activity_proposals_match_id
  ON public.activity_proposals (match_id);

CREATE INDEX idx_activity_proposals_proposer_id
  ON public.activity_proposals (proposer_id);

CREATE INDEX idx_activity_proposals_status_expires_at
  ON public.activity_proposals (status, expires_at);

CREATE FUNCTION public.set_activity_proposal_defaults()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS NULL THEN
    NEW.status := 'pending';
  END IF;

  IF NEW.expires_at IS NULL THEN
    NEW.expires_at := now() + interval '24 hours';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_set_activity_proposal_defaults
  BEFORE INSERT ON public.activity_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.set_activity_proposal_defaults();

CREATE FUNCTION public.set_updated_at_activity_proposals()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_activity_proposals_updated_at
  BEFORE UPDATE ON public.activity_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_activity_proposals();

ALTER TABLE public.activity_proposals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can create their own proposals"
  ON public.activity_proposals
  FOR INSERT
  WITH CHECK (proposer_id = auth.uid());

CREATE POLICY activity_insert
  ON public.activity_proposals
  FOR INSERT
  WITH CHECK (proposer_id = auth.uid());

CREATE POLICY "users can insert their proposals"
  ON public.activity_proposals
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = proposer_id);

CREATE POLICY activity_proposals_select_for_members
  ON public.activity_proposals
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.conversations AS c
      JOIN public.matches AS m ON m.id = c.match_id
      WHERE c.id = activity_proposals.conversation_id
        AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
    )
  );

CREATE POLICY activity_select
  ON public.activity_proposals
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.conversations
      JOIN public.matches ON matches.id = conversations.match_id
      WHERE conversations.id = activity_proposals.conversation_id
        AND (matches.user_a = auth.uid() OR matches.user_b = auth.uid())
    )
  );

-- Les privilèges par défaut Supabase accordent ALL, donc TRUNCATE, à la création.
-- On les retire, puis on ne rend que ce que le test RLS utilise.
REVOKE ALL ON TABLE public.activity_proposals FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.activity_proposals TO anon, authenticated;

-- Double de test de la RPC de production : même nom, mêmes arguments, retour void.
-- Les contrôles de créneau précis et de 24 h restent ceux de la migration 153.
CREATE FUNCTION public.respond_to_activity_proposal(
  p_proposal_id uuid,
  p_action text,
  p_time_slot text,
  p_location text,
  p_note text,
  p_sport text,
  p_scheduled_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.activity_proposals%ROWTYPE;
  v_match_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_row
  FROM public.activity_proposals
  WHERE id = p_proposal_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'proposal_not_found' USING ERRCODE = 'P0001';
  END IF;

  v_match_id := v_row.match_id;
  IF v_match_id IS NULL THEN
    SELECT c.match_id
    INTO v_match_id
    FROM public.conversations AS c
    WHERE c.id = v_row.conversation_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.matches AS m
    WHERE m.id = v_match_id
      AND (m.user_a = v_uid OR m.user_b = v_uid)
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;

  IF p_action IN ('accepted', 'declined') THEN
    UPDATE public.activity_proposals
    SET
      status = p_action,
      responded_at = now()
    WHERE id = v_row.id;
    RETURN;
  END IF;

  IF p_action = 'countered' THEN
    UPDATE public.activity_proposals
    SET
      status = 'countered',
      responded_at = now()
    WHERE id = v_row.id;

    INSERT INTO public.activity_proposals (
      conversation_id,
      proposer_id,
      sport,
      time_slot,
      location,
      note,
      status,
      match_id,
      scheduled_at,
      expires_at,
      counter_of
    )
    VALUES (
      v_row.conversation_id,
      v_uid,
      COALESCE(NULLIF(trim(p_sport), ''), v_row.sport),
      COALESCE(NULLIF(trim(p_time_slot), ''), v_row.time_slot),
      p_location,
      p_note,
      'pending',
      v_match_id,
      p_scheduled_at::timestamp without time zone,
      now() + interval '48 hours',
      v_row.id
    );
    RETURN;
  END IF;

  RAISE EXCEPTION 'invalid_action' USING ERRCODE = 'P0001';
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_activity_proposal(uuid, text, text, text, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.respond_to_activity_proposal(uuid, text, text, text, text, text, timestamptz) FROM anon;
GRANT EXECUTE ON FUNCTION public.respond_to_activity_proposal(uuid, text, text, text, text, text, timestamptz) TO authenticated, service_role;

DO $postcheck$
DECLARE
  v_update_policies integer;
  v_rows integer;
BEGIN
  IF to_regclass('public.activity_proposals') IS NULL THEN
    RAISE EXCEPTION 'postcheck_table_missing';
  END IF;

  SELECT count(*)
  INTO v_update_policies
  FROM pg_policy AS pol
  JOIN pg_class AS rel ON rel.oid = pol.polrelid
  WHERE rel.relname = 'activity_proposals'
    AND pol.polcmd = 'w';

  IF v_update_policies <> 0 THEN
    RAISE EXCEPTION 'postcheck_update_policy_present';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'uniq_pending_per_conversation'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'unique_pending_activity_proposal'
  ) THEN
    RAISE EXCEPTION 'postcheck_pending_index_missing';
  END IF;

  IF (
    SELECT attgenerated
    FROM pg_attribute
    WHERE attrelid = 'public.matches'::regclass
      AND attname = 'user_a'
  ) IS DISTINCT FROM 's'
  OR (
    SELECT attgenerated
    FROM pg_attribute
    WHERE attrelid = 'public.matches'::regclass
      AND attname = 'user_b'
  ) IS DISTINCT FROM 's'
  THEN
    RAISE EXCEPTION 'postcheck_generated_columns_missing';
  END IF;

  SELECT count(*) INTO v_rows FROM public.activity_proposals;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'postcheck_unexpected_rows';
  END IF;

  IF has_table_privilege('anon', 'public.activity_proposals', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.activity_proposals', 'TRUNCATE')
  THEN
    RAISE EXCEPTION 'postcheck_truncate_granted';
  END IF;

  IF has_function_privilege(
       'public',
       'public.respond_to_activity_proposal(uuid, text, text, text, text, text, timestamptz)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'anon',
       'public.respond_to_activity_proposal(uuid, text, text, text, text, text, timestamptz)',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'authenticated',
       'public.respond_to_activity_proposal(uuid, text, text, text, text, text, timestamptz)',
       'EXECUTE'
     )
  THEN
    RAISE EXCEPTION 'postcheck_execute_grants';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'respond_to_activity_proposal'
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']
  ) THEN
    RAISE EXCEPTION 'postcheck_search_path';
  END IF;
END
$postcheck$;

COMMIT;
