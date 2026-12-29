import { html, render } from "/vendor/lit-html.js";
import { toggleTheme } from "/components/theme-toggle.js";

const STYLE_ID = "app-layout-styles";

// Scoped to the <app-layout> element so these rules never leak into tool content.
const layoutStyles = `
  app-layout {
    display: flex;
    flex-direction: column;
    height: 100vh;
    background-color: var(--adw-window-bg);
    color: var(--adw-window-fg);
    font-family: Inter, system-ui, -apple-system, sans-serif;
    overflow: hidden;
  }

  app-layout > .app-layout-header {
    background-color: var(--adw-header-bg);
    border-bottom: 1px solid var(--adw-card-border);
    min-height: 46px;
    display: flex;
    align-items: center;
    padding: 0 12px;
    flex-shrink: 0;
    z-index: 100;
  }

  app-layout .app-layout-header-content {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
  }

  app-layout .app-layout-back-button {
    position: absolute;
    left: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    text-decoration: none;
    color: var(--adw-window-fg);
    font-size: 0.85rem;
    font-weight: 600;
    padding: 6px 10px;
    border-radius: 6px;
    transition: background-color 0.2s;
  }

  app-layout .app-layout-back-button:hover {
    background-color: rgba(0, 0, 0, 0.05);
  }

  app-layout .app-layout-utility-toggle {
    position: absolute;
    right: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    color: var(--adw-window-fg);
    padding: 6px;
    border-radius: 6px;
    cursor: pointer;
    transition: background-color 0.2s, color 0.2s;
  }

  app-layout .app-layout-utility-toggle[hidden] {
    display: none;
  }

  app-layout .app-layout-utility-toggle:hover {
    background-color: rgba(0, 0, 0, 0.05);
  }

  app-layout .app-layout-utility-toggle.active {
    background-color: var(--adw-accent-bg);
    color: var(--adw-accent-fg);
  }

  app-layout .app-layout-theme-toggle {
    position: absolute;
    right: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    color: var(--adw-window-fg);
    padding: 6px;
    border-radius: 6px;
    cursor: pointer;
    transition: background-color 0.2s, color 0.2s;
  }

  app-layout[utility-empty] .app-layout-theme-toggle {
    right: 0;
  }

  app-layout .app-layout-theme-toggle:hover {
    background-color: rgba(0, 0, 0, 0.05);
  }

  app-layout .app-layout-logo-icon {
    width: 1.25rem;
    height: 1.25rem;
    color: inherit;
  }

  app-layout .app-layout-back-button .app-layout-logo-icon {
    color: var(--adw-accent-bg);
  }

  app-layout .app-layout-title {
    font-size: 0.95rem;
    font-weight: 700;
    margin: 0;
    color: var(--adw-window-fg);
  }

  app-layout > .app-layout-body {
    display: flex;
    flex-direction: row;
    flex: 1;
    overflow: hidden;
    position: relative;
  }

  app-layout .app-layout-main-view {
    flex: 1;
    overflow-y: auto;
    background-color: var(--adw-view-bg);
    display: flex;
    flex-direction: column;
    align-items: center;
    position: relative;
    z-index: 10;
  }

  app-layout .app-layout-main {
    width: 100%;
    max-width: 48rem; /* AdwClamp equivalent */
    padding: 2rem 1rem;
  }

  app-layout[full-width] .app-layout-main {
    max-width: 1440px;
    padding: 1rem 1.25rem;
  }

  app-layout .app-layout-utility-pane {
    width: 0;
    background-color: var(--adw-window-bg);
    border-left: 0 solid var(--adw-card-border);
    overflow: hidden;
    flex-shrink: 0;
    z-index: 20;
    visibility: hidden;
    transition:
      width 0.25s cubic-bezier(0.4, 0, 0.2, 1),
      border-left-width 0.25s cubic-bezier(0.4, 0, 0.2, 1),
      visibility 0.25s;
  }

  app-layout .app-layout-utility-container {
    width: 320px;
    height: 100%;
    overflow-y: auto;
    padding: 1rem;
    box-sizing: border-box;
  }

  app-layout[utility-open]:not([utility-empty]) > .app-layout-body > .app-layout-utility-pane {
    width: 320px;
    border-left-width: 1px;
    visibility: visible;
  }

  @media (max-width: 1024px) {
    app-layout .app-layout-main-view {
      transition: filter 0.25s ease;
    }

    app-layout .app-layout-utility-pane {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 85%;
      max-width: 400px;
      box-shadow: -4px 0 12px rgba(0, 0, 0, 0.1);
      border-left: none;
      transform: translateX(105%);
      transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), visibility 0.25s;
      visibility: hidden;
      overflow-y: auto;
    }

    app-layout .app-layout-utility-container {
      width: 100%;
    }

    app-layout[utility-open]:not([utility-empty]) > .app-layout-body > .app-layout-utility-pane {
      transform: translateX(0);
      width: 85%;
      visibility: visible;
    }

    app-layout[utility-open]:not([utility-empty]) > .app-layout-body > .app-layout-main-view {
      filter: brightness(0.9);
      pointer-events: none;
    }
  }

  @media (max-width: 768px) {
    app-layout .app-layout-main {
      max-width: 100%;
      padding: 1rem 0.75rem;
    }

    app-layout[full-width] .app-layout-main {
      padding: 0.75rem 0.75rem;
    }
  }

  /* Custom scrollbar for GNOME look */
  app-layout .app-layout-main-view::-webkit-scrollbar,
  app-layout .app-layout-utility-container::-webkit-scrollbar {
    width: 8px;
  }

  app-layout .app-layout-main-view::-webkit-scrollbar-thumb,
  app-layout .app-layout-utility-container::-webkit-scrollbar-thumb {
    background-color: rgba(0, 0, 0, 0.1);
    border-radius: 4px;
  }

  app-layout .app-layout-main-view::-webkit-scrollbar-thumb:hover,
  app-layout .app-layout-utility-container::-webkit-scrollbar-thumb:hover {
    background-color: rgba(0, 0, 0, 0.2);
  }
`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = layoutStyles;
  document.head.appendChild(style);
}

/**
 * Checks whether a node contributes visible content to the utility pane.
 * lit-html comment markers and whitespace-only text nodes are ignored.
 * @param {Node} node
 * @returns {boolean}
 */
function hasVisibleContent(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent || "").trim().length > 0;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = /** @type {Element} */ (node);
  if (["INPUT", "SELECT", "TEXTAREA", "BUTTON", "IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "HR"].includes(el.tagName)) {
    return true;
  }
  return Array.from(el.childNodes).some(hasVisibleContent);
}

export class AppLayout extends HTMLElement {
  constructor() {
    super();
    this.utilityOpen = this.hasAttribute("utility-open");
    this._shellReady = false;
    this._mainNodes = [];
    this._utilityNodes = [];
    this._utilityObserver = null;
  }

  static get observedAttributes() {
    return ["title", "utility-open", "no-utility"];
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === "utility-open") {
      this.utilityOpen = newVal !== null;
    }
    if (this._shellReady) {
      this.updateShell();
    }
  }

  connectedCallback() {
    ensureStyles();
    if (!this._shellReady) {
      this.setupShell();
    } else {
      this.updateShell();
    }
    this._utilityObserver?.observe(this.querySelector(".app-layout-utility-container"), {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  disconnectedCallback() {
    this._utilityObserver?.disconnect();
  }

  setupShell() {
    // Preserve author-provided light DOM children before building the shell.
    const children = Array.from(this.childNodes);
    this._utilityNodes = children.filter(
      (node) => node.nodeType === Node.ELEMENT_NODE && /** @type {Element} */ (node).getAttribute("slot") === "utility",
    );
    this._mainNodes = children.filter((node) => !this._utilityNodes.includes(node));
    this._utilityNodes.forEach((node) => /** @type {Element} */ (node).removeAttribute("slot"));
    this.replaceChildren();

    // Render into a detached container so lit-html never claims <app-layout> itself.
    const shell = document.createElement("div");
    render(html`
      <header class="app-layout-header">
        <div class="app-layout-header-content">
          <a href="index.html" class="app-layout-back-button">
            <svg class="app-layout-logo-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
            </svg>
            <span>Apps</span>
          </a>
          <h1 class="app-layout-title"></h1>
          <button
            type="button"
            class="app-layout-utility-toggle"
            @click="${() => this.toggleUtility()}"
            title="Toggle Utility Pane"
            aria-label="Toggle Utility Pane"
          >
            <svg class="app-layout-logo-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
            </svg>
          </button>
          <button
            type="button"
            class="app-layout-theme-toggle"
            @click="${() => toggleTheme()}"
            title="Toggle Dark/Light Theme"
            aria-label="Toggle Dark/Light Theme"
          >
            <svg class="app-layout-logo-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
            </svg>
          </button>
        </div>
      </header>
      <div class="app-layout-body">
        <div class="app-layout-main-view">
          <main class="app-layout-main"></main>
        </div>
        <aside class="app-layout-utility-pane">
          <div class="app-layout-utility-container"></div>
        </aside>
      </div>
    `, shell);

    while (shell.firstChild) {
      this.appendChild(shell.firstChild);
    }

    this.querySelector(".app-layout-main")?.append(...this._mainNodes);
    this.querySelector(".app-layout-utility-container")?.append(...this._utilityNodes);

    this._shellReady = true;
    this.updateShell();

    this._utilityObserver = new MutationObserver(() => this.updateShell());
  }

  updateShell() {
    const titleEl = this.querySelector(".app-layout-title");
    if (titleEl) {
      titleEl.textContent = this.getAttribute("title") || "Mini Tool";
    }

    const container = this.querySelector(".app-layout-utility-container");
    const hasUtility = !this.hasAttribute("no-utility") &&
      !!container && Array.from(container.childNodes).some(hasVisibleContent);

    this.toggleAttribute("utility-empty", !hasUtility);

    const toggle = this.querySelector(".app-layout-utility-toggle");
    if (toggle) {
      toggle.hidden = !hasUtility;
      toggle.classList.toggle("active", this.utilityOpen);
      toggle.setAttribute("aria-expanded", String(this.utilityOpen && hasUtility));
    }
  }

  toggleUtility() {
    if (this.hasAttribute("utility-empty")) return;
    this.utilityOpen = !this.utilityOpen;
    if (this.utilityOpen) {
      this.setAttribute("utility-open", "");
    } else {
      this.removeAttribute("utility-open");
    }
    this.dispatchEvent(new CustomEvent("utility-toggled", { detail: { open: this.utilityOpen } }));
    this.updateShell();
  }
}

customElements.define("app-layout", AppLayout);
