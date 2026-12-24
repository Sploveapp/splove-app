import { describe, expect, it } from "vitest";
import {
  AccountDeletionStorageCleanupError,
  STORAGE_LIST_PAGE,
  emptyAccountDeletionStoragePrefix,
  emptyAccountDeletionStoragePrefixWithRetries,
  emptyAccountDeletionUserStorage,
  type AccountDeletionStorageClient,
  type StorageListItem,
} from "./accountDeletionStorageCleanup";
import {
  applyStorageCleanupFailure,
  applyStorageCleanupSuccess,
} from "./accountDeletionStorageRetry";

const USER = "11111111-1111-4111-8111-111111111111";
const PEER = "22222222-2222-4222-8222-222222222222";

function memoryStorage(initial: Record<string, StorageListItem[]>): {
  client: AccountDeletionStorageClient;
  removed: string[];
  lists: number;
} {
  const tree = { ...initial };
  const removed: string[] = [];
  let lists = 0;
  const client: AccountDeletionStorageClient = {
    async list(prefix) {
      lists += 1;
      return { data: tree[prefix] ?? [], error: null };
    },
    async remove(paths) {
      removed.push(...paths);
      for (const path of paths) {
        const i = path.lastIndexOf("/");
        const folder = path.slice(0, i);
        const name = path.slice(i + 1);
        tree[folder] = (tree[folder] ?? []).filter((item) => item.name !== name);
      }
      return { error: null };
    },
  };
  return { client, removed, lists };
}

describe("emptyAccountDeletionStoragePrefix", () => {
  it("is a no-op on an empty prefix", async () => {
    const { client, removed } = memoryStorage({ [USER]: [] });
    await expect(emptyAccountDeletionStoragePrefix(client, USER)).resolves.toBe(0);
    expect(removed).toEqual([]);
  });

  it("removes files and is idempotent", async () => {
    const { client, removed } = memoryStorage({
      [USER]: [
        { name: "a.jpg", id: "1" },
        { name: "b.jpg", id: "2" },
      ],
    });
    await expect(emptyAccountDeletionStoragePrefix(client, USER)).resolves.toBe(2);
    expect(removed).toEqual([`${USER}/a.jpg`, `${USER}/b.jpg`]);
    await expect(emptyAccountDeletionStoragePrefix(client, USER)).resolves.toBe(0);
  });

  it("rejects path traversal and non-UUID roots", async () => {
    const { client } = memoryStorage({});
    await expect(emptyAccountDeletionStoragePrefix(client, "../other")).rejects.toThrow(
      "storage_prefix_invalid",
    );
    await expect(emptyAccountDeletionStoragePrefix(client, "user-1")).rejects.toThrow(
      "storage_user_id_invalid",
    );
    await expect(emptyAccountDeletionStoragePrefix(client, `${USER}/../x`)).rejects.toThrow(
      "storage_prefix_invalid",
    );
  });

  it("pages by deleting then listing again without touching a peer prefix", async () => {
    const first = Array.from({ length: STORAGE_LIST_PAGE }, (_, i) => ({
      name: `p${i}.jpg`,
      id: String(i),
    }));
    const { client, removed } = memoryStorage({
      [USER]: [...first, { name: "tail.jpg", id: "tail" }],
      [PEER]: [{ name: "keep.jpg", id: "peer" }],
    });
    const limited: AccountDeletionStorageClient = {
      async list(prefix, opts) {
        const all = (await client.list(prefix, opts)).data ?? [];
        return { data: all.slice(0, opts.limit ?? STORAGE_LIST_PAGE), error: null };
      },
      remove: client.remove,
    };
    await expect(emptyAccountDeletionStoragePrefix(limited, USER)).resolves.toBe(STORAGE_LIST_PAGE + 1);
    expect(removed).toHaveLength(STORAGE_LIST_PAGE + 1);
    expect(removed.every((path) => path.startsWith(`${USER}/`))).toBe(true);
    expect((await client.list(PEER, { limit: 10, offset: 0, sortBy: { column: "name", order: "asc" } })).data).toEqual([
      { name: "keep.jpg", id: "peer" },
    ]);
  });

  it("keeps confirmed removals when listing is interrupted after a full page", async () => {
    const first = Array.from({ length: STORAGE_LIST_PAGE }, (_, i) => ({
      name: `p${i}.jpg`,
      id: String(i),
    }));
    const { client } = memoryStorage({
      [USER]: [...first, { name: "tail.jpg", id: "tail" }],
      [PEER]: [{ name: "keep.jpg", id: "peer" }],
    });
    let lists = 0;
    const interrupting: AccountDeletionStorageClient = {
      async list(prefix, opts) {
        lists += 1;
        if (lists === 2 && prefix === USER) {
          return { data: null, error: { message: "interrupted_list" } };
        }
        const all = (await client.list(prefix, opts)).data ?? [];
        return { data: all.slice(0, opts.limit ?? STORAGE_LIST_PAGE), error: null };
      },
      remove: client.remove,
    };
    await expect(emptyAccountDeletionStoragePrefix(interrupting, USER)).rejects.toMatchObject({
      name: "AccountDeletionStorageCleanupError",
      message: "interrupted_list",
      removed: STORAGE_LIST_PAGE,
    });
    expect((await client.list(PEER, { limit: 10, offset: 0, sortBy: { column: "name", order: "asc" } })).data).toEqual([
      { name: "keep.jpg", id: "peer" },
    ]);
  });

  it("rejects listed names that escape the prefix", async () => {
    const { client } = memoryStorage({
      [USER]: [{ name: "../secret", id: "1" }],
    });
    await expect(emptyAccountDeletionStoragePrefix(client, USER)).rejects.toThrow(
      "storage_prefix_invalid",
    );
  });

  it("retries then succeeds", async () => {
    let calls = 0;
    const client: AccountDeletionStorageClient = {
      async list() {
        calls += 1;
        if (calls === 1) return { data: null, error: { message: "temporarily_unavailable" } };
        return { data: [], error: null };
      },
      async remove() {
        return { error: null };
      },
    };
    const sleeps: number[] = [];
    await expect(
      emptyAccountDeletionStoragePrefixWithRetries(
        client,
        USER,
        3,
        async (ms) => {
          sleeps.push(ms);
        },
        (attempt) => attempt * 10,
      ),
    ).resolves.toBe(0);
    expect(sleeps).toEqual([10]);
  });
});

describe("emptyAccountDeletionUserStorage", () => {
  it("empties both buckets and verifies they are empty", async () => {
    const photos = memoryStorage({
      [USER]: [{ name: "p.jpg", id: "1" }],
      [PEER]: [{ name: "keep.jpg", id: "9" }],
    });
    const avatars = memoryStorage({
      [USER]: [{ name: "a.png", id: "2" }],
    });
    const removed = await emptyAccountDeletionUserStorage(
      (bucket) => (bucket === "profile-photos" ? photos.client : avatars.client),
      ["profile-photos", "avatars"],
      USER,
      1,
      async () => undefined,
      () => 0,
    );
    expect(removed).toBe(2);
    expect(photos.removed).toEqual([`${USER}/p.jpg`]);
    expect(avatars.removed).toEqual([`${USER}/a.png`]);
  });

  it("retries until both prefixes are empty", async () => {
    let lists = 0;
    const photos: AccountDeletionStorageClient = {
      async list() {
        lists += 1;
        if (lists === 1) return { data: null, error: { message: "temporarily_unavailable" } };
        return { data: [], error: null };
      },
      async remove() {
        return { error: null };
      },
    };
    const sleeps: number[] = [];
    await expect(
      emptyAccountDeletionUserStorage(
        () => photos,
        ["profile-photos", "avatars"],
        USER,
        3,
        async (ms) => {
          sleeps.push(ms);
        },
        () => 25,
      ),
    ).resolves.toBe(0);
    expect(sleeps).toEqual([25]);
  });

  it("keeps a confirmed photo count across internal retries when avatars fail (E2)", async () => {
    const photos = memoryStorage({
      [USER]: [{ name: "p.jpg", id: "1" }],
      [PEER]: [{ name: "keep.jpg", id: "9" }],
    });
    const avatars = memoryStorage({
      [USER]: [{ name: "a.png", id: "2" }],
    });
    const failingAvatars: AccountDeletionStorageClient = {
      list: avatars.client.list,
      async remove() {
        return { error: { message: "e2_avatars_remove_denied" } };
      },
    };
    const sleeps: number[] = [];
    await expect(
      emptyAccountDeletionUserStorage(
        (bucket) => (bucket === "profile-photos" ? photos.client : failingAvatars),
        ["profile-photos", "avatars"],
        USER,
        3,
        async (ms) => {
          sleeps.push(ms);
        },
        () => 25,
      ),
    ).rejects.toMatchObject({
      name: "AccountDeletionStorageCleanupError",
      message: "e2_avatars_remove_denied",
      removed: 1,
      remainingListed: 1,
    });
    expect(sleeps).toEqual([25, 25]);
    expect(photos.removed).toEqual([`${USER}/p.jpg`]);
    expect(avatars.removed).toEqual([]);
    expect((await avatars.client.list(USER, { limit: 10, offset: 0, sortBy: { column: "name", order: "asc" } })).data).toEqual([
      { name: "a.png", id: "2" },
    ]);
    expect((await photos.client.list(PEER, { limit: 10, offset: 0, sortBy: { column: "name", order: "asc" } })).data).toEqual([
      { name: "keep.jpg", id: "9" },
    ]);
  });

  it("completes only after both prefixes are empty and accumulates E2 then E5", async () => {
    const photos = memoryStorage({
      [USER]: [{ name: "p.jpg", id: "1" }],
    });
    const avatars = memoryStorage({
      [USER]: [{ name: "a.png", id: "2" }],
    });
    let denyAvatars = true;
    const avatarsClient: AccountDeletionStorageClient = {
      list: avatars.client.list,
      async remove(paths) {
        if (denyAvatars) return { error: { message: "e2_avatars_remove_denied" } };
        return avatars.client.remove(paths);
      },
    };
    const fromBucket = (bucket: string) =>
      bucket === "profile-photos" ? photos.client : avatarsClient;

    let e2Error: AccountDeletionStorageCleanupError | undefined;
    try {
      await emptyAccountDeletionUserStorage(fromBucket, ["profile-photos", "avatars"], USER, 2, async () => undefined, () => 0);
    } catch (error) {
      e2Error = error as AccountDeletionStorageCleanupError;
    }
    expect(e2Error?.removed).toBe(1);
    expect(e2Error?.remainingListed).toBe(1);
    const pending = applyStorageCleanupFailure(
      { storageAttempts: 0, storageRemoved: 0, alertedAt: null },
      e2Error?.message ?? "storage_failed",
      Date.parse("2026-10-24T16:00:00.000Z"),
      e2Error?.removed ?? 0,
    );
    expect(pending.status).toBe("storage_pending");
    expect(pending.storageRemoved).toBe(1);

    denyAvatars = false;
    const removedThisRun = await emptyAccountDeletionUserStorage(
      fromBucket,
      ["profile-photos", "avatars"],
      USER,
      1,
      async () => undefined,
      () => 0,
    );
    expect(removedThisRun).toBe(1);
    const completed = applyStorageCleanupSuccess(
      { storageRemoved: pending.storageRemoved },
      removedThisRun,
    );
    expect(completed.status).toBe("completed");
    expect(completed.storageRemoved).toBe(2);
    expect((await avatars.client.list(USER, { limit: 1, offset: 0, sortBy: { column: "name", order: "asc" } })).data).toEqual([]);
    expect((await photos.client.list(USER, { limit: 1, offset: 0, sortBy: { column: "name", order: "asc" } })).data).toEqual([]);
  });

  it("does not complete while either prefix still lists objects, regardless of removed count", async () => {
    let lists = 0;
    const client: AccountDeletionStorageClient = {
      async list() {
        lists += 1;
        if (lists <= 2) return { data: [], error: null };
        return { data: [{ name: "ghost.jpg", id: "1" }], error: null };
      },
      async remove() {
        return { error: null };
      },
    };
    await expect(
      emptyAccountDeletionUserStorage(
        () => client,
        ["profile-photos", "avatars"],
        USER,
        1,
        async () => undefined,
        () => 0,
      ),
    ).rejects.toMatchObject({
      message: "storage_prefix_not_empty",
      remainingListed: 2,
    });
  });
});
