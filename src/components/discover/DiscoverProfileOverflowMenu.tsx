import { Lock } from "lucide-react";
import { useRef } from "react";
import { IconBanSoft, IconChatBubble } from "../ui/Icon";
import { BLOCK_PROFILE_LINK_LABEL } from "../../constants/copy";
import { isCoupFrancEnabled } from "../../constants/coupFrancFlags";
import { logCoupFranc } from "../../lib/coupFrancDebug";
import type { CoupFrancAccessReason, CoupFrancMenuState } from "../../lib/coupFrancAccess";

export type CoupFrancTapDebug = {
  profileId: string;
  menuState: CoupFrancMenuState;
  canSend: boolean | null;
  remainingCredits: number | null;
  reason: CoupFrancAccessReason | null;
  accessPending: boolean;
};

export type DiscoverProfileOverflowMenuProps = {
  profileId: string;
  coupFrancMenuState: CoupFrancMenuState;
  coupFrancTapDebug?: CoupFrancTapDebug;
  onCoupFrancAction: () => void;
  onBlock: () => void | Promise<void>;
  onReportPhoto: () => void;
  t: (key: string) => string;
};

/**
 * Entrées du menu ⋯ photo Discover — ordre fixe :
 * 1. Coup franc (si flag actif) · 2. séparateur · 3. Ne plus voir · 4. Signaler cette photo
 */
export function DiscoverProfileOverflowMenu({
  profileId,
  coupFrancMenuState,
  coupFrancTapDebug,
  onCoupFrancAction,
  onBlock,
  onReportPhoto,
  t,
}: DiscoverProfileOverflowMenuProps) {
  const coupFrancEnabled = isCoupFrancEnabled();
  const lastCoupFrancTapRef = useRef(0);

  const handleCoupFrancPress = (
    e: React.MouseEvent<HTMLButtonElement> | React.PointerEvent<HTMLButtonElement> | React.TouchEvent<HTMLButtonElement>,
  ) => {
    console.log("[COUP_FRANC] TAP STATE", {
      profileId,
      menuState: coupFrancTapDebug?.menuState ?? coupFrancMenuState,
      canSend: coupFrancTapDebug?.canSend ?? null,
      remainingCredits: coupFrancTapDebug?.remainingCredits ?? null,
      reason: coupFrancTapDebug?.reason ?? null,
      accessPending: coupFrancTapDebug?.accessPending ?? false,
    });
    e.stopPropagation();
    const now = Date.now();
    if (now - lastCoupFrancTapRef.current < 400) return;
    lastCoupFrancTapRef.current = now;
    if (coupFrancMenuState === "unavailable") {
      console.log("[COUP_FRANC] ERROR: tap ignored — menuState", coupFrancMenuState);
      return;
    }
    logCoupFranc("button pressed", { menuState: coupFrancMenuState });
    onCoupFrancAction();
  };

  const logAlreadySentTap = () => {
    console.log("[COUP_FRANC] TAP STATE", {
      profileId,
      menuState: coupFrancTapDebug?.menuState ?? coupFrancMenuState,
      canSend: coupFrancTapDebug?.canSend ?? null,
      remainingCredits: coupFrancTapDebug?.remainingCredits ?? null,
      reason: coupFrancTapDebug?.reason ?? null,
      accessPending: coupFrancTapDebug?.accessPending ?? false,
    });
  };

  return (
    <>
      {coupFrancEnabled ? (
        <>
          {coupFrancMenuState === "already_sent" ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm text-app-muted hover:bg-app-border"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                logAlreadySentTap();
                onCoupFrancAction();
              }}
            >
              <IconChatBubble size={18} className="shrink-0 opacity-60" />
              <span className="block font-medium">{t("coup_franc.menu_already_sent")}</span>
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              aria-label={t("coup_franc.menu_send_aria")}
              aria-disabled={coupFrancMenuState === "unavailable"}
              className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-app-text hover:bg-app-border ${
                coupFrancMenuState === "unavailable" || coupFrancMenuState === "loading"
                  ? "cursor-default opacity-70"
                  : ""
              }`}
              onTouchEnd={(e) => handleCoupFrancPress(e)}
              onPointerDown={(e) => handleCoupFrancPress(e)}
              onClick={(e) => handleCoupFrancPress(e)}
            >
              <IconChatBubble size={18} className="shrink-0 text-[#FF1E2D]" />
              <span className="min-w-0 flex-1">
                <span className="block">{t("coup_franc.menu_send")}</span>
                <span className="block text-[11px] font-normal text-[#FF1E2D]/85">
                  {t("coup_franc.menu_subtitle")}
                </span>
              </span>
              {coupFrancMenuState === "no_credits" ? (
                <Lock size={16} className="shrink-0 text-app-muted" aria-hidden />
              ) : null}
            </button>
          )}
          <div className="my-1 h-px bg-app-border/80" role="separator" />
        </>
      ) : null}
      <button
        type="button"
        role="menuitem"
        className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-app-text hover:bg-app-border"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => void onBlock()}
      >
        <IconBanSoft size={18} className="shrink-0 text-app-muted" />
        {BLOCK_PROFILE_LINK_LABEL}
      </button>
      <button
        type="button"
        role="menuitem"
        className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-app-text hover:bg-app-border"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onReportPhoto}
      >
        {t("report_photo")}
      </button>
    </>
  );
}
