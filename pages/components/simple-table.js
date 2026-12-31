// Light-DOM table components styled by libadwaita.css tokens.

/**
 * Progressive table that renders rows in batches of `_pageSize`.
 */
export default class ProgressiveTable extends HTMLElement {
  constructor() {
    super();
    /** @type {Array<Array<string>>} */
    this._data = [];
    /** @type {Array<Array<string>>} */
    this._rows = [];
    this._currentIndex = 0;
    this._pageSize = 100;
    this._maxCols = 0;
    this._uiReady = false;
  }

  connectedCallback() {
    if (!this._uiReady) this._build();
    this._reset();
  }

  /**
   * @param {Array<Array<string>>} value
   */
  set data(value) {
    if (!Array.isArray(value) || value.length === 0) return;
    this._data = value;
    if (!this.isConnected) return;
    if (!this._uiReady) this._build();
    this._reset();
  }

  get data() {
    return this._data;
  }

  _build() {
    this.replaceChildren();

    this.container = document.createElement("div");
    this.container.className = "progressive-table-container";

    this.stats = document.createElement("div");
    this.stats.className = "progressive-table-stats";

    this.table = document.createElement("table");
    this.thead = document.createElement("thead");
    this.tbody = document.createElement("tbody");
    this.table.append(this.thead, this.tbody);

    this.wrapper = document.createElement("div");
    this.wrapper.className = "progressive-table-wrapper";
    this.wrapper.appendChild(this.table);

    this.loadMoreBtn = document.createElement("button");
    this.loadMoreBtn.type = "button";
    this.loadMoreBtn.className = "btn btn-secondary progressive-table-more";
    this.loadMoreBtn.textContent = "Load More Rows";
    this.loadMoreBtn.hidden = true;
    this.loadMoreBtn.addEventListener("click", () => this.renderNextBatch());

    this.container.append(this.stats, this.wrapper, this.loadMoreBtn);
    this.appendChild(this.container);
    this._uiReady = true;
  }

  _reset() {
    if (!this._uiReady || !this._data.length) return;
    const [rawHeaders, ...rows] = this._data;
    this._rows = rows;
    this._maxCols = this._data.reduce(
      (max, row) => Math.max(max, row.length),
      0,
    );
    this._currentIndex = 0;

    this.stats.textContent =
      `Total Rows: ${rows.length} | Max Columns: ${this._maxCols}`;

    this.thead.replaceChildren();
    const headerRow = document.createElement("tr");
    for (let i = 0; i < this._maxCols; i++) {
      const th = document.createElement("th");
      th.textContent = rawHeaders[i] !== undefined ? String(rawHeaders[i]) : "";
      headerRow.appendChild(th);
    }
    this.thead.appendChild(headerRow);

    this.tbody.replaceChildren();
    this.renderNextBatch();
  }

  renderNextBatch() {
    if (!this._rows || !this._rows.length) return;
    const nextBatch = this._rows.slice(
      this._currentIndex,
      this._currentIndex + this._pageSize,
    );

    nextBatch.forEach((rowData) => {
      const tr = document.createElement("tr");
      for (let i = 0; i < this._maxCols; i++) {
        const td = document.createElement("td");
        const cell = rowData[i];
        td.textContent = cell !== undefined && cell !== null ? String(cell) : "";
        tr.appendChild(td);
      }
      this.tbody.appendChild(tr);
    });

    this._currentIndex += this._pageSize;
    this.loadMoreBtn.hidden = this._currentIndex >= this._rows.length;
  }
}

if (!customElements.get("progressive-table")) {
  customElements.define("progressive-table", ProgressiveTable);
}

class SimpleTable extends HTMLElement {
  static observedAttributes = ["heading"];

  constructor() {
    super();
    /** @type {Array<Array<string>>} */
    this._data = [];
  }

  connectedCallback() {
    this._render();
  }

  attributeChangedCallback() {
    this._render();
  }

  /**
   * @param {Array<Array<string>>} value
   */
  set data(value) {
    if (!Array.isArray(value)) return;
    this._data = value;
    this._render();
  }

  get data() {
    return this._data;
  }

  get heading() {
    return this.getAttribute("heading") || "";
  }

  set heading(value) {
    if (value) this.setAttribute("heading", String(value));
    else this.removeAttribute("heading");
  }

  _render() {
    this.replaceChildren();
    if (!this._data.length) return;

    const heading = this.heading;
    if (heading) {
      const h3 = document.createElement("h3");
      h3.className = "simple-table-heading";
      h3.textContent = heading;
      this.appendChild(h3);
    }

    const [headers, ...rows] = this._data;
    const maxCols = this._data.reduce(
      (max, row) => Math.max(max, row.length),
      0,
    );

    const wrapper = document.createElement("div");
    wrapper.className = "simple-table-wrapper";

    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    for (let i = 0; i < maxCols; i++) {
      const th = document.createElement("th");
      const cell = headers[i];
      th.textContent = cell !== undefined && cell !== null ? String(cell) : "";
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    rows.forEach((row) => {
      const tr = document.createElement("tr");
      for (let i = 0; i < maxCols; i++) {
        const td = document.createElement("td");
        const cell = row[i];
        td.textContent = cell !== undefined && cell !== null ? String(cell) : "";
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrapper.appendChild(table);
    this.appendChild(wrapper);
  }
}

if (!customElements.get("simple-table")) {
  customElements.define("simple-table", SimpleTable);
}
