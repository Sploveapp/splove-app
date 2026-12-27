import { useId, useState } from "react";
import { useTranslation } from "../../i18n/useTranslation";
import { BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";

export function ProposalSlotPicker({ slots, busy, onConfirm }: {
  slots: string[];
  busy: boolean;
  onConfirm: (slot: string) => void;
}) {
  const { t, language } = useTranslation();
  const groupName = useId();
  const [choice, setChoice] = useState("");
  const selected = slots.length === 1 ? slots[0] : choice;
  const valid = Boolean(selected && slots.includes(selected) && Date.parse(selected) > Date.now());
  return (
    <div className="mt-3 space-y-2">
      <fieldset disabled={busy} className="space-y-2">
        <legend className="mb-1 text-[11px] font-semibold uppercase text-app-muted">{t("activity_choose_slot")}</legend>
        {slots.map((slot) => {
          const past = Date.parse(slot) <= Date.now();
          return (
            <label key={slot} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-[13px] ${selected === slot ? "border-[#FF1E2D]" : "border-app-border"} ${past ? "opacity-50" : ""}`}>
              <input type="radio" name={groupName} checked={selected === slot} disabled={past}
                onChange={() => setChoice(slot)} />
              <span>{new Date(slot).toLocaleString(language === "en" ? "en-GB" : "fr-FR", {
                weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
              })}{past ? ` · ${t("activity_past_slot")}` : ""}</span>
            </label>
          );
        })}
      </fieldset>
      <button type="button" disabled={busy || !valid}
        onClick={() => { if (selected && valid) onConfirm(selected); }}
        className="w-full rounded-xl py-2.5 text-[13px] font-bold disabled:opacity-50"
        style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}>
        {t("activity_confirm_slot")}
      </button>
    </div>
  );
}
