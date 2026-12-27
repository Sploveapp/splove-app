import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronLeft } from "lucide-react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { dispatchActivityProposalsRefresh, INBOX_REFRESH_EVENT } from "../constants";
import { CHAT_MESSAGES_TABLE, logSupabaseTableError, supabase } from "../lib/supabase";
import { useAuth } from "../contexts/AuthContext";
import { insertBlock, isBlockedWith } from "../services/blocks.service";
import { isIdentityVerified } from "../lib/profileVerification";
import { BRAND_BG, TEXT_ON_BRAND } from "../constants/theme";
import { IconSend } from "../components/ui/Icon";
import { ChatMeetupPinnedSection } from "../components/chat/ChatMeetupPinnedSection";
import { ChatMeetupDetailSheet } from "../components/chat/ChatMeetupDetailSheet";
import { MeetupReschedulePanel } from "../components/chat/MeetupReschedulePanel";
import { ChatOutingFeedbackSheet } from "../components/chat/ChatOutingFeedbackSheet";
import {
  findOutingFeedbackEligibleProposal,
  markOutingFeedbackAutoShown,
  wasOutingFeedbackAutoShown,
  type ActivityFeedbackSentiment,
} from "../lib/chatOutingFeedback";
import { ChatMessageMeta } from "../components/chat/ChatMessageMeta";
import { CoupFrancBadge } from "../components/coupFranc/CoupFrancBadge";
import { ChatConfirmedActivityCard } from "../components/chat/ChatConfirmedActivityCard";
import { MeetingConfirmationPanel } from "../components/MeetingConfirmationPanel";
import { ProposalComposerModal } from "../components/ProposalComposerModal";
import { ProposalSlotPicker } from "../components/chat/ProposalSlotPicker";
import { offeredActivitySlots } from "../lib/activityProposalSlots";
import { ChatEmojiPicker } from "../components/ChatEmojiPicker";
import { ChatPostMatchPanel } from "../components/ChatPostMatchPanel";
import type { ActivityPayload } from "../lib/chatActivity";
import { toSupabaseScheduledAtIso } from "../lib/activitySchedule";
import {
  activityProposalDbErrorCode,
  formatActivitySlotLabel,
  isActivityProposalResponseWindowOpen,
  isOpenPreciseActivityProposal,
  isPreciseActivitySlot,
} from "../lib/activityProposalResponseWindow";
import {
  computeProposalSchedule,
  getMatchOpenedAt,
  getProductState,
  touchMatchOpenedAt,
} from "../lib/chatActivity";
import {
  deriveChatActivityFlowPhase,
  type ChatActivityFlowPhase,
} from "../lib/chatActivityFlowPhase";
import {
  formatCompactConfirmedActivityDetail,
  isPendingProposalStatus,
  normalizeActivityProposalStatus,
} from "../lib/messages/activityProposal";
import { logActivityFlowState } from "../lib/activityFlowDevLog";
import {
  getLatestProposalForConversation,
  listConversationProposals,
} from "../services/activityProposals.service";
import {
  acceptActivityProposal,
  cancelActivityProposal,
  createPendingActivityProposal,
  declineActivityProposal,
} from "../lib/messages/activityProposalMutations";
import {
  assertProposalActionAllowed,
  buildProposalRulesContext,
  getAvailableProposalActions,
} from "../lib/messages/activityProposalRules";
import { ensureConversationWindow } from "../lib/ensureConversationWindow";
import { SAFETY_CONTENT_REFUSAL } from "../constants/copy";
import { fetchPlayTypeBetweenUsers } from "../services/likes.service";
import {
  formatReceivedPlayPresentation,
  isPremiumSplovePlay,
  resolveSplovePlayType,
  SPLOVE_PLAY_META,
  type SplovePlayIntentPresentation,
} from "../lib/splovePlay";

function userFacingError(
  t: (key: string, vars?: Record<string, string | number>) => string,
  message: string,
): string {
  if (message === SAFETY_CONTENT_REFUSAL) return t("safety_content_refusal");

  const low = message.toLowerCase();
  const dbCode = activityProposalDbErrorCode(message);
  if (dbCode) return t(dbCode);

  if (
    low.includes("23505") ||
    low.includes("uniq_pending_per_conversation") ||
    low.includes("duplicate key") ||
    low.includes("cannot coerce") ||
    low.includes("pgrst116")
  ) {
    return t("chat_double_slot_waiting");
  }

  if (message === "chat_error_proposal_not_found") {
    return "";
  }

  if (
    message.startsWith("chat_") ||
    message.startsWith("proposal_") ||
    message.startsWith("safety_")
  ) {
    return t(message);
  }

  return message;
}
import {
  buildChatTextSendGateSnapshot,
  canUserSendActivityProposal,
  explainCanSendFreeMessage,
  hasConversationStarted,
  isFreeTextChatMessage,
} from "../lib/chatFirstMessagePolicy";
import { ReportModal } from "../components/ReportModal";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { messageContainsDisallowedContent } from "../lib/chatMessagePolicy";
import { moderateChatComposerText } from "../lib/chatComposerModeration";
import {
  CHAT_HEADER_SAFE_AREA_PADDING_TOP,
  formatChatPresenceLabel,
  resolveChatConversationInsets,
} from "../lib/chatPresenceStatus";
import { navigateBackToMessagesList } from "../lib/chatConversationRoute";
import { ChatSessionErrorScreen } from "../components/chat/ChatSessionErrorScreen";
import {
  isChatScrollNearBottom,
  scheduleChatScrollToBottomAfterLayout,
} from "../lib/chatMessagesScroll";
import { useChatKeyboardState } from "../hooks/useChatKeyboardState";
import { markConversationMessageNotificationsRead } from "../services/inAppNotifications.service";
import {
  setChatConversationKeyboardOpen,
} from "../lib/chatConversationKeyboardShell";
import { CHAT_BUBBLE_COLOR_ORDER, getChatBubbleColorDef } from "../constants/chatBubbleColors";
import { usePremium } from "../hooks/usePremium";
import { useSplovePlayAccess } from "../hooks/useSplovePlayAccess";
import {
  getSplovePlusState,
  hasAutoRelanceBeenSent,
  markAutoRelanceSent,
} from "../services/splovePlus.service";
import {
  getOwnMessageBubbleClassName,
  loadConversationMessageBubbleThemeFromStorage,
  saveConversationMessageBubbleThemeToStorage,
  type MessageBubbleTheme,
} from "../lib/messageBubbleTheme";
import { useTranslation } from "../i18n/useTranslation";
import {
  parseMeetupConfirmationFromRow,
  tryParseMeetupFromMessageBody,
} from "../lib/meetupConfirmation";
import {
  finalizeMeetupEngagementPayload,
  stampCleanCancelFromCard,
} from "../lib/meetupEngagement";
import { saveMeetupConfirmation } from "../services/meetupConfirmation.service";
import { useProfilePhotoSignedUrl } from "../hooks/useProfilePhotoSignedUrl";
const CHAT_WINDOW_HOURS_MS = 48 * 60 * 60 * 1000;
const TYPING_PULSE_DEBOUNCE_MS = 450;
const TYPING_IDLE_STOP_MS = 2500;
const TYPING_PARTNER_VISIBLE_MS = 3500;
const TYPING_SENTINEL_ISO = "1970-01-01T00:00:00.000Z";
/** Registre unique `chatBubbleColors` — Profil (aperçu) et Chat. */
const CHAT_ACCENT_OPTIONS = CHAT_BUBBLE_COLOR_ORDER;
const CHAT_DEFAULT_ACCENT: MessageBubbleTheme = "violet";

export type { ActivityFeedbackSentiment };

const CHAT_QUICK_SUGGESTION_KEYS = ["chat_quick_1", "chat_quick_2", "chat_quick_3"] as const;

type ChatSessionPhase = "new_match" | "active_chat" | "inactive";

type ChatLocationState = {
  partnerFirstName?: string | null;
  partnerMainPhotoUrl?: string | null;
  sharedSports?: string[];
  matchedByUserId?: string | null;
  partnerSportPracticeType?: string | null;
  openActivityComposer?: boolean;
};

type ProposalStatus = "pending" | "accepted" | "declined" | "expired" | "reschedule_requested" | "cancelled";

type ProposalRow = {
  id: string;
  conversation_id: string;
  proposer_id: string;
  match_id: string;
  sport: string;
  time_slot: string;
  location: string | null;
  note: string | null;
  meetup_confirmation?: unknown | null;
  created_at: string;
  updated_at: string;
  status?: ProposalStatus | string | null;
  scheduled_at?: string | null;
  offered_slots?: string[] | null;
  selected_slot?: string | null;
  slot_timezone?: string | null;
  expires_at?: string | null;
  responded_by?: string | null;
  responded_at?: string | null;
  reminder_6h_sent?: boolean | null;
  reminder_18h_sent?: boolean | null;
  expired_notified?: boolean | null;
  supersedes_proposal_id?: string | null;
};

type TextMessageRow = {
  id: string;
  body: string;
  sender_id: string;
  created_at: string;
  read_at?: string | null;
  message_type?: string | null;
  activity_proposal_id?: string | null;
  metadata?: Record<string, unknown> | null;
  /** Si le schéma expose une colonne `payload` plus tard. */
  payload?: unknown;
};

type ChatTimelineItem = {
  kind: "message";
  sortKey: string;
  createdMs: number;
  message: TextMessageRow;
};

type ProposalMutationAction = "accept" | "decline" | "cancel" | "counter";

type ProposalMutationState = {
  proposalId: string;
  action: ProposalMutationAction;
  snapshot: ProposalRow;
} | null;

type ProposalOutcomeNotice = {
  status: "accepted" | "declined" | "cancelled";
} | null;

function findProposalRowForAction(
  proposalId: string,
  proposals: ProposalRow[],
  detail: ProposalRow | null,
  mutation: ProposalMutationState,
): ProposalRow | null {
  const fromList = proposals.find((x) => x.id === proposalId);
  if (fromList) return fromList;
  if (detail?.id === proposalId) return detail;
  if (mutation?.proposalId === proposalId) return mutation.snapshot;
  return null;
}

type AvailabilitySlot = {
  user_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
};

function parseCreatedMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const n = new Date(iso).getTime();
  return Number.isNaN(n) ? 0 : n;
}

/** Messages utilisateur réels (hors réponses système / cartes structurées). */
function isRealUserExchangeMessage(msg: { message_type?: string | null }): boolean {
  const mt = (msg.message_type ?? "text").trim().toLowerCase();
  if (mt === "activity_proposal_response" || mt === "system" || mt === "system_message") {
    return false;
  }
  if (isFreeTextChatMessage(msg)) return true;
  return mt === "activity_proposal";
}

function countRealUserExchangeMessages(messages: TextMessageRow[]): number {
  return messages.filter((m) => isRealUserExchangeMessage(m)).length;
}

function isConversationOpenBannerDismissed(storageKey: string): boolean {
  try {
    return localStorage.getItem(storageKey) === "1";
  } catch {
    return false;
  }
}

function persistConversationOpenBannerDismissed(storageKey: string): void {
  try {
    localStorage.setItem(storageKey, "1");
  } catch {
    /* quota / private mode */
  }
}

/** Au plus une proposition `pending` / `proposed` (la plus récente) ; historique inchangé. */
function dedupeActivePendingProposalsForChat<T extends { id: string; status?: string | null; created_at?: string }>(
  rows: T[],
): T[] {
  const sorted = [...rows].sort((a, b) => parseCreatedMs(b.created_at) - parseCreatedMs(a.created_at));
  let activeKept = false;
  const out: T[] = [];
  for (const row of sorted) {
    const st = (row.status ?? "").trim().toLowerCase();
    if (st === "pending" || st === "proposed") {
      if (activeKept) continue;
      activeKept = true;
    }
    out.push(row);
  }
  return out;
}

function timeToMinutes(value: string): number {
  const parts = value.split(":");
  if (parts.length < 2) return 0;
  const hh = Number(parts[0] ?? 0);
  const mm = Number(parts[1] ?? 0);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
  return hh * 60 + mm;
}

function buildOverlapSlotSuggestions(
  currentUserId: string,
  partnerId: string,
  rows: AvailabilitySlot[],
): string[] {
  const mine = rows.filter((r) => r.user_id === currentUserId);
  const partner = rows.filter((r) => r.user_id === partnerId);
  if (mine.length === 0 || partner.length === 0) return [];

  const now = new Date();
  const suggestions: string[] = [];
  for (const m of mine) {
    for (const p of partner) {
      if (m.day_of_week !== p.day_of_week) continue;
      const startMin = Math.max(timeToMinutes(m.start_time), timeToMinutes(p.start_time));
      const endMin = Math.min(timeToMinutes(m.end_time), timeToMinutes(p.end_time));
      if (endMin - startMin < 30) continue;

      for (let offset = 0; offset < 14; offset += 1) {
        const candidate = new Date(now);
        candidate.setHours(0, 0, 0, 0);
        candidate.setDate(now.getDate() + offset);
        if (candidate.getDay() !== m.day_of_week) continue;
        const h = Math.floor(startMin / 60);
        const mm = startMin % 60;
        candidate.setHours(h, mm, 0, 0);
        if (candidate.getTime() <= now.getTime() + 30 * 60 * 1000) continue;
        suggestions.push(candidate.toISOString());
        break;
      }
      if (suggestions.length >= 2) {
        return suggestions.slice(0, 2);
      }
    }
  }
  return suggestions.slice(0, 2);
}

function normalizeProposalStatus(p: ProposalRow): string {
  return normalizeActivityProposalStatus(p.status);
}

function isCounterProposedModalStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").toLowerCase();
  return s === "counter_proposed" || s === "countered" || s === "replaced" || s === "reschedule_requested";
}

function proposalStatusCardLine(
  t: (key: string, vars?: Record<string, string | number>) => string,
  p: ProposalRow,
): string {
  const s = normalizeProposalStatus(p);
  if (s === "accepted") return t("proposal_status_card_accepted");
  if (s === "declined") return t("proposal_status_card_declined");
  if (s === "expired") return t("proposal_status_card_expired");
  if (s === "cancelled") return t("proposal_status_card_cancelled");
  if (s === "reschedule_requested") return t("proposal_status_card_reschedule");
  if (s === "alternative_requested") return t("proposal_status_card_alternative");
  if (s === "replaced" || s === "countered") return t("proposal_status_card_counter");
  if (s === "pending" || s === "proposed") return t("proposal_status_card_pending");
  return t("proposal_status_card_generic");
}

function proposalFrozenLine(
  t: (key: string, vars?: Record<string, string | number>) => string,
  p: ProposalRow,
): string {
  const s = normalizeProposalStatus(p);
  if (s === "accepted") return t("proposal_frozen_accepted");
  if (s === "declined") return t("proposal_frozen_declined");
  if (s === "expired") return t("proposal_frozen_expired");
  if (s === "cancelled") return t("proposal_frozen_cancelled");
  if (s === "reschedule_requested") return t("proposal_frozen_reschedule");
  if (s === "countered" || s === "replaced") return t("proposal_frozen_counter");
  return proposalStatusCardLine(t, p);
}

export default function Chat() {
  const { t, language } = useTranslation();
  const { conversationId } = useParams<{ conversationId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isLoading: authLoading } = useAuth();
  const navState = (location.state ?? null) as ChatLocationState | null;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState<string | null>(navState?.partnerFirstName?.trim() || null);
  const [partnerPhoto, setPartnerPhoto] = useState<string | null>(navState?.partnerMainPhotoUrl?.trim() || null);
  const partnerPhotoDisplay = useProfilePhotoSignedUrl(partnerPhoto);
  const { keyboardOpen, keyboardHeight } = useChatKeyboardState();

  useEffect(() => {
    setChatConversationKeyboardOpen(keyboardOpen);
    return () => setChatConversationKeyboardOpen(false);
  }, [keyboardOpen]);
  const [proposals, setProposals] = useState<ProposalRow[]>([]);
  const [, setLatestProposalTop] = useState<ProposalRow | null>(null);
  const [windowExpiresAt, setWindowExpiresAt] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [meetupSheetOpen, setMeetupSheetOpen] = useState(false);
  const [rescheduleProposalId, setRescheduleProposalId] = useState<string | null>(null);
  const [meetupSheetBusy, setMeetupSheetBusy] = useState(false);
  const [outingFeedbackSheetOpen, setOutingFeedbackSheetOpen] = useState(false);
  const [proposalDetail, setProposalDetail] = useState<ProposalRow | null>(null);
  /** Id message proposition concerné, ou `__create__` pendant création / contre-proposition. */
  const [proposalActionInFlightId, setProposalActionInFlightId] = useState<string | null>(null);
  const [proposalMutation, setProposalMutation] = useState<ProposalMutationState>(null);
  const [proposalOutcomeNotice, setProposalOutcomeNotice] = useState<ProposalOutcomeNotice>(null);
  /** Fin de fenêtre pour afficher « … est en train d’écrire » (partenaire uniquement). */
  const [partnerTypingUntil, setPartnerTypingUntil] = useState(0);
  /** Table `conversation_typing` parfois absente — désactive upserts + realtime après erreur schéma. */
  const [conversationTypingDisabled, setConversationTypingDisabled] = useState(false);
  const typingPulseTimerRef = useRef<number | null>(null);
  const typingStopTimerRef = useRef<number | null>(null);
  const [counterReplaceProposalId, setCounterReplaceProposalId] = useState<string | null>(null);
  const [counterPrefill, setCounterPrefill] = useState<{ sport: string; place: string } | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [chatMessages, setChatMessages] = useState<TextMessageRow[]>([]);
  const [draftMessage, setDraftMessage] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [messagePolicyError, setMessagePolicyError] = useState<string | null>(null);
  const [moderationErrorKind, setModerationErrorKind] = useState<"contact" | "commerce" | null>(null);
  const [policyToast, setPolicyToast] = useState<string | null>(null);
  const [counterProposalSuccessBanner, setCounterProposalSuccessBanner] = useState<string | null>(
    null,
  );
  const [pairBlocked, setPairBlocked] = useState(false);
  const [partnerUserId, setPartnerUserId] = useState<string | null>(null);
  const blockPartnerInFlightRef = useRef(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [partnerIdentityVerifiedBadge, setPartnerIdentityVerifiedBadge] = useState(false);
  const [partnerLastActiveAt, setPartnerLastActiveAt] = useState<string | null>(null);
  const [chatMatchId, setChatMatchId] = useState<string | null>(null);
  const [suggestedSlots, setSuggestedSlots] = useState<string[]>([]);
  const [chatAccentTheme, setChatAccentTheme] = useState<MessageBubbleTheme>(CHAT_DEFAULT_ACCENT);
  const [chatOptionsOpen, setChatOptionsOpen] = useState(false);
  const [chatStyleOpen, setChatStyleOpen] = useState(false);
  const chatMessageInputRef = useRef<HTMLTextAreaElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatMainRef = useRef<HTMLElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const initialOpenScrollDoneRef = useRef(false);
  const initialScrollConversationRef = useRef<string | null>(null);
  const prevTimelineLengthRef = useRef(0);
  const scrollLayoutCleanupRef = useRef<(() => void) | null>(null);
  /** Évite qu'un reload/realtime stale ne réaffiche une proposition annulée/refusée. */
  const proposalTerminalOverrideRef = useRef<{ id: string; row: ProposalRow } | null>(null);
  const [composerDockHeightPx, setComposerDockHeightPx] = useState(0);
  const openedActivityFromNavRef = useRef(false);

  function applyProposalTerminalOverride(rows: ProposalRow[]): ProposalRow[] {
    const override = proposalTerminalOverrideRef.current;
    if (!override) return rows;
    return rows.map((p) => (p.id === override.id ? { ...p, ...override.row } : p));
  }

  function applyProposalTerminalOverrideToRow(row: ProposalRow | null): ProposalRow | null {
    const override = proposalTerminalOverrideRef.current;
    if (!row || !override || row.id !== override.id) return row;
    return { ...row, ...override.row };
  }

  function clearProposalTerminalOverrideIfSynced(rows: ProposalRow[]): void {
    const override = proposalTerminalOverrideRef.current;
    if (!override) return;
    const server = rows.find((p) => p.id === override.id);
    if (server && !isPendingProposalStatus(server.status)) {
      proposalTerminalOverrideRef.current = null;
    }
  }

  useEffect(() => {
    openedActivityFromNavRef.current = false;
    setRescheduleProposalId(null);
  }, [conversationId]);
  const chatLoadSeqRef = useRef(0);
  const chatLoadWatchdogRef = useRef<number | null>(null);
  const authWatchdogRef = useRef<number | null>(null);
  const [authGateError, setAuthGateError] = useState<string | null>(null);
  const [relanceBusy, setRelanceBusy] = useState(false);
  /** Retours utilisateur sur une proposition (clé = proposal id). */
  const [myActivityOutcomes, setMyActivityOutcomes] = useState<Record<string, ActivityFeedbackSentiment>>({});
  const [outcomeSubmitting, setOutcomeSubmitting] = useState(false);
  /** Genres + intentions des deux profils — règle du premier message texte. */
  const [pairChatMeta, setPairChatMeta] = useState<{
    myGender: string | null;
    myIntent: unknown;
    partnerGender: string | null;
    partnerIntent: unknown;
  } | null>(null);
  const [matchInitiatorUserId, setMatchInitiatorUserId] = useState<string | null>(null);
  const [autoRelanceEnabled, setAutoRelanceEnabled] = useState(false);
  const [autoRelanceRunning, setAutoRelanceRunning] = useState(false);
  const [suggestionModalExtras, setSuggestionModalExtras] = useState<{
    title: string;
    subtitle: string;
  } | null>(null);
  const [conversationPlay, setConversationPlay] = useState<SplovePlayIntentPresentation | null>(
    null,
  );
  const { hasPlus } = usePremium(user?.id ?? null);
  const playAccess = useSplovePlayAccess();

  useEffect(() => {
    if (!user?.id || !partnerUserId) {
      setConversationPlay(null);
      return;
    }
    let cancelled = false;
    void fetchPlayTypeBetweenUsers(user.id, partnerUserId).then((row) => {
      if (cancelled || !row) {
        if (!cancelled) setConversationPlay(null);
        return;
      }
      const play = resolveSplovePlayType(row.playType);
      if (!isPremiumSplovePlay(play)) {
        setConversationPlay(null);
        return;
      }
      const meta = SPLOVE_PLAY_META[play];
      if (row.inbound) {
        if (!playAccess.canReadReceivedPlays) {
          setConversationPlay(null);
          return;
        }
        const name = partnerName?.trim() || t("unnamed_profile");
        setConversationPlay(formatReceivedPlayPresentation(t, play, name));
        return;
      }
      setConversationPlay({
        play,
        emoji: meta.emoji,
        heading: `${meta.emoji} ${t(meta.titleKey)}`,
        title: t(meta.titleKey),
        body: t(meta.lineKey),
        accentRgb: meta.accentRgb,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id, partnerUserId, partnerName, t, playAccess.canReadReceivedPlays]);

  useEffect(() => {
    if (!modalOpen) setSuggestionModalExtras(null);
  }, [modalOpen]);

  const appendEmojiToDraft = useCallback((emoji: string) => {
    setDraftMessage((d) => d + emoji);
    setMessagePolicyError(null);
    requestAnimationFrame(() => chatMessageInputRef.current?.focus());
  }, []);

  const sharedSports = useMemo(() => {
    const fromState = navState?.sharedSports;
    if (fromState && fromState.length > 0) return fromState;
    if (!conversationId) return [];
    try {
      const raw = sessionStorage.getItem(`splove_conv_sports_${conversationId}`);
      if (raw) return JSON.parse(raw) as string[];
    } catch {
      /* ignore */
    }
    return [];
  }, [conversationId, navState?.sharedSports]);

  useEffect(() => {
    if (!conversationId) return;
    const saved = loadConversationMessageBubbleThemeFromStorage(conversationId);
    setChatAccentTheme(saved || CHAT_DEFAULT_ACCENT);
  }, [conversationId]);

  useEffect(() => {
    setChatOptionsOpen(false);
    setChatStyleOpen(false);
  }, [conversationId]);

  const chatAccentDef = getChatBubbleColorDef(chatAccentTheme);
  const chatSendButtonStyle = chatAccentDef.sendButton;
  const chatInputFocusClass = chatAccentDef.inputFocusClass;

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (conversationId) touchMatchOpenedAt(conversationId);
  }, [conversationId]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void (async () => {
      const state = await getSplovePlusState(user.id);
      if (cancelled) return;
      setAutoRelanceEnabled(state.autoRelanceEnabled);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!modalOpen || !user?.id || !partnerUserId) {
      setSuggestedSlots([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase
        .from("user_availability")
        .select("user_id, day_of_week, start_time, end_time")
        .in("user_id", [user.id, partnerUserId]);
      if (cancelled) return;
      if (error) {
        console.error("[Chat] user_availability fetch error:", error);
        setSuggestedSlots([]);
        return;
      }
      const rows = ((data ?? []) as AvailabilitySlot[]).filter(
        (r) => typeof r?.user_id === "string" && typeof r?.start_time === "string" && typeof r?.end_time === "string",
      );
      const next = buildOverlapSlotSuggestions(user.id, partnerUserId, rows);
      setSuggestedSlots(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [modalOpen, user?.id, partnerUserId]);

  useEffect(() => {
    if (authWatchdogRef.current != null) {
      window.clearTimeout(authWatchdogRef.current);
      authWatchdogRef.current = null;
    }
    if (!authLoading) {
      setAuthGateError(null);
      return;
    }
    authWatchdogRef.current = window.setTimeout(() => {
      if (!authLoading) return;
      console.error("[Chat loading] timeout watchdog triggered");
      const msg = t("chat_err_auth_timeout");
      console.error("[Chat loading] setting error state:", msg);
      setAuthGateError(msg);
      setLoading(false);
      console.log("[Chat loading] setting loading false");
    }, 9000);
    return () => {
      if (authWatchdogRef.current != null) {
        window.clearTimeout(authWatchdogRef.current);
        authWatchdogRef.current = null;
      }
    };
  }, [authLoading, t]);

  const reloadProposals = useCallback(async (cid: string) => {
    console.log("[Chat] reloadProposals: start", { conversationId: cid });
    const rows = await listConversationProposals(cid);
    const latest = await getLatestProposalForConversation(cid);
    const deduped = applyProposalTerminalOverride(
      dedupeActivePendingProposalsForChat(rows as ProposalRow[]),
    );
    clearProposalTerminalOverrideIfSynced(deduped);
    console.log("[Chat] reloadProposals: response", {
      conversationId: cid,
      rowCount: rows.length,
      dedupedCount: deduped.length,
      proposalIds: deduped.map((r) => r.id),
    });
    setProposals(deduped);
    setLatestProposalTop(applyProposalTerminalOverrideToRow(latest as ProposalRow | null));
    if (user?.id && deduped.length > 0) {
      const ids = deduped.map((r) => r.id);
      const { data: od, error: oe } = await supabase
        .from("activity_participant_outcomes")
        .select("activity_proposal_id, sentiment")
        .eq("participant_id", user.id)
        .in("activity_proposal_id", ids);
      if (oe) {
        console.error("[Chat] reloadProposals: outcomes error (proposals still applied)", {
          conversationId: cid,
          message: oe.message,
          code: oe.code,
        });
        setMyActivityOutcomes({});
      } else {
        const next: Record<string, ActivityFeedbackSentiment> = {};
        for (const row of od ?? []) {
          const r = row as { activity_proposal_id: string; sentiment: ActivityFeedbackSentiment };
          next[r.activity_proposal_id] = r.sentiment;
        }
        setMyActivityOutcomes(next);
      }
    } else {
      setMyActivityOutcomes({});
    }
    dispatchActivityProposalsRefresh();
  }, [user?.id]);

  const reloadChatMessages = useCallback(
    async (cid: string): Promise<string | null> => {
      const { data, error } = await supabase
        .from(CHAT_MESSAGES_TABLE)
        .select("id, body, sender_id, created_at, read_at, message_type, activity_proposal_id, metadata, payload")
        .eq("conversation_id", cid)
        .order("created_at", { ascending: true });
      console.log("[Chat loading] messages result:", {
        conversationId: cid,
        ok: !error,
        count: (data as TextMessageRow[] | null)?.length ?? 0,
        error: error?.message ?? null,
      });
      if (error) {
        logSupabaseTableError(CHAT_MESSAGES_TABLE, "select", error);
        return error.message?.trim() || t("chat_err_messages_load");
      }
      setChatMessages((data as TextMessageRow[]) ?? []);
      if (user?.id) {
        const { error: rpcErr } = await supabase.rpc("mark_conversation_messages_read", {
          p_conversation_id: cid,
        });
        if (rpcErr) {
          console.warn("[Chat] mark_conversation_messages_read", rpcErr);
        }
        await markConversationMessageNotificationsRead(user.id, cid);
        window.dispatchEvent(new CustomEvent(INBOX_REFRESH_EVENT));
      }
      return null;
    },
    [user?.id, t],
  );

  useEffect(() => {
    if (authLoading) return;
    const seq = ++chatLoadSeqRef.current;
    let cancelled = false;
    const clearWatchdog = () => {
      if (chatLoadWatchdogRef.current != null) {
        window.clearTimeout(chatLoadWatchdogRef.current);
        chatLoadWatchdogRef.current = null;
      }
    };

    clearWatchdog();
    chatLoadWatchdogRef.current = window.setTimeout(() => {
      if (cancelled) return;
      if (chatLoadSeqRef.current !== seq) return;
      console.error("[Chat loading] timeout watchdog triggered");
      const msg = t("chat_err_session_timeout");
      console.error("[Chat loading] setting error state:", msg);
      setLoadError(msg);
      setLoading(false);
      console.log("[Chat loading] setting loading false");
    }, 15000);

    async function load() {
      console.log("[Chat loading] conversationId:", conversationId ?? null);
      console.log("[Chat loading] currentUser:", user?.id ?? null);
      console.log("[Chat loading] start fetch");
      try {
        if (!conversationId) {
          const msg = t("chat_err_no_conversation");
          console.error("[Chat loading] setting error state:", msg);
          setLoadError(msg);
          return;
        }
        if (!user?.id) {
          const msg = t("chat_err_login");
          console.error("[Chat loading] setting error state:", msg);
          setLoadError(msg);
          return;
        }

        setLoadError(null);
        setLoading(true);
        setChatMessages([]);
        setPairBlocked(false);
        setPartnerUserId(null);
        setPartnerIdentityVerifiedBadge(false);
        setPairChatMeta(null);
        setMatchInitiatorUserId(null);
        setConversationPlay(null);

        const { data: conv, error: convErr } = await supabase
          .from("conversations")
          .select("id, match_id")
          .eq("id", conversationId)
          .maybeSingle();
        console.log("[Chat loading] conversation result:", {
          ok: !convErr,
          hasConversation: Boolean(conv),
          matchId: (conv as { match_id?: string | null } | null)?.match_id ?? null,
          error: convErr?.message ?? null,
        });

        if (cancelled) return;

        if (convErr) {
          const msg = convErr.message?.trim() || t("chat_err_conversation");
          console.error("[Chat loading] setting error state:", msg);
          setLoadError(msg);
          return;
        }
        if (!conv?.match_id) {
          const msg = t("chat_err_conversation_not_found");
          console.error("[Chat loading] setting error state:", msg);
          setLoadError(msg);
          return;
        }

        const mid = conv.match_id as string;
        setChatMatchId(mid);

        const { data: mRow, error: mErr } = await supabase
          .from("matches")
          .select("id, user_a, user_b, initiator_user")
          .eq("id", mid)
          .maybeSingle();
        console.log("[Chat loading] access check result:", {
          ok: !mErr && Boolean(mRow),
          hasMatch: Boolean(mRow),
          userA: (mRow as { user_a?: string } | null)?.user_a ?? null,
          userB: (mRow as { user_b?: string } | null)?.user_b ?? null,
          error: mErr?.message ?? null,
        });

        if (cancelled) return;

        if (mErr) {
          const msg = mErr.message?.trim() || t("chat_err_match");
          console.error("[Chat loading] setting error state:", msg);
          setLoadError(msg);
          return;
        }
        if (!mRow) {
          const msg = t("chat_err_conversation_not_found");
          console.error("[Chat loading] setting error state:", msg);
          setLoadError(msg);
          return;
        }

        const ua = (mRow as { user_a: string; user_b: string }).user_a;
        const ub = (mRow as { user_a: string; user_b: string }).user_b;
        const initiator = (mRow as { initiator_user?: string | null }).initiator_user ?? null;
        if (!cancelled) setMatchInitiatorUserId(initiator);
        if (user.id !== ua && user.id !== ub) {
          console.log("[Chat loading] access check result:", {
            ok: false,
            reason: "user not in match pair",
            currentUserId: user.id,
          });
          const msg = t("chat_err_forbidden");
          console.error("[Chat loading] setting error state:", msg);
          setLoadError(msg);
          return;
        }

        const other = user.id === ua ? ub : ua;
        if (!cancelled) {
          setPartnerUserId(other);
        }

        const blocked = await isBlockedWith(other);
        if (!cancelled) setPairBlocked(blocked);

        const { data: pairProfiles } = await supabase
          .from("profiles")
          .select(
            "id, first_name, main_photo_url, portrait_url, avatar_url, is_photo_verified, photo_status, identity_verified, veriff_status, gender, intent, sport_practice_type, last_active_at",
          )
          .in("id", [user.id, other]);
        if (!cancelled && pairProfiles && pairProfiles.length > 0) {
          const mine = pairProfiles.find((r) => r.id === user.id) as
            | {
                gender?: string | null;
                intent?: unknown;
                sport_practice_type?: string | null;
              }
            | undefined;
          const theirs = pairProfiles.find((r) => r.id === other) as
            | {
                first_name?: string | null;
                main_photo_url?: string | null;
                portrait_url?: string | null;
                avatar_url?: string | null;
                is_photo_verified?: boolean | null;
                photo_status?: string | null;
                identity_verified?: boolean | null;
                veriff_status?: string | null;
                gender?: string | null;
                intent?: unknown;
                sport_practice_type?: string | null;
                last_active_at?: string | null;
              }
            | undefined;
          if (theirs) {
            if (!partnerName && theirs.first_name?.trim()) setPartnerName(theirs.first_name.trim());
            const photo =
              theirs.main_photo_url?.trim() ||
              theirs.portrait_url?.trim() ||
              theirs.avatar_url?.trim() ||
              null;
            if (!partnerPhoto && photo) setPartnerPhoto(photo);
            setPartnerIdentityVerifiedBadge(isIdentityVerified(theirs));
            setPartnerLastActiveAt(
              typeof theirs.last_active_at === "string" ? theirs.last_active_at : null,
            );
          }
          if (mine && theirs) {
            setPairChatMeta({
              myGender: mine.gender ?? null,
              myIntent: mine.intent,
              partnerGender: theirs.gender ?? null,
              partnerIntent: theirs.intent,
            });
          }
        }

        await ensureConversationWindow({
          conversationId,
          userId: user.id,
          matchedByUserId: navState?.matchedByUserId ?? null,
        });

        const { data: cw } = await supabase
          .from("conversation_windows")
          .select("window_expires_at")
          .eq("conversation_id", conversationId)
          .maybeSingle();
        const exp = (cw as { window_expires_at?: string | null } | null)?.window_expires_at;
        if (exp) setWindowExpiresAt(new Date(exp).getTime());

        const messagesLoadErr = await reloadChatMessages(conversationId);
        if (cancelled) return;
        if (messagesLoadErr) {
          console.log("[Chat loading] messages result:", { ok: false, error: messagesLoadErr });
          console.error("[Chat loading] setting error state:", messagesLoadErr);
          setLoadError(messagesLoadErr);
          return;
        }

        await reloadProposals(conversationId);
      } catch (e) {
        console.error("[Chat loading] caught error:", e);
        const message = e instanceof Error ? e.message : String(e);
        const msg = message.trim() ? message : t("chat_err_load");
        console.error("[Chat loading] setting error state:", msg);
        setLoadError(msg);
      } finally {
        clearWatchdog();
        if (chatLoadSeqRef.current === seq) {
          setLoading(false);
          console.log("[Chat loading] setting loading false");
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
      clearWatchdog();
    };
  }, [authLoading, conversationId, user?.id, navState?.matchedByUserId, reloadProposals, reloadChatMessages, t]);

  const cancelPendingScrollLayout = useCallback(() => {
    scrollLayoutCleanupRef.current?.();
    scrollLayoutCleanupRef.current = null;
  }, []);

  const requestScrollToBottom = useCallback(
    (options: { force?: boolean; behavior?: ScrollBehavior } = {}) => {
      const { force = false, behavior = "auto" } = options;
      if (!force && !stickToBottomRef.current) return;
      const scrollEl = messagesScrollRef.current;
      if (!scrollEl) return;
      cancelPendingScrollLayout();
      const extraObserved = [chatMainRef.current, composerDockRef.current].filter(
        (el): el is HTMLElement => el != null,
      );
      scrollLayoutCleanupRef.current = scheduleChatScrollToBottomAfterLayout(scrollEl, {
        behavior,
        extraObserved,
      });
    },
    [cancelPendingScrollLayout],
  );

  useEffect(() => () => cancelPendingScrollLayout(), [cancelPendingScrollLayout]);

  useEffect(() => {
    console.log("[Chat] proposals state snapshot", {
      conversationId: conversationId ?? null,
      count: proposals.length,
      statuses: proposals.map((p) => p.status ?? null),
    });
  }, [conversationId, proposals]);

  /** Rechargement pour l’autre participant : pas de refetch automatique sans écoute ou focus. */
  useEffect(() => {
    if (!conversationId || authLoading) return;
    const filter = `conversation_id=eq.${conversationId}`;
    const channel = supabase
      .channel(`activity_proposals:${conversationId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "activity_proposals", filter },
        (payload) => {
          console.log("[Chat] realtime activity_proposals", {
            event: payload.eventType,
            conversationId,
          });
          void reloadProposals(conversationId);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          console.log("[Chat] realtime subscribed", { table: "activity_proposals", conversationId });
        }
        if (status === "CHANNEL_ERROR") {
          console.error("[Chat] realtime channel error", { table: "activity_proposals", conversationId });
        }
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conversationId, authLoading, reloadProposals]);

  useEffect(() => {
    if (!conversationId || authLoading) return;
    const filter = `conversation_id=eq.${conversationId}`;
    const channel = supabase
      .channel(`messages:${conversationId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: CHAT_MESSAGES_TABLE, filter },
        () => {
          void reloadChatMessages(conversationId);
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: CHAT_MESSAGES_TABLE, filter },
        () => {
          void reloadChatMessages(conversationId);
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") {
          console.error("[Chat] realtime channel error", { table: CHAT_MESSAGES_TABLE, conversationId });
        }
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conversationId, authLoading, reloadChatMessages]);

  const sendTypingStop = useCallback(async () => {
    if (!conversationId || !user?.id || conversationTypingDisabled) return;
    const { error } = await supabase.from("conversation_typing").upsert(
      {
        conversation_id: conversationId,
        user_id: user.id,
        updated_at: TYPING_SENTINEL_ISO,
      },
      { onConflict: "conversation_id,user_id" },
    );
    if (error) {
      const msg = `${error.message ?? ""} ${(error as { code?: string }).code ?? ""}`.toLowerCase();
      if (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("42p01")) {
        setConversationTypingDisabled(true);
        setPartnerTypingUntil(0);
      } else {
        console.warn("[Chat] conversation_typing stop", error);
      }
    }
  }, [conversationId, user?.id, conversationTypingDisabled]);

  const scheduleTypingPulse = useCallback(() => {
    if (!conversationId || !user?.id || pairBlocked || conversationTypingDisabled) return;
    if (typingPulseTimerRef.current != null) window.clearTimeout(typingPulseTimerRef.current);
    typingPulseTimerRef.current = window.setTimeout(() => {
      typingPulseTimerRef.current = null;
      void (async () => {
        const { error } = await supabase.from("conversation_typing").upsert(
          {
            conversation_id: conversationId,
            user_id: user.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "conversation_id,user_id" },
        );
        if (error) {
          const msg = `${error.message ?? ""} ${(error as { code?: string }).code ?? ""}`.toLowerCase();
          if (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("42p01")) {
            setConversationTypingDisabled(true);
            setPartnerTypingUntil(0);
          }
        }
      })();
    }, TYPING_PULSE_DEBOUNCE_MS);

    if (typingStopTimerRef.current != null) window.clearTimeout(typingStopTimerRef.current);
    typingStopTimerRef.current = window.setTimeout(() => {
      typingStopTimerRef.current = null;
      void sendTypingStop();
    }, TYPING_IDLE_STOP_MS);
  }, [conversationId, user?.id, pairBlocked, conversationTypingDisabled, sendTypingStop]);

  useEffect(() => {
    return () => {
      if (typingPulseTimerRef.current != null) {
        window.clearTimeout(typingPulseTimerRef.current);
        typingPulseTimerRef.current = null;
      }
      if (typingStopTimerRef.current != null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (conversationId && user?.id && !conversationTypingDisabled) {
        void supabase.from("conversation_typing").upsert(
          {
            conversation_id: conversationId,
            user_id: user.id,
            updated_at: TYPING_SENTINEL_ISO,
          },
          { onConflict: "conversation_id,user_id" },
        );
      }
    };
  }, [conversationId, user?.id, conversationTypingDisabled]);

  useEffect(() => {
    if (!conversationId || authLoading || !user?.id || conversationTypingDisabled) return;
    const filter = `conversation_id=eq.${conversationId}`;
    const channel = supabase
      .channel(`conversation_typing:${conversationId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversation_typing", filter },
        (payload) => {
          const row = payload.new as { user_id?: string; updated_at?: string } | null;
          if (!row?.user_id || !row.updated_at || row.user_id === user.id) return;
          const t = new Date(row.updated_at).getTime();
          if (Number.isNaN(t)) return;
          const age = Date.now() - t;
          if (age < 0 || age > TYPING_PARTNER_VISIBLE_MS) {
            setPartnerTypingUntil(0);
            return;
          }
          setPartnerTypingUntil(Date.now() + TYPING_PARTNER_VISIBLE_MS);
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conversationId, authLoading, user?.id, conversationTypingDisabled]);

  useEffect(() => {
    if (partnerTypingUntil <= 0) return;
    const id = window.setInterval(() => {
      if (Date.now() >= partnerTypingUntil) setPartnerTypingUntil(0);
    }, 400);
    return () => window.clearInterval(id);
  }, [partnerTypingUntil]);

  useEffect(() => {
    if (!conversationId) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        console.log("[Chat] visibility refresh proposals", { conversationId });
        void reloadProposals(conversationId);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [conversationId, reloadProposals]);

  const sortedProposalsDesc = useMemo(
    () =>
      [...proposals].sort(
        (a, b) => parseCreatedMs(b.created_at) - parseCreatedMs(a.created_at),
      ),
    [proposals],
  );
  const openPrecisePending = useMemo(
    () => sortedProposalsDesc.find((p) => isOpenPreciseActivityProposal(p, nowTick)) ?? null,
    [sortedProposalsDesc, nowTick],
  );
  const hasPendingProposal = openPrecisePending != null;
  const pendingProposal = openPrecisePending;
  const expiredOrDeclinedPrecise = useMemo(
    () =>
      sortedProposalsDesc.find((p) => {
        if (!isPreciseActivitySlot(p)) return false;
        const st = normalizeProposalStatus(p);
        if (st === "accepted" || st === "cancelled") return false;
        if (st === "declined" || st === "expired") return true;
        return (
          (st === "pending" || st === "proposed") &&
          !isActivityProposalResponseWindowOpen(p.created_at, nowTick)
        );
      }) ?? null,
    [sortedProposalsDesc, nowTick],
  );
  const hasAcceptedProposal = useMemo(
    () => sortedProposalsDesc.some((p) => normalizeProposalStatus(p) === "accepted"),
    [sortedProposalsDesc],
  );
  const acceptedProposalForRl = useMemo(
    () => sortedProposalsDesc.find((p) => normalizeProposalStatus(p) === "accepted") ?? null,
    [sortedProposalsDesc],
  );

  const meetupFromProposal = useMemo(
    () =>
      acceptedProposalForRl
        ? parseMeetupConfirmationFromRow(acceptedProposalForRl.meetup_confirmation)
        : null,
    [acceptedProposalForRl],
  );

  const meetupFromMessageFallback = useMemo(() => {
    for (let i = chatMessages.length - 1; i >= 0; i -= 1) {
      const parsed = tryParseMeetupFromMessageBody(chatMessages[i]?.body ?? "");
      if (parsed) return parsed;
    }
    return null;
  }, [chatMessages]);

  const effectiveMeetupPayload = meetupFromProposal ?? meetupFromMessageFallback;

  const meetupConfirmed = effectiveMeetupPayload?.status === "confirmed";

  const chatActivityPhase = useMemo(
    (): ChatActivityFlowPhase =>
      deriveChatActivityFlowPhase({
        meetupConfirmed,
        hasAcceptedProposal,
        hasPendingProposal,
      }),
    [meetupConfirmed, hasAcceptedProposal, hasPendingProposal],
  );

  const isPostMatchNoActivity = chatActivityPhase === "post_match_no_activity";
  const isActivityPending = chatActivityPhase === "activity_pending";
  const isActivityAcceptedConfirming = chatActivityPhase === "activity_accepted_confirming";
  const isActivityConfirmed = chatActivityPhase === "activity_confirmed";

  /** Créneau affiché dans la carte épinglée (hors fil messages). */
  const slotCardProposal = useMemo(() => {
    if (pairBlocked) return null;
    return openPrecisePending ?? acceptedProposalForRl ?? expiredOrDeclinedPrecise ?? null;
  }, [pairBlocked, openPrecisePending, acceptedProposalForRl, expiredOrDeclinedPrecise]);

  const hasMeetupSlot = Boolean(slotCardProposal?.id);
  const productState = getProductState({ hasProposal: hasPendingProposal });

  useEffect(() => {
    if (pendingProposal?.id) console.log("[Chat] active proposal id", pendingProposal.id);
  }, [pendingProposal?.id]);
  const matchOpenedAt = conversationId ? getMatchOpenedAt(conversationId) : null;

  const chatSessionPhase = useMemo((): ChatSessionPhase => {
    if (pairBlocked) return "inactive";
    const baseExpiresAt =
      windowExpiresAt ?? (matchOpenedAt != null ? matchOpenedAt + CHAT_WINDOW_HOURS_MS : null);
    const windowExpired = baseExpiresAt != null && nowTick >= baseExpiresAt;
    if (windowExpired) return "inactive";
    if (chatMessages.length === 0 && proposals.length === 0) return "new_match";
    return "active_chat";
  }, [
    pairBlocked,
    windowExpiresAt,
    matchOpenedAt,
    nowTick,
    chatMessages.length,
    proposals.length,
  ]);

  const sharedSportLead = sharedSports[0]?.trim() ?? "";

  const conversationStarted = useMemo(() => {
    if (!user?.id || !partnerUserId) return false;
    if (!pairChatMeta) {
      return chatMessages.some((m) => isFreeTextChatMessage(m));
    }
    return hasConversationStarted({
      myUserId: user.id,
      partnerUserId,
      chatMessages,
      matchInitiatorUserId,
      myGender: pairChatMeta.myGender,
      myIntent: pairChatMeta.myIntent,
      partnerGender: pairChatMeta.partnerGender,
      partnerIntent: pairChatMeta.partnerIntent,
    });
  }, [
    user?.id,
    partnerUserId,
    pairChatMeta,
    chatMessages,
    matchInitiatorUserId,
  ]);

  const firstMessagePolicyExplain = useMemo(() => {
    if (!user?.id || !partnerUserId || !pairChatMeta) {
      return {
        canSendFreeMessage: conversationStarted,
        reason: conversationStarted ? ("conversation_started" as const) : ("no_user" as const),
      };
    }
    return explainCanSendFreeMessage({
      conversationStarted,
      myUserId: user.id,
      matchInitiatorUserId,
      myGender: pairChatMeta.myGender,
      myIntent: pairChatMeta.myIntent,
      partnerGender: pairChatMeta.partnerGender,
      partnerIntent: pairChatMeta.partnerIntent,
    });
  }, [
    user?.id,
    partnerUserId,
    pairChatMeta,
    conversationStarted,
    matchInitiatorUserId,
  ]);

  const canSendFreeMessage = firstMessagePolicyExplain.canSendFreeMessage;

  const canSendActivity = useMemo(() => {
    if (!user?.id || !partnerUserId) return false;
    if (!pairChatMeta) return true;
    return canUserSendActivityProposal({
      myUserId: user.id,
      myIntent: pairChatMeta.myIntent,
      partnerIntent: pairChatMeta.partnerIntent,
    });
  }, [user?.id, partnerUserId, pairChatMeta]);

  const firstMessagePolicyHint = useMemo(() => {
    if (canSendFreeMessage) return null;
    if (firstMessagePolicyExplain.reason === "hetero_homme_wait") {
      return t("chat_first_message_she_starts");
    }
    const name = partnerName?.trim();
    if (name) return t("chat_first_message_policy_partner", { name });
    return t("chat_first_message_she_starts");
  }, [canSendFreeMessage, firstMessagePolicyExplain.reason, partnerName, t]);

  const partnerPresenceLabel = useMemo(
    () => formatChatPresenceLabel(partnerLastActiveAt, t, nowTick),
    [partnerLastActiveAt, t, nowTick],
  );

  const hasFreeTextMessages = useMemo(
    () => chatMessages.some((m) => isFreeTextChatMessage(m)),
    [chatMessages],
  );

  useEffect(() => {
    if (!import.meta.env.DEV || !user?.id || !partnerUserId) return;
    console.log("[Chat] firstMessagePolicy", {
      currentUserId: user.id,
      otherUserId: partnerUserId,
      currentUserGender: pairChatMeta?.myGender ?? null,
      otherUserGender: pairChatMeta?.partnerGender ?? null,
      hasMessages: hasFreeTextMessages,
      canSendFreeMessage,
      reason: firstMessagePolicyExplain.reason,
    });
  }, [
    user?.id,
    partnerUserId,
    pairChatMeta?.myGender,
    pairChatMeta?.partnerGender,
    hasFreeTextMessages,
    canSendFreeMessage,
    firstMessagePolicyExplain.reason,
  ]);

  useEffect(() => {
    if (!policyToast) return;
    const timer = window.setTimeout(() => setPolicyToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [policyToast]);

  const conversationOpenBannerStorageKey = conversationId
    ? `dismissed_activity_banner_${conversationId}`
    : null;
  const realUserMessageCount = useMemo(
    () => countRealUserExchangeMessages(chatMessages),
    [chatMessages],
  );

  useEffect(() => {
    if (!conversationId || !conversationOpenBannerStorageKey) return;
    const dismissed = isConversationOpenBannerDismissed(conversationOpenBannerStorageKey);
    const enoughExchange = realUserMessageCount >= 2;
    if (enoughExchange && !dismissed) {
      persistConversationOpenBannerDismissed(conversationOpenBannerStorageKey);
    }
  }, [conversationId, conversationOpenBannerStorageKey, realUserMessageCount]);

  useEffect(() => {
    if (!counterProposalSuccessBanner) return;
    const timer = window.setTimeout(() => setCounterProposalSuccessBanner(null), 5000);
    return () => window.clearTimeout(timer);
  }, [counterProposalSuccessBanner]);

  const pendingWithoutResponse = useMemo(() => {
    if (!pendingProposal) return false;
    const createdMs = parseCreatedMs(pendingProposal.created_at);
    if (!createdMs) return false;
    return Date.now() - createdMs >= 2 * 60 * 60 * 1000;
  }, [pendingProposal]);

  /** Retour post-sortie : créneau accepté + heure passée, sans réponse enregistrée. */
  const outingFeedbackEligibleProposal = useMemo(() => {
    if (pairBlocked) return null;
    return findOutingFeedbackEligibleProposal(
      proposals,
      myActivityOutcomes,
      nowTick,
      effectiveMeetupPayload,
      acceptedProposalForRl,
    );
  }, [
    pairBlocked,
    proposals,
    myActivityOutcomes,
    nowTick,
    effectiveMeetupPayload,
    acceptedProposalForRl,
  ]);

  const compactConfirmedDetailLine = useMemo(() => {
    if (!meetupConfirmed || !acceptedProposalForRl) return null;
    const dateLocale = language === "en" ? "en-GB" : "fr-FR";
    return formatCompactConfirmedActivityDetail(
      acceptedProposalForRl,
      dateLocale,
      t("date_to_confirm"),
      effectiveMeetupPayload,
    );
  }, [meetupConfirmed, acceptedProposalForRl, effectiveMeetupPayload, language, t]);

  const proposalDetailActions = useMemo(() => {
    if (!proposalDetail || !user?.id) return null;
    return getAvailableProposalActions(
      buildProposalRulesContext({
        proposal: proposalDetail,
        currentUserId: user.id,
        conversationReady: Boolean(conversationId && user.id),
        pairBlocked,
      }),
    );
  }, [proposalDetail, user?.id, conversationId, pairBlocked]);

  const proposalActionBusy = proposalActionInFlightId !== null;

  const chatTimeline = useMemo((): ChatTimelineItem[] => {
    return chatMessages
      .filter((msg) => {
        const mt = msg.message_type ?? "text";
        if (mt === "activity_proposal") return false;
        if (mt === "activity_proposal_response") return false;
        return true;
      })
      .map((msg) => ({
        kind: "message" as const,
        sortKey: `m:${msg.id}`,
        createdMs: parseCreatedMs(msg.created_at),
        message: msg,
      }))
      .sort((a, b) => {
        if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
        return a.sortKey.localeCompare(b.sortKey);
      });
  }, [chatMessages]);

  useEffect(() => {
    const el = composerDockRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      setComposerDockHeightPx(Math.max(0, Math.round(rect.height)));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [
    pairBlocked,
    messagePolicyError,
    canSendActivity,
    isPostMatchNoActivity,
    isActivityPending,
    pendingProposal?.id,
  ]);

  useEffect(() => {
    if (loading) return;
    const el = messagesScrollRef.current;
    if (!el) return;
    const onScroll = () => {
      stickToBottomRef.current = isChatScrollNearBottom(el);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [loading, conversationId]);

  /** Ouverture / réouverture : scroll bas après chargement + rendu (cartes, composer, images). */
  useEffect(() => {
    if (loading || !conversationId) return;

    if (initialScrollConversationRef.current !== conversationId) {
      initialScrollConversationRef.current = conversationId;
      initialOpenScrollDoneRef.current = false;
      prevTimelineLengthRef.current = 0;
      stickToBottomRef.current = true;
    }

    if (initialOpenScrollDoneRef.current) return;

    requestScrollToBottom({ force: true, behavior: "auto" });

    const finalizeTimer = window.setTimeout(() => {
      if (initialScrollConversationRef.current !== conversationId) return;
      initialOpenScrollDoneRef.current = true;
      prevTimelineLengthRef.current = chatTimeline.length;
    }, 480);

    return () => window.clearTimeout(finalizeTimer);
  }, [
    loading,
    conversationId,
    chatTimeline.length,
    slotCardProposal?.id,
    composerDockHeightPx,
    requestScrollToBottom,
  ]);

  /** Nouveau message entrant : scroll seulement si l'utilisateur est déjà proche du bas. */
  useEffect(() => {
    if (loading || !initialOpenScrollDoneRef.current) return;
    const len = chatTimeline.length;
    if (len <= prevTimelineLengthRef.current) {
      prevTimelineLengthRef.current = len;
      return;
    }
    prevTimelineLengthRef.current = len;
    requestScrollToBottom({ behavior: "auto" });
  }, [chatTimeline.length, loading, requestScrollToBottom]);

  /** Clavier / composer : réajuster seulement si l'utilisateur reste en bas. */
  useEffect(() => {
    if (loading || !initialOpenScrollDoneRef.current) return;
    requestScrollToBottom({ behavior: "auto" });
  }, [composerDockHeightPx, keyboardOpen, keyboardHeight, loading, requestScrollToBottom]);

  const chatConversationInsets = useMemo(
    () =>
      resolveChatConversationInsets({
        keyboardOpen,
        keyboardHeightPx: keyboardHeight,
      }),
    [keyboardOpen, keyboardHeight],
  );

  const lastChatMessageIsProposalResponse = useMemo(() => {
    if (chatMessages.length === 0) return false;
    const last = chatMessages[chatMessages.length - 1];
    return (last?.message_type ?? "text") === "activity_proposal_response";
  }, [chatMessages]);

  const showProposalOutcomeNotice = Boolean(
    proposalOutcomeNotice && !hasAcceptedProposal && !lastChatMessageIsProposalResponse,
  );

  /** Dernier message sortant (accusé de lecture sur celui-ci uniquement). */
  const lastOwnOutgoingMessage = useMemo(() => {
    const uid = user?.id;
    if (!uid) return null;
    for (let i = chatMessages.length - 1; i >= 0; i -= 1) {
      const m = chatMessages[i];
      if (!m || m.sender_id !== uid) continue;
      const mt = m.message_type ?? "text";
      if (mt === "activity_proposal_response") continue;
      if (hasAcceptedProposal && mt === "activity_proposal") continue;
      return m;
    }
    return null;
  }, [chatMessages, user?.id, hasAcceptedProposal]);

  function resolveTextSendGate() {
    if (!user?.id || !partnerUserId) {
      return buildChatTextSendGateSnapshot({
        myUserId: user?.id,
        partnerUserId,
        chatMessages,
        matchInitiatorUserId,
      });
    }
    if (!pairChatMeta) {
      return buildChatTextSendGateSnapshot({
        myUserId: user.id,
        partnerUserId,
        chatMessages,
        matchInitiatorUserId,
      });
    }
    return buildChatTextSendGateSnapshot({
      myUserId: user.id,
      partnerUserId,
      chatMessages,
      matchInitiatorUserId,
      myGender: pairChatMeta.myGender,
      myIntent: pairChatMeta.myIntent,
      partnerGender: pairChatMeta.partnerGender,
      partnerIntent: pairChatMeta.partnerIntent,
    });
  }

  function blockFirstMessagePolicy(): boolean {
    const gate = resolveTextSendGate();
    if (gate.canSend) return false;
    const msg = firstMessagePolicyHint ?? t("chat_first_message_policy_generic");
    setPolicyToast(msg);
    return true;
  }

  function blockActivityProposalPolicy(): boolean {
    if (canSendActivity) return false;
    setMessagePolicyError(firstMessagePolicyHint ?? t("chat_first_message_policy_generic"));
    return true;
  }

  function handleViewSummary() {
    if (outingFeedbackEligibleProposal) {
      setOutingFeedbackSheetOpen(true);
      return;
    }
    setMeetupSheetOpen(true);
  }

  useEffect(() => {
    if (!conversationId || !outingFeedbackEligibleProposal?.id || pairBlocked || loading) return;
    if (wasOutingFeedbackAutoShown(conversationId, outingFeedbackEligibleProposal.id)) return;
    markOutingFeedbackAutoShown(conversationId, outingFeedbackEligibleProposal.id);
    setOutingFeedbackSheetOpen(true);
  }, [conversationId, outingFeedbackEligibleProposal?.id, pairBlocked, loading]);

  function openModifySlotFlow(proposal: ProposalRow) {
    if (pairBlocked) return;
    setCounterReplaceProposalId(proposal.id);
    setCounterPrefill({
      sport: proposal.sport?.trim() || "",
      place: proposal.location?.trim() || "",
    });
    setSuggestionModalExtras(null);
    setModalOpen(true);
  }

  function handleHeaderSlotAction() {
    if (pairBlocked || !canSendActivity) return;
    if (openPrecisePending) {
      openModifySlotFlow(openPrecisePending);
      return;
    }
    if (hasAcceptedProposal) {
      setMeetupSheetOpen(true);
      return;
    }
    setSuggestionModalExtras(null);
    openActivityComposer();
  }

  function handleMeetupSheetModify() {
    if (pairBlocked || !acceptedProposalForRl || !user?.id) return;
    setMeetupSheetOpen(false);
    setRescheduleProposalId(acceptedProposalForRl.id);
  }

  function handleMeetupSheetCancel() {
    if (!acceptedProposalForRl || !user?.id || !conversationId) return;
    void (async () => {
      setMeetupSheetBusy(true);
      try {
        if (meetupConfirmed && effectiveMeetupPayload) {
          const next = stampCleanCancelFromCard(effectiveMeetupPayload, user.id);
          await saveMeetupConfirmation({
            proposalId: acceptedProposalForRl.id,
            conversationId,
            senderId: user.id,
            payload: finalizeMeetupEngagementPayload(next, user.id, partnerUserId),
          });
          await reloadProposals(conversationId);
          await reloadChatMessages(conversationId);
        } else {
          await respondToProposal(acceptedProposalForRl.id, "cancelled");
        }
        setMeetupSheetOpen(false);
      } finally {
        setMeetupSheetBusy(false);
      }
    })();
  }

  function openActivityComposer() {
    if (pairBlocked) return;
    if (hasAcceptedProposal) return;
    if (hasPendingProposal) return;
    if (blockActivityProposalPolicy()) return;
    setModalOpen(true);
  }

  useEffect(() => {
    if (!navState?.openActivityComposer || loading || pairBlocked || openedActivityFromNavRef.current) {
      return;
    }
    if (!pairChatMeta) return;
    openedActivityFromNavRef.current = true;
    openActivityComposer();
  }, [navState?.openActivityComposer, loading, pairBlocked, pairChatMeta]);

  async function sendActivity(payload: ActivityPayload, replaceProposalId: string | null = null) {
    if (!user?.id || !conversationId || !chatMatchId) throw new Error("chat_error_not_connected");
    if (pairBlocked) throw new Error("chat_error_exchange_blocked");
    if (proposalActionInFlightId !== null) throw new Error("chat_error_action_in_flight");
    if (blockActivityProposalPolicy()) throw new Error("chat_first_message_policy_generic");
    if (!replaceProposalId && hasAcceptedProposal) {
      throw new Error("chat_error_activity_confirmed");
    }
    if (!replaceProposalId && hasPendingProposal) {
      throw new Error("chat_double_slot_waiting");
    }

    const notePrefix = hasPlus ? "[Proposition prioritaire SPLove+] " : "";
    const note = `${notePrefix}${payload.message.trim()}`.trim();
    const pl = payload.place.trim();
    if (messageContainsDisallowedContent(note) || (pl.length > 0 && messageContainsDisallowedContent(pl))) {
      throw new Error("safety_content_refusal");
    }

    const fallbackSchedule = computeProposalSchedule(payload.when);
    const scheduledAtForRpc =
      toSupabaseScheduledAtIso(payload.scheduledAt) ??
      toSupabaseScheduledAtIso(fallbackSchedule.scheduledAt);
    if (replaceProposalId && !scheduledAtForRpc) {
      throw new Error("chat_error_generic");
    }
    const scheduledAtIso = scheduledAtForRpc ?? fallbackSchedule.scheduledAt;
    const dateLocale = language === "en" ? "en-GB" : "fr-FR";
    const timeLabel = scheduledAtIso
      ? formatActivitySlotLabel(scheduledAtIso, dateLocale) || fallbackSchedule.timeLabel
      : fallbackSchedule.timeLabel;
    const loc = payload.place.trim() || t("place_to_define");

    let counterPrev: ProposalRow | null = null;
    if (replaceProposalId) {
      counterPrev = findProposalRowForAction(
        replaceProposalId,
        proposals,
        proposalDetail,
        proposalMutation,
      );
      if (!counterPrev?.id) {
        if (import.meta.env.DEV) {
          console.debug("[Chat] sendActivity counter: proposal not found", replaceProposalId);
        }
        return;
      }
      const ctx = buildProposalRulesContext({
        proposal: counterPrev,
        currentUserId: user.id,
        conversationReady: Boolean(conversationId && user.id),
        pairBlocked,
      });
      const gate = assertProposalActionAllowed("counter", ctx);
      if (!gate.ok) {
        if (import.meta.env.DEV) console.debug("[Chat] sendActivity counter blocked", gate.reason);
        if (gate.reason !== "chat_error_proposal_not_found") {
          throw new Error(gate.reason);
        }
        return;
      }
      setProposalMutation({ proposalId: replaceProposalId, action: "counter", snapshot: counterPrev });
    }

    const lockId = replaceProposalId ?? "__create__";
    setProposalActionInFlightId(lockId);
    logActivityFlowState({
      proposalId: replaceProposalId,
      status: counterPrev?.status ?? null,
      proposerId: counterPrev?.proposer_id ?? user.id,
      currentUserId: user.id,
      action: replaceProposalId ? "counter" : "create",
      isSubmitting: true,
      source: "Chat.sendActivity",
    });
    try {
      const res = await createPendingActivityProposal(supabase, {
        conversationId,
        currentUserId: user.id,
        sport: payload.sport,
        timeSlot: timeLabel,
        location: loc,
        note: payload.message.trim() || null,
        scheduledAt: scheduledAtIso ?? null,
        offeredSlots: payload.scheduledSlots ?? [scheduledAtIso],
        slotTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Paris",
        replaceProposalId,
      });
      if ("error" in res) {
        console.warn("[Chat] createPendingActivityProposal failed", res.error);
        if (res.error.code === "message") {
          await reloadProposals(conversationId);
          await reloadChatMessages(conversationId);
        }
        throw new Error(res.error.message);
      }
      if (replaceProposalId) setCounterProposalSuccessBanner(t("counter_proposal_success_banner"));

      setProposalOutcomeNotice(null);
      setModalOpen(false);
      setCounterReplaceProposalId(null);
      setCounterPrefill(null);
      await reloadProposals(conversationId);
      await reloadChatMessages(conversationId);
      logActivityFlowState({
        proposalId: replaceProposalId,
        currentUserId: user.id,
        action: replaceProposalId ? "counter" : "create",
        isSubmitting: false,
        source: "Chat.sendActivity:done",
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (import.meta.env.DEV) {
        console.warn("[Chat] sendActivity error", msg, e);
      }
      if (replaceProposalId && msg === "chat_double_slot_waiting") {
        return;
      }
      if (msg && msg !== "chat_error_proposal_not_found") {
        throw e;
      }
    } finally {
      setProposalActionInFlightId(null);
      setProposalMutation(null);
      logActivityFlowState({
        proposalId: replaceProposalId,
        currentUserId: user.id,
        action: replaceProposalId ? "counter" : "create",
        isSubmitting: false,
        source: "Chat.sendActivity:finally",
      });
    }
  }

  async function handleAutoRelance() {
    if (!user?.id || !conversationId || !pendingProposal || autoRelanceRunning) return;
    if (!autoRelanceEnabled || !hasPlus) {
      setMessagePolicyError(t("chat_error_auto_relance_plus"));
      return;
    }
    if (hasAutoRelanceBeenSent(user.id, pendingProposal.id)) return;

    setAutoRelanceRunning(true);
    const { error } = await supabase.from(CHAT_MESSAGES_TABLE).insert({
      conversation_id: conversationId,
      sender_id: user.id,
      body: t("chat_auto_relance_message"),
    });
    setAutoRelanceRunning(false);

    if (error) {
      setMessagePolicyError(t("chat_error_relance_failed"));
      return;
    }
    markAutoRelanceSent(user.id, pendingProposal.id);
    await reloadChatMessages(conversationId);
  }

  async function submitActivityOutcome(proposalId: string, sentiment: ActivityFeedbackSentiment) {
    if (!user?.id || outcomeSubmitting) return;
    setOutcomeSubmitting(true);
    try {
      const { error } = await supabase.from("activity_participant_outcomes").insert({
        activity_proposal_id: proposalId,
        participant_id: user.id,
        activity_done: true,
        sentiment,
      });
      if (error) {
        console.warn("[Chat] activity_participant_outcomes", error);
        return;
      }
      setMyActivityOutcomes((prev) => ({ ...prev, [proposalId]: sentiment }));
      setOutingFeedbackSheetOpen(false);
    } finally {
      setOutcomeSubmitting(false);
    }
  }

  async function sendChatMessage() {
    if (!user?.id || !conversationId) return;
    if (pairBlocked) {
      setMessagePolicyError(t("chat_error_exchange_blocked"));
      setModerationErrorKind(null);
      return;
    }
    if (blockFirstMessagePolicy()) return;
    const text = draftMessage.trim();
    if (!text) return;
    const moderation = moderateChatComposerText(text);
    if (moderation.blocked) {
      // Ne jamais effacer le brouillon — l’utilisateur peut corriger.
      setMessagePolicyError(
        moderation.kind === "contact" ? t("safety_contact_refusal") : t("safety_commerce_refusal"),
      );
      setModerationErrorKind(moderation.kind);
      return;
    }
    if (messageContainsDisallowedContent(text)) {
      setMessagePolicyError(t("safety_content_refusal"));
      setModerationErrorKind("contact");
      return;
    }
    setMessagePolicyError(null);
    setModerationErrorKind(null);
    setSendingMessage(true);
    try {
      await sendTypingStop();
      console.log("[SEND_MESSAGE_INSERT_ATTEMPT]", {
        conversationId,
        senderId: user.id,
        bodyLength: text.length,
      });
      const { data: inserted, error } = await supabase
        .from(CHAT_MESSAGES_TABLE)
        .insert({
          conversation_id: conversationId,
          sender_id: user.id,
          body: text,
        })
        .select("id")
        .single();
      if (error) {
        console.log("[SEND_MESSAGE_INSERT_ERROR]", {
          conversationId,
          code: error.code ?? null,
          message: error.message ?? null,
          details: error.details ?? null,
          hint: error.hint ?? null,
        });
        logSupabaseTableError(CHAT_MESSAGES_TABLE, "insert", error);
        const msg = (error.message ?? "").toLowerCase();
        if (error.code === "23514" || /contenu non autorisé|splove:/i.test(msg)) {
          setMessagePolicyError(t("safety_content_refusal"));
          setModerationErrorKind("contact");
        } else {
          const friendly = (error.message ?? "").trim() || t("chat_err_messages_load");
          setMessagePolicyError(friendly);
          setModerationErrorKind(null);
        }
        return;
      }
      console.log("[SEND_MESSAGE_INSERT_SUCCESS]", {
        conversationId,
        messageId: inserted?.id ?? null,
      });
      console.log("[MESSAGE_NOTIFICATION_CREATE_SUCCESS]", {
        conversationId,
        messageId: inserted?.id ?? null,
      });
      setDraftMessage("");
      stickToBottomRef.current = true;
      await reloadChatMessages(conversationId);
      requestScrollToBottom({ force: true, behavior: "auto" });
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.log("[SEND_MESSAGE_INSERT_ERROR]", {
        conversationId,
        message: err.message,
        stack: err.stack ?? null,
      });
      setMessagePolicyError(err.message.trim() || t("chat_err_messages_load"));
      setModerationErrorKind(null);
    } finally {
      setSendingMessage(false);
    }
  }

  function handleAddClick() {
    console.log("[Chat] add clicked");
    if (!user?.id || !conversationId) {
      console.error("[Chat] add blocked reason", "notReady");
      return;
    }
    const gate = resolveTextSendGate();
    const text = draftMessage.trim();
    console.log("[SEND_MESSAGE_CLICK]", {
      currentUserId: user.id,
      matchId: chatMatchId,
      text,
      messagesCount: chatMessages.length,
      firstMessageSenderId: gate.firstMessageSenderId,
      femaleUserId: gate.femaleUserId,
      canSend: gate.canSend,
      blockReason: gate.blockReason,
      conversationStarted: gate.conversationStarted,
      policyReason: gate.reason,
    });
    if (pairBlocked) {
      console.error("[Chat] add blocked reason", "pairBlocked");
      setMessagePolicyError(t("chat_error_exchange_blocked"));
      return;
    }
    if (blockFirstMessagePolicy()) {
      console.error("[Chat] add blocked reason", "firstMessagePolicy");
      return;
    }
    if (!text) {
      console.error("[Chat] add blocked reason", "emptyDraft");
      setMessagePolicyError(t("chat_error_write_first"));
      return;
    }
    console.log("[Chat] add payload", { body: text, conversationId, senderId: user.id });
    void sendChatMessage();
  }

  async function respondToProposal(proposalId: string, status: "accepted" | "declined" | "cancelled", selectedSlot?: string) {
    if (!user?.id || !conversationId) return;
    if (proposalActionInFlightId !== null) return;

    const p = findProposalRowForAction(proposalId, proposals, proposalDetail, proposalMutation);
    if (!p?.id) {
      if (import.meta.env.DEV) console.debug("[Chat] respondToProposal skip: no row", proposalId);
      return;
    }
    const ctx = buildProposalRulesContext({
      proposal: p,
      currentUserId: user.id,
      conversationReady: Boolean(conversationId && user.id),
      pairBlocked,
    });
    const action = status === "accepted" ? "accept" : status === "declined" ? "decline" : "cancel";
    const gate = assertProposalActionAllowed(action, ctx);
    if (!gate.ok) {
      logActivityFlowState({
        proposalId,
        status: p.status,
        proposerId: p.proposer_id,
        currentUserId: user.id,
        action,
        isSubmitting: false,
        source: `Chat.respondToProposal:blocked:${gate.reason}`,
      });
      if (import.meta.env.DEV) console.debug("[Chat] respondToProposal blocked", gate.reason);
      if (
        gate.reason !== "chat_error_proposal_not_found" &&
        gate.reason !== "proposal_error_no_longer_editable"
      ) {
        setMessagePolicyError(t(gate.reason));
      } else if (gate.reason === "proposal_error_no_longer_editable") {
        void reloadProposals(conversationId);
        void reloadChatMessages(conversationId);
      }
      return;
    }

    const slots = status === "accepted" ? offeredActivitySlots(p) : [];
    if (slots.length && (!selectedSlot || !slots.includes(selectedSlot) || Date.parse(selectedSlot) <= Date.now())) {
      setMessagePolicyError(t("activity_choose_slot"));
      return;
    }
    const selectingSlot = slots.length > 0;
    const mutationAction: ProposalMutationAction =
      status === "accepted" ? "accept" : status === "declined" ? "decline" : "cancel";
    const respondedAt = new Date().toISOString();
    const optimistic: ProposalRow = { ...p, status, responded_at: respondedAt };

    setProposalMutation({ proposalId, action: mutationAction, snapshot: p });
    setProposalActionInFlightId(proposalId);
    logActivityFlowState({
      proposalId,
      status: optimistic.status,
      proposerId: p.proposer_id,
      currentUserId: user.id,
      action: mutationAction,
      isSubmitting: true,
      source: "Chat.respondToProposal",
    });
    if (!selectingSlot) {
      setProposals((prev) => prev.map((row) => (row.id === proposalId ? optimistic : row)));
      if (proposalDetail?.id === proposalId) setProposalDetail(optimistic);
      if (!isPendingProposalStatus(status)) {
        proposalTerminalOverrideRef.current = { id: proposalId, row: optimistic };
        setLatestProposalTop((prev) => (prev?.id === proposalId ? optimistic : prev));
      }
    }

    try {
      const response =
        status === "accepted"
          ? await acceptActivityProposal(supabase, {
              proposalId,
              conversationId,
              currentUserId: user.id,
              selectedSlot: selectingSlot ? selectedSlot : undefined,
            })
          : status === "declined"
            ? await declineActivityProposal(supabase, {
                proposalId,
                conversationId,
                currentUserId: user.id,
              })
            : await cancelActivityProposal(supabase, { proposalId });
      if ("error" in response) throw new Error(response.error.message);
      setProposalOutcomeNotice({ status });
      setProposalDetail(null);
      setMessagePolicyError(null);
      await reloadProposals(conversationId);
      await reloadChatMessages(conversationId);
      logActivityFlowState({
        proposalId,
        status,
        proposerId: p.proposer_id,
        currentUserId: user.id,
        action: mutationAction,
        isSubmitting: false,
        source: "Chat.respondToProposal:done",
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (!isPendingProposalStatus(status)) {
        proposalTerminalOverrideRef.current = null;
      }
      if (import.meta.env.DEV) console.warn("[Chat] respondToProposal error", msg);
      if (msg && msg !== "chat_error_proposal_not_found") {
        const friendly = userFacingError(t, msg).trim();
        if (friendly.length > 0) {
          setMessagePolicyError(friendly);
        }
      }
      try {
        await reloadProposals(conversationId);
        await reloadChatMessages(conversationId);
      } catch {
        /* resync best-effort */
      }
    } finally {
      setProposalActionInFlightId(null);
      setProposalMutation(null);
      logActivityFlowState({
        proposalId,
        status,
        currentUserId: user.id,
        action: mutationAction,
        isSubmitting: false,
        source: "Chat.respondToProposal:finally",
      });
    }
  }

  async function handleBlockPartner() {
    if (!user?.id || !partnerUserId || blockPartnerInFlightRef.current) return;
    if (!window.confirm(t("block_profile_confirm"))) return;
    blockPartnerInFlightRef.current = true;
    try {
      const { error } = await insertBlock(user.id, partnerUserId);
      if (error) {
        console.error("[Chat] block partner:", error);
        return;
      }
      navigate("/messages", { replace: true });
    } finally {
      blockPartnerInFlightRef.current = false;
    }
  }

  async function handleRelanceWindow() {
    if (!conversationId) return;
    setRelanceBusy(true);
    const newExp = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    const { error } = await supabase
      .from("conversation_windows")
      .update({ window_expires_at: newExp })
      .eq("conversation_id", conversationId);
    setRelanceBusy(false);
    if (error) {
      console.error("[Chat] conversation_windows relance:", error);
      return;
    }
    setWindowExpiresAt(new Date(newExp).getTime());
  }

  function handleProposeActivityClick() {
    if (pairBlocked) return;
    if (hasAcceptedProposal) {
      setMessagePolicyError(t("chat_error_activity_confirmed"));
      return;
    }
    if (hasPendingProposal) return;
    setSuggestionModalExtras(null);
    openActivityComposer();
  }

  if (!conversationId) {
    return <ChatSessionErrorScreen message={t("chat_err_no_conversation")} />;
  }

  if (authLoading && !authGateError) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-app-bg p-6 font-sans">
        <p className="text-sm text-app-muted">{t("chat_loading_session")}</p>
      </div>
    );
  }

  if (authGateError) {
    return <ChatSessionErrorScreen message={authGateError} />;
  }

  if (!user?.id) {
    return <ChatSessionErrorScreen message={t("chat_err_login")} />;
  }

  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-app-bg p-6 font-sans">
        <p className="text-sm text-app-muted">{t("chat_loading_session")}</p>
      </div>
    );
  }

  if (loadError) {
    return <ChatSessionErrorScreen message={loadError} />;
  }

  return (
    <div
      className="splove-chat-shell bg-app-bg font-sans"
      style={{ paddingBottom: chatConversationInsets.shellPaddingBottomPx }}
    >
      <header
        className="relative shrink-0 border-b border-app-border/80 bg-app-card px-3 pb-3"
        style={{ paddingTop: CHAT_HEADER_SAFE_AREA_PADDING_TOP }}
      >
        <div className="mx-auto flex max-w-md items-center gap-2">
          <button
            type="button"
            onClick={() => navigateBackToMessagesList(navigate, location)}
            aria-label={t("back")}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-app-text transition hover:bg-app-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/30"
          >
            <ChevronLeft aria-hidden size={24} strokeWidth={2} />
          </button>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            {partnerPhoto ? (
              partnerPhotoDisplay ? (
                <img
                  src={partnerPhotoDisplay}
                  alt=""
                  className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-app-border"
                />
              ) : (
                <div className="h-9 w-9 shrink-0 rounded-full bg-app-border ring-2 ring-app-border" />
              )
            ) : (
              <div className="h-9 w-9 shrink-0 rounded-full bg-app-border ring-2 ring-app-border" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-[15px] font-bold text-app-text">
                  {partnerName?.trim() || t("chat_plan_activity")}
                </h1>
                {partnerPresenceLabel === t("chat_presence_online") ? (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 ring-2 ring-app-card"
                    aria-hidden
                  />
                ) : null}
                {partnerIdentityVerifiedBadge ? <VerifiedBadge variant="compact" /> : null}
              </div>
              {conversationPlay ? (
                <p
                  className="truncate text-[11px] font-medium leading-tight"
                  style={{ color: `rgb(${conversationPlay.accentRgb})` }}
                >
                  <span aria-hidden>{conversationPlay.emoji} </span>
                  {t(SPLOVE_PLAY_META[conversationPlay.play].lineKey)}
                </p>
              ) : partnerPresenceLabel ? (
                <p className="truncate text-[11px] text-app-muted">{partnerPresenceLabel}</p>
              ) : null}
              {conversationPlay && partnerPresenceLabel ? (
                <p className="truncate text-[10px] text-app-muted">{partnerPresenceLabel}</p>
              ) : null}
            </div>
          </div>

          {!pairBlocked && canSendActivity ? (
            hasAcceptedProposal ? (
              <button
                type="button"
                onClick={() => setMeetupSheetOpen(true)}
                className="inline-flex h-9 max-w-[8.75rem] shrink-0 items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 text-[10px] font-bold leading-tight text-emerald-100 transition hover:bg-emerald-500/20"
              >
                <span aria-hidden>📍</span>
                <span className="truncate">{t("chat_cta_prepare_meetup")}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleHeaderSlotAction}
                aria-label={hasMeetupSlot ? t("chat_edit_slot") : t("chat_create_slot")}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-app-text transition hover:bg-app-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/30"
              >
                <Calendar aria-hidden size={21} strokeWidth={2} />
              </button>
            )
          ) : null}

          <button
            type="button"
            onClick={() => {
              setChatOptionsOpen((v) => !v);
              setChatStyleOpen(false);
            }}
            aria-expanded={chatOptionsOpen}
            aria-label={t("chat_options_aria")}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-app-muted transition hover:bg-app-border hover:text-app-text"
          >
            <span className="text-lg leading-none">•••</span>
          </button>
        </div>
        {chatOptionsOpen ? (
          <div className="absolute right-3 top-[calc(env(safe-area-inset-top,0px)+3.25rem)] z-20 w-[230px] rounded-2xl border border-app-border/90 bg-app-card p-2 shadow-xl ring-1 ring-white/[0.05]">
            <button
              type="button"
              onClick={() => setChatStyleOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] font-medium text-app-text transition hover:bg-app-border/50"
            >
              <span>{t("chat_style")}</span>
              <span className="text-app-muted">{chatStyleOpen ? "−" : "+"}</span>
            </button>
            {chatStyleOpen ? (
              <div className="mt-1 space-y-2 rounded-xl bg-app-bg/80 px-2 py-2">
                <p className="px-1 text-[11px] leading-snug text-app-muted">
                  {t("chat_style_hint")}
                </p>
                <div className="space-y-1">
                  {CHAT_ACCENT_OPTIONS.map((opt) => {
                    const active = chatAccentTheme === opt;
                    const optDef = getChatBubbleColorDef(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          if (!conversationId) return;
                          setChatAccentTheme(opt);
                          saveConversationMessageBubbleThemeToStorage(conversationId, opt);
                          setChatOptionsOpen(false);
                          setChatStyleOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12px] transition ${
                          active
                            ? "bg-app-border/70 text-app-text"
                            : "text-app-muted hover:bg-app-border/40 hover:text-app-text"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className={`h-2.5 w-2.5 rounded-full ${optDef.dotClass}`} />
                          {t(optDef.label)}
                        </span>
                        {active ? <span className="text-[11px]">{t("active")}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {partnerUserId && user?.id ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setChatOptionsOpen(false);
                    setReportOpen(true);
                  }}
                  className="mt-1 flex w-full rounded-xl px-3 py-2 text-left text-[13px] font-medium text-app-muted transition hover:bg-app-border/50 hover:text-app-text"
                >
                  {t("report_profile")}
                </button>
                {!pairBlocked ? (
                  <button
                    type="button"
                    onClick={() => {
                      setChatOptionsOpen(false);
                      void handleBlockPartner();
                    }}
                    className="flex w-full rounded-xl px-3 py-2 text-left text-[13px] font-medium text-app-muted transition hover:bg-app-border/50 hover:text-app-text"
                  >
                    {t("hide_profile")}
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </header>

      <main ref={chatMainRef} className="splove-chat-shell__main mx-auto w-full min-h-0 min-w-0 max-w-md flex-1 px-4 pt-4">
        {/* Keep meetup cards reachable even when their combined height exceeds the viewport. */}
        <div
          className="min-h-0 min-w-0 shrink overflow-y-auto overscroll-y-contain"
          style={{ flex: "0 1 auto", maxHeight: "70%" }}
        >
        {pairBlocked ? (
          <p className="mb-3 rounded-xl border border-app-border bg-app-border/90 px-3 py-2.5 text-sm leading-snug text-app-text">
            {t("chat_blocked_organize")}
          </p>
        ) : null}
        {!pairBlocked ? (
          <ChatMeetupPinnedSection
            pairBlocked={pairBlocked}
            conversationPlay={conversationPlay}
            slotProposal={slotCardProposal}
            meetupPayload={effectiveMeetupPayload}
            meetupConfirmed={meetupConfirmed}
            hasAcceptedProposal={hasAcceptedProposal}
            nowMs={nowTick}
            currentUserId={user?.id}
            conversationReady={Boolean(conversationId && user?.id)}
            canProposeSlot={canSendActivity && !hasAcceptedProposal}
            proposalActionLocked={proposalActionBusy}
            proposalActionInFlightId={proposalActionInFlightId}
            proposalMutationAction={proposalMutation?.action ?? null}
            proposalMutationProposalId={proposalMutation?.proposalId ?? null}
            onProposeSlot={() => handleProposeActivityClick()}
            onViewMeetup={() => setMeetupSheetOpen(true)}
            onViewSummary={handleViewSummary}
            onOpenProposalDetail={(proposal) => setProposalDetail(proposal as ProposalRow)}
            onAcceptProposal={(proposalId, slot) => void respondToProposal(proposalId, "accepted", slot)}
            onDeclineProposal={(proposalId) => void respondToProposal(proposalId, "declined")}
            onModifyProposal={(proposal) => openModifySlotFlow(proposal as ProposalRow)}
            onCancelProposal={(proposalId) => void respondToProposal(proposalId, "cancelled")}
          />
        ) : null}
        {!pairBlocked && acceptedProposalForRl && user?.id && conversationId &&
        effectiveMeetupPayload?.engagement?.phase !== "cancelled_cleanly" &&
        effectiveMeetupPayload?.engagement?.phase !== "completed" ? (
          <MeetupReschedulePanel
            key={acceptedProposalForRl.id + ":" + user.id}
            proposalId={acceptedProposalForRl.id}
            currentUserId={user.id}
            currentSlot={acceptedProposalForRl.selected_slot ?? acceptedProposalForRl.scheduled_at}
            currentLocation={acceptedProposalForRl.location ?? effectiveMeetupPayload?.location}
            composerOpen={rescheduleProposalId === acceptedProposalForRl.id}
            onCloseComposer={() => setRescheduleProposalId(null)}
            onChanged={async () => {
              if (proposalTerminalOverrideRef.current?.id === acceptedProposalForRl.id) {
                proposalTerminalOverrideRef.current = null;
              }
              await reloadProposals(conversationId);
            }}
            nowMs={nowTick}
          />
        ) : null}
        {!pairBlocked && isActivityPending && pendingWithoutResponse ? (
          <div className="mb-3 rounded-2xl border border-app-border/80 bg-app-card px-4 py-3 shadow-sm">
            <p className="text-[12px] leading-snug text-app-muted">
              {t("chat_pending_nudge")} {hasPlus ? t("chat_pending_nudge_cta_plus") : t("chat_pending_nudge_cta_free")}
            </p>
            {hasPlus ? (
              <button
                type="button"
                disabled={autoRelanceRunning || !autoRelanceEnabled}
                onClick={() => void handleAutoRelance()}
                className="mt-2 rounded-xl border border-app-border bg-app-bg px-3 py-2 text-[12px] font-semibold text-app-text disabled:opacity-50"
              >
                {autoRelanceRunning ? t("chat_relance_sending") : t("chat_relance_auto")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate("/splove-plus")}
                className="mt-2 rounded-xl border border-app-border bg-app-bg px-3 py-2 text-[12px] font-semibold text-app-text"
              >
                {t("chat_discover_splove_plus")}
              </button>
            )}
          </div>
        ) : null}
        {!pairBlocked && isActivityConfirmed && compactConfirmedDetailLine && !hasAcceptedProposal ? (
          <ChatConfirmedActivityCard
            detailLine={compactConfirmedDetailLine}
            onViewMeetup={() => navigate("/mes-rencontres?tab=confirmed")}
          />
        ) : null}
        {!pairBlocked &&
        isActivityAcceptedConfirming &&
        acceptedProposalForRl &&
        conversationId &&
        user?.id &&
        !effectiveMeetupPayload ? (
          <div className="mb-3">
            <MeetingConfirmationPanel
              key={acceptedProposalForRl.id}
              proposalId={acceptedProposalForRl.id}
              conversationId={conversationId}
              currentUserId={user.id}
              otherParticipantId={partnerUserId}
              sport={acceptedProposalForRl.sport}
              timeSlot={acceptedProposalForRl.time_slot}
              initialLocation={acceptedProposalForRl.location}
              language={language}
              onSaved={async () => {
                await reloadProposals(conversationId);
                await reloadChatMessages(conversationId);
              }}
            />
          </div>
        ) : null}
        {!pairBlocked && isPostMatchNoActivity ? (
        <ChatPostMatchPanel
          productState={productState}
          matchOpenedAt={matchOpenedAt}
          windowExpiresAt={windowExpiresAt}
          nowTick={nowTick}
          onProposeClick={() => {
            if (hasPendingProposal) {
              console.error("[Chat] add blocked", "pendingProposalExists");
              setMessagePolicyError(t("chat_error_slot_pending_detail"));
              return;
            }
            handleProposeActivityClick();
          }}
          proposeDisabled={hasPendingProposal || hasAcceptedProposal || pairBlocked}
          showCompactPropose
          onRelanceWindow={handleRelanceWindow}
          relanceBusy={relanceBusy}
          onActivityBannerClick={
            pendingProposal
              ? () => {
                  console.log("[Chat] active proposal clicked", pendingProposal.id);
                }
              : undefined
          }
        />
        ) : null}

        {showProposalOutcomeNotice && proposalOutcomeNotice ? (
          <div className="mb-3 rounded-2xl border border-app-border/90 bg-app-card px-4 py-3 text-center text-[13px] font-semibold leading-snug text-app-text shadow-sm">
            {proposalOutcomeNotice.status === "accepted"
              ? t("chat_proposal_outcome_accepted")
              : proposalOutcomeNotice.status === "declined"
                ? t("chat_proposal_outcome_declined")
                : t("chat_proposal_outcome_cancelled")}
          </div>
        ) : null}

        {counterProposalSuccessBanner ? (
          <div
            className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-center text-[13px] leading-snug text-emerald-100"
            role="status"
          >
            {counterProposalSuccessBanner}
          </div>
        ) : null}

        </div>

        <div
          ref={messagesScrollRef}
          className="splove-chat-messages-scroll min-h-0 min-w-0 flex-1 space-y-3 pb-2"
          style={{ paddingBottom: `${chatConversationInsets.messagesScrollPaddingBottomPx}px` }}
        >
          {!pairBlocked && chatTimeline.length === 0 && chatSessionPhase === "new_match" ? (
            <div className="space-y-2" aria-label={t("chat_quick_suggestions_aria")}>
              <p className="text-[13px] font-semibold text-app-text">{t("chat_start_conversation")}</p>
              {CHAT_QUICK_SUGGESTION_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setDraftMessage(t(key));
                    setMessagePolicyError(null);
                    setModerationErrorKind(null);
                    requestAnimationFrame(() => chatMessageInputRef.current?.focus());
                  }}
                  className="flex w-full items-center rounded-full border border-app-border/90 bg-transparent px-4 py-2.5 text-left text-[13px] font-medium leading-snug text-app-text transition hover:border-app-accent/35"
                >
                  {t(key)}
                </button>
              ))}
            </div>
          ) : null}
            <div className="space-y-3">
              {chatTimeline.map((item) => {
                const m = item.message;
                const mine = m.sender_id === user?.id;
                const mt = m.message_type ?? "text";
                const showReadStatus = mine && lastOwnOutgoingMessage?.id === m.id;
                return (
                  <div
                    key={item.sortKey}
                    className={`flex max-w-[80%] min-w-0 flex-col ${mine ? "ml-auto items-end" : "mr-auto items-start"}`}
                  >
                    <div
                      className={
                        mine
                          ? `chat-message-bubble ${getOwnMessageBubbleClassName(chatAccentTheme)}`
                          : "chat-message-bubble rounded-2xl border border-app-border bg-app-card px-3.5 py-2.5 text-sm leading-snug text-app-text shadow-sm"
                      }
                      {...{ "x-apple-data-detectors": "false" }}
                    >
                      {mt === "coup_franc" && !mine ? (
                        <div className="mb-1.5">
                          <CoupFrancBadge label={t("coup_franc.badge")} />
                        </div>
                      ) : null}
                      {m.body}
                    </div>
                    <ChatMessageMeta
                      createdAt={m.created_at}
                      align={mine ? "right" : "left"}
                      readAt={m.read_at}
                      showReadStatus={showReadStatus}
                    />
                  </div>
                );
              })}
            </div>
            <div
              ref={messagesEndRef}
              className="h-1 shrink-0"
              aria-hidden
            />
        </div>
      </main>

      <div
        ref={composerDockRef}
        className={`splove-chat-composer-dock shrink-0 border-t border-app-border/80 px-4 py-2${keyboardOpen ? " splove-chat-composer-dock--keyboard-open" : ""}`}
        style={{
          paddingBottom: chatConversationInsets.composerPaddingBottom,
        }}
      >
        {!pairBlocked && partnerName && partnerTypingUntil > Date.now() ? (
          <p className="mb-1.5 text-[12px] italic leading-snug text-app-muted" aria-live="polite">
            {t("chat_typing", { name: partnerName ?? "" })}
          </p>
        ) : null}
        {!pairBlocked ? (
          <>
            <div className="flex h-11 min-w-0 items-center gap-2 rounded-full border border-app-border/90 bg-app-card px-2">
              <ChatEmojiPicker
                disabled={sendingMessage || pairBlocked}
                onEmojiSelect={(emoji) => appendEmojiToDraft(emoji)}
              />
              <textarea
                ref={chatMessageInputRef}
                value={draftMessage}
                onChange={(e) => {
                  setDraftMessage(e.target.value);
                  setMessagePolicyError(null);
                  setModerationErrorKind(null);
                  scheduleTypingPulse();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleAddClick();
                  }
                }}
                onFocus={() => {
                  if (stickToBottomRef.current) {
                    window.setTimeout(() => requestScrollToBottom({ behavior: "auto" }), 320);
                  }
                }}
                placeholder={t("chat_placeholder")}
                rows={1}
                disabled={sendingMessage || pairBlocked}
                enterKeyHint="send"
                autoComplete="off"
                className={`max-h-20 min-h-[36px] min-w-0 flex-1 resize-none bg-transparent px-1 py-1.5 text-base leading-snug text-app-text placeholder:text-app-muted focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${canSendFreeMessage ? chatInputFocusClass : ""}`}
              />
              <button
                type="button"
                onClick={() => handleAddClick()}
                disabled={sendingMessage}
                aria-label={t("chat_add")}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                style={{ background: chatSendButtonStyle.bg, color: chatSendButtonStyle.text }}
              >
                <IconSend size={18} color="currentColor" />
              </button>
            </div>
          </>
        ) : null}
        {messagePolicyError ? (
          <div
            role="alert"
            className="mt-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[13px] leading-snug text-amber-100"
          >
            <p>{messagePolicyError}</p>
            {moderationErrorKind === "commerce" ? (
              <button
                type="button"
                className="mt-2 text-[12px] font-semibold underline decoration-amber-200/50 underline-offset-2"
                onClick={() => {
                  const ok = window.confirm(t("chat_moderation_false_positive_confirm"));
                  if (!ok) return;
                  setMessagePolicyError(null);
                  setModerationErrorKind(null);
                  if (partnerUserId) setReportOpen(true);
                }}
              >
                {t("chat_moderation_false_positive")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {proposalDetail ? (
        <div
          className="fixed inset-0 z-[101] flex items-end justify-center bg-slate-900/40 px-3 pb-0 pt-10 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="proposal-detail-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setProposalDetail(null);
          }}
        >
          <div
            className="mb-safe max-h-[min(88vh,560px)] w-full max-w-md overflow-y-auto rounded-t-3xl bg-app-card shadow-2xl ring-1 ring-app-border/80 sm:rounded-3xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="border-b border-app-border/80 px-4 py-3">
              <h2 id="proposal-detail-title" className="text-base font-bold text-app-text">
                {t("proposal_detail_title")}
              </h2>
              {proposalDetail.supersedes_proposal_id ? (
                <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-[#FF1E2D]/90">
                  {t("proposal_counter_badge")}
                </p>
              ) : null}
              <p className="mt-0.5 text-[12px] text-app-muted">
                {proposalStatusCardLine(t, proposalDetail)}
              </p>
            </div>
            <div className="space-y-3 px-4 py-4 text-app-text">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">{t("activity")}</p>
                <p className="mt-0.5 text-[15px] font-semibold">{proposalDetail.sport}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">{t("when")}</p>
                <p className="mt-0.5 text-sm">
                  {isPendingProposalStatus(proposalDetail.status) && offeredActivitySlots(proposalDetail).length
                    ? t("activity_offered_slots")
                    : proposalDetail.time_slot?.trim() || t("date_to_confirm")}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">{t("place")}</p>
                <p className="mt-0.5 text-sm">{proposalDetail.location?.trim() || "—"}</p>
              </div>
              {proposalDetail.note?.trim() ? (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">{t("message")}</p>
                  <p className="mt-0.5 whitespace-pre-wrap text-sm leading-snug">{proposalDetail.note}</p>
                </div>
              ) : null}
              {user?.id && normalizeProposalStatus(proposalDetail) === "accepted" ? (
                <div className="rounded-xl border border-app-border/80 bg-app-bg/80 px-3 py-2.5 text-[13px] leading-snug">
                  <p className="font-semibold text-emerald-200/95">{`✅ ${t("accepted")}`}</p>
                </div>
              ) : null}
              {user?.id && normalizeProposalStatus(proposalDetail) === "declined" ? (
                <div className="rounded-xl border border-app-border/80 bg-app-bg/80 px-3 py-2.5 text-[13px] leading-snug">
                  <p className="font-semibold text-app-muted">{`❌ ${t("refused")}`}</p>
                </div>
              ) : null}
              {user?.id && isCounterProposedModalStatus(proposalDetail.status) ? (
                <div className="rounded-xl border border-app-border/80 bg-app-bg/80 px-3 py-2.5 text-[13px] leading-snug">
                  <p className="font-semibold text-app-muted">{`🔁 ${t("counter_proposal_sent")}`}</p>
                </div>
              ) : null}
              {user?.id &&
              (proposalDetailActions?.accept || proposalDetailActions?.decline || proposalDetailActions?.counter) ? (
                <div className="space-y-2">
                  {proposalDetailActions.accept && offeredActivitySlots(proposalDetail).length ? (
                    <ProposalSlotPicker key={proposalDetail.id}
                      slots={offeredActivitySlots(proposalDetail)}
                      busy={proposalActionBusy || pairBlocked}
                      onConfirm={(slot) => void respondToProposal(proposalDetail.id, "accepted", slot)}
                    />
                  ) : proposalDetailActions.accept ? (
                    <button
                      type="button"
                      disabled={proposalActionBusy || pairBlocked}
                      onClick={() => {
                        console.log("[Chat] accept clicked", proposalDetail.id);
                        void respondToProposal(proposalDetail.id, "accepted");
                      }}
                      className="w-full rounded-xl py-2.5 text-[13px] font-bold shadow-sm transition hover:opacity-95 disabled:opacity-50"
                      style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}
                    >
                      {t("proposal_yes")}
                    </button>
                  ) : null}
                  {proposalDetailActions.decline ? (
                    <button
                      type="button"
                      disabled={proposalActionBusy || pairBlocked}
                      onClick={() => {
                        console.log("[Chat] decline clicked", proposalDetail.id);
                        void respondToProposal(proposalDetail.id, "declined");
                      }}
                      className="w-full rounded-xl border border-app-border bg-app-bg py-2.5 text-[13px] font-semibold text-app-text transition hover:bg-app-border disabled:opacity-50"
                    >
                      {t("proposal_no")}
                    </button>
                  ) : null}
                  {proposalDetailActions.counter ? (
                    <button
                      type="button"
                      disabled={proposalActionBusy || pairBlocked}
                      onClick={() => {
                        console.log("[Chat] counter proposal clicked", proposalDetail.id);
                        setCounterReplaceProposalId(proposalDetail.id);
                        setCounterPrefill({
                          sport: proposalDetail.sport?.trim() || "",
                          place: proposalDetail.location?.trim() || "",
                        });
                        setProposalDetail(null);
                        openActivityComposer();
                      }}
                      className="w-full rounded-xl border border-app-border bg-app-bg py-2.5 text-[13px] font-semibold text-app-text transition hover:bg-app-border disabled:opacity-50"
                    >
                      🔁 {t("proposal_counter_suggest")}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {user?.id &&
              proposalDetailActions &&
              !proposalDetailActions.accept &&
              !proposalDetailActions.decline &&
              !proposalDetailActions.counter &&
              normalizeProposalStatus(proposalDetail) !== "accepted" &&
              normalizeProposalStatus(proposalDetail) !== "declined" &&
              !isCounterProposedModalStatus(proposalDetail.status) ? (
                <div className="rounded-xl border border-app-border/80 bg-app-bg/80 px-3 py-2.5 text-[13px] leading-snug">
                  <p className="font-semibold text-app-muted">
                    {proposalFrozenLine(t, proposalDetail)}
                  </p>
                </div>
              ) : null}
            </div>
            <div className="border-t border-app-border/80 px-4 py-3">
              <button
                type="button"
                onClick={() => setProposalDetail(null)}
                className="w-full rounded-xl border border-app-border bg-app-bg py-2.5 text-[13px] font-semibold text-app-text transition hover:bg-app-border"
              >
                {t("close")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ChatOutingFeedbackSheet
        open={outingFeedbackSheetOpen && Boolean(outingFeedbackEligibleProposal)}
        busy={outcomeSubmitting}
        onClose={() => setOutingFeedbackSheetOpen(false)}
        onSubmit={(sentiment) => {
          if (!outingFeedbackEligibleProposal?.id) return;
          void submitActivityOutcome(outingFeedbackEligibleProposal.id, sentiment);
        }}
      />

      <ChatMeetupDetailSheet
        open={meetupSheetOpen}
        onClose={() => setMeetupSheetOpen(false)}
        proposal={acceptedProposalForRl}
        meetupPayload={effectiveMeetupPayload}
        meetupConfirmed={meetupConfirmed}
        onModify={handleMeetupSheetModify}
        onCancel={handleMeetupSheetCancel}
        actionBusy={meetupSheetBusy || proposalActionBusy}
      />

      <ProposalComposerModal
        open={modalOpen}
        onClose={() => {
          setCounterReplaceProposalId(null);
          setCounterPrefill(null);
          setModalOpen(false);
        }}
        sharedSports={sharedSports}
        titleOverride={
          counterReplaceProposalId ? t("proposal_counter_modal_title") : suggestionModalExtras?.title
        }
        descriptionOverride={
          counterReplaceProposalId ? t("proposal_counter_modal_desc") : suggestionModalExtras?.subtitle
        }
        submitLabel={counterReplaceProposalId ? t("proposal_counter_submit") : undefined}
        onBack={
          counterReplaceProposalId
            ? () => {
                const id = counterReplaceProposalId;
                setModalOpen(false);
                setCounterReplaceProposalId(null);
                setCounterPrefill(null);
                const p = proposals.find((x) => x.id === id);
                if (p) setProposalDetail(p);
              }
            : undefined
        }
        initialSport={
          counterPrefill?.sport ??
          (!counterReplaceProposalId && suggestionModalExtras && sharedSportLead ? sharedSportLead : undefined)
        }
        initialPlace={counterPrefill?.place}
        suggestedSlots={suggestedSlots}
        allowMultipleSlots
        onSubmit={async (p) => {
          await sendActivity(p, counterReplaceProposalId);
          setCounterReplaceProposalId(null);
          setCounterPrefill(null);
          setModalOpen(false);
        }}
      />

      {reportOpen && partnerUserId && user?.id ? (
        <ReportModal
          reportedProfileId={partnerUserId}
          reporterId={user.id}
          onClose={() => setReportOpen(false)}
        />
      ) : null}

      {policyToast ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-24 left-1/2 z-[120] max-w-[min(20rem,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-app-border/90 bg-app-card px-4 py-2.5 text-center text-[13px] leading-snug text-app-text shadow-lg"
        >
          {policyToast}
        </div>
      ) : null}
    </div>
  );
}
