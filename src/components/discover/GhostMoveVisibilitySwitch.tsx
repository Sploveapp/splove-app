import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { shouldSendGhostVisibilityChange } from "../../lib/ghostMoveVisibility";
import {
  SploveMoveDiscreetEyeIcon,
  SploveMoveVisibleEyeIcon,
} from "../splovePlus/SplovePlusIcons";

const ROSE = "#FF1E2D";
const MUTED = "rgba(255,255,255,0.38)";

type GhostMoveVisibilitySwitchProps = {
  visible: boolean;
  disabled?: boolean;
  /** Crédit disponible et fenêtre absente : un second Discret ouvre les 24 h. */
  creditReady?: boolean;
  visibleLabel: string;
  discreetLabel: string;
  onChange: (visible: boolean) => void;
};

export function GhostMoveVisibilitySwitch({
  visible,
  disabled = false,
  creditReady = false,
  visibleLabel,
  discreetLabel,
  onChange,
}: GhostMoveVisibilitySwitchProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragStartXRef = useRef<number | null>(null);
  const dragVisibleRef = useRef<boolean>(visible);
  const [dragging, setDragging] = useState(false);

  const commit = useCallback(
    (nextVisible: boolean) => {
      if (disabled) return;
      if (
        !shouldSendGhostVisibilityChange({
          storedVisible: visible,
          nextVisible,
          creditReady,
        })
      ) {
        return;
      }
      onChange(nextVisible);
    },
    [creditReady, disabled, onChange, visible],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    dragStartXRef.current = e.clientX;
    dragVisibleRef.current = visible;
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging || dragStartXRef.current == null || !trackRef.current) return;
    const dx = e.clientX - dragStartXRef.current;
    const threshold = Math.min(36, trackRef.current.offsetWidth * 0.18);
    if (Math.abs(dx) < threshold) return;
    dragVisibleRef.current = dx > 0;
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    dragStartXRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    commit(dragVisibleRef.current);
  };

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label={`${visibleLabel} / ${discreetLabel}`}
      className={`relative mx-auto flex w-full max-w-[15.5rem] select-none rounded-full border border-white/[0.08] bg-app-card/90 p-0.5 shadow-sm ring-1 ring-white/[0.04] ${
        disabled ? "opacity-60" : ""
      }`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0.5 w-[calc(50%-2px)] rounded-full bg-[#FF1E2D]/[0.14] ring-1 ring-[#FF1E2D]/25 transition-transform duration-200 ease-out"
        style={{
          transform: visible ? "translateX(2px)" : "translateX(calc(100% + 2px))",
        }}
      />

      <button
        type="button"
        disabled={disabled}
        aria-pressed={visible}
        onClick={() => commit(true)}
        className="relative z-[1] flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-[11px] font-semibold tracking-tight transition-colors"
        style={{ color: visible ? ROSE : MUTED }}
      >
        <SploveMoveVisibleEyeIcon size={15} color={visible ? ROSE : MUTED} />
        <span>{visibleLabel}</span>
      </button>

      <button
        type="button"
        disabled={disabled}
        aria-pressed={!visible}
        onClick={() => commit(false)}
        className="relative z-[1] flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-[11px] font-semibold tracking-tight transition-colors"
        style={{ color: !visible ? ROSE : MUTED }}
      >
        <SploveMoveDiscreetEyeIcon size={15} color={!visible ? ROSE : MUTED} />
        <span>{discreetLabel}</span>
      </button>
    </div>
  );
}
