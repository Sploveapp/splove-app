import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  findOutingFeedbackEligibleProposal,
  markOutingFeedbackAutoShown,
  outingFeedbackAutoShownKey,
  wasOutingFeedbackAutoShown,
} from "./chatOutingFeedback";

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

describe("chatOutingFeedback", () => {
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

  it("findOutingFeedbackEligibleProposal requires accepted status and past meetup time", () => {
    const future = new Date(Date.now() + 86400000).toISOString();
    const past = new Date(Date.now() - 3600000).toISOString();
    expect(
      findOutingFeedbackEligibleProposal(
        [{ id: "p1", status: "pending", scheduled_at: past, created_at: past } as never],
        {},
        Date.now(),
        null,
        null,
      ),
    ).toBeNull();
    expect(
      findOutingFeedbackEligibleProposal(
        [{ id: "p2", status: "accepted", scheduled_at: future, created_at: past } as never],
        {},
        Date.now(),
        null,
        null,
      ),
    ).toBeNull();
    const eligible = findOutingFeedbackEligibleProposal(
      [{ id: "p3", status: "accepted", scheduled_at: past, created_at: past } as never],
      {},
      Date.now(),
      null,
      null,
    );
    expect(eligible?.id).toBe("p3");
  });

  it("skips proposals with stored outcome", () => {
    const past = new Date(Date.now() - 3600000).toISOString();
    expect(
      findOutingFeedbackEligibleProposal(
        [{ id: "p4", status: "accepted", scheduled_at: past, created_at: past } as never],
        { p4: "positive" },
        Date.now(),
        null,
        null,
      ),
    ).toBeNull();
  });

  it("tracks auto-show once per conversation and proposal", () => {
    markOutingFeedbackAutoShown("c1", "p1");
    expect(wasOutingFeedbackAutoShown("c1", "p1")).toBe(true);
    expect(localStorage.getItem(outingFeedbackAutoShownKey("c1", "p1"))).toBe("1");
  });
});
