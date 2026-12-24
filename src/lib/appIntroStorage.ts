const APP_INTRO_SEEN_KEY = "splove_app_intro_seen";

export function hasSeenAppIntro(): boolean {
  try {
    return localStorage.getItem(APP_INTRO_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markAppIntroSeen(): void {
  try {
    localStorage.setItem(APP_INTRO_SEEN_KEY, "1");
  } catch {
    /* quota / private mode */
  }
}
