#!/usr/bin/env node
/**
 * Inventaire local, lecture seule, des nettoyages Storage encore dus.
 * N’appelle pas claim_account_deletion_storage_jobs : ce RPC réserve les
 * lignes (next_retry_at + 2 min) et ne supprime aucun fichier.
 *
 * L’effacement idempotent reste la fonction déjà présente
 * purge-deleted-account-storage (claim + empty + save + alerte 159),
 * déclenchée seulement par scripts/account-deletion-storage-purge-worker.ts
 * avec un service_role de lab. Pas de cron. Pas de déploiement ici.
 *
 *   SPLOVE_STORAGE_PURGE_LOCAL=1 \
 *   SPLOVE_STORAGE_PURGE_CONTAINER=splove-158-dev-20261024 \
 *   node scripts/account-deletion-storage-purge-local.mjs
 */
import { spawnSync } from "node:child_process";

if (process.env.SPLOVE_STORAGE_PURGE_LOCAL !== "1") {
  console.error("refused: set SPLOVE_STORAGE_PURGE_LOCAL=1 for isolated local runs only");
  process.exit(2);
}

const container = process.env.SPLOVE_STORAGE_PURGE_CONTAINER || "splove-158-dev-20261024";
if (!/^splove-(158-dev|storage-lab)/.test(container)) {
  console.error("refused: container is not an isolated lab name");
  process.exit(2);
}

const sql = `
SELECT coalesce(json_agg(json_build_object(
  'user_key', left(r.user_id::text, 8),
  'status', r.status,
  'attempts', r.storage_attempts,
  'due', (r.next_retry_at IS NULL OR r.next_retry_at <= now())
) ORDER BY r.updated_at), '[]'::json)
FROM public.account_deletion_requests r
WHERE r.status IN ('db_deleted', 'storage_pending');
`;

const result = spawnSync(
  "docker",
  [
    "exec",
    "-e",
    "PGPASSWORD=restore-test-local-only",
    container,
    "psql",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
    "-Atq",
    "-c",
    sql,
  ],
  { encoding: "utf8" },
);

if (result.status !== 0) {
  console.error("inventory_failed");
  process.exit(1);
}

const pending = (result.stdout || "").trim();
if (/service_role|Bearer |postgres:\/\//i.test(pending)) {
  console.error("refused: unexpected secret-like output");
  process.exit(1);
}
console.log(`pending=${pending}`);
console.log("note=read_only_inventory");
console.log("wipe=scripts/account-deletion-storage-purge-worker.ts");
