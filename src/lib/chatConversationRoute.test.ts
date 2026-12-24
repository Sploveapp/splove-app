import { describe, expect, it, vi } from "vitest";
import {
  isChatConversationRoute,
  MESSAGES_LIST_ROUTE,
  navigateBackToMessagesList,
  navigateMatchBack,
  navigateToMoveHome,
  resolveMatchReturnTo,
} from "./chatConversationRoute";

describe("isChatConversationRoute", () => {
  it("détecte /chat/:conversationId", () => {
    expect(isChatConversationRoute("/chat/abc-123")).toBe(true);
    expect(isChatConversationRoute("/chat/uuid-here")).toBe(true);
  });

  it("exclut la liste Messages et les autres routes", () => {
    expect(isChatConversationRoute("/messages")).toBe(false);
    expect(isChatConversationRoute("/move")).toBe(false);
    expect(isChatConversationRoute("/chat")).toBe(false);
    expect(isChatConversationRoute("/chat/abc/extra")).toBe(false);
  });
});

describe("navigateBackToMessagesList", () => {
  it("utilise history.back si fromMessagesList", () => {
    const navigate = vi.fn();
    navigateBackToMessagesList(navigate, {
      pathname: "/chat/1",
      state: { fromMessagesList: true },
      key: "k",
      search: "",
      hash: "",
    });
    expect(navigate).toHaveBeenCalledWith(-1);
  });

  it("redirige vers /messages sinon", () => {
    const navigate = vi.fn();
    navigateBackToMessagesList(navigate, {
      pathname: "/chat/1",
      state: null,
      key: "k",
      search: "",
      hash: "",
    });
    expect(navigate).toHaveBeenCalledWith(MESSAGES_LIST_ROUTE);
  });
});

describe("navigateToMoveHome", () => {
  it("remplace l’historique par /move", () => {
    const navigate = vi.fn();
    navigateToMoveHome(navigate);
    expect(navigate).toHaveBeenCalledWith("/move", { replace: true });
  });
});

describe("resolveMatchReturnTo", () => {
  it("accepte /notifications", () => {
    expect(resolveMatchReturnTo("/notifications")).toBe("/notifications");
  });

  it("rejette les routes externes ou invalides", () => {
    expect(resolveMatchReturnTo("https://evil.test")).toBeNull();
    expect(resolveMatchReturnTo("/chat/abc")).toBeNull();
  });
});

describe("navigateMatchBack", () => {
  it("revient vers returnTo autorisé avec replace", () => {
    const navigate = vi.fn();
    navigateMatchBack(navigate, "/notifications");
    expect(navigate).toHaveBeenCalledWith("/notifications", { replace: true });
  });

  it("fallback /move si returnTo absent ou invalide", () => {
    const navigate = vi.fn();
    navigateMatchBack(navigate, undefined);
    expect(navigate).toHaveBeenCalledWith("/move", { replace: true });
    navigate.mockClear();
    navigateMatchBack(navigate, "/chat/dead-end");
    expect(navigate).toHaveBeenCalledWith("/move", { replace: true });
  });
});
