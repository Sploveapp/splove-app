/**
 * Cible HTTP du worker de reprise Storage (scheduler externe).
 * Jamais de secret. Refuse la production tant qu’elle n’est pas autorisée à part.
 */

import { ACCOUNT_DELETION_STORAGE_PURGE_PATH } from "./accountDeletionStoragePurgeKick";

export const ACCOUNT_DELETION_STORAGE_PURGE_PRODUCTION_REF = "qkcmtnhkfhxnfsbybugf";

export type AccountDeletionStoragePurgeWorkerTarget = {
  origin: string;
  path: string;
  isolated: boolean;
};

export function assertAccountDeletionStoragePurgeWorkerUrl(
  raw: string,
  options: { allowRemote?: boolean } = {},
): AccountDeletionStoragePurgeWorkerTarget {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("purge_worker_url_missing");
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("purge_worker_url_invalid");
  }

  if (url.username || url.password) {
    throw new Error("purge_worker_url_credentials");
  }
  if (url.search || url.hash) {
    throw new Error("purge_worker_url_extra");
  }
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
    url.protocol === "https:" &&
    host.endsWith(".supabase.co") &&
    Boolean(options.allowRemote);

  if (!isolated && !remote) {
    throw new Error("purge_worker_host_forbidden");
  }

  return {
    origin: url.origin,
    path: url.pathname,
    isolated,
  };
}
