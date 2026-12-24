import { describe, expect, it } from "vitest";
import {
  CHAT_NEAR_BOTTOM_THRESHOLD_PX,
  isChatScrollNearBottom,
  scrollChatMessagesToBottom,
} from "./chatMessagesScroll";

function mockScrollEl(partial: {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}): HTMLElement {
  let top = partial.scrollTop;
  return {
    scrollHeight: partial.scrollHeight,
    clientHeight: partial.clientHeight,
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      top = value;
    },
    scrollTo: (x: number | ScrollToOptions, y?: number) => {
      if (typeof x === "object") {
        top = x.top ?? top;
        return;
      }
      top = y ?? 0;
    },
  } as unknown as HTMLElement;
}

describe("chatMessagesScroll", () => {
  it("isChatScrollNearBottom respecte le seuil", () => {
    const near = mockScrollEl({ scrollHeight: 1000, clientHeight: 400, scrollTop: 520 });
    expect(isChatScrollNearBottom(near, CHAT_NEAR_BOTTOM_THRESHOLD_PX)).toBe(true);

    const far = mockScrollEl({ scrollHeight: 1000, clientHeight: 400, scrollTop: 200 });
    expect(isChatScrollNearBottom(far, CHAT_NEAR_BOTTOM_THRESHOLD_PX)).toBe(false);
  });

  it("scrollChatMessagesToBottom positionne scrollTop au bas du contenu", () => {
    const el = mockScrollEl({ scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
    scrollChatMessagesToBottom(el);
    expect(el.scrollTop).toBe(600);
  });
});
