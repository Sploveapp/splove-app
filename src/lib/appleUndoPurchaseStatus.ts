import { useSyncExternalStore } from "react";

type PurchaseStatus = {
  phase: "starting" | "confirmed";
  isFr: boolean;
};

const purchases = new Map<string, PurchaseStatus>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setAppleUndoPurchaseStatus(
  userId: string,
  status: PurchaseStatus | null,
): void {
  if (status) {
    purchases.set(userId, status);
  } else {
    purchases.delete(userId);
  }
  listeners.forEach((listener) => listener());
}

export function beginAppleUndoPurchase(userId: string, isFr: boolean): boolean {
  if (purchases.has(userId)) return false;
  setAppleUndoPurchaseStatus(userId, { phase: "starting", isFr });
  return true;
}

export function useAppleUndoPurchaseStatus(userId?: string): PurchaseStatus | null {
  return useSyncExternalStore(
    subscribe,
    () => userId ? purchases.get(userId) ?? null : null,
    () => null,
  );
}

export function getAppleUndoPurchasePhase(userId: string): PurchaseStatus["phase"] | undefined {
  return purchases.get(userId)?.phase;
}
