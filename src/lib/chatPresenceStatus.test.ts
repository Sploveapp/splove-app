import { describe, expect, it } from "vitest";
import {
  CHAT_MESSAGES_SCROLL_SAFETY_MARGIN_PX,
  resolveChatConversationInsets,
} from "./chatPresenceStatus";

describe("resolveChatConversationInsets", () => {
  it("sans bottom nav : shell padding 0, safe area sur le composer", () => {
    const layout = resolveChatConversationInsets({
      keyboardOpen: false,
      keyboardHeightPx: 0,
    });
    expect(layout.shellPaddingBottomPx).toBe(0);
    expect(layout.composerPaddingBottom).toContain("safe-area-inset-bottom");
    expect(layout.messagesScrollPaddingBottomPx).toBe(CHAT_MESSAGES_SCROLL_SAFETY_MARGIN_PX);
  });

  it("remonte le shell au-dessus du clavier", () => {
    const layout = resolveChatConversationInsets({
      keyboardOpen: true,
      keyboardHeightPx: 280,
    });
    expect(layout.shellPaddingBottomPx).toBe(280);
    expect(layout.messagesScrollPaddingBottomPx).toBe(CHAT_MESSAGES_SCROLL_SAFETY_MARGIN_PX);
  });
});
