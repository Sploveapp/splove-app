/**
 * Harness HTTP local — n’appelle pas le projet Supabase réel.
 * Secret fictif uniquement. Ne log pas les clés.
 */
import { createServer } from "node:http";
import { authorizeAccountDeletionStoragePurge } from "../src/lib/accountDeletionStoragePurgeAuth.ts";
import { emptyAccountDeletionUserStorage } from "../src/lib/accountDeletionStorageCleanup.ts";

const SERVICE = "sb_secret_test_purge_local_only";
const ANON = "sb_publishable_test_anon_local_only";
const USER_JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.sig";
const LAB = "http://127.0.0.1:50500";
const TARGET = "44444444-4444-4444-8444-444444444444";
const PEER = "55555555-5555-4555-8555-555555555555";

type Row = { test: string; status: "passed" | "failed" | "skipped"; detail: string };
const results: Row[] = [];

function record(test: string, status: Row["status"], detail: string) {
  results.push({ test, status, detail });
  console.log(`${status.toUpperCase()} ${test} — ${detail}`);
}

function startServer(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "OPTIONS") {
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method !== "POST" || url.pathname !== "/purge") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }
    const auth = authorizeAccountDeletionStoragePurge({
      authorizationHeader: req.headers.authorization ?? null,
      apikeyHeader: typeof req.headers.apikey === "string" ? req.headers.apikey : null,
      serviceRoleKey: SERVICE,
      anonKey: ANON,
    });
    if (auth !== "ok") {
      res.writeHead(auth === "server_misconfigured" ? 500 : 401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: auth }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        port,
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

async function call(
  port: number,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/purge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: "{}",
  });
  const body = await res.text();
  if (body.includes(SERVICE) || body.includes("Bearer ")) {
    throw new Error("secret leaked in response");
  }
  return { status: res.status, body };
}

async function labCleanup(): Promise<void> {
  const status = await fetch(`${LAB}/status`).then((r) => r.status).catch(() => 0);
  if (status !== 200) {
    record("H6-storage-lab-cleanup", "skipped", "lab 50500 not running");
    return;
  }
  const labKey =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
  const headers = {
    Authorization: `Bearer ${labKey}`,
    apikey: labKey,
    "Content-Type": "application/json",
  };
  await fetch(`${LAB}/bucket`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: "profile-photos", name: "profile-photos", public: false }),
  });
  await fetch(`${LAB}/bucket`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: "avatars", name: "avatars", public: false }),
  });
  await fetch(`${LAB}/object/profile-photos/${TARGET}/z.jpg`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "text/plain", "x-upsert": "true" },
    body: "lab",
  });
  await fetch(`${LAB}/object/avatars/${TARGET}/z.png`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "text/plain", "x-upsert": "true" },
    body: "lab",
  });
  await fetch(`${LAB}/object/profile-photos/${PEER}/keep.jpg`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "text/plain", "x-upsert": "true" },
    body: "keep",
  });
  const fromBucket = (bucket: string) => ({
    async list(prefix: string, opts: { limit: number; offset: number; sortBy: { column: string; order: "asc" } }) {
      const res = await fetch(`${LAB}/object/list/${bucket}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ prefix, limit: opts.limit, offset: opts.offset, sortBy: opts.sortBy }),
      });
      const data = await res.json();
      return { data: Array.isArray(data) ? data : null, error: res.ok ? null : { message: "list_failed" } };
    },
    async remove(paths: string[]) {
      const res = await fetch(`${LAB}/object/${bucket}`, {
        method: "DELETE",
        headers,
        body: JSON.stringify({ prefixes: paths }),
      });
      return { error: res.ok ? null : { message: "remove_failed" } };
    },
  });
  const auth = authorizeAccountDeletionStoragePurge({
    apikeyHeader: SERVICE,
    serviceRoleKey: SERVICE,
    anonKey: ANON,
  });
  if (auth !== "ok") {
    record("H6-storage-lab-cleanup", "failed", "auth gate blocked cleanup");
    return;
  }
  const removed = await emptyAccountDeletionUserStorage(
    fromBucket,
    ["profile-photos", "avatars"],
    TARGET,
    1,
    async () => undefined,
    () => 0,
  );
  const peerList = await fromBucket("profile-photos").list(PEER, {
    limit: 10,
    offset: 0,
    sortBy: { column: "name", order: "asc" },
  });
  const targetLeft = await fromBucket("profile-photos").list(TARGET, {
    limit: 1,
    offset: 0,
    sortBy: { column: "name", order: "asc" },
  });
  const peerOk = (peerList.data ?? []).some((item: { name?: string }) => item.name === "keep.jpg");
  const empty = !targetLeft.data?.length;
  record(
    "H6-storage-lab-cleanup",
    removed >= 1 && empty && peerOk ? "passed" : "failed",
    `removed=${removed} targetEmpty=${empty} peerKept=${peerOk}`,
  );
}

async function main() {
  const { port, close } = await startServer();
  try {
    const cron = await call(port, { apikey: SERVICE });
    record(
      "H1-cron-apikey",
      cron.status === 200 && cron.body.includes('"ok":true') ? "passed" : "failed",
      `status=${cron.status}`,
    );

    const kick = await call(port, { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE });
    record("H2-kick-bearer", kick.status === 200 ? "passed" : "failed", `status=${kick.status}`);

    const none = await call(port, {});
    record("H3-no-creds", none.status === 401 ? "passed" : "failed", `status=${none.status}`);

    const anon = await call(port, { apikey: ANON });
    record("H4-anon-apikey", anon.status === 401 ? "passed" : "failed", `status=${anon.status}`);

    const user = await call(port, { Authorization: `Bearer ${USER_JWT}`, apikey: ANON });
    record("H5-user-jwt", user.status === 401 ? "passed" : "failed", `status=${user.status}`);
  } finally {
    await close();
  }
  await labCleanup();
  if (results.some((row) => row.status === "failed")) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
