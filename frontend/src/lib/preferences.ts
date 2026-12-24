const SETTINGS_KEY = "charchanotes-settings";

export type Preferences = {
  confirmDelete: boolean;
  autoFollowTranscript: boolean;
  playbackSpeed: string;
  showCaptions: boolean;
};

export const DEFAULT_PREFERENCES: Preferences = {
  confirmDelete: true,
  autoFollowTranscript: true,
  playbackSpeed: "1",
  showCaptions: true,
};

export function loadPreferences(): Preferences {
  try {
    const stored = localStorage.getItem(SETTINGS_KEY);
    return stored
      ? { ...DEFAULT_PREFERENCES, ...JSON.parse(stored) }
      : DEFAULT_PREFERENCES;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(preferences: Preferences): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences));
}
