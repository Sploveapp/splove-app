import { useCallback, useEffect, useState } from "react";
import { fetchViewerHasSplovePlus } from "../lib/premiumEntitlementAccess";
import {
  SPLOVE_ENTITLEMENT_CHANGED_EVENT,
  type SploveEntitlementChangedDetail,
} from "../lib/sploveEntitlementEvents";

export type SplovePlusEntitlementState = {
  /** Aligné sur discover_user_has_splove_plus() côté Supabase. */
  splovePlusActive: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
};

export function useSplovePlusEntitlement(userId: string | null): SplovePlusEntitlementState {
  const [splovePlusActive, setSplovePlusActive] = useState(false);
  const [loading, setLoading] = useState(Boolean(userId));

  const refresh = useCallback(async () => {
    if (!userId) {
      setSplovePlusActive(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const active = await fetchViewerHasSplovePlus(userId);
      setSplovePlusActive(active);
    } catch (err) {
      console.warn("[useSplovePlusEntitlement] refresh failed", err);
      setSplovePlusActive(false);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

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

  return { splovePlusActive, loading, refresh };
}
