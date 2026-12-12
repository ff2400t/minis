/**
 * theme-toggle.js — System-aware dark/light theme switching for libadwaita.css.
 *
 * Features:
 *   - Reads saved theme from localStorage on load
 *   - Falls back to OS preference (prefers-color-scheme: dark)
 *   - Applies `data-theme="light"` or `data-theme="dark"` to <html>
 *   - Exposes `toggleTheme()` and `setTheme(theme)` globally
 *   - Listens for OS theme changes when no manual preference is saved
 *
 * Usage:
 *   <script type="module" src="/components/theme-toggle.js"></script>
 *
 *   // In HTML:
 *   <button onclick="toggleTheme()">Toggle Theme</button>
 *
 *   // In JS:
 *   import { toggleTheme, setTheme, getTheme, initTheme } from "/components/theme-toggle.js";
 */

const STORAGE_KEY = "libadwaita-theme";
const DARK_CLASS = "dark";
const LIGHT_CLASS = "light";

/**
 * Get the current theme value ("light" | "dark").
 */
export function getTheme() {
  const html = document.documentElement;
  return html.getAttribute("data-theme") || "light";
}

/**
 * Set the theme on <html> and persist to localStorage.
 * @param {"light" | "dark"} theme
 */
export function setTheme(theme) {
  const html = document.documentElement;
  if (theme === "dark") {
    html.setAttribute("data-theme", "dark");
    html.classList.add(DARK_CLASS);
    html.classList.remove(LIGHT_CLASS);
  } else {
    html.removeAttribute("data-theme");
    html.classList.add(LIGHT_CLASS);
    html.classList.remove(DARK_CLASS);
  }
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch (_) {
    // localStorage may be blocked in private browsing
  }
}

/**
 * Toggle between light and dark themes.
 */
export function toggleTheme() {
  setTheme(getTheme() === "dark" ? "light" : "dark");
}

/**
 * Initialize the theme from saved preference or OS preference.
 * Call once on page load.
 */
export function initTheme() {
  const html = document.documentElement;
  let saved = null;

  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch (_) {
    // localStorage may be blocked
  }

  if (saved === "light" || saved === "dark") {
    setTheme(saved);
  } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
    setTheme("dark");
  } else {
    setTheme("light");
  }

  // Listen for OS theme changes only when no manual preference is saved
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handler = (e) => {
    try {
      const hasSaved = localStorage.getItem(STORAGE_KEY);
      if (!hasSaved) {
        setTheme(e.matches ? "dark" : "light");
      }
    } catch (_) {
      setTheme(e.matches ? "dark" : "light");
    }
  };

  try {
    mediaQuery.addEventListener("change", handler);
  } catch (_) {
    // Older browsers may not support addEventListener on MediaQueryList
    mediaQuery.addListener(handler);
  }
}

// Auto-initialize on module load (only in browser environments)
if (typeof document !== "undefined" && document.documentElement) {
  initTheme();
}

// Expose globally for inline onclick usage
if (typeof window !== "undefined") {
  window.toggleTheme = toggleTheme;
  window.setTheme = setTheme;
  window.getTheme = getTheme;
  window.initTheme = initTheme;
}
