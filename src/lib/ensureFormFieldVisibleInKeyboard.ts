const SAFE_TOP_PX = 12;
const SAFE_BOTTOM_GAP_PX = 12;

function isFormField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}

/**
 * Fait défiler le conteneur pour garder le champ actif (et le bouton submit si possible)
 * au-dessus du clavier — sans valeurs codées en dur.
 */
export function ensureFormFieldVisibleInKeyboard(
  scrollContainer: HTMLElement,
  focusedEl: HTMLElement,
  keyboardHeight: number,
): void {
  if (keyboardHeight <= 0) return;

  const containerRect = scrollContainer.getBoundingClientRect();
  const visibleBottom = Math.min(
    window.innerHeight - keyboardHeight - SAFE_BOTTOM_GAP_PX,
    containerRect.bottom - SAFE_BOTTOM_GAP_PX,
  );

  const focusRect = focusedEl.getBoundingClientRect();

  if (focusRect.bottom > visibleBottom) {
    scrollContainer.scrollTop += focusRect.bottom - visibleBottom;
  }

  const updatedFocusRect = focusedEl.getBoundingClientRect();
  if (updatedFocusRect.top < SAFE_TOP_PX) {
    scrollContainer.scrollTop -= SAFE_TOP_PX - updatedFocusRect.top;
  }

  const form = focusedEl.closest("form");
  const submitBtn = form?.querySelector('button[type="submit"]') as HTMLElement | null;
  if (!submitBtn) return;

  const submitRect = submitBtn.getBoundingClientRect();
  if (submitRect.bottom <= visibleBottom) return;

  const extraScroll = submitRect.bottom - visibleBottom;
  const focusAfter = focusedEl.getBoundingClientRect();
  if (focusAfter.top - extraScroll >= SAFE_TOP_PX) {
    scrollContainer.scrollTop += extraScroll;
  }
}

/** Scroll le champ actif dans le conteneur si c'est un input/textarea. */
export function ensureActiveFormFieldVisibleInKeyboard(
  scrollContainer: HTMLElement,
  keyboardHeight: number,
): void {
  const active = document.activeElement;
  if (!isFormField(active)) return;
  ensureFormFieldVisibleInKeyboard(scrollContainer, active, keyboardHeight);
}
