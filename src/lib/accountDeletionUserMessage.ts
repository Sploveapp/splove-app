export const ACCOUNT_DELETION_STORAGE_PENDING_KEY = "splove.accountDeletionStoragePending";
export const ACCOUNT_DELETION_SUCCESS_KEY = "splove.accountDeletionSuccess";
export const ACCOUNT_DELETION_LOCAL_SIGNOUT_FAILED_KEY = "splove.accountDeletionLocalSignOutFailed";

export type AccountDeletionAuthNotice = "success" | "storage_pending" | "local_signout_failed";

function writeFlag(key: string): void {
  try {
    sessionStorage.setItem(key, "1");
  } catch {
    /* ignore quota / private mode */
  }
}

function takeFlag(key: string): boolean {
  try {
    const pending = sessionStorage.getItem(key) === "1";
    sessionStorage.removeItem(key);
    return pending;
  } catch {
    return false;
  }
}

export function markAccountDeletionSuccess(): void {
  writeFlag(ACCOUNT_DELETION_SUCCESS_KEY);
}

export function markAccountDeletionLocalSignOutFailed(): void {
  writeFlag(ACCOUNT_DELETION_LOCAL_SIGNOUT_FAILED_KEY);
}

/** Message à afficher sur l’écran de connexion après une suppression confirmée. */
export function consumeAccountDeletionAuthNotice(): AccountDeletionAuthNotice | null {
  if (takeFlag(ACCOUNT_DELETION_LOCAL_SIGNOUT_FAILED_KEY)) return "local_signout_failed";
  if (takeFlag(ACCOUNT_DELETION_STORAGE_PENDING_KEY)) return "storage_pending";
  if (takeFlag(ACCOUNT_DELETION_SUCCESS_KEY)) return "success";
  return null;
}

export function markAccountDeletionStoragePending(): void {
  writeFlag(ACCOUNT_DELETION_STORAGE_PENDING_KEY);
}

export function consumeAccountDeletionStoragePending(): boolean {
  return takeFlag(ACCOUNT_DELETION_STORAGE_PENDING_KEY);
}
