import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "../i18n/useTranslation";

/** Grille courte et lisible — pas de lib lourde, bundle minimal. */
const EMOJI_PICKER_GRID: readonly string[] = [
  "😀",
  "😊",
  "😂",
  "🥰",
  "😍",
  "🤩",
  "😎",
  "🙃",
  "😉",
  "🤗",
  "🙂",
  "😇",
  "🥲",
  "😘",
  "😋",
  "😏",
  "👍",
  "👎",
  "👌",
  "🤝",
  "🙏",
  "👋",
  "💪",
  "✌️",
  "❤️",
  "🧡",
  "💛",
  "💚",
  "💙",
  "💜",
  "🔥",
  "✨",
  "🎉",
  "💯",
  "⚽",
  "🏀",
  "🎾",
  "🏃",
  "🚴",
  "🧘",
  "☀️",
  "🌙",
  "⭐",
  "💬",
  "🙌",
  "👀",
  "💦",
  "🎯",
];

type Props = {
  disabled?: boolean;
  /** Insère l’emoji dans le message ; le texte existant est conservé côté parent. */
  onEmojiSelect: (emoji: string) => void;
};

type PanelPos = { left: number; bottom: number; width: number };

/**
 * Bouton emoji + popover en portal (évite le clipping du composer / overflow iOS).
 */
export function ChatEmojiPicker({ disabled, onEmojiSelect }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [panelPos, setPanelPos] = useState<PanelPos | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const syncPanelPos = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const width = Math.min(280, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
    const bottom = window.innerHeight - rect.top + 8;
    setPanelPos({ left, bottom, width });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    syncPanelPos();
    window.addEventListener("resize", syncPanelPos);
    window.addEventListener("scroll", syncPanelPos, true);
    return () => {
      window.removeEventListener("resize", syncPanelPos);
      window.removeEventListener("scroll", syncPanelPos, true);
    };
  }, [open, syncPanelPos]);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (buttonRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const panel =
    open && panelPos && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={t("chat_emoji_picker_aria")}
            className="fixed z-[120] rounded-2xl border border-app-border/95 bg-app-card p-2 shadow-xl ring-1 ring-black/20"
            style={{
              left: panelPos.left,
              bottom: panelPos.bottom,
              width: panelPos.width,
            }}
          >
            <div className="max-h-[min(40vh,220px)] overflow-y-auto overscroll-contain pr-0.5">
              <div className="grid grid-cols-8 gap-0.5">
                {EMOJI_PICKER_GRID.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-[1.15rem] leading-none transition hover:bg-app-border active:scale-95"
                    onClick={() => {
                      onEmojiSelect(emoji);
                      setOpen(false);
                    }}
                    title={emoji}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t("chat_emoji_picker_open")}
        onClick={() => {
          if (disabled) return;
          setOpen((o) => !o);
        }}
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[20px] leading-none text-app-text transition hover:bg-app-border/60 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF1E2D]/25"
      >
        <span aria-hidden>😊</span>
      </button>
      {panel}
    </>
  );
}
