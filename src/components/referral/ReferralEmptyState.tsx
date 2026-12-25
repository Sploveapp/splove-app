import { useNavigate } from "react-router-dom";
import type { Language } from "../../i18n";
import { useTranslation } from "../../i18n/useTranslation";
import { BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";

export function ReferralEmptyState(_props: { language: Language }) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  return (
    <div className="mt-8 rounded-3xl border border-app-border bg-app-card px-4 pb-6 pt-5">
      <h2 className="text-center text-[17px] font-bold text-app-text">{t("growth_invite_title")}</h2>
      <p className="mt-3 text-center text-[15px] leading-relaxed text-app-muted">{t("growth_invite_sub")}</p>
      <button type="button" onClick={() => navigate("/invite")}
        className="mt-5 w-full rounded-2xl py-3.5 text-[16px] font-bold"
        style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}>
        {t("invite_friend_header")}
      </button>
    </div>
  );
}
