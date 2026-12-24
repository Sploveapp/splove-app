import { memo } from "react";
import { sportPracticeLevelFilledCount } from "../../lib/sportPracticeLevel";
import type { SportPracticeLevel } from "../../lib/sportPracticeLevel";
import { sportEmojiHint } from "../../lib/chatActivity";
import { sportPictogramForSlug } from "../../lib/onboardingSportsQuickPick";
import { discoverSportAccentColor } from "../../lib/discoverSportAccentColor";

const EMPTY_DOT = "rgba(120,120,128,0.35)";

function sportEmojiForRow(slug: string | null | undefined, label: string): string {
  const slugEmoji = sportPictogramForSlug(slug);
  return slugEmoji !== "◆" ? slugEmoji : sportEmojiHint(label);
}

export type DiscoverSportLevelRowProps = {
  label: string;
  slug?: string | null;
  level: SportPracticeLevel | null;
  shared?: boolean;
  size?: "default" | "lg";
};

export const DiscoverSportLevelRow = memo(function DiscoverSportLevelRow({
  label,
  slug,
  level,
  size = "default",
}: DiscoverSportLevelRowProps) {
  const filled = sportPracticeLevelFilledCount(level);
  const accent = discoverSportAccentColor(slug, label);
  const pictogram = sportEmojiForRow(slug, label);
  const labelClass = size === "lg" ? "text-[16px]" : "text-[15px]";
  const emojiClass = size === "lg" ? "text-[16px]" : "text-[15px]";

  const rowClass =
    size === "lg"
      ? "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-0"
      : "flex items-center justify-between gap-2.5 py-0";

  return (
    <div className={rowClass}>
      <span className="flex min-w-0 items-center gap-1.5 font-semibold leading-tight text-app-text">
        <span className={`shrink-0 leading-none ${emojiClass}`} aria-hidden>
          {pictogram}
        </span>
        <span className={`truncate ${labelClass}`}>{label}</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1" aria-hidden>
        {Array.from({ length: 5 }, (_, index) => (
          <span
            key={index}
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: index < filled ? accent : EMPTY_DOT }}
          />
        ))}
      </span>
    </div>
  );
});
