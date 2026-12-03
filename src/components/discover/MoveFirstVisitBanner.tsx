import { memo, useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import {
  hasDismissedMoveFirstVisitBanner,
  markMoveFirstVisitBannerDismissed,
} from "../../lib/moveFirstVisitBannerStorage";

const AUTO_DISMISS_MS = 6000;

export type MoveFirstVisitBannerProps = {
  userId: string;
};

export const MoveFirstVisitBanner = memo(function MoveFirstVisitBanner({
  userId,
}: MoveFirstVisitBannerProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(
    () => !hasDismissedMoveFirstVisitBanner(userId),
  );

  const dismiss = useCallback(() => {
    markMoveFirstVisitBannerDismissed(userId);
    setVisible(false);
  }, [userId]);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(dismiss, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [visible, dismiss]);

  return (
    <AnimatePresence>
      {visible ? (
        <motion.div
          key="move-first-visit-banner"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.25 }}
          role="status"
          aria-live="polite"
          className="relative mb-1.5 rounded-2xl border border-[#E11D2E]/25 bg-gradient-to-br from-[#FF1E2D]/[0.08] to-app-card px-3.5 py-2.5 text-center shadow-sm ring-1 ring-white/[0.04]"
        >
          <button
            type="button"
            onClick={dismiss}
            className="absolute right-2 top-2 rounded-lg p-1 text-app-muted transition hover:bg-app-border/40 hover:text-app-text"
            aria-label={t("cancel")}
          >
            <X size={16} strokeWidth={2} aria-hidden />
          </button>
          <p className="pr-6 text-[13px] font-semibold leading-snug text-app-text sm:text-[14px]">
            {t("discover.firstVisitBannerTitle")}
          </p>
          <p className="mt-1 text-[12px] leading-snug text-app-muted sm:text-[13px]">
            {t("discover.firstVisitBannerBody")}
          </p>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
});
