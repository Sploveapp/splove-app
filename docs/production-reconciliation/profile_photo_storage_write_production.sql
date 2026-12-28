-- Production reconciliation: 2026-12-28
-- Correctif execute et absence des deux policies verifiee.
-- Documentation uniquement : ne pas rejouer automatiquement.
-- Les policies d'ecriture dans son propre dossier sont conservees.
-- La lecture publique reste temporairement inchangee.

BEGIN;

DROP POLICY "Allow users delete own files"
ON storage.objects;

DROP POLICY "Allow authenticated uploads"
ON storage.objects;

COMMIT;
