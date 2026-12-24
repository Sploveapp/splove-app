import { beforeEach, describe, expect, it, vi } from "vitest";

const preferencesGet = vi.fn();
const preferencesSet = vi.fn();
const preferencesRemove = vi.fn();

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: (...args: unknown[]) => preferencesGet(...args),
    set: (...args: unknown[]) => preferencesSet(...args),
    remove: (...args: unknown[]) => preferencesRemove(...args),
    keys: vi.fn().mockResolvedValue({ keys: [] }),
  },
}));

import {
  clearCapacitorAuthStorageMemoryCache,
  createCapacitorAuthStorage,
} from "./supabaseCapacitorStorage";

function createPreferencesStoreMock() {
  const store = new Map<string, string>();
  preferencesGet.mockImplementation(async ({ key }: { key: string }) => ({
    value: store.has(key) ? store.get(key)! : null,
  }));
  preferencesSet.mockImplementation(async ({ key, value }: { key: string; value: string }) => {
    store.set(key, value);
  });
  preferencesRemove.mockImplementation(async ({ key }: { key: string }) => {
    store.delete(key);
  });
  return store;
}

describe("supabaseCapacitorStorage", () => {
  beforeEach(() => {
    clearCapacitorAuthStorageMemoryCache();
    preferencesGet.mockReset();
    preferencesSet.mockReset();
    preferencesRemove.mockReset();
    createPreferencesStoreMock();
  });

  it("lit Preferences à chaque getItem (pas de cache mémoire)", async () => {
    const storage = createCapacitorAuthStorage();

    await storage.setItem("splove-auth", '{"access_token":"x"}');
    await storage.getItem("splove-auth");
    await storage.getItem("splove-auth");

    expect(preferencesGet).toHaveBeenCalledTimes(2);
    expect(preferencesGet).toHaveBeenCalledWith({ key: "splove-auth" });
  });

  it("setItem puis getItem retourne la valeur persistée via Preferences", async () => {
    const storage = createCapacitorAuthStorage();

    await storage.setItem("splove-auth", "next");
    await expect(storage.getItem("splove-auth")).resolves.toBe("next");
    expect(preferencesSet).toHaveBeenCalledWith({ key: "splove-auth", value: "next" });
  });

  it("removeItem efface la session puis getItem retourne null", async () => {
    const storage = createCapacitorAuthStorage();

    await storage.setItem("splove-auth", "session");
    await storage.removeItem("splove-auth");
    await expect(storage.getItem("splove-auth")).resolves.toBeNull();
    expect(preferencesRemove).toHaveBeenCalledWith({ key: "splove-auth" });
  });

  it("lectures concurrentes résolvent sans timeout (appels Preferences indépendants)", async () => {
    const storage = createCapacitorAuthStorage();
    await storage.setItem("splove-auth", "cached-value");

    await expect(
      Promise.all([storage.getItem("splove-auth"), storage.getItem("splove-auth")]),
    ).resolves.toEqual(["cached-value", "cached-value"]);
    expect(preferencesGet).toHaveBeenCalledTimes(2);
  });
});
