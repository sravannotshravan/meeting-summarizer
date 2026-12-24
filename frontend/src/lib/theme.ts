// Colour theme: light, dark, or follow the operating system.
// The choice is stored in localStorage; index.html applies it before the
// first paint so the page never flashes the wrong colours.

export type ThemeChoice = "light" | "dark" | "system";

const THEME_KEY = "charchanotes-theme";
const darkQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

export function loadTheme(): ThemeChoice {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

export function resolveTheme(choice: ThemeChoice): "light" | "dark" {
  if (choice !== "system") return choice;
  return darkQuery().matches ? "dark" : "light";
}

export function applyTheme(choice: ThemeChoice): void {
  document.documentElement.dataset.theme = resolveTheme(choice);
}

export function saveTheme(choice: ThemeChoice): void {
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage can be unavailable (private mode); the choice still applies now.
  }
  applyTheme(choice);
}

/** Re-apply when the OS theme changes. Returns an unsubscribe function. */
export function watchSystemTheme(getChoice: () => ThemeChoice): () => void {
  const query = darkQuery();
  const onChange = () => {
    if (getChoice() === "system") applyTheme("system");
  };
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
