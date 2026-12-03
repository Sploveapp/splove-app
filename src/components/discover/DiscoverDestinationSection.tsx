import { formatCityDisplay } from "../../lib/formatCityDisplay";
import { shouldOfferDestinationEntry } from "../../lib/travelDestinationDecision";
import type { useTravelDestination } from "../../hooks/useTravelDestination";
import { useTranslation } from "../../i18n/useTranslation";
import { SploveDestinationIcon } from "../splovePlus/SplovePlusIcons";

type TravelDestinationHook = ReturnType<typeof useTravelDestination>;

type DiscoverDestinationSectionProps = {
  dest: TravelDestinationHook;
  sheetOpen: boolean;
  onOpen: () => void;
};

export function DiscoverDestinationSection({
  dest,
  sheetOpen,
  onOpen,
}: DiscoverDestinationSectionProps) {
  const { t } = useTranslation();

  if (
    !shouldOfferDestinationEntry({
      commerciallySuspended: dest.access.commerciallySuspended,
      entitled: dest.access.entitled,
      enabled: dest.state.enabled,
    })
  ) {
    return null;
  }

  if (dest.loading) {
    return (
      <div
        className="mx-auto w-full max-w-[21rem] rounded-2xl border border-app-border/90 bg-app-card/80 px-3 py-3 text-left"
        aria-busy="true"
      />
    );
  }

  const accent = "#ffb3bc";
  const active = dest.searchActive;
  const city = formatCityDisplay(dest.state.city);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      aria-haspopup="dialog"
      aria-expanded={sheetOpen}
      className="mx-auto flex w-full max-w-[21rem] items-start gap-2.5 rounded-2xl border border-app-border/90 bg-app-card/80 px-3 py-3 text-left shadow-sm ring-1 ring-white/[0.04] transition hover:border-app-border hover:bg-app-border/20"
    >
      <span className="mt-0.5 shrink-0" style={{ color: accent }} aria-hidden>
        <SploveDestinationIcon color={accent} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-wide text-app-text/95">
          {t("destination.title")}
        </p>
        {active ? (
          <>
            <p className="mt-1 text-[12px] font-semibold leading-snug text-[#ffb3bc]">
              {t("destination.active_badge")}
            </p>
            <p className="mt-0.5 text-[12px] leading-snug text-app-text">
              {t("destination.active_summary", {
                city: city || t("destination.title"),
                radius: dest.state.radiusKm,
              })}
            </p>
          </>
        ) : city ? (
          <p className="mt-1 text-[12px] leading-snug text-app-muted">
            {t("destination.active_summary", { city, radius: dest.state.radiusKm })}
          </p>
        ) : (
          <p className="mt-1 text-[12px] leading-snug text-app-muted">{t("destination.tagline")}</p>
        )}
      </div>
    </button>
  );
}
