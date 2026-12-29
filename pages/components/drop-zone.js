import { html, render } from "/vendor/lit-html.js";

const STYLE_ID = "drop-zone-styles";

// Scoped to the <drop-zone> element so these rules never leak into surrounding tool styles.
const dropZoneStyles = `
  drop-zone {
    display: block;
  }

  drop-zone .dz-upload-section {
    margin-bottom: 24px;
  }

  drop-zone .dz-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 12rem;
    border: 2px dashed var(--adw-card-border);
    border-radius: var(--radius-lg);
    background: var(--adw-view-bg);
    cursor: pointer;
    transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
    padding: 2rem;
    position: relative;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.05);
  }

  drop-zone .dz-box:hover {
    background: rgba(0, 0, 0, 0.01);
    border-color: rgba(0, 0, 0, 0.2);
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06);
  }

  drop-zone .dz-box.drag-over {
    border-color: var(--adw-accent-bg);
    background: rgba(53, 132, 228, 0.04);
    box-shadow: 0 0 0 1px var(--adw-accent-bg), 0 10px 15px -3px rgba(53, 132, 228, 0.2);
    transform: scale(1.01);
  }

  drop-zone .dz-box.disabled {
    opacity: 0.5;
    cursor: not-allowed;
    filter: grayscale(1);
  }

  drop-zone .dz-content {
    pointer-events: none;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.75rem;
  }

  drop-zone .dz-icon-wrapper {
    width: 48px;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(53, 132, 228, 0.1);
    color: var(--adw-accent-bg);
    border-radius: 999px;
    margin-bottom: 0.25rem;
    transition: transform 0.2s;
  }

  drop-zone .dz-box:hover .dz-icon-wrapper {
    transform: translateY(-2px);
  }

  drop-zone .dz-icon-wrapper svg {
    width: 24px;
    height: 24px;
  }

  drop-zone .dz-title {
    font-size: 0.95rem;
    font-weight: 500;
    color: var(--adw-window-fg);
    margin: 0;
  }

  drop-zone .dz-title strong {
    font-weight: 700;
    color: var(--adw-accent-bg);
  }

  drop-zone .dz-subtitle {
    font-size: 0.8rem;
    color: var(--text-muted);
    margin: 0;
    max-width: 300px;
    line-height: 1.4;
  }

  drop-zone input[type="file"] {
    display: none;
  }
`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = dropZoneStyles;
  document.head.appendChild(style);
}

export class DropZone extends HTMLElement {
  static get observedAttributes() {
    return ["disabled", "subtitle", "accepted"];
  }

  constructor() {
    super();
    this.disabled = false;
    this._ready = false;

    this.handleFileChange = this.handleFileChange.bind(this);
    this.handleDragOver = this.handleDragOver.bind(this);
    this.handleDragLeave = this.handleDragLeave.bind(this);
    this.handleDrop = this.handleDrop.bind(this);
    this.subtitle = undefined;
    this.acceptedMIMEs = undefined;
  }

  /**
   * @param {string} name
   * @param {string | null} oldValue
   * @param {string | null} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    if (name === "disabled") {
      this.disabled = newValue !== null;
      if (this._ready) this.updateDisabledState();
    } else if (name === "subtitle") {
      this.subtitle = newValue ?? "PDF, JPG, PNG files (Multiple images allowed)";
      if (this._ready) {
        const el = this.querySelector(".dz-subtitle");
        if (el) el.textContent = this.subtitle;
      }
    } else if (name === "accepted") {
      this.acceptedMIMEs = newValue ?? "application/pdf,image/jpeg,image/png";
      if (this._ready) {
        const input = this.querySelector('input[type="file"]');
        if (input) input.setAttribute("accept", this.acceptedMIMEs);
      }
    }
  }

  connectedCallback() {
    ensureStyles();
    this.subtitle = this.getAttribute("subtitle") ??
      "PDF, JPG, PNG files (Multiple images allowed)";
    this.acceptedMIMEs = this.getAttribute("accepted") ??
      "application/pdf,image/jpeg,image/png";
    if (!this._ready) {
      this.setup();
    } else {
      this.updateDisabledState();
    }
  }

  setup() {
    const children = Array.from(this.childNodes);
    this.replaceChildren();

    // Render into a detached container so lit-html never claims <drop-zone> itself.
    const shell = document.createElement("div");
    render(this.template(), shell);
    while (shell.firstChild) {
      this.appendChild(shell.firstChild);
    }

    this.querySelector(".dz-upload-section")?.append(...children);
    this._ready = true;
    this.updateDisabledState();
  }

  updateDisabledState() {
    this.querySelector(".dz-box")?.classList.toggle("disabled", this.disabled);
    const input = this.querySelector('input[type="file"]');
    if (input) input.disabled = this.disabled;
  }

  /**
   * @param {Event} e
   */
  handleFileChange(e) {
    if (this.disabled) return;
    const input = /** @type {HTMLInputElement} */ (e.target);

    this.dispatchEvent(
      new CustomEvent("file-selected", {
        detail: input.files,
        bubbles: true,
      }),
    );

    input.value = "";
  }

  /**
   * @param {DragEvent} e
   */
  handleDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    if (!this.disabled) {
      this.querySelector(".dz-box")?.classList.add("drag-over");
    }
  }

  /**
   * @param {DragEvent} e
   */
  handleDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    this.querySelector(".dz-box")?.classList.remove("drag-over");
  }

  /**
   * @param {DragEvent} e
   */
  handleDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    this.handleDragLeave(e);

    if (this.disabled) return;

    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      this.dispatchEvent(
        new CustomEvent("file-selected", {
          detail: e.dataTransfer.files,
          bubbles: true,
        }),
      );
    }
  }

  template() {
    return html`
      <div class="dz-upload-section">
        <label
          class="dz-box"
          @dragover="${this.handleDragOver}"
          @dragleave="${this.handleDragLeave}"
          @drop="${this.handleDrop}"
        >
          <div class="dz-content">
            <div class="dz-icon-wrapper">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                stroke-width="2.5"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.233-2.33 3 3 0 013.758 3.848A3.752 3.752 0 0118 19.5H6.75z"
                />
              </svg>
            </div>

            <p class="dz-title">
              <strong>Select Files</strong> or drag and drop
            </p>
            <p class="dz-subtitle">
              ${this.subtitle}
            </p>
          </div>

          <input
            type="file"
            accept="${this.acceptedMIMEs}"
            multiple
            ?disabled="${this.disabled}"
            @change="${this.handleFileChange}"
          />
        </label>
      </div>
    `;
  }
}

customElements.define("drop-zone", DropZone);
