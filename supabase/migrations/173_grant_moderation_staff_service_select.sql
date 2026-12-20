-- Lecture serveur de moderation_staff pour la revue photo.
-- service_role peut vérifier l'appartenance staff à chaque requête Edge.
-- anon et authenticated n'obtiennent aucun droit supplémentaire.
-- Ne modifie pas les migrations 168 à 172.
-- Ne change ni les policies RLS ni les RPC de publication.

REVOKE ALL ON TABLE public.moderation_staff FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.moderation_staff TO service_role;

COMMENT ON TABLE public.moderation_staff IS
  'Utilisateurs autorisés à modérer les photos. Lecture réservée au serveur (service_role).';
