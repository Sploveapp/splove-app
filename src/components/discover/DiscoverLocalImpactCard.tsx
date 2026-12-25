import { useTranslation } from "../../i18n/useTranslation";

export function DiscoverLocalImpactCard({ onInviteClick }: { onInviteClick: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto mt-3 w-full max-w-[21rem] rounded-2xl border border-app-border bg-app-card px-3 py-3 text-left shadow-sm">
      <p className="text-[13px] font-bold text-app-text">{t("growth_invite_title")}</p>
      <p className="mt-1.5 text-[12px] leading-snug text-app-muted">{t("growth_invite_sub")}</p>
      <button type="button" onClick={onInviteClick}
        className="mt-3 w-full rounded-xl bg-[#FF1E2D] px-4 py-2.5 text-[13px] font-bold text-white transition hover:opacity-95">
        {t("invite_friend_header")}
      </button>
    </div>
  );
}
