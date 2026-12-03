/** Distance max au bas du fil pour considérer l'utilisateur « collé en bas ». */
export const CHAT_NEAR_BOTTOM_THRESHOLD_PX = 120;

export function isChatScrollNearBottom(
  scrollEl: HTMLElement,
  thresholdPx: number = CHAT_NEAR_BOTTOM_THRESHOLD_PX,
): boolean {
  const distance = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
  return distance <= thresholdPx;
}

export function scrollChatMessagesToBottom(
  scrollEl: HTMLElement,
  behavior: ScrollBehavior = "auto",
): void {
  const top = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
  scrollEl.scrollTo({ top, behavior });
}

export type ScheduleChatScrollAfterLayoutOptions = {
  behavior?: ScrollBehavior;
  /** Éléments hors fil dont le resize modifie la hauteur utile (carte rencontre, composer). */
  extraObserved?: HTMLElement[];
  /** Attente entre deux mesures après resize / mutation. */
  settleDelayMs?: number;
};

/**
 * Scroll en bas après stabilisation du layout (ResizeObserver + mutations + images).
 * Retourne une fonction d'annulation.
 */
export function scheduleChatScrollToBottomAfterLayout(
  scrollEl: HTMLElement,
  options: ScheduleChatScrollAfterLayoutOptions = {},
): () => void {
  const behavior = options.behavior ?? "auto";
  const extraObserved = options.extraObserved ?? [];
  const settleDelayMs = options.settleDelayMs ?? 48;

  let cancelled = false;
  let settleTimer: number | null = null;
  let rafId = 0;

  const performScroll = () => {
    if (cancelled) return;
    scrollChatMessagesToBottom(scrollEl, behavior);
  };

  const bump = () => {
    if (cancelled) return;
    if (settleTimer != null) window.clearTimeout(settleTimer);
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(performScroll);
    settleTimer = window.setTimeout(performScroll, settleDelayMs);
  };

  const ro = new ResizeObserver(bump);
  ro.observe(scrollEl);
  for (const el of extraObserved) {
    if (el) ro.observe(el);
  }

  const onImageLoad = () => bump();
  const bindImages = () => {
    scrollEl.querySelectorAll("img").forEach((img) => {
      img.addEventListener("load", onImageLoad);
    });
  };

  const mo = new MutationObserver(() => {
    bindImages();
    bump();
  });
  mo.observe(scrollEl, { childList: true, subtree: true });
  bindImages();
  bump();

  const latePass1 = window.setTimeout(performScroll, 120);
  const latePass2 = window.setTimeout(performScroll, 320);

  return () => {
    cancelled = true;
    if (settleTimer != null) window.clearTimeout(settleTimer);
    window.clearTimeout(latePass1);
    window.clearTimeout(latePass2);
    cancelAnimationFrame(rafId);
    ro.disconnect();
    mo.disconnect();
    scrollEl.querySelectorAll("img").forEach((img) => {
      img.removeEventListener("load", onImageLoad);
    });
  };
}
