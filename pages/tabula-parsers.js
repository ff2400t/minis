/**
 * Built-in layout presets for Tabula Table Extractor.
 *
 * Pure module (no DOM / PDF.js dependency) that inspects positioned PDF.js
 * text items and derives a Stream-mode crop box, column dividers and cleanup
 * rules for common accounting exports:
 *
 * - SAP FBL1N / FAGLL03-style ALV ledgers
 * - Tally ledger / day-book exports
 *
 * Header detection deliberately uses broad keyword families instead of one
 * regex per column name, so minor column renames or version differences in
 * SAP/Tally exports do not break the layout. Columns are still measured from
 * PDF coordinates. All geometry is in PDF points (origin bottom-left), matching
 * PDF.js `item.transform` and Tabula's crop/cut template format.
 */

/**
 * @typedef {Object} TabulaTextItem
 * @property {string} str
 * @property {number[]} transform
 * @property {number} [width]
 * @property {number} [height]
 */

/**
 * @typedef {Object} TabulaTextNode
 * @property {string} text
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {Object} TabulaCropArea
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 */

/**
 * @typedef {Object} TabulaParserColumn
 * @property {string} key
 * @property {string} label
 * @property {number} x
 * @property {number} width
 */

/**
 * @typedef {Object} TabulaParserLayout
 * @property {string} parserId
 * @property {string} label
 * @property {'stream'} mode
 * @property {TabulaCropArea} cropArea
 * @property {number[]} columnDividers
 * @property {TabulaParserColumn[]} columns
 * @property {Object} advanced
 */

export const TABULA_PARSERS = {
  sap: {
    id: "sap",
    label: "SAP Ledger",
    description: "SAP FBL1N / FAGLL03 ALV line-item PDF exports",
  },
  tally: {
    id: "tally",
    label: "Tally Ledger",
    description: "Tally ledger / day-book PDF exports",
  },
  auto: {
    id: "auto",
    label: "Auto (SAP / Tally)",
    description: "Automatically detect SAP or Tally ledger layout from the page header",
  },
};

export const TABULA_PARSER_OPTIONS = [
  { value: "", label: "None (Generic PDF)" },
  { value: "auto", label: "Auto (SAP / Tally)" },
  { value: "sap", label: "SAP Ledger (FBL1N / FAGLL03)" },
  { value: "tally", label: "Tally Ledger" },
];

// Broad keyword families used to recognise a header row and tell SAP/Tally
// apart. They are intentionally loose: renamed or version-specific columns
// only need a couple of surviving matches, and unknown columns still become
// part of the layout because geometry is measured from all header tokens.
const PARSER_CONFIG = {
  sap: {
    minColumns: 4,
    minHints: 2,
    hints: [
      "pstng", "posting", "clrng", "clearing", "offset",
      "g l acc", "gl acc", "gl account", "account", "acct",
      "doc", "document", "local crcy", "currency", "amount", "amt",
      "user", "reference", "fiscal", "company", "vendor", "customer",
      "bus", "business area", "business partner", "text",
    ],
  },
  tally: {
    minColumns: 3,
    minHints: 2,
    hints: [
      "date", "particular", "narration", "description", "detail",
      "vch", "voucher", "debit", "credit", "balance", "ledger",
      "dr cr", "gstin", "taxable", "amount", "amt",
    ],
  },
};

// Shared row-start pattern for both ledger styles: 12.12.2026 or 1-Apr-24.
const DATE_ANCHOR_PATTERN =
  "^\\s*(?:\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|\\d{1,2}[-/.]?[A-Za-z]{3,9}[-/.]?\\d{2,4})\\b";

const MULTI_SPACE_SPLIT = /(\s{2,}|\t)/;
const DR_CR_SUFFIX = /(?:^|\s)(?:dr|cr)\.?$/i;
const CURRENCY_AND_SEPARATORS = /[₹$€£,\s]/g;
const MONEY_VALUE = /^\d+(?:\.\d+)?$/;
const ZERO_VALUE = /^0(?:\.0+)?$/;

const TALLY_SKIP_PREFIXES = [
  "continued",
  "carried over",
  "brought forward",
  "balance c f",
  "balance b f",
];

const TALLY_KEY_ALIASES = [
  ["drcr", ["dr cr", "debit credit"]],
  ["voucherType", ["vch type", "voucher type"]],
  ["voucherNo", ["vch no", "voucher no", "voucher number", "doc no", "document no"]],
  ["particulars", ["particular", "narration", "description", "detail"]],
  ["debit", ["debit", "dr"]],
  ["credit", ["credit", "cr"]],
  ["balance", ["balance"]],
  ["ledger", ["ledger", "party name", "account name"]],
  ["amount", ["amount", "amt"]],
  ["date", ["date"]],
  ["reference", ["reference", "ref", "bill no", "invoice no"]],
  ["gstin", ["gstin", "gst in", "gst no"]],
  ["taxable", ["taxable"]],
  ["tax", ["tax", "gst", "igst", "cgst", "sgst", "tds"]],
];

/**
 * Lowercase a label and split punctuation/camelCase into words.
 * @param {string} text
 * @returns {string}
 */
function normalizeLabel(text) {
  return String(text ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Match a single keyword (word-prefix) or phrase against a normalized label.
 * @param {string} normalized
 * @param {string} term
 * @returns {boolean}
 */
function labelMatches(normalized, term) {
  if (term.includes(" ")) return normalized.includes(term);
  return normalized.split(" ").some((token) => token.startsWith(term));
}

/**
 * Convert raw PDF.js text items into positioned text nodes. Items containing
 * multiple space-separated cells are split into estimated sub-nodes, matching
 * the main Tabula stream preprocessor.
 * @param {TabulaTextItem[]} items
 * @returns {TabulaTextNode[]}
 */
export function normalizeParserTextItems(items) {
  /** @type {TabulaTextNode[]} */
  const nodes = [];

  for (const item of items || []) {
    const rawStr = item && typeof item.str === "string" ? item.str : "";
    if (!rawStr.trim()) continue;
    const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const baseX = Number(transform[4]) || 0;
    const baseY = Number(transform[5]) || 0;
    const nodeWidth = Number(item.width) || 0;
    const nodeHeight = Number(item.height) || Math.abs(Number(transform[3])) || 10;

    if (MULTI_SPACE_SPLIT.test(rawStr)) {
      const parts = rawStr.split(MULTI_SPACE_SPLIT);
      const totalChars = Math.max(1, rawStr.length);
      let offsetChars = 0;
      for (const part of parts) {
        if (!part) continue;
        const partLen = part.length;
        if (part.trim().length === 0) {
          offsetChars += partLen;
          continue;
        }
        const ratio = offsetChars / totalChars;
        nodes.push({
          text: part.trim(),
          x: baseX + nodeWidth * ratio,
          y: baseY,
          width: Math.max(12, nodeWidth * (partLen / totalChars)),
          height: nodeHeight,
        });
        offsetChars += partLen;
      }
    } else {
      nodes.push({
        text: rawStr.trim(),
        x: baseX,
        y: baseY,
        width: nodeWidth,
        height: nodeHeight,
      });
    }
  }

  return nodes.filter((node) => node.text.length > 0);
}

/**
 * Cluster positioned text nodes into visual rows, top-to-bottom.
 * @param {TabulaTextNode[]} nodes
 * @param {number} [tolerance]
 * @returns {Array<{ y: number, items: TabulaTextNode[] }>}
 */
function groupNodesIntoRows(nodes, tolerance = 3) {
  const sorted = [...nodes].sort((a, b) => b.y - a.y || a.x - b.x);
  /** @type {Array<{ y: number, items: TabulaTextNode[] }>} */
  const rows = [];

  for (const node of sorted) {
    const existing = rows.find((row) => Math.abs(row.y - node.y) <= tolerance);
    if (existing) existing.items.push(node);
    else rows.push({ y: node.y, items: [node] });
  }

  for (const row of rows) row.items.sort((a, b) => a.x - b.x);
  return rows;
}

/**
 * Count header items matching any of a parser's keyword hints.
 * @param {TabulaTextNode[]} items
 * @param {string[]} hints
 * @returns {number}
 */
function countHintItems(items, hints) {
  let count = 0;
  for (const item of items) {
    const label = normalizeLabel(item.text);
    if (label && hints.some((hint) => labelMatches(label, hint))) count += 1;
  }
  return count;
}

/**
 * Locate the most likely header row for a parser.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {'sap'|'tally'} parserId
 * @returns {{ index: number, hints: number, score: number } | null}
 */
function findHeaderRow(rows, parserId) {
  const config = PARSER_CONFIG[parserId];
  const otherId = parserId === "sap" ? "tally" : "sap";
  let best = null;

  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const items = rows[i].items.filter((item) => item.text.trim().length > 0);
    if (items.length < config.minColumns) continue;

    const hints = countHintItems(items, config.hints);
    if (hints < config.minHints) continue;
    const otherHints = countHintItems(items, PARSER_CONFIG[otherId].hints);
    if (hints <= otherHints) continue;

    const dataCells = items.filter((item) => /\d/.test(item.text)).length;
    const shortCells = items.filter((item) => item.text.length <= 24).length;
    const score = hints * 10 + shortCells - dataCells * 20 - i * 0.1;
    if (!best || score > best.score) best = { index: i, hints, score };
  }

  return best;
}

/**
 * Derive a readable, unique column key from a header label.
 * @param {'sap'|'tally'} parserId
 * @param {string} label
 * @param {Set<string>} used
 * @returns {string}
 */
function columnKeyFor(parserId, label, used) {
  const normalized = normalizeLabel(label);
  let base = "";

  if (parserId === "tally") {
    const match = TALLY_KEY_ALIASES.find(([, aliases]) =>
      aliases.some((alias) => labelMatches(normalized, alias))
    );
    base = match ? match[0] : normalized.replace(/ /g, "_");
  } else if (normalized === "st") {
    base = "st";
  } else if (labelMatches(normalized, "amount") || labelMatches(normalized, "amt")) {
    base = "amount";
  } else {
    base = normalized.replace(/ /g, "_");
  }

  if (!base) base = "col";
  let key = base;
  let suffix = 2;
  while (used.has(key)) key = `${base}_${suffix++}`;
  used.add(key);
  return key;
}

/**
 * Collect sorted column definitions from a header row.
 * @param {TabulaTextNode[]} headerItems
 * @param {'sap'|'tally'} parserId
 * @returns {Array<TabulaParserColumn & { height: number }>}
 */
function buildHeaderColumns(headerItems, parserId) {
  const used = new Set();
  return headerItems
    .filter((item) => item.text.trim().length > 0)
    .map((item) => {
      const label = item.text.trim();
      return {
        key: columnKeyFor(parserId, label, used),
        label,
        x: item.x,
        width: item.width,
        height: item.height,
      };
    })
    .sort((a, b) => a.x - b.x);
}

/**
 * Build Stream dividers from header x-positions.
 * @param {Array<TabulaParserColumn & { height?: number }>} columns
 * @returns {number[]}
 */
function buildHeaderDividers(columns) {
  /** @type {number[]} */
  const dividers = [];
  for (let i = 1; i < columns.length; i++) {
    const prev = columns[i - 1];
    const cur = columns[i];
    const gap = cur.x - prev.x;
    if (gap <= 0) continue;
    const pad = Math.min(Math.max(1.5, (cur.height || 7) * 0.25), gap * 0.25);
    let divider = cur.x - pad;
    const minDivider = prev.x + Math.min(4, gap * 0.5);
    if (divider <= minDivider) divider = (prev.x + cur.x) / 2;
    if (dividers.length === 0 || divider > dividers[dividers.length - 1] + 1) {
      dividers.push(divider);
    }
  }
  return dividers;
}

/**
 * Derive column separators from empty vertical gutters in the data rows below
 * a header. Tally right-aligns numbers away from its header labels, so header
 * x-positions alone cut through data columns.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {number} headerIndex
 * @param {Array<TabulaParserColumn & { height?: number }>} headerColumns
 * @returns {number[]}
 */
function deriveDataGutterDividers(rows, headerIndex, headerColumns) {
  if (headerColumns.length === 0) return [];
  const firstX = headerColumns[0].x;
  const last = headerColumns[headerColumns.length - 1];
  const lastRight = last.x + Math.max(last.width, 10);
  const tableMinX = Math.max(0, firstX - 80);
  const tableMaxX = lastRight + 80;

  const dataNodes = rows
    .slice(headerIndex + 1)
    .flatMap((row) => row.items)
    .filter((node) => {
      if (node.x < tableMinX || node.x > tableMaxX) return false;
      return !normalizeLabel(node.text).startsWith("continued");
    });
  if (dataNodes.length === 0) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  for (const node of dataNodes) {
    minX = Math.min(minX, node.x);
    maxX = Math.max(maxX, node.x + node.width);
  }
  const span = Math.ceil(maxX - minX);
  if (!Number.isFinite(span) || span <= 0) return [];

  const occupancy = new Float32Array(span + 1);
  for (const node of dataNodes) {
    const start = Math.max(0, Math.floor(node.x - minX));
    const end = Math.min(span, Math.ceil(node.x + node.width - minX));
    for (let i = start; i <= end; i++) occupancy[i] += 1;
  }

  const minGutter = 3;
  /** @type {number[]} */
  const dividers = [];
  let inGap = false;
  let gapStart = 0;
  for (let i = 0; i <= span; i++) {
    if (occupancy[i] <= 0) {
      if (!inGap) {
        inGap = true;
        gapStart = i;
      }
    } else if (inGap) {
      inGap = false;
      if (i - gapStart >= minGutter && gapStart > 2 && i < span - 2) {
        dividers.push(minX + (gapStart + i) / 2);
      }
    }
  }
  return dividers;
}

/**
 * True for a standalone Dr / Cr indicator cell.
 * @param {string} text
 * @returns {boolean}
 */
function isDrCrToken(text) {
  const label = normalizeLabel(text);
  return label === "dr" || label === "cr";
}

/**
 * Build Tally columns/dividers from data gutters, adding an unlabeled Dr/Cr
 * column when Tally prints a Dr/Cr indicator between Date and Particulars.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {number} headerIndex
 * @param {Array<TabulaParserColumn & { height?: number }>} headerColumns
 * @returns {{ columns: TabulaParserColumn[], dividers: number[] }}
 */
function buildTallyColumnsAndDividers(rows, headerIndex, headerColumns) {
  const dividers = deriveDataGutterDividers(rows, headerIndex, headerColumns);
  const hasDrcrHeader = headerColumns.some((column) => column.key === "drcr");
  const dateHeader = headerColumns.find((column) => column.key === "date");
  const particularsHeader = headerColumns.find((column) => column.key === "particulars");
  const firstX = headerColumns[0]?.x ?? 0;
  const last = headerColumns[headerColumns.length - 1];
  const lastRight = last ? last.x + Math.max(last.width, 10) : firstX;
  const leftLimit = particularsHeader
    ? particularsHeader.x + 3
    : firstX + Math.max(40, (lastRight - firstX) * 0.35);
  const rightLimit = dateHeader ? dateHeader.x - 40 : firstX - 40;

  const drcrNodes = rows
    .slice(headerIndex + 1)
    .flatMap((row) => row.items)
    .filter((item) => item.x >= rightLimit && item.x <= leftLimit && isDrCrToken(item.text));

  let drcrColumn = null;
  if (!hasDrcrHeader && drcrNodes.length > 0) {
    const minDrX = Math.min(...drcrNodes.map((node) => node.x));
    const maxDrX = Math.max(...drcrNodes.map((node) => node.x + node.width));

    // Remove gutters that fall inside the narrow Dr/Cr indicator column.
    for (let i = dividers.length - 1; i >= 0; i--) {
      if (dividers[i] >= minDrX - 0.5 && dividers[i] <= maxDrX + 1.5) {
        dividers.splice(i, 1);
      }
    }
    dividers.push(minDrX - 4);
    if (!dividers.some((d) => d > maxDrX && d <= maxDrX + 15)) {
      dividers.push(maxDrX + 2.5);
    }
    drcrColumn = {
      key: "drcr",
      label: "Dr/Cr",
      x: minDrX,
      width: Math.max(1, maxDrX - minDrX),
    };
  }

  const sortedDividers = [...new Set(dividers)]
    .sort((a, b) => a - b)
    .filter((d, idx, arr) => idx === 0 || d - arr[idx - 1] > 2.5);

  const columns = headerColumns.map(({ key, label, x, width }) => ({ key, label, x, width }));
  if (drcrColumn) columns.push(drcrColumn);
  columns.sort((a, b) => a.x - b.x);

  return { columns, dividers: sortedDividers };
}

/**
 * Find the vertical extent of rows below the header, ignoring page footers.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {number} headerIndex
 * @param {TabulaParserColumn[]} columns
 * @returns {{ firstDataY: number, lastDataY: number, dataRowCount: number }}
 */
function findTableDataVerticalRange(rows, headerIndex, columns) {
  if (columns.length === 0) {
    return { firstDataY: 0, lastDataY: 0, dataRowCount: 0 };
  }
  const firstX = columns[0].x;
  const lastCol = columns[columns.length - 1];
  const lastX = lastCol.x + Math.max(lastCol.width, 20);
  const footerPrefixes = ["page ", "generated on", "printed on", "report date", "continued"];

  let firstDataY = null;
  let lastDataY = null;
  let dataRowCount = 0;

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    const inTable = row.items.some((item) => {
      const midX = item.x + item.width / 2;
      return midX >= firstX - 15 && midX <= lastX + 40;
    });
    if (!inTable) continue;
    const rowText = normalizeLabel(row.items.map((item) => item.text).join(" "));
    if (footerPrefixes.some((prefix) => rowText.startsWith(prefix))) continue;
    if (firstDataY === null) firstDataY = row.y;
    lastDataY = row.y;
    dataRowCount += 1;
  }

  return {
    firstDataY: firstDataY ?? rows[headerIndex].y,
    lastDataY: lastDataY ?? rows[headerIndex].y,
    dataRowCount,
  };
}

/**
 * Assemble a layout result with a crop area from header top to last table row.
 * @param {Object} params
 * @param {string} params.parserId
 * @param {string} params.label
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} params.rows
 * @param {number} params.headerIndex
 * @param {TabulaParserColumn[]} params.columns
 * @param {number[]} params.dividers
 * @param {{ width?: number, height?: number }} params.pageSize
 * @param {Object} params.advanced
 * @returns {TabulaParserLayout}
 */
function buildLayout(params) {
  const { parserId, label, rows, headerIndex, columns, dividers, pageSize, advanced } = params;
  const headerRow = rows[headerIndex];
  const headerTop = Math.max(...headerRow.items.map((item) => item.y + (item.height || 10)));
  const range = findTableDataVerticalRange(rows, headerIndex, columns);

  const maxItemRight = Math.max(
    ...rows.slice(headerIndex).flatMap((row) =>
      row.items.map((item) => item.x + item.width)
    ),
    0
  );
  const pageWidth =
    Number.isFinite(pageSize.width) && pageSize.width > 0
      ? pageSize.width
      : maxItemRight + 12;
  const pageHeight =
    Number.isFinite(pageSize.height) && pageSize.height > 0
      ? pageSize.height
      : Math.max(headerTop, range.firstDataY) + 12;

  const y2 = Math.min(pageHeight, headerTop + 2.5);
  const y1 = Math.max(0, Math.min(range.lastDataY, headerRow.y) - 4);

  return {
    parserId,
    label,
    mode: "stream",
    cropArea: {
      x1: 0,
      y1: Math.min(y1, headerRow.y - 1),
      x2: pageWidth,
      y2: Math.max(y2, headerTop),
    },
    columnDividers: dividers,
    columns,
    advanced,
  };
}

/**
 * Shared advanced settings for built-in ledger presets.
 * @param {'sap'|'tally'} parserId
 */
function buildAdvancedSettings(parserId) {
  return {
    yTolerance: 4,
    minGutterWidth: 3,
    detectRowBands: parserId === "tally",
    mergeWrappedRows: true,
    rowAnchorPattern: DATE_ANCHOR_PATTERN,
    rowAnchorCol: "auto",
    narrationCol: "auto",
    pruneEmptyCols: true,
    pruneEmptyRows: true,
    detectHeader: true,
    ignorePageHeading: parserId === "tally",
    headerMatchPattern: "",
    headerRowIndex: 0,
  };
}

/**
 * Detect a layout for a built-in ledger preset.
 * @param {'sap'|'tally'} parserId
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} pageSize
 * @returns {TabulaParserLayout | null}
 */
function detectLedgerLayout(parserId, items, pageSize) {
  const config = PARSER_CONFIG[parserId];
  if (!config) return null;

  const nodes = normalizeParserTextItems(items);
  if (nodes.length === 0) return null;
  const rows = groupNodesIntoRows(nodes, 3);
  const header = findHeaderRow(rows, parserId);
  if (!header) return null;

  const headerColumns = buildHeaderColumns(rows[header.index].items, parserId);
  let columns = headerColumns.map(({ key, label, x, width }) => ({ key, label, x, width }));
  let dividers = buildHeaderDividers(headerColumns);

  if (parserId === "tally") {
    const tally = buildTallyColumnsAndDividers(rows, header.index, headerColumns);
    columns = tally.columns;
    dividers = tally.dividers;
  }
  if (columns.length < 3 || dividers.length < 2) return null;

  return buildLayout({
    parserId,
    label: TABULA_PARSERS[parserId].label,
    rows,
    headerIndex: header.index,
    columns,
    dividers,
    pageSize,
    advanced: buildAdvancedSettings(parserId),
  });
}

/**
 * Detect an SAP ALV/FBL1N ledger layout from PDF.js text items.
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} [pageSize]
 * @returns {TabulaParserLayout | null}
 */
export function detectSapLedgerLayout(items, pageSize = {}) {
  return detectLedgerLayout("sap", items, pageSize);
}

/**
 * Detect a Tally ledger / day-book layout from PDF.js text items.
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} [pageSize]
 * @returns {TabulaParserLayout | null}
 */
export function detectTallyLedgerLayout(items, pageSize = {}) {
  return detectLedgerLayout("tally", items, pageSize);
}

/**
 * Auto-detect a ledger layout by trying SAP first, then Tally.
 *
 * The returned layout carries the parserId of the style that actually
 * matched ("sap" or "tally"), so downstream amount/row cleanup uses the
 * correct preset even when the user selected "auto".
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} [pageSize]
 * @returns {TabulaParserLayout | null}
 */
export function detectAutoLedgerLayout(items, pageSize = {}) {
  return detectLedgerLayout("sap", items, pageSize) || detectLedgerLayout("tally", items, pageSize);
}

/**
 * Detect a layout for the requested built-in parser.
 * @param {string | null | undefined} parserId
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} [pageSize]
 * @returns {TabulaParserLayout | null}
 */
export function detectBuiltinParserLayout(parserId, items, pageSize = {}) {
  if (parserId === "auto") return detectAutoLedgerLayout(items, pageSize);
  if (parserId !== "sap" && parserId !== "tally") return null;
  return detectLedgerLayout(parserId, items, pageSize);
}

/**
 * Normalize a monetary cell while preserving decimal places.
 * Handles trailing minus (SAP ALV), parentheses, currency symbols, commas,
 * and spaces. Leaves Dr/Cr suffixes and non-numeric text intact.
 * @param {any} raw
 * @returns {string}
 */
export function normalizeParserMoneyCell(raw) {
  const original = String(raw ?? "").trim();
  if (!original || DR_CR_SUFFIX.test(original)) return original;

  let value = original;
  let negative = false;

  const trailing = value.slice(-1);
  if (trailing === "-" || trailing === "+") {
    negative = trailing === "-";
    value = value.slice(0, -1).trim();
  }
  if (value.startsWith("-") || value.startsWith("+")) {
    negative = negative !== (value[0] === "-");
    value = value.slice(1).trim();
  }
  if (value.startsWith("(") && value.endsWith(")")) {
    negative = !negative;
    value = value.slice(1, -1).trim();
  }

  value = value.replace(CURRENCY_AND_SEPARATORS, "");
  if (!MONEY_VALUE.test(value)) return original;
  if (ZERO_VALUE.test(value)) negative = false;
  return `${negative ? "-" : ""}${value}`;
}

/**
 * Check whether a row repeats the header row.
 * @param {string[]} row
 * @param {string[]} header
 * @returns {boolean}
 */
function isRepeatedHeaderRow(row, header) {
  if (!header || header.length === 0) return false;
  let compared = 0;
  let matched = 0;
  const limit = Math.min(row.length, header.length);
  for (let i = 0; i < limit; i++) {
    const a = normalizeLabel(row[i]);
    const b = normalizeLabel(header[i]);
    if (!a || !b) continue;
    compared += 1;
    if (a === b) matched += 1;
  }
  return compared >= 2 && matched === compared;
}

/**
 * Check whether a Tally cell is a repeated page-break / carry-forward label.
 * @param {string} text
 * @returns {boolean}
 */
function isTallyPageBreakCell(text) {
  const label = normalizeLabel(text);
  return TALLY_SKIP_PREFIXES.some((prefix) => label.startsWith(prefix));
}

/**
 * Apply parser cleanup to an extracted matrix:
 * - trims all cells
 * - drops empty rows, repeated header rows and Tally page-break artifacts
 * - labels Tally's unlabeled Dr/Cr header column
 * - normalizes monetary cells (SAP trailing minus / Indian grouping)
 *
 * @param {string | null | undefined} parserId
 * @param {string[][]} matrix
 * @returns {string[][]}
 */
export function cleanupMatrixForParser(parserId, matrix) {
  if (!parserId || !Array.isArray(matrix) || matrix.length === 0) {
    return Array.isArray(matrix) ? matrix : [];
  }

  /** @type {string[][]} */
  const trimmed = matrix.map((row) =>
    (row || []).map((cell) => String(cell ?? "").trim())
  );
  const header = [...(trimmed[0] || [])];
  const isTally = parserId === "tally";

  if (isTally) {
    for (let col = 0; col < header.length; col++) {
      if (header[col]) continue;
      const values = trimmed
        .slice(1)
        .map((row) => (row[col] || "").trim())
        .filter(Boolean);
      if (values.length > 0 && values.every(isDrCrToken)) header[col] = "Dr/Cr";
    }
  }

  /** @type {string[][]} */
  const cleaned = [];
  for (let r = 0; r < trimmed.length; r++) {
    const row = trimmed[r];
    if (row.every((cell) => cell.length === 0)) continue;
    if (r > 0 && isTally && row.some(isTallyPageBreakCell)) continue;
    if (r > 0 && isRepeatedHeaderRow(row, header)) continue;

    if (r === 0) {
      cleaned.push([...header]);
    } else {
      cleaned.push(row.map((cell) => normalizeParserMoneyCell(cell)));
    }
  }

  return cleaned;
}
