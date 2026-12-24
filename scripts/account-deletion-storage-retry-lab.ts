/**
 * Lab Storage + jobs processor — données fictives, 127.0.0.1:50500 uniquement.
 */
import { emptyAccountDeletionUserStorage } from "../src/lib/accountDeletionStorageCleanup.ts";
import { processAccountDeletionStorageJobs } from "../src/lib/accountDeletionStorageJobs.ts";
import { STORAGE_ALERT_AFTER_ATTEMPTS } from "../src/lib/accountDeletionStorageRetry.ts";

const LAB_URL = "http://127.0.0.1:50500";
const SERVICE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const TARGET = "11111111-1111-4111-8111-111111111111";
const PEER = "22222222-2222-4222-8222-222222222222";
const BUCKETS = ["profile-photos", "avatars"] as const;

type Tombstone = {
  userId: string;
  status: string;
  storageAttempts: number;
  storageRemoved: number;
  alertedAt: string | null;
  lastError: string | null;
  nextRetryAt: string | null;
};

const tombstones = new Map<string, Tombstone>();

function headers(extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${SERVICE_KEY}`,
    apikey: SERVICE_KEY,
    ...extra,
  };
}

async function api(
  method: string,
  path: string,
  body?: string,
  contentType?: string,
  extraHeaders: Record<string, string> = {},
) {
  const res = await fetch(`${LAB_URL}${path}`, {
    method,
    headers: headers({
      ...(contentType ? { "Content-Type": contentType } : { "Content-Type": "application/json" }),
      ...extraHeaders,
    }),
    body,
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  if (!res.ok) {
    const message =
      typeof parsed === "object" && parsed && "message" in parsed
        ? String((parsed as { message: string }).message)
        : text;
    return { error: { message }, data: null };
  }
  return { error: null, data: parsed };
}

function clientFor(bucket: string) {
  return {
    async list(prefix: string, opts: { limit: number; offset: number; sortBy: { column: string; order: "asc" } }) {
      const { error, data } = await api(
        "POST",
        `/object/list/${bucket}`,
        JSON.stringify({ prefix, limit: opts.limit, offset: opts.offset, sortBy: opts.sortBy }),
      );
      return { data: Array.isArray(data) ? data : null, error };
    },
    async remove(paths: string[]) {
      const { error } = await api("DELETE", `/object/${bucket}`, JSON.stringify({ prefixes: paths }));
      return { error };
    },
  };
}

async function upload(bucket: string, path: string) {
  const { error } = await api(
    "POST",
    `/object/${bucket}/${path}`,
    `lab:${path}`,
    "text/plain",
    { "x-upsert": "true" },
  );
  if (error && !/already exists|duplicate|resource already exists/i.test(error.message)) {
    throw new Error(error.message);
  }
}

async function listRecursive(bucket: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  const { data, error } = await clientFor(bucket).list(prefix, {
    limit: 100,
    offset: 0,
    sortBy: { column: "name", order: "asc" },
  });
  if (error) throw new Error(error.message);
  for (const item of data ?? []) {
    const row = item as { name?: string; id?: string | null };
    if (!row.name) continue;
    const child = prefix ? `${prefix}/${row.name}` : row.name;
    if (row.id == null) out.push(...(await listRecursive(bucket, child)));
    else out.push(child);
  }
  return out;
}

function failAvatarsOnce() {
  let failed = false;
  return (bucket: string) => {
    const real = clientFor(bucket);
    if (bucket !== "avatars" || failed) return real;
    return {
      list: real.list,
      async remove() {
        failed = true;
        return { error: { message: "simulated_remove_denied" } };
      },
    };
  };
}

async function runJobs(fromBucket: (bucket: string) => ReturnType<typeof clientFor>) {
  return processAccountDeletionStorageJobs({
    nowMs: Date.now(),
    claim: async () => {
      const row = tombstones.get(TARGET);
      if (!row || (row.status !== "storage_pending" && row.status !== "db_deleted")) return [];
      return [
        {
          userId: row.userId,
          storageAttempts: row.storageAttempts,
          storageRemoved: row.storageRemoved,
          alertedAt: row.alertedAt,
        },
      ];
    },
    emptyPrefix: (userId) =>
      emptyAccountDeletionUserStorage(fromBucket, BUCKETS, userId, 1, async () => undefined, () => 0),
    save: async (userId, patch) => {
      const prev = tombstones.get(userId);
      if (!prev) return;
      tombstones.set(userId, {
        ...prev,
        status: patch.status,
        storageAttempts: patch.storage_attempts,
        storageRemoved: patch.storage_removed,
        alertedAt: patch.alerted_at,
        lastError: patch.last_error,
        nextRetryAt: patch.next_retry_at,
      });
    },
    log: {
      info: (event, extra) => console.log(`INFO ${event} ${JSON.stringify(extra ?? {})}`),
      alert: (event, extra) => console.log(`ALERT ${event} ${JSON.stringify(extra ?? {})}`),
    },
  });
}

async function main() {
  await api("POST", "/bucket", JSON.stringify({ id: "profile-photos", name: "profile-photos", public: false }));
  await api("POST", "/bucket", JSON.stringify({ id: "avatars", name: "avatars", public: false }));
  // buckets may already exist on the lab; ignore duplicate errors above.
  await upload("profile-photos", `${TARGET}/a.jpg`);
  await upload("avatars", `${TARGET}/avatar.png`);
  await upload("profile-photos", `${PEER}/keep.jpg`);
  tombstones.set(TARGET, {
    userId: TARGET,
    status: "storage_pending",
    storageAttempts: STORAGE_ALERT_AFTER_ATTEMPTS - 1,
    storageRemoved: 0,
    alertedAt: null,
    lastError: null,
    nextRetryAt: null,
  });

  const first = await runJobs(failAvatarsOnce());
  const afterFail = tombstones.get(TARGET);
  const avatarsLeft = await listRecursive("avatars", TARGET);
  const peer = await listRecursive("profile-photos", PEER);
  if (
    first.failed !== 1 ||
    afterFail?.status !== "storage_pending" ||
    avatarsLeft.length < 1 ||
    !peer.includes(`${PEER}/keep.jpg`)
  ) {
    throw new Error(
      `L-FAIL-THEN-PENDING failed first=${JSON.stringify(first)} status=${afterFail?.status} avatars=${avatarsLeft} peer=${peer}`,
    );
  }
  console.log("PASS L-FAIL-THEN-PENDING");

  const second = await runJobs(clientFor);
  const afterOk = tombstones.get(TARGET);
  const targetPhotos = await listRecursive("profile-photos", TARGET);
  const targetAvatars = await listRecursive("avatars", TARGET);
  const peerAfter = await listRecursive("profile-photos", PEER);
  if (
    second.completed !== 1 ||
    afterOk?.status !== "completed" ||
    targetPhotos.length !== 0 ||
    targetAvatars.length !== 0 ||
    !peerAfter.includes(`${PEER}/keep.jpg`)
  ) {
    throw new Error(
      `L-RETRY-COMPLETED failed second=${JSON.stringify(second)} status=${afterOk?.status} photos=${targetPhotos} avatars=${targetAvatars}`,
    );
  }
  console.log("PASS L-RETRY-COMPLETED");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
