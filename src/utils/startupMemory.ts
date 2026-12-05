// What the app needs to know before its data has loaded. Storage can throw (private windows, blocked
// site data), and losing either value only means starting on Home in the default theme.

const TAB_KEY = "synapse_active_tab";
const THEME_KEY = "synapse_theme";
const PAGES = ["home", "routines", "tasks", "events", "knowledge", "habits", "journal", "copilot", "workspaces", "settings"];

/** The page this browser tab was on, so a reload stays there. A new tab starts on Home. */
export function rememberedTab(): string {
  try {
    const tab = sessionStorage.getItem(TAB_KEY) || "";
    if (tab === "copilot") return "home";
    return PAGES.includes(tab) || tab.startsWith("workspace:") ? tab : "home";
  } catch { return "home"; }
}

export function rememberTab(tab: string) {
  // "workspace-new" opens the create dialog, which should not reappear after a reload.
  try { sessionStorage.setItem(TAB_KEY, tab === "workspace-new" ? "workspaces" : tab); } catch { /* Starts on Home instead. */ }
}

/** Applies the last theme right away, because the saved one only arrives with the user's data. */
export function applyRememberedTheme() {
  let dark = true;
  try { dark = localStorage.getItem(THEME_KEY) !== "light"; } catch { /* Default theme. */ }
  document.documentElement.classList.toggle("dark", dark);
  // A home-screen app reads its status bar style as it opens: light text for the dark theme, dark for the light one.
  document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute("content", dark ? "black-translucent" : "default");
}

export function rememberTheme(theme: string) {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* The next load briefly uses the default theme. */ }
}
