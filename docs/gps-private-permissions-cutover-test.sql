-- Reference du verrouillage valide sur SPLove Test.
-- Ne pas executer en production sans migration coordonnee.

BEGIN;

DO $$
DECLARE
    objet text;
    colonnes_publiques text;
    colonnes_privees text;
BEGIN
    IF to_regprocedure(
        'public.splove_discover_private_feed(integer)'
    ) IS NULL THEN
        RAISE EXCEPTION 'RPC prive absent';
    END IF;

    FOREACH objet IN ARRAY ARRAY[
        'profiles',
        'feed_profiles',
        'feed_profiles_ranked'
    ]
    LOOP
        SELECT
            string_agg(quote_ident(column_name), ', ')
                FILTER (
                    WHERE column_name NOT IN (
                        'latitude', 'longitude',
                        'travel_latitude', 'travel_longitude'
                    )
                ),
            string_agg(quote_ident(column_name), ', ')
                FILTER (
                    WHERE column_name IN (
                        'latitude', 'longitude',
                        'travel_latitude', 'travel_longitude'
                    )
                )
        INTO colonnes_publiques, colonnes_privees
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = objet;

        EXECUTE format(
            'REVOKE SELECT ON TABLE public.%I FROM authenticated',
            objet
        );

        EXECUTE format(
            'REVOKE SELECT (%s) ON TABLE public.%I FROM authenticated',
            colonnes_privees, objet
        );

        EXECUTE format(
            'GRANT SELECT (%s) ON TABLE public.%I TO authenticated',
            colonnes_publiques, objet
        );
    END LOOP;
END $$;

REVOKE EXECUTE ON FUNCTION
    public.get_discover_feed_alive(integer)
FROM authenticated;

REVOKE EXECUTE ON FUNCTION
    public.profile_distances_from_viewer(uuid[])
FROM authenticated;

REVOKE EXECUTE ON FUNCTION
    public.discover_viewer_effective_search_location()
FROM authenticated;

COMMIT;
