#!/usr/bin/env node
/**
 * Worker HTTP de reprise Storage (scheduler externe).
 *
 * Pas un cron Postgres. Pas un secret Vite. N’imprime jamais la clé.
 * Production (qkcmtnhkfhxnfsbybugf) : refusée. Déploiement : autorisation séparée.
 *
 * Lab isolé :
 *   SPLOVE_STORAGE_PURGE_WORKER=1 \
 *   SPLOVE_STORAGE_PURGE_URL=http://127.0.0.1:8799/functions/v1/purge-deleted-account-storage \
 *   SPLOVE_STORAGE_PURGE_APIKEY=<lab service role, jamais loggée> \
 *   node --experimental-strip-types scripts/account-deletion-storage-purge-worker.ts
 *
 * Staging (plus tard) : + SPLOVE_STORAGE_PURGE_ALLOW_REMOTE=1
 * GitHub Actions : .github/workflows/account-deletion-storage-purge.yml
 * (workflow_dispatch seulement).
 *
 * Garde d’URL dupliquée de src/lib/accountDeletionStoragePurgeWorker.ts
 * (pas d’import interne, Node 22 strip-types ne résout pas les .ts sans extension).
 */

const ACCOUNT_DELETION_STORAGE_PURGE_PATH = "/functions/v1/purge-deleted-account-storage";
const ACCOUNT_DELETION_STORAGE_PURGE_PRODUCTION_REF = "qkcmtnhkfhxnfsbybugf";

function assertAccountDeletionStoragePurgeWorkerUrl(
  raw: string,
  options: { allowRemote?: boolean } = {},
): { origin: string; path: string; isolated: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("purge_worker_url_missing");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("purge_worker_url_invalid");
  }
  if (url.username || url.password) throw new Error("purge_worker_url_credentials");
  if (url.search || url.hash) throw new Error("purge_worker_url_extra");
  if (url.pathname !== ACCOUNT_DELETION_STORAGE_PURGE_PATH) {
    throw new Error("purge_worker_path_invalid");
  }
  const host = url.hostname.toLowerCase();
  const haystack = `${host}${url.href}`.toLowerCase();
  if (haystack.includes(ACCOUNT_DELETION_STORAGE_PURGE_PRODUCTION_REF)) {
    throw new Error("purge_worker_production_forbidden");
  }
  const isolated = url.protocol === "http:" && host === "127.0.0.1";
  const remote =
    url.protocol === "https:" && host.endsWith(".supabase.co") && Boolean(options.allowRemote);
  if (!isolated && !remote) throw new Error("purge_worker_host_forbidden");
  return { origin: url.origin, path: url.pathname, isolated };
}

if (process.env.SPLOVE_STORAGE_PURGE_WORKER !== "1") {
  console.error("refused: set SPLOVE_STORAGE_PURGE_WORKER=1");
  process.exit(2);
}

const rawUrl = process.env.SPLOVE_STORAGE_PURGE_URL ?? "";
const apikey = process.env.SPLOVE_STORAGE_PURGE_APIKEY ?? "";
const allowRemote = process.env.SPLOVE_STORAGE_PURGE_ALLOW_REMOTE === "1";

if (!apikey.trim()) {
  console.error("refused: missing SPLOVE_STORAGE_PURGE_APIKEY");
  process.exit(2);
}

let target;
try {
  target = assertAccountDeletionStoragePurgeWorkerUrl(rawUrl, { allowRemote });
} catch (error) {
  const code = error instanceof Error ? error.message : "purge_worker_url_invalid";
  console.error(`refused: ${code}`);
  process.exit(2);
}

const url = `${target.origin}${target.path}`;
const ac = new AbortController();
const timer = setTimeout(() => ac.abort(), 20_000);

try {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apikey}`,
      apikey,
      "Content-Type": "application/json",
    },
    body: "{}",
    signal: ac.signal,
  });
  const text = await response.text();
  if (/service_role|Bearer |eyJ[A-Za-z0-9_-]{20,}/i.test(text) || text.includes(apikey)) {
    console.error("refused: unexpected secret-like response");
    process.exit(1);
  }
  console.log(`purge_worker status=${response.status} isolated=${target.isolated}`);
  if (!response.ok) process.exit(1);
} catch {
  console.error("purge_worker_unreachable");
  process.exit(1);
} finally {
  clearTimeout(timer);
}
