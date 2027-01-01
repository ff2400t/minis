/**
 * Built-in layout parsers for Tabula Table Extractor.
 *
 * Pure module (no DOM / PDF.js dependency) that inspects PDF.js text items and
 * derives a Stream-mode crop box, column dividers and parser cleanup rules for
 * common accounting exports:
 *
 * - SAP FBL1N / FAGLL03-style ALV ledgers
 * - Tally ledger / day-book exports
 *
 * All geometry is in PDF points (origin bottom-left), matching PDF.js
 * `item.transform` and Tabula's crop/cut template format.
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
};

export const TABULA_PARSER_OPTIONS = [
  { value: "", label: "None (Generic PDF)" },
  { value: "sap", label: "SAP Ledger (FBL1N / FAGLL03)" },
  { value: "tally", label: "Tally Ledger" },
];

/** @type {Array<{ role: string, pattern: RegExp }>} */
const SAP_HEADER_PATTERNS = [
  { role: "st", pattern: /^st\.?$/ },
  { role: "glAccount", pattern: /^(g\/?l\s*(acc(ount)?|acct)?|gl\s*account)$/ },
  { role: "businessArea", pattern: /^(bus\.?\s*a(rea)?|busa)$/ },
  { role: "businessPartner", pattern: /^(bp|business\s*partner)$/ },
  { role: "documentNo", pattern: /^doc(ument)?\.?\s*(no\.?|number|#)?$/ },
  { role: "clearingDate", pattern: /^(clrng|clearing)\s*(do|date)\.?$/ },
  { role: "docDate", pattern: /^(doc\.?|document)\s*date$/ },
  { role: "postingDate", pattern: /^(pstng|posting)\s*date$/ },
  { role: "type", pattern: /^(ty|type)$/ },
  { role: "transaction", pattern: /^(tx|tcode|trans(action)?)$/ },
  { role: "specialGL", pattern: /^(s|special\s*g\/l)$/ },
  { role: "amount", pattern: /^(local\s*crcy\s*amt|amount\s*in\s*local\s*curr?ency|amount|amt)$/ },
  { role: "userName", pattern: /^(user\s*name|user|posted\s*by)$/ },
  { role: "text", pattern: /^text$/ },
  { role: "reference", pattern: /^(reference|ref\.?)$/ },
  { role: "offsetAc", pattern: /^(offset\s*ac(c(t|ount)?)?|offsetac)$/ },
  { role: "companyCode", pattern: /^(company\s*code|co\.?\s*code|bukrs)$/ },
  { role: "fiscalYear", pattern: /^(fiscal\s*year|year|gjahr)$/ },
];

const SAP_DISTINCTIVE_ROLES = new Set([
  "glAccount",
  "documentNo",
  "clearingDate",
  "docDate",
  "postingDate",
  "amount",
  "userName",
  "reference",
  "offsetAc",
]);

const SAP_ANCHOR_PATTERN = "^\\d{1,2}\\.\\d{1,2}\\.\\d{4}$";

/** @type {Array<{ role: string, pattern: RegExp }>} */
const TALLY_HEADER_PATTERNS = [
  { role: "date", pattern: /^(date|voucher\s*date|txn\s*date|transaction\s*date)$/ },
  { role: "particulars", pattern: /^(particulars|narration|description|details)$/ },
  { role: "ledger", pattern: /^(ledger|ledger\s*name|party\s*name|account|account\s*name|name)$/ },
  { role: "voucherType", pattern: /^(vch\.?\s*type|voucher\s*type|type)$/ },
  { role: "voucherNo", pattern: /^(vch\.?\s*no\.?|voucher\s*no\.?|voucher\s*number|doc\.?\s*no\.?|document\s*no\.?)$/ },
  { role: "debit", pattern: /^(debit|dr\.?|debit\s*(amount|amt)?)$/ },
  { role: "credit", pattern: /^(credit|cr\.?|credit\s*(amount|amt)?)$/ },
  { role: "amount", pattern: /^(amount|amt)$/ },
  { role: "balance", pattern: /^(balance|closing\s*balance|running\s*balance|bal\.?)$/ },
  { role: "drcr", pattern: /^(dr\s*\/\s*cr|debit\s*\/\s*credit|d\s*\/\s*c|dr\/cr)$/ },
  { role: "reference", pattern: /^(reference|ref\.?|bill\s*no\.?|invoice\s*no\.?|inv\.?\s*no\.?|challan.*)$/ },
  { role: "gstin", pattern: /^(gstin|gst\s*in|gst\s*no\.?)$/ },
  { role: "taxable", pattern: /^(taxable\s*(value|amount)?|taxable)$/ },
  { role: "tax", pattern: /^(tax|gst|igst|cgst|sgst|tds)$/ },
];

const TALLY_DISTINCTIVE_ROLES = new Set([
  "date",
  "particulars",
  "ledger",
  "voucherType",
  "voucherNo",
  "debit",
  "credit",
  "amount",
  "balance",
]);

const TALLY_ANCHOR_PATTERN = "^\\s*\\d{1,2}[-/.](?:\\d{1,2}|[A-Za-z]{3,9})[-/.]\\d{2,4}\\b";

/**
 * Normalize a header label for pattern matching.
 * @param {string} text
 * @returns {string}
 */
function normalizeLabel(text) {
  return String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ");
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

    if (/\s{2,}|\t/.test(rawStr)) {
      const parts = rawStr.split(/(\s{2,}|\t)/);
      const totalChars = Math.max(1, rawStr.length);
      let offsetChars = 0;
      for (const part of parts) {
        if (!part) continue;
        const partLen = part.length;
        if (/^\s+$/.test(part) || part === "\t") {
          offsetChars += partLen;
          continue;
        }
        const ratio = offsetChars / totalChars;
        const partWidth = Math.max(12, nodeWidth * (partLen / totalChars));
        nodes.push({
          text: part.trim(),
          x: baseX + nodeWidth * ratio,
          y: baseY,
          width: partWidth,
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

  return nodes.filter((n) => n.text.length > 0);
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
    if (existing) {
      existing.items.push(node);
    } else {
      rows.push({ y: node.y, items: [node] });
    }
  }

  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
  }
  return rows;
}

/**
 * Match a header label against a parser's role patterns.
 * @param {string} text
 * @param {Array<{ role: string, pattern: RegExp }>} patterns
 * @returns {string | null}
 */
function matchHeaderRole(text, patterns) {
  const label = normalizeLabel(text);
  for (const entry of patterns) {
    if (entry.pattern.test(label)) return entry.role;
  }
  return null;
}

/**
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {Array<{ role: string, pattern: RegExp }>} patterns
 * @param {Set<string>} distinctiveRoles
 * @param {{ minMatches: number, minDistinctive: number }} thresholds
 */
function findHeaderRow(rows, patterns, distinctiveRoles, thresholds) {
  let best = null;
  let bestScore = -1;

  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const row = rows[i];
    const roles = row.items
      .map((item) => matchHeaderRole(item.text, patterns))
      .filter((role) => role !== null);
    const uniqueRoles = new Set(roles);
    const distinctiveCount = [...uniqueRoles].filter((role) => distinctiveRoles.has(role)).length;
    if (uniqueRoles.size < thresholds.minMatches) continue;
    if (distinctiveCount < thresholds.minDistinctive) continue;

    let score = uniqueRoles.size * 10 + distinctiveCount * 3;
    // Prefer rows with several short-cell header tokens over prose rows.
    const shortCells = row.items.filter((item) => item.text.length <= 24).length;
    score += shortCells;
    if (score > bestScore) {
      bestScore = score;
      best = { index: i, row, roles };
    }
  }

  return best;
}

/**
 * Collect sorted column definitions from a header row.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {number} headerIndex
 * @param {Array<{ role: string, pattern: RegExp }>} patterns
 */
function collectHeaderColumns(rows, headerIndex, patterns) {
  const headerItems = rows[headerIndex].items;
  return headerItems
    .filter((item) => item.text.trim().length > 0)
    .map((item, idx) => ({
      key: matchHeaderRole(item.text, patterns) || `col_${idx}`,
      label: item.text.trim(),
      x: item.x,
      width: item.width,
      height: item.height,
    }))
    .sort((a, b) => a.x - b.x);
}

/**
 * Build parser columns and Stream column dividers from the header row.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {number} headerIndex
 * @param {Array<{ role: string, pattern: RegExp }>} patterns
 * @returns {{ columns: TabulaParserColumn[], dividers: number[] }}
 */
function buildColumnsFromHeaderRow(rows, headerIndex, patterns) {
  const rawColumns = collectHeaderColumns(rows, headerIndex, patterns);

  /** @type {number[]} */
  const dividers = [];
  for (let i = 1; i < rawColumns.length; i++) {
    const prev = rawColumns[i - 1];
    const cur = rawColumns[i];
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

  return {
    columns: rawColumns.map(({ key, label, x, width }) => ({ key, label, x, width })),
    dividers,
  };
}

/**
 * Derive column separators from whitespace gutters in the data rows below a
 * header. Tally exports right-align numbers and left/right-align labels
 * differently, so header-label x positions alone cut through data columns.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {number} headerIndex
 * @param {Array<{ key: string, label: string, x: number, width: number }>} headerColumns
 * @returns {number[]}
 */
function deriveDataGutterDividers(rows, headerIndex, headerColumns) {
  if (headerColumns.length === 0) return [];
  const firstHeaderX = headerColumns[0].x;
  const lastHeader = headerColumns[headerColumns.length - 1];
  const lastHeaderRight = lastHeader.x + Math.max(lastHeader.width, 10);
  const tableMinX = Math.max(0, firstHeaderX - 80);
  const tableMaxX = lastHeaderRight + 80;

  const dataNodes = rows
    .slice(headerIndex + 1)
    .flatMap((row) => row.items)
    .filter((node) => {
      if (node.x < tableMinX || node.x > tableMaxX) return false;
      if (/^continued\b/i.test(node.text)) return false;
      return true;
    });

  if (dataNodes.length === 0) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  for (const node of dataNodes) {
    if (node.x < minX) minX = node.x;
    if (node.x + node.width > maxX) maxX = node.x + node.width;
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
      const gapWidth = i - gapStart;
      if (gapWidth >= minGutter && gapStart > 2 && i < span - 2) {
        dividers.push(minX + (gapStart + i) / 2);
      }
    }
  }
  return dividers;
}

/**
 * Build Tally columns/dividers from data gutters, adding an unlabeled Dr/Cr
 * column when Tally prints a Dr/Cr indicator between Date and Particulars.
 * @param {Array<{ y: number, items: TabulaTextNode[] }>} rows
 * @param {number} headerIndex
 * @param {Array<{ key: string, label: string, x: number, width: number, height?: number }>} headerColumns
 * @returns {{ columns: TabulaParserColumn[], dividers: number[] }}
 */
function buildTallyColumnsAndDividers(rows, headerIndex, headerColumns) {
  const gutters = deriveDataGutterDividers(rows, headerIndex, headerColumns);
  const dateHeader = headerColumns.find((c) => c.key === "date");
  const particularsHeader = headerColumns.find((c) => c.key === "particulars");
  const hasHeaderDrcr = headerColumns.some((c) => c.key === "drcr");

  const drcrNodes = rows
    .slice(headerIndex + 1)
    .flatMap((row) => row.items)
    .filter((item) => /^(dr|cr)\.?$/i.test(item.text.trim()))
    .filter((item) => {
      if (dateHeader && particularsHeader) {
        return item.x >= dateHeader.x - 40 && item.x <= particularsHeader.x + 3;
      }
      if (particularsHeader) return item.x <= particularsHeader.x + 3;
      return false;
    });

  let drcrColumn = null;
  /** @type {number[]} */
  const dividers = [...gutters];

  if (!hasHeaderDrcr && drcrNodes.length > 0) {
    const minDrX = Math.min(...drcrNodes.map((n) => n.x));
    const maxDrX = Math.max(...drcrNodes.map((n) => n.x + n.width));

    // Drop spurious gutters inside the indicator column (e.g. between "Cr" at
    // x=88 and "Cr" at x=102 in different rows).
    for (let i = dividers.length - 1; i >= 0; i--) {
      if (dividers[i] >= minDrX - 0.5 && dividers[i] <= maxDrX + 1.5) {
        dividers.splice(i, 1);
      }
    }

    // Place the split before the indicator token, close to it but left of the
    // date text midpoints (dates are wider/right-aligned in Tally exports).
    const before = minDrX - 4;
    dividers.push(before);

    // Ensure a divider exists after the indicator column.
    const hasAfter = dividers.some((d) => d > maxDrX && d <= maxDrX + 15);
    if (!hasAfter) {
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

  const columns = [
    ...headerColumns.map(({ key, label, x, width }) => ({ key, label, x, width })),
  ];
  if (drcrColumn) columns.push(drcrColumn);
  columns.sort((a, b) => a.x - b.x);

  return { columns, dividers: sortedDividers };
}

/**
 * Determine the y-range of table rows below the header.
 * Stops before page footers and ignores rows that fall outside the column span.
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
  const footerRx = /^(page\s*\d+(\s*of\s*\d+)?|generated\s+on|printed\s+on|report\s+date|continued\b)/i;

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
    const rowText = row.items.map((item) => item.text).join(" ").trim();
    if (footerRx.test(rowText)) continue;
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
 * Assemble a layout result with a crop area extending from the header top to
 * the last table row.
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

  const topMargin = 2.5;
  const bottomMargin = 4;
  const y2 = Math.min(pageHeight, headerTop + topMargin);
  const y1 = Math.max(0, Math.min(range.lastDataY, headerRow.y) - bottomMargin);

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
 * Detect an SAP ALV/FBL1N ledger layout from PDF.js text items.
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} [pageSize]
 * @returns {TabulaParserLayout | null}
 */
export function detectSapLedgerLayout(items, pageSize = {}) {
  const nodes = normalizeParserTextItems(items);
  if (nodes.length === 0) return null;
  const rows = groupNodesIntoRows(nodes, 3);
  const header = findHeaderRow(rows, SAP_HEADER_PATTERNS, SAP_DISTINCTIVE_ROLES, {
    minMatches: 4,
    minDistinctive: 2,
  });
  if (!header) return null;

  const { columns, dividers } = buildColumnsFromHeaderRow(
    rows,
    header.index,
    SAP_HEADER_PATTERNS
  );
  if (columns.length < 3 || dividers.length < 2) return null;

  const advanced = {
    yTolerance: 4,
    minGutterWidth: 3,
    detectRowBands: false,
    mergeWrappedRows: true,
    rowAnchorPattern: SAP_ANCHOR_PATTERN,
    rowAnchorCol: "auto",
    narrationCol: "auto",
    pruneEmptyCols: true,
    pruneEmptyRows: true,
    detectHeader: true,
    ignorePageHeading: false,
    headerMatchPattern: "(DocumentNo|Document\\s*No|Pstng\\s*Date|Doc\\.?\\s*Date|Local\\s*Crcy|OffsetAc)",
    headerRowIndex: 0,
  };

  return buildLayout({
    parserId: "sap",
    label: TABULA_PARSERS.sap.label,
    rows,
    headerIndex: header.index,
    columns,
    dividers,
    pageSize,
    advanced,
  });
}

/**
 * Detect a Tally ledger / day-book layout from PDF.js text items.
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} [pageSize]
 * @returns {TabulaParserLayout | null}
 */
export function detectTallyLedgerLayout(items, pageSize = {}) {
  const nodes = normalizeParserTextItems(items);
  if (nodes.length === 0) return null;
  const rows = groupNodesIntoRows(nodes, 3);
  const header = findHeaderRow(rows, TALLY_HEADER_PATTERNS, TALLY_DISTINCTIVE_ROLES, {
    minMatches: 3,
    minDistinctive: 2,
  });
  if (!header) return null;

  // Guard against SAP layouts being mistaken for Tally tables.
  const roles = header.roles || [];
  const hasSapMarker = roles.includes("documentNo") && roles.includes("amount");
  if (hasSapMarker && !roles.includes("particulars") && !roles.includes("debit")) {
    return null;
  }

  const headerColumns = collectHeaderColumns(rows, header.index, TALLY_HEADER_PATTERNS);
  const { columns, dividers } = buildTallyColumnsAndDividers(
    rows,
    header.index,
    headerColumns
  );
  if (columns.length < 3 || dividers.length < 2) return null;

  const advanced = {
    yTolerance: 4,
    minGutterWidth: 3,
    detectRowBands: true,
    mergeWrappedRows: true,
    rowAnchorPattern: TALLY_ANCHOR_PATTERN,
    rowAnchorCol: "auto",
    narrationCol: "auto",
    pruneEmptyCols: true,
    pruneEmptyRows: true,
    detectHeader: true,
    ignorePageHeading: true,
    headerMatchPattern: "(Particulars|Narration|Description|Vch\\.?\\s*Type|Voucher\\s*Type|Debit|Credit|Date)",
    headerRowIndex: "auto",
  };

  return buildLayout({
    parserId: "tally",
    label: TABULA_PARSERS.tally.label,
    rows,
    headerIndex: header.index,
    columns,
    dividers,
    pageSize,
    advanced,
  });
}

/**
 * Detect a layout for the requested built-in parser.
 * @param {string | null | undefined} parserId
 * @param {TabulaTextItem[]} items
 * @param {{ width?: number, height?: number }} [pageSize]
 * @returns {TabulaParserLayout | null}
 */
export function detectBuiltinParserLayout(parserId, items, pageSize = {}) {
  if (parserId === "sap") return detectSapLedgerLayout(items, pageSize);
  if (parserId === "tally") return detectTallyLedgerLayout(items, pageSize);
  return null;
}

/**
 * Normalize a monetary cell while preserving decimal places.
 * Handles trailing minus (SAP ALV), parentheses, currency symbols, commas,
 * and European-style spaces. Leaves Dr/Cr suffixes and non-numeric text intact.
 * @param {any} raw
 * @returns {string}
 */
export function normalizeParserMoneyCell(raw) {
  const original = String(raw ?? "").trim();
  if (!original) return "";
  if (/\b(?:dr|cr)\.?$/i.test(original)) return original;

  let s = original;
  let negative = false;

  if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1).trim();
  } else if (s.endsWith("+")) {
    s = s.slice(0, -1).trim();
  }

  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }

  if (/^\(.*\)$/.test(s)) {
    negative = !negative;
    s = s.slice(1, -1).trim();
  }

  s = s.replace(/[₹$€£]/g, "").replace(/,/g, "").replace(/\s+/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(s)) return original;

  if (/^0(?:\.0+)?$/.test(s)) negative = false;
  return `${negative ? "-" : ""}${s}`;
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
 * Find amount column indices for parser cleanup.
 * @param {string[]} headerRow
 * @param {string} parserId
 * @returns {number[]}
 */
function findAmountColumns(headerRow, parserId) {
  const cols = [];
  for (let i = 0; i < headerRow.length; i++) {
    const label = normalizeLabel(headerRow[i]);
    if (!label) continue;
    if (parserId === "sap") {
      if (/(local\s*crcy\s*amt|amount\s*in\s*local\s*curr?ency|^amount$|^amt$)/.test(label)) {
        cols.push(i);
      }
    } else if (parserId === "tally") {
      if (/^(debit|credit|balance|amount|amt)\b/.test(label)) {
        cols.push(i);
      }
    }
  }
  return cols;
}

/**
 * Apply parser-specific cleanup to an extracted matrix:
 * - trims all cells
 * - drops empty rows, repeated header rows and Tally page-break artifacts
 * - labels Tally's unlabeled Dr/Cr header column
 * - normalizes amount cells (e.g. SAP trailing minus / Indian grouping)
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

  // Tally prints an unlabeled Dr/Cr indicator column between Date and
  // Particulars. Label it in the header so downstream tools can identify it.
  if (parserId === "tally") {
    for (let col = 0; col < header.length; col++) {
      if (header[col]) continue;
      const values = trimmed
        .slice(1)
        .map((row) => (row[col] || "").trim())
        .filter(Boolean);
      if (values.length > 0 && values.every((v) => /^(dr|cr)\.?$/i.test(v))) {
        header[col] = "Dr/Cr";
      }
    }
  }

  const amountCols = findAmountColumns(header, parserId);
  const isTally = parserId === "tally";

  /** @type {string[][]} */
  const cleaned = [];
  for (let r = 0; r < trimmed.length; r++) {
    const row = trimmed[r];
    if (row.every((cell) => cell.length === 0)) continue;
    if (r > 0 && isRepeatedHeaderRow(row, header)) continue;

    if (r > 0 && isTally) {
      if (row.some((cell) => /^continued\b/i.test(cell))) continue;
      if (row.some((cell) => /^(carried\s+over|brought\s+forward|balance\s*(c\/f|b\/f))$/i.test(cell))) {
        continue;
      }
    }

    const nextRow = r === 0 ? [...header] : [...row];
    for (const col of amountCols) {
      if (col < nextRow.length) {
        nextRow[col] = normalizeParserMoneyCell(nextRow[col]);
      }
    }
    cleaned.push(nextRow);
  }

  return cleaned;
}
