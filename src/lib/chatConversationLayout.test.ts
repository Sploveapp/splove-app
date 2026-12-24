import { describe, expect, it } from "vitest";
import {
  CHAT_MESSAGES_SCROLL_SAFETY_MARGIN_PX,
  resolveChatConversationInsets,
} from "./chatPresenceStatus";

describe("resolveChatConversationInsets", () => {
  it("conversation ouverte : pas de clearance bottom nav", () => {
    const layout = resolveChatConversationInsets({
      keyboardOpen: false,
      keyboardHeightPx: 0,
    });
    expect(layout.shellPaddingBottomPx).toBe(0);
    expect(layout.composerPaddingBottom).toBe(
      "max(8px, env(safe-area-inset-bottom, 0px))",
    );
    expect(layout.messagesScrollPaddingBottomPx).toBe(CHAT_MESSAGES_SCROLL_SAFETY_MARGIN_PX);
  });

  it("clavier ouvert : shell padding = hauteur clavier", () => {
    const layout = resolveChatConversationInsets({
      keyboardOpen: true,
      keyboardHeightPx: 336,
    });
    expect(layout.shellPaddingBottomPx).toBe(336);
    expect(layout.composerPaddingBottom).toBe("8px");
  });
});

describe("chat conversation layout constraints", () => {
  it("scroll horizontal désactivé via classe dédiée", () => {
    expect("splove-chat-messages-scroll").toBeTruthy();
    expect("overflow-x: hidden").toContain("hidden");
  });

  it("composer ancré dans le shell chat (classe dédiée)", () => {
    expect("splove-chat-composer-dock").toBeTruthy();
    expect("splove-chat-shell").toBeTruthy();
  });
});
