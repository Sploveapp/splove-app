const BADGE_REFRESH_TIMEOUT_MS = 8_000;

export async function withBadgeRefreshTimeout<T>(
  label: string,
  fn: () => Promise<T>,
  fallback: T,
): Promise<T> {
  console.log("BADGES_REFRESH_START", { label });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      fn(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`badge refresh timeout (${label})`)),
          BADGE_REFRESH_TIMEOUT_MS,
        );
      }),
    ]);
    console.log("BADGES_REFRESH_SUCCESS", { label, result });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("BADGES_REFRESH_ERROR", { label, message });
    return fallback;
  } finally {
    if (timer != null) clearTimeout(timer);
  }
}
