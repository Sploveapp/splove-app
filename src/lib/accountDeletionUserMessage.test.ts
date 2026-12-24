import { afterEach, describe, expect, it } from "vitest";
import {
  ACCOUNT_DELETION_STORAGE_PENDING_KEY,
  ACCOUNT_DELETION_SUCCESS_KEY,
  consumeAccountDeletionAuthNotice,
  consumeAccountDeletionStoragePending,
  markAccountDeletionLocalSignOutFailed,
  markAccountDeletionStoragePending,
  markAccountDeletionSuccess,
} from "./accountDeletionUserMessage";

const memory: Record<string, string> = {};

const sessionStorageMock = {
  getItem(key: string) {
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
  },
  setItem(key: string, value: string) {
    memory[key] = String(value);
  },
  removeItem(key: string) {
    delete memory[key];
  },
};

Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: sessionStorageMock,
});

describe("accountDeletionUserMessage", () => {
  afterEach(() => {
    for (const key of Object.keys(memory)) delete memory[key];
  });

  it("consumes a pending photo cleanup flag once", () => {
    expect(consumeAccountDeletionStoragePending()).toBe(false);
    markAccountDeletionStoragePending();
    expect(sessionStorageMock.getItem(ACCOUNT_DELETION_STORAGE_PENDING_KEY)).toBe("1");
    expect(consumeAccountDeletionStoragePending()).toBe(true);
    expect(consumeAccountDeletionStoragePending()).toBe(false);
  });

  it("préfère l’échec de déconnexion locale au message de succès", () => {
    markAccountDeletionSuccess();
    markAccountDeletionLocalSignOutFailed();
    expect(consumeAccountDeletionAuthNotice()).toBe("local_signout_failed");
    expect(sessionStorageMock.getItem(ACCOUNT_DELETION_SUCCESS_KEY)).toBe("1");
    expect(consumeAccountDeletionAuthNotice()).toBe("success");
    expect(consumeAccountDeletionAuthNotice()).toBe(null);
  });

  it("annonce un nettoyage photos encore en attente sans le présenter comme terminé", () => {
    markAccountDeletionStoragePending();
    expect(consumeAccountDeletionAuthNotice()).toBe("storage_pending");
    expect(consumeAccountDeletionAuthNotice()).toBe(null);
  });
});
