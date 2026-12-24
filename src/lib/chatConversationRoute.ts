import type { Location, NavigateFunction } from "react-router-dom";
import { CHAT_BACK_TO_MOVE_PATH } from "./chatPresenceStatus";

export const MESSAGES_LIST_ROUTE = "/messages";

/** Retour écran principal Move — remplace l’entrée courante (ex. `/chat/:id` invalide). */
export function navigateToMoveHome(navigate: NavigateFunction): void {
  navigate(CHAT_BACK_TO_MOVE_PATH, { replace: true });
}

const ALLOWED_MATCH_RETURN_PATHS = new Set([
  "/notifications",
  "/messages",
  "/move",
  "/likes-you",
  "/profile",
  "/second-chances",
  "/mes-rencontres",
]);

/** Route interne SPLove autorisée pour le retour depuis Match (`location.state.returnTo`). */
export function resolveMatchReturnTo(returnTo: unknown): string | null {
  if (typeof returnTo !== "string") return null;
  const trimmed = returnTo.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;

  const query = trimmed.includes("?") ? trimmed.slice(trimmed.indexOf("?")) : "";
  let pathOnly = trimmed.split("?")[0] ?? "";
  if (pathOnly.length > 1 && pathOnly.endsWith("/")) {
    pathOnly = pathOnly.slice(0, -1);
  }
  const normalizedPath = pathOnly === "/likes" ? "/likes-you" : pathOnly;
  if (
    !ALLOWED_MATCH_RETURN_PATHS.has(normalizedPath) &&
    !normalizedPath.startsWith("/mes-rencontres")
  ) {
    return null;
  }
  if (pathOnly === "/likes") return `/likes-you${query}`;
  return trimmed;
}

/** Retour Match — `returnTo` explicite si autorisé, sinon Move avec replace. */
export function navigateMatchBack(navigate: NavigateFunction, returnTo: unknown): void {
  const target = resolveMatchReturnTo(returnTo);
  if (!target) {
    navigateToMoveHome(navigate);
    return;
  }
  if (target.includes("?")) {
    const [path, query] = target.split("?");
    navigate({ pathname: path, search: `?${query}` }, { replace: true });
    return;
  }
  navigate(target, { replace: true });
}

function normalizePathname(pathname: string): string {
  const raw = (pathname || "/").split("?")[0]!.split("#")[0] || "/";
  if (raw.length > 1 && raw.endsWith("/")) return raw.slice(0, -1);
  return raw || "/";
}

/**
 * Conversation individuelle ouverte — `/chat/:conversationId`.
 * La liste `/messages` n’est pas une conversation.
 */
export function isChatConversationRoute(pathname: string): boolean {
  const path = normalizePathname(pathname);
  if (!path.startsWith("/chat/")) return false;
  const conversationId = path.slice("/chat/".length);
  return conversationId.length > 0 && !conversationId.includes("/");
}

export type ChatNavigationState = {
  fromMessagesList?: boolean;
};

/** Retour liste Messages — history.back seulement si l’entrée vient de la liste. */
export function navigateBackToMessagesList(
  navigate: NavigateFunction,
  location: Location,
): void {
  const state = (location.state ?? null) as ChatNavigationState | null;
  if (state?.fromMessagesList) {
    navigate(-1);
    return;
  }
  navigate(MESSAGES_LIST_ROUTE);
}
