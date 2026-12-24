/** Logs diagnostic Coup franc — filtrer Xcode/Safari : `[COUP_FRANC]`. */
export function logCoupFranc(message: string, detail?: unknown): void {
  if (detail !== undefined) {
    console.log(`[COUP_FRANC] ${message}`, detail);
    return;
  }
  console.log(`[COUP_FRANC] ${message}`);
}

export function logCoupFrancError(message: string, detail?: unknown): void {
  if (detail !== undefined) {
    console.error(`[COUP_FRANC] ERROR: ${message}`, detail);
    return;
  }
  console.error(`[COUP_FRANC] ERROR: ${message}`);
}
