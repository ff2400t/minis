import { html, render } from "/vendor/lit-html.js";

const STYLE_ID = "status-message-styles";

// Scoped to <status-message>; uses Libadwaita tokens so it adapts to light/dark themes.
const statusMessageStyles = `
  status-message {
    display: block;
  }

  status-message .status-alert {
    padding: 1rem;
    border-radius: var(--radius);
    margin-bottom: 1.5rem;
    font-size: 0.875rem;
    border: 1px solid var(--status-border, var(--status-accent));
    background-color: var(--status-bg, var(--adw-card-bg));
    color: var(--adw-window-fg);
    display: flex;
    align-items: center;
    gap: 0.75rem;
    animation: status-slide-in 0.2s ease-out;
  }

  status-message .status-alert--error {
    --status-accent: var(--adw-destructive-bg);
  }

  status-message .status-alert--success {
    --status-accent: var(--adw-success-bg);
  }

  status-message .status-alert--info {
    --status-accent: var(--adw-info-bg);
  }

  @supports (color: color-mix(in srgb, red, blue)) {
    status-message .status-alert {
      --status-bg: color-mix(in srgb, var(--status-accent) 12%, var(--adw-card-bg));
      --status-border: color-mix(in srgb, var(--status-accent) 40%, var(--adw-card-bg));
    }
  }

  status-message .status-icon {
    flex-shrink: 0;
    width: 1.25rem;
    height: 1.25rem;
    color: var(--status-accent);
  }

  status-message .status-content {
    flex-grow: 1;
  }

  @keyframes status-slide-in {
    from { opacity: 0; transform: translateY(-10px); }
    to { opacity: 1; transform: translateY(0); }
  }
`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = statusMessageStyles;
  document.head.appendChild(style);
}

export class StatusMessage extends HTMLElement {
  constructor() {
    super();
    this._type = "info";
    this._message = "";
  }

  static get observedAttributes() {
    return ["type", "message"];
  }

  get type() {
    return this._type;
  }

  set type(val) {
    this._type = val;
    this.update();
  }

  get message() {
    return this._message;
  }

  set message(val) {
    this._message = val;
    this.update();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (name === "type") this._type = newValue;
    if (name === "message") this._message = newValue;
    this.update();
  }

  connectedCallback() {
    ensureStyles();
    this.update();
  }

  update() {
    const type = this._type || "info";
    const message = this._message;

    if (!message) {
      render(html``, this);
      return;
    }

    const alertClass = {
      error: "status-alert--error",
      success: "status-alert--success",
      info: "status-alert--info",
    }[type] || "status-alert--info";

    render(html`
      <div class="status-alert ${alertClass}" role="alert">
        <svg class="status-icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          ${type === "error" ? html`
            <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clip-rule="evenodd" />
          ` : type === "success" ? html`
            <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd" />
          ` : html`
            <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clip-rule="evenodd" />
          `}
        </svg>
        <div class="status-content">${message}</div>
      </div>
    `, this);
  }
}

customElements.define("status-message", StatusMessage);
