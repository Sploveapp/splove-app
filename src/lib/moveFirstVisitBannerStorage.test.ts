import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  hasDismissedMoveFirstVisitBanner,
  markMoveFirstVisitBannerDismissed,
  moveFirstVisitBannerStorageKey,
} from "./moveFirstVisitBannerStorage";

function createLocalStorageMock(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("moveFirstVisitBannerStorage", () => {
  const userId = "user-test-123";
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: createLocalStorageMock(),
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it("builds a stable storage key", () => {
    expect(moveFirstVisitBannerStorageKey(userId)).toBe(
      "splove_move_first_visit_banner_dismissed_user-test-123",
    );
  });

  it("marks banner as dismissed once", () => {
    expect(hasDismissedMoveFirstVisitBanner(userId)).toBe(false);
    markMoveFirstVisitBannerDismissed(userId);
    expect(hasDismissedMoveFirstVisitBanner(userId)).toBe(true);
  });

  it("treats missing user as already dismissed", () => {
    expect(hasDismissedMoveFirstVisitBanner(null)).toBe(true);
  });
});
