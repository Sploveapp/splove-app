import { memo, useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { APP_TEXT_MUTED, BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";
import { DISCOVERY_RADIUS_KM_ALLOWED } from "../../constants/discoverGeo";
import { formatCityDisplay } from "../../lib/formatCityDisplay";
import { destinationSheetMode } from "../../lib/travelDestinationDecision";
import {
  formatDestinationSuggestionLabel,
  readableCityFromSuggestion,
  searchDestinationPlaces,
  type CitySearchSuggestion,
} from "../../lib/geocoding";
import type { useTravelDestination } from "../../hooks/useTravelDestination";
import { useVisualViewportKeyboardInset } from "../../hooks/useVisualViewportKeyboardInset";
import { useTranslation } from "../../i18n/useTranslation";
import { modalSheetHostClass } from "../../lib/nativeBottomNav";
import { SploveDestinationIcon } from "../splovePlus/SplovePlusIcons";

type TravelDestinationHook = ReturnType<typeof useTravelDestination>;

export type DiscoverDestinationSheetProps = {
  open: boolean;
  dest: TravelDestinationHook;
  onClose: () => void;
  onChanged?: () => void;
};

const ACCENT = "#ffb3bc";
const SEARCH_DEBOUNCE_MS = 450;
const SEARCH_MIN_CHARS = 2;

function destinationErrorText(
  message: string | null,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string | null {
  if (!message) return null;
  if (message === "entitlement_required") return t("destination.error_entitlement");
  if (message === "geocode_failed" || message === "invalid_coordinates") {
    return t("destination.error_geocode");
  }
  if (message === "invalid_city") return t("destination.error_city");
  return t("action_impossible");
}

export const DiscoverDestinationSheet = memo(function DiscoverDestinationSheet({
  open,
  dest,
  onClose,
  onChanged,
}: DiscoverDestinationSheetProps) {
  const { t, language } = useTranslation();
  const navigate = useNavigate();
  const keyboardHeight = useVisualViewportKeyboardInset();
  const keyboardOpen = keyboardHeight > 0;
  const titleId = useId();
  const [suggestions, setSuggestions] = useState<CitySearchSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !dest.saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open, dest.saving]);

  useEffect(() => {
    if (!open) {
      setSuggestions([]);
      setSuggestLoading(false);
      return;
    }
    dest.setMessage(null);
  }, [open, dest.setMessage]);

  const query = dest.draftCity.trim();
  const selectedCity = dest.selectedPlace?.city.trim() ?? "";

  useEffect(() => {
    if (!open || !dest.access.entitled) {
      setSuggestions([]);
      setSuggestLoading(false);
      return;
    }
    if (query.length < SEARCH_MIN_CHARS) {
      setSuggestions([]);
      setSuggestLoading(false);
      return;
    }
    if (selectedCity && selectedCity === query) {
      setSuggestions([]);
      setSuggestLoading(false);
      return;
    }
    const ac = new AbortController();
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setSuggestLoading(true);
        try {
          const rows = await searchDestinationPlaces(query, language, ac.signal);
          if (!cancelled) setSuggestions(rows);
        } finally {
          if (!cancelled) setSuggestLoading(false);
        }
      })();
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      ac.abort();
      window.clearTimeout(timer);
      setSuggestLoading(false);
    };
  }, [language, open, dest.access.entitled, query, selectedCity]);

  const openPurchase = useCallback(() => {
    onClose();
    navigate("/splove-plus", { state: { sploveHighlightFeature: "destination" } });
  }, [navigate, onClose]);

  const handleSelectSuggestion = useCallback(
    (sug: CitySearchSuggestion) => {
      dest.selectPlace({
        lat: sug.lat,
        lng: sug.lng,
        city: readableCityFromSuggestion(sug),
      });
      setSuggestions([]);
    },
    [dest],
  );

  const handleActivate = useCallback(async () => {
    if (dest.saving || !dest.access.entitled) return;
    const ok = await dest.activate();
    if (!ok) return;
    onClose();
    onChanged?.();
  }, [dest, onChanged, onClose]);

  const handleDeactivate = useCallback(async () => {
    if (dest.saving) return;
    const ok = await dest.deactivate();
    if (!ok) return;
    onClose();
    onChanged?.();
  }, [dest, onChanged, onClose]);

  if (typeof document === "undefined") return null;

  const errorText = destinationErrorText(dest.message, t);
  const selectedDisplayCity = formatCityDisplay(dest.selectedPlace?.city);
  const sheetMode = destinationSheetMode({
    entitled: dest.access.entitled,
    enabled: dest.state.enabled,
  });
  const rememberedCity = formatCityDisplay(dest.state.city);
  const hostPad =
    keyboardHeight > 0
      ? { paddingBottom: keyboardHeight }
      : undefined;
  const hostClass =
    keyboardHeight > 0
      ? "fixed inset-0 z-[100] flex items-end justify-center"
      : `fixed inset-0 z-[100] flex items-end justify-center ${modalSheetHostClass()}`;
  const sheetMaxHeight =
    keyboardOpen && keyboardHeight > 0
      ? `min(88dvh, calc(100dvh - ${keyboardHeight}px - env(safe-area-inset-top, 0px)))`
      : "min(88dvh, calc(100dvh - env(safe-area-inset-top, 0px)))";

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="splove-destination-sheet"
          className={hostClass}
          style={hostPad}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/55"
            aria-label={t("cancel")}
            disabled={dest.saving}
            onClick={() => {
              if (!dest.saving) onClose();
            }}
          />
          <motion.div
            className="relative flex w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] border border-app-border/80 bg-app-card px-5 pt-5 shadow-2xl ring-1 ring-white/[0.05]"
            style={{
              maxHeight: sheetMaxHeight,
              paddingBottom:
                keyboardHeight > 0 ? 12 : "max(20px, env(safe-area-inset-bottom))",
            }}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 340 }}
          >
            <div className="mx-auto mb-4 h-1 w-10 shrink-0 rounded-full bg-app-border/90" aria-hidden />
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
              <div className="flex items-center justify-center gap-2">
                <span style={{ color: ACCENT }} aria-hidden>
                  <SploveDestinationIcon color={ACCENT} size={22} />
                </span>
                <h2
                  id={titleId}
                  className="text-center text-[18px] font-bold leading-snug text-app-text"
                >
                  {t("destination.title")}
                </h2>
              </div>
              <p className="mt-1.5 text-center text-[13px] font-medium leading-snug text-app-muted">
                {t("destination.tagline")}
              </p>

              {sheetMode === "deactivate_only" ? (
                <>
                  {rememberedCity ? (
                    <p className="mt-4 text-center text-[14px] font-semibold text-app-text">
                      {t("destination.active_summary", {
                        city: rememberedCity,
                        radius: dest.state.radiusKm,
                      })}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    disabled={dest.saving}
                    onClick={() => void handleDeactivate()}
                    className="mt-4 w-full rounded-2xl border border-app-border py-2.5 text-center text-[13px] font-semibold text-app-text disabled:opacity-60"
                  >
                    {t("destination.deactivate_cta")}
                  </button>
                </>
              ) : sheetMode === "locked" ? (
                <>
                  <p className="mt-4 text-center text-[13px] leading-snug text-app-muted">
                    {t("destination.locked_body")}
                  </p>
                  <button
                    type="button"
                    onClick={openPurchase}
                    className="mt-5 w-full rounded-2xl px-4 py-3.5 text-[15px] font-semibold shadow-[0_8px_24px_rgba(255,30,45,0.28)] transition active:scale-[0.99]"
                    style={{ background: BRAND_BG, color: TEXT_ON_BRAND }}
                  >
                    {t("destination.unlock_cta")}
                  </button>
                </>
              ) : (
                <>
                  {dest.searchActive ? (
                    <div className="mt-4 rounded-2xl border border-[#ffb3bc]/40 bg-[#ffb3bc]/10 px-3 py-2.5 text-center">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-[#ffb3bc]">
                        {t("destination.active_badge")}
                      </p>
                      <p className="mt-1 text-[14px] font-semibold text-app-text">
                        {t("destination.active_summary", {
                          city: formatCityDisplay(dest.state.city),
                          radius: dest.state.radiusKm,
                        })}
                      </p>
                    </div>
                  ) : null}

                  <p className="mt-4 text-[12px] leading-snug text-app-muted">
                    {t("destination.approx_center_notice")}
                  </p>
                  <label className="mt-4 block text-[11px] font-semibold text-app-text" htmlFor="destination-city-search">
                    {t("destination.city_label")}
                  </label>
                  <input
                    id="destination-city-search"
                    type="search"
                    inputMode="search"
                    enterKeyHint="search"
                    autoComplete="address-level2"
                    autoCorrect="off"
                    spellCheck={false}
                    value={dest.draftCity}
                    disabled={dest.saving}
                    onChange={(e) => {
                      dest.setDraftCity(e.target.value);
                      dest.setMessage(null);
                    }}
                    placeholder={t("city_example")}
                    className="mt-1 w-full rounded-xl border border-app-border bg-app-bg px-3 py-2.5 text-app-text outline-none focus:border-[#ffb3bc]/60 disabled:opacity-60"
                  />

                  {suggestLoading ? (
                    <p className="mt-1.5 text-[12px] text-app-muted">{t("loading")}</p>
                  ) : null}

                  {suggestions.length > 0 ? (
                    <ul
                      className="mt-2 max-h-[min(40vh,12.5rem)] overflow-y-auto overscroll-contain rounded-xl border border-app-border bg-app-bg py-1 shadow-sm"
                      role="listbox"
                      aria-label={t("destination.city_label")}
                    >
                      {suggestions.map((sug, sugIdx) => (
                        <li key={`${sug.lat}-${sug.lng}-${String(sug.country ?? "")}-${sugIdx}`}>
                          <button
                            type="button"
                            role="option"
                            disabled={dest.saving}
                            className="w-full px-3 py-2.5 text-left text-[15px] font-medium text-app-text hover:bg-app-border/60 disabled:opacity-60"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleSelectSuggestion(sug)}
                          >
                            {formatDestinationSuggestionLabel(sug)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {selectedDisplayCity ? (
                    <p className="mt-2.5 text-[13px] font-medium text-app-text">
                      {t("destination.selected_city", { city: selectedDisplayCity })}
                    </p>
                  ) : null}

                  <p className="mt-4 text-[11px] font-semibold text-app-text" id="destination-radius-label">
                    {t("destination.radius_label")}
                  </p>
                  <div
                    className="mt-2 grid grid-cols-4 gap-1.5"
                    role="radiogroup"
                    aria-labelledby="destination-radius-label"
                  >
                    {DISCOVERY_RADIUS_KM_ALLOWED.map((r) => {
                      const selected = dest.draftRadius === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={dest.saving}
                          onClick={() => dest.setDraftRadius(r)}
                          className={`rounded-xl border px-1 py-2 text-[12px] font-semibold transition disabled:opacity-60 ${
                            selected
                              ? "border-[#ffb3bc]/60 bg-[#ffb3bc]/15 text-app-text"
                              : "border-app-border bg-app-bg text-app-muted hover:bg-app-border/40"
                          }`}
                        >
                          {t("destination.radius_km", { n: r })}
                        </button>
                      );
                    })}
                  </div>

                  {errorText ? (
                    <p className="mt-3 text-[12px] text-amber-200/90" role="alert">
                      {errorText}
                    </p>
                  ) : null}

                  <button
                    type="button"
                    disabled={dest.saving}
                    aria-busy={dest.saving}
                    onClick={() => void handleActivate()}
                    className="mt-4 w-full rounded-2xl px-4 py-3.5 text-[15px] font-semibold shadow-[0_8px_24px_rgba(255,30,45,0.28)] transition active:scale-[0.99] disabled:opacity-60"
                    style={{ background: BRAND_BG, color: TEXT_ON_BRAND }}
                  >
                    {dest.saving ? t("loading") : t("destination.activate_cta")}
                  </button>

                  {dest.state.enabled ? (
                    <button
                      type="button"
                      disabled={dest.saving}
                      onClick={() => void handleDeactivate()}
                      className="mt-2 w-full rounded-2xl border border-app-border py-2.5 text-center text-[13px] font-semibold text-app-text disabled:opacity-60"
                    >
                      {t("destination.deactivate_cta")}
                    </button>
                  ) : null}
                </>
              )}

              <button
                type="button"
                disabled={dest.saving}
                onClick={onClose}
                className="mt-3 w-full rounded-2xl py-2.5 text-center text-[13px] font-semibold disabled:opacity-60"
                style={{ color: APP_TEXT_MUTED }}
              >
                {t("cancel")}
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
});
