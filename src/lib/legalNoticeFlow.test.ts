import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { LEGAL_NOTICE_DOCUMENT_FLOW_KEY } from "../constants/legalDocuments";
import {
  endLegalNoticeDocumentFlow,
  isLegalNoticeDocumentFlowActive,
  resolveLegalNoticePresentation,
  startLegalNoticeDocumentFlow,
} from "./legalNoticeFlow";

function createSessionStorageMock(): Storage {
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

describe("legalNoticeFlow", () => {
  const originalSessionStorage = globalThis.sessionStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: createSessionStorageMock(),
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: originalSessionStorage,
    });
  });

  it("ouvre le hub de documents depuis la modale", () => {
    expect(resolveLegalNoticePresentation({
      needsNotice: true,
      showHub: true,
      pathname: "/move",
      documentFlowActive: false,
    })).toBe("hub");

    expect(resolveLegalNoticePresentation({
      needsNotice: true,
      showHub: true,
      pathname: "/move",
      documentFlowActive: true,
    })).toBe("hub");
  });

  it("masque modale et hub pendant la consultation d’un document", () => {
    startLegalNoticeDocumentFlow();
    expect(sessionStorage.getItem(LEGAL_NOTICE_DOCUMENT_FLOW_KEY)).toBe("1");
    expect(isLegalNoticeDocumentFlowActive()).toBe(true);

    expect(resolveLegalNoticePresentation({
      needsNotice: true,
      showHub: true,
      pathname: "/cgu",
      documentFlowActive: true,
    })).toBe("hidden");

    expect(resolveLegalNoticePresentation({
      needsNotice: true,
      showHub: true,
      pathname: "/privacy",
      documentFlowActive: true,
    })).toBe("hidden");
  });

  it("revient à la modale après consultation des documents", () => {
    startLegalNoticeDocumentFlow();

    expect(resolveLegalNoticePresentation({
      needsNotice: true,
      showHub: false,
      pathname: "/move",
      documentFlowActive: true,
    })).toBe("modal");
  });

  it("termine le flux document à la reconnaissance", () => {
    startLegalNoticeDocumentFlow();
    endLegalNoticeDocumentFlow();
    expect(isLegalNoticeDocumentFlowActive()).toBe(false);
  });
});
