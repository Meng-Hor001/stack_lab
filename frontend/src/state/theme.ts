export type Theme = "dark" | "light" | "system";
const key = "stacklab.theme";
const changed = "stacklab:theme";

export function themeChoice(): Theme {
  try {
    const saved = window.localStorage?.getItem(key);
    return saved === "light" || saved === "system" ? saved : "dark";
  } catch { return "dark"; }
}

function apply(theme: Theme) {
  const light = theme === "light" || theme === "system" && window.matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.dataset.theme = light ? "light" : "dark";
  window.dispatchEvent(new Event(changed));
}

export function setTheme(theme: Theme) {
  try { window.localStorage.setItem(key, theme); }
  catch { /* Keep this window's theme when storage is unavailable. */ }
  apply(theme);
}

/** Apply the saved theme before the first render and follow the desktop while System is chosen. */
export function startTheme() {
  apply(themeChoice());
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (themeChoice() === "system") apply("system");
  });
}

export function onThemeChange(listener: () => void) {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
}

/** Terminal options that follow the theme. xterm draws its own colors and cannot read CSS variables. */
export function terminalColors() {
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) => style.getPropertyValue("--color-" + name).trim();
  return {
    theme: { background: color("field"), foreground: color("ink"), cursor: color("mint"),
      selectionBackground: color("active"), green: color("mint"), red: color("danger"), blue: color("blue") },
    // Programs pick colors for dark terminals. Darken them when the background is white.
    minimumContrastRatio: document.documentElement.dataset.theme === "light" ? 4.5 : 1,
  };
}
