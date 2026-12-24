import { useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { useKeyboardState } from "../../hooks/useKeyboardState";
import { CHAT_KEYBOARD_OPEN_THRESHOLD_PX } from "../../lib/chatConversationKeyboardShell";
import {
  COUP_FRANC_MAX_LEN,
  isCoupFrancMessageSubmittable,
  validateCoupFrancMessage,
} from "../../lib/coupFrancMessage";

const KEYBOARD_BOTTOM_GAP_PX = 10;
const MODAL_HOST_TOP_PX = 40;
const MODAL_Z_INDEX = 100;

type VisualViewportBox = {
  height: number;
  offsetTop: number;
};

function readVisualViewportBox(): VisualViewportBox {
  if (typeof window === "undefined") {
    return { height: 0, offsetTop: 0 };
  }
  const viewport = window.visualViewport;
  if (!viewport) {
    return { height: window.innerHeight, offsetTop: 0 };
  }
  return {
    height: Math.round(viewport.height),
    offsetTop: Math.round(viewport.offsetTop),
  };
}

function useVisualViewportBox(active: boolean): VisualViewportBox {
  const [box, setBox] = useState<VisualViewportBox>(() => readVisualViewportBox());

  useEffect(() => {
    if (!active) return;

    const sync = () => setBox(readVisualViewportBox());

    sync();
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", sync);
    viewport?.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    return () => {
      viewport?.removeEventListener("resize", sync);
      viewport?.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, [active]);

  return box;
}

function resolveKeyboardInsetPx(
  keyboardHeightPx: number,
  viewport: VisualViewportBox,
): number {
  if (typeof window === "undefined") return 0;

  const visualGap = Math.max(
    0,
    Math.round(window.innerHeight - viewport.height - viewport.offsetTop),
  );
  const inset = Math.max(keyboardHeightPx, visualGap);
  return inset >= CHAT_KEYBOARD_OPEN_THRESHOLD_PX ? inset : 0;
}

type CoupFrancComposerModalProps = {
  open: boolean;
  remainingCredits: number;
  recipientFirstName?: string | null;
  recipientPhotoUrl?: string | null;
  onClose: () => void;
  onSubmit: (message: string) => Promise<void>;
  title: string;
  description: string;
  placeholder: string;
  submitLabel: string;
  cancelLabel: string;
  errEmpty: string;
  errTooLong: string;
  errUrl: string;
  errGeneric: string;
  charCounterLabel: string;
};

export function CoupFrancComposerModal({
  open,
  remainingCredits,
  recipientFirstName,
  recipientPhotoUrl,
  onClose,
  onSubmit,
  title,
  description,
  placeholder,
  submitLabel,
  cancelLabel,
  errEmpty,
  errTooLong,
  errUrl,
  errGeneric,
  charCounterLabel,
}: CoupFrancComposerModalProps) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const counterId = useId();
  const { keyboardOpen, keyboardHeight } = useKeyboardState({ hideOnDidHide: true });
  const viewport = useVisualViewportBox(open);

  useEffect(() => {
    if (!open) {
      setValue("");
      setError(null);
      setBusy(false);
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest("[data-coup-franc-composer-root]")) {
        active.blur();
      }
    }
  }, [open]);

  const keyboardInsetPx = resolveKeyboardInsetPx(keyboardHeight, viewport);
  const effectiveKeyboardInsetPx = Math.max(
    keyboardInsetPx,
    keyboardOpen && keyboardHeight > 0 ? keyboardHeight : 0,
  );
  const keyboardVisible = effectiveKeyboardInsetPx > 0;
  const layoutHeightPx = typeof window !== "undefined" ? window.innerHeight : 0;
  const hostTopPaddingPx = keyboardVisible
    ? Math.max(8, viewport.offsetTop + 8)
    : MODAL_HOST_TOP_PX;
  const hostPaddingBottomPx = keyboardVisible
    ? effectiveKeyboardInsetPx + KEYBOARD_BOTTOM_GAP_PX
    : undefined;
  const sheetMaxHeightPx = keyboardVisible
    ? Math.max(
        280,
        layoutHeightPx -
          effectiveKeyboardInsetPx -
          KEYBOARD_BOTTOM_GAP_PX -
          hostTopPaddingPx,
      )
    : undefined;

  const handleSubmit = useCallback(async () => {
    const validation = validateCoupFrancMessage(value);
    if (!validation.valid) {
      if (validation.errorKey === "empty") setError(errEmpty);
      else if (validation.errorKey === "too_long") setError(errTooLong);
      else if (validation.errorKey === "url") setError(errUrl);
      else if (validation.message) setError(validation.message);
      else setError(errGeneric);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onSubmit(value.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : errGeneric);
    } finally {
      setBusy(false);
    }
  }, [errEmpty, errGeneric, errTooLong, errUrl, onSubmit, value]);

  if (!open || typeof document === "undefined") return null;

  const len = value.length;
  const submittable = isCoupFrancMessageSubmittable(value, { busy, remainingCredits });
  const counterText = charCounterLabel
    .replace("{{current}}", String(len))
    .replace("{{max}}", String(COUP_FRANC_MAX_LEN));

  const profileBlock =
    recipientFirstName || recipientPhotoUrl ? (
      <div
        className={`flex flex-col items-center ${keyboardVisible ? "mt-2 gap-1.5" : "mt-3 gap-2"}`}
      >
        {recipientPhotoUrl ? (
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full ring-2 ring-[#FF1E2D]/30">
            <img
              src={recipientPhotoUrl}
              alt=""
              className="h-full w-full rounded-full object-cover"
            />
          </div>
        ) : (
          <div
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-app-border text-lg font-semibold text-app-muted ring-2 ring-[#FF1E2D]/20"
            aria-hidden
          >
            {(recipientFirstName ?? "?").slice(0, 1).toUpperCase()}
          </div>
        )}
        {recipientFirstName ? (
          <p className="text-sm font-medium text-app-text">{recipientFirstName}</p>
        ) : null}
      </div>
    ) : null;

  const handleValueChange = (next: string) => {
    if (next.length <= COUP_FRANC_MAX_LEN) {
      setValue(next);
    }
    setError(null);
  };

  const dismissFromBackdrop = (
    e: React.MouseEvent<HTMLDivElement> | React.PointerEvent<HTMLDivElement>,
  ) => {
    if (e.target === e.currentTarget) onClose();
  };

  const composerBlock = (
    <>
      <textarea
        className={`w-full resize-y rounded-xl border border-app-border bg-app-bg px-3 py-2.5 text-base text-app-text placeholder:text-app-muted/70 focus:outline-none focus:ring-2 focus:ring-[#FF1E2D]/40${
          keyboardVisible ? " min-h-[72px]" : " mt-4 min-h-[120px]"
        }`}
        value={value}
        onChange={(e) => handleValueChange(e.target.value)}
        placeholder={placeholder}
        maxLength={COUP_FRANC_MAX_LEN}
        aria-describedby={counterId}
        autoFocus
      />

      <div
        id={counterId}
        className="mt-1 flex justify-end text-[11px] text-app-muted"
        aria-live="polite"
      >
        <span>{counterText}</span>
      </div>

      {error ? (
        <p
          className="mt-2 rounded-lg border border-amber-500/20 bg-amber-950/30 px-2 py-1.5 text-[12px] text-amber-100/95"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <div className={`flex flex-col gap-2 sm:flex-row ${keyboardVisible ? "mt-3" : "mt-4"}`}>
        <button
          type="button"
          onClick={onClose}
          className="w-full rounded-xl border border-app-border py-2.5 text-sm font-medium text-app-text"
          disabled={busy}
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!submittable}
          className="w-full rounded-xl bg-[#FF1E2D] py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "…" : submitLabel}
        </button>
      </div>
    </>
  );

  return createPortal(
    <div data-coup-franc-composer-root>
      <div
        className={`fixed inset-0 flex bg-slate-950/60 px-3 pb-0 backdrop-blur-sm${
          keyboardVisible
            ? " flex-col justify-end"
            : " flex-col justify-end pt-10 sm:items-center sm:justify-center"
        }`}
        style={{
          zIndex: MODAL_Z_INDEX,
          paddingBottom: hostPaddingBottomPx,
          paddingTop: keyboardVisible ? hostTopPaddingPx : undefined,
          transition: keyboardVisible
            ? "padding-bottom 0.22s ease-out, padding-top 0.22s ease-out"
            : undefined,
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onPointerDown={dismissFromBackdrop}
        onMouseDown={dismissFromBackdrop}
      >
        {keyboardVisible ? (
          <div
            className="flex w-full max-w-md min-h-0 flex-col overflow-hidden rounded-t-3xl border border-app-border bg-app-card shadow-2xl sm:rounded-3xl"
            style={{ maxHeight: sheetMaxHeightPx }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-4 pb-1 pt-3">
              <h2 id={titleId} className="text-center text-base font-semibold text-app-text">
                {title}
              </h2>
              {profileBlock}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2 [-webkit-overflow-scrolling:touch]">
              <p className="text-center text-[13px] leading-snug text-app-muted">{description}</p>
            </div>
            <div className="shrink-0 px-4 pb-3 pt-2">
              {composerBlock}
            </div>
          </div>
        ) : (
          <div
            className="mb-safe w-full max-w-md rounded-t-3xl border border-app-border bg-app-card p-5 shadow-2xl sm:rounded-3xl"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id={titleId} className="text-center text-base font-semibold text-app-text">
              {title}
            </h2>
            {profileBlock}
            <p className="mt-2 text-center text-[13px] leading-snug text-app-muted">{description}</p>
            {composerBlock}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
