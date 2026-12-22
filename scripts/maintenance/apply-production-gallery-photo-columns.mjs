#!/usr/bin/env node
/**
 * Affiche le SQL minimal à exécuter dans le SQL Editor Supabase (PRODUCTION).
 * Aucune écriture distante — lecture seule côté CLI.
 *
 * Cible : qkcmtnhkfhxnfsbybugf (Splove)
 * Usage : node scripts/maintenance/apply-production-gallery-photo-columns.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PRODUCTION_REF = "qkcmtnhkfhxnfsbybugf";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

const MIGRATION_FILE = path.join(
  ROOT,
  "supabase/migrations/134_profiles_gallery_photo_urls_production_repair.sql",
);

function readLinkedRef() {
  const refPath = path.join(ROOT, "supabase", ".temp", "project-ref");
  if (!fs.existsSync(refPath)) return "";
  return fs.readFileSync(refPath, "utf8").trim();
}

const linked = readLinkedRef();
const sql = fs.readFileSync(MIGRATION_FILE, "utf8");

console.log(`
══════════════════════════════════════════════════════════════════
 SPLove — colonnes galerie photo (production, SQL Editor uniquement)
══════════════════════════════════════════════════════════════════

Projet cible   : ${PRODUCTION_REF}
Projet lié     : ${linked || "(non lié — vérifiez le dashboard)"}
Fichier SQL    : supabase/migrations/134_profiles_gallery_photo_urls_production_repair.sql

⚠️  Ne pas utiliser \`supabase db push\` : l'historique migrations est
    désynchronisé (008/015/016/055 remote-only). SQL Editor = correction
    minimale sans toucher à supabase_migrations.

── 1. Ouvrir ──
   https://supabase.com/dashboard/project/${PRODUCTION_REF}/sql/new

── 2. Coller et exécuter ce SQL ──

${sql}
── 3. Vérifier (même éditeur) ──

SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profiles'
  AND column_name IN (
    'portrait_url', 'fullbody_url',
    'photo_3_url', 'photo_4_url', 'photo_5_url',
    'main_photo_url', 'avatar_url'
  )
ORDER BY column_name;

── Résultat attendu : 7 lignes ──

── 4. Retester iPhone ──
   Upload → db_upsert_done (readbackOk: true) → pipeline_success → 1/5

══════════════════════════════════════════════════════════════════
`);
