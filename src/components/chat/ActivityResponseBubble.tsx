import type { ChatMessageInput } from "../../lib/messages/activityMessageParser";
import { parseActivityResponse } from "../../lib/messages/activityMessageParser";
import { useTranslation } from "../../i18n/useTranslation";

export type ActivityResponseBubbleProps = {
  message: ChatMessageInput;
};

/** Ligne système compacte — réponse à une proposition (acceptation, refus, etc.). */
export function ActivityResponseBubble({ message }: ActivityResponseBubbleProps) {
  const { t } = useTranslation();
  const parsed = parseActivityResponse(message);
  const label = parsed.i18nKey
    ? t(parsed.i18nKey)
    : parsed.fallbackLabel || t("activity_response_update");
  return (
    <p className="px-2 text-center text-[11px] font-medium leading-snug text-app-muted/90">{label}</p>
  );
}
