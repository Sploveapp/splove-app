import { useEffect, useState } from "react";

/**
 * Espace occupé par le clavier iOS / mobile (visualViewport).
 * 0 quand le clavier est fermé — le composer remonte au-dessus du clavier à l’ouverture.
 */
export function useVisualViewportKeyboardInset(): number {
  const [insetPx, setInsetPx] = useState(0);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const sync = () => {
      const gap = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      setInsetPx(gap);
    };

    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, []);

  return insetPx;
}
