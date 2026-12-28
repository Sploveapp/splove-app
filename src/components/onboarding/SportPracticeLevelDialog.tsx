import { useEffect, useRef } from "react";
import { useTranslation } from "../../i18n/useTranslation";
import { BRAND_BG, APP_BORDER, APP_CARD, TEXT_ON_BRAND } from "../../constants/theme";
import {
  SPORT_PRACTICE_LEVELS,
  sportPracticeLevelI18nKey,
  type SportPracticeLevel,
} from "../../lib/sportPracticeLevel";

type Props = {
  sportName: string;
  pictogram: string;
  value: SportPracticeLevel | null;
  onDismiss: () => void;
  onChoose: (level: SportPracticeLevel) => void;
};

export function SportPracticeLevelDialog({
  sportName, pictogram, value, onDismiss, onChoose,
}: Props) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="sport-level-dialog-title"
      onCancel={event => {
        event.preventDefault();
        onDismiss();
      }}
      className="m-auto w-11/12 max-w-sm rounded-3xl border border-app-border bg-app-card p-5 text-app-text shadow-2xl backdrop:bg-black/75"
    >
      <div className="space-y-4">
        <h2 id="sport-level-dialog-title"
          className="text-center text-xl font-bold">
          <span aria-hidden>{pictogram} </span>{sportName}
        </h2>

        <p className="text-center text-sm text-app-muted">
          {t("onboarding_sport_level_question")}
        </p>

        <div className="grid grid-cols-2 gap-2">
          {SPORT_PRACTICE_LEVELS.map(level => (
            <button
              key={level}
              type="button"
              aria-pressed={value === level}
              onClick={() => onChoose(level)}
              className="min-h-12 rounded-xl border-2 px-2 py-3 text-sm font-semibold"
              style={{
                background: value === level ? BRAND_BG : APP_CARD,
                borderColor: value === level ? BRAND_BG : APP_BORDER,
                color: value === level ? TEXT_ON_BRAND : undefined,
              }}
            >
              {t(sportPracticeLevelI18nKey(level))}
            </button>
          ))}
        </div>

        <button type="button" onClick={onDismiss}
          className="min-h-11 w-full rounded-xl border border-app-border font-semibold text-app-muted">
          {t("cancel")}
        </button>
      </div>
    </dialog>
  );
}
