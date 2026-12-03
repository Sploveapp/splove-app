import { memo } from "react";
import type { SplovePlayIntentPresentation } from "../lib/splovePlay";

export type ReceivedPlayIntentCardProps = {
  presentation: SplovePlayIntentPresentation;
  className?: string;
};

/** Bulle système compacte — intention SPLove Play intégrée au fil (style Messenger). */
export const ReceivedPlayIntentCard = memo(function ReceivedPlayIntentCard({
  presentation,
  className = "",
}: ReceivedPlayIntentCardProps) {
  return (
    <div
      className={`chat-message-bubble w-full rounded-2xl border px-3 py-2 shadow-sm ${className}`}
      style={{
        borderColor: `rgba(${presentation.accentRgb}, 0.28)`,
        background: `rgba(${presentation.accentRgb}, 0.1)`,
      }}
      role="status"
    >
      <p className="text-[13px] font-semibold leading-snug text-app-text">
        <span aria-hidden>{presentation.emoji} </span>
        {presentation.title}
      </p>
      <p className="mt-0.5 text-[12px] leading-snug text-app-muted">{presentation.body}</p>
    </div>
  );
});
