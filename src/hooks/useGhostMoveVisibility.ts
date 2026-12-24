import { useCallback, useEffect, useRef, useState } from "react";
import { resolveActiveGhostWindowEndMs, resolveGhostMoveToggleAccess } from "../lib/ghostMoveVisibility";
import {
  fetchGhostModeActivationRows,
  fetchGhostModeCreditQty,
  fetchGhostMoveVisible,
} from "../lib/sploveGhostModeEntitlement";
import { fetchViewerHasSplovePlus } from "../lib/premiumEntitlementAccess";
import {
  SPLOVE_ENTITLEMENT_CHANGED_EVENT,
  type SploveEntitlementChangedDetail,
} from "../lib/sploveEntitlementEvents";
import { setGhostMoveVisible } from "../services/sploveCommerce.service";
import { userHasFeature } from "../services/features.service";

export type GhostMoveVisibilityState = {
  /** Fenêtre active, crédit ghost_mode, ou accès inclus. */
  ghostEntitlementActive: boolean;
  /** Crédit en stock et fenêtre pas encore ouverte. */
  creditReady: boolean;
  /** Fin serveur de la fenêtre active, même si le profil est repassé en Visible. */
  windowEndsAtMs: number | null;
  /** Pack SPLove+ actif : priorité sur une activation individuelle. */
  splovePlusActive: boolean;
  creditQty: number;
  /** true = Visible dans Move, false = Discret. */
  moveVisible: boolean;
  loading: boolean;
  saving: boolean;
  setMoveVisible: (visible: boolean) => Promise<boolean>;
  refresh: () => Promise<void>;
};

export { ghostActivationActive, isGhostModeEntitlementActive } from "../lib/sploveGhostModeEntitlement";

export function useGhostMoveVisibility(userId: string | null): GhostMoveVisibilityState {
  const [ghostEntitlementActive, setGhostEntitlementActive] = useState(false);
  const [creditReady, setCreditReady] = useState(false);
  const [windowEndsAtMs, setWindowEndsAtMs] = useState<number | null>(null);
  const [splovePlusActive, setSplovePlusActive] = useState(false);
  const [creditQty, setCreditQty] = useState(0);
  const [moveVisible, setMoveVisibleState] = useState(true);
  const [loading, setLoading] = useState(Boolean(userId));
  const [saving, setSaving] = useState(false);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const requestRef = useRef(0);
  const loadedForRef = useRef<string | null>(null);
  const savingRef = useRef(false);

  const refresh = useCallback(async () => {
    const uid = userIdRef.current;
    const requestId = ++requestRef.current;
    if (!uid) {
      loadedForRef.current = null;
      setGhostEntitlementActive(false);
      setCreditReady(false);
      setWindowEndsAtMs(null);
      setSplovePlusActive(false);
      setCreditQty(0);
      setMoveVisibleState(true);
      setLoading(false);
      return;
    }

    if (loadedForRef.current !== uid) setLoading(true);
    try {
      const [activationRes, visibleFromProfile, packActive, ghostEntitled, legacyEntitled, creditQty] =
        await Promise.all([
          fetchGhostModeActivationRows(uid),
          fetchGhostMoveVisible(uid),
          fetchViewerHasSplovePlus(uid),
          userHasFeature("ghost_mode"),
          userHasFeature("ghost"),
          fetchGhostModeCreditQty(uid),
        ]);
      if (requestId !== requestRef.current || userIdRef.current !== uid) return;

      const access = resolveGhostMoveToggleAccess({
        activationRows: activationRes.rows,
        includedAccess: packActive || ghostEntitled || legacyEntitled,
        creditQty,
      });

      if (activationRes.error && activationRes.rows.length === 0 && !access.showToggle) {
        console.warn("[useGhostMoveVisibility] ghost entitlement unresolved", {
          userId: uid,
          error: activationRes.error,
        });
      }

      setGhostEntitlementActive(access.showToggle);
      setCreditReady(access.creditReady);
      setCreditQty(creditQty);
      setSplovePlusActive(packActive);
      setWindowEndsAtMs(resolveActiveGhostWindowEndMs(activationRes.rows, Date.now()));

      if (visibleFromProfile != null) {
        setMoveVisibleState(visibleFromProfile);
      }
      loadedForRef.current = uid;
    } catch (err) {
      if (requestId !== requestRef.current) return;
      console.warn("[useGhostMoveVisibility] refresh failed", err);
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [userId, refresh]);

  useEffect(() => {
    if (!userId) return;
    // Relit les droits. Le compte à rebours, lui, avance en local.
    const interval = window.setInterval(() => {
      void refresh();
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [userId, refresh]);

  useEffect(() => {
    if (!userId) return;
    const onEntitlementChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<SploveEntitlementChangedDetail>).detail;
      if (detail?.userId && detail.userId !== userId) return;
      void refresh();
    };
    window.addEventListener(SPLOVE_ENTITLEMENT_CHANGED_EVENT, onEntitlementChanged);
    return () => window.removeEventListener(SPLOVE_ENTITLEMENT_CHANGED_EVENT, onEntitlementChanged);
  }, [userId, refresh]);

  const setMoveVisible = useCallback(
    async (visible: boolean): Promise<boolean> => {
      const uid = userIdRef.current;
      if (!uid || savingRef.current) return false;

      const prev = moveVisible;
      savingRef.current = true;
      setMoveVisibleState(visible);
      setSaving(true);
      try {
        const res = await setGhostMoveVisible(uid, visible);
        if (!res.ok) {
          setMoveVisibleState(prev);
          console.warn("[useGhostMoveVisibility] setGhostMoveVisible failed", res.error);
          return false;
        }
        if (typeof res.ghost_move_visible === "boolean") {
          setMoveVisibleState(res.ghost_move_visible);
        }
        await refresh();
        return true;
      } catch (err) {
        setMoveVisibleState(prev);
        console.warn("[useGhostMoveVisibility] setMoveVisible error", err);
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [moveVisible, refresh],
  );

  return {
    ghostEntitlementActive,
    creditReady,
    windowEndsAtMs,
    splovePlusActive,
    creditQty,
    moveVisible,
    loading,
    saving,
    setMoveVisible,
    refresh,
  };
}
