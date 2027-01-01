/**
 * Pure utility helpers for Tabula Table Extractor:
 * - Excel sheet-name sanitization & deduplication
 * - Crop/cut template JSON serialization & validation
 */

/**
 * @typedef {Object} CropArea
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 */

/**
 * @typedef {Object} TabulaTemplateConfig
 * @property {number} version
 * @property {string} app
 * @property {string} exportedAt
 * @property {'lattice'|'stream'|undefined} [mode]
 * @property {'page'|'file'|undefined} [scope]
 * @property {number|undefined} [yTolerance]
 * @property {boolean|undefined} [detectRowBands]
 * @property {boolean|undefined} [pruneEmptyCols]
 * @property {CropArea|null} globalCropArea
 * @property {number[]|null} globalColumnDividers
 * @property {Record<string, CropArea>} pageCropAreas
 * @property {Record<string, number[]>} customColumnDividers
 * @property {Record<string, boolean>} pageOverrideFlags
 */

/**
 * Validate whether an object is a well-formed PDF crop rectangle.
 * @param {any} box
 * @returns {box is CropArea}
 */
export function isValidCropArea(box) {
  if (!box || typeof box !== "object") return false;
  const { x1, y1, x2, y2 } = box;
  return (
    Number.isFinite(x1) &&
    Number.isFinite(y1) &&
    Number.isFinite(x2) &&
    Number.isFinite(y2) &&
    x2 > x1 &&
    y2 > y1
  );
}

/**
 * Clone a valid crop box, or return null.
 * @param {any} box
 * @returns {CropArea|null}
 */
function cloneCropArea(box) {
  if (!isValidCropArea(box)) return null;
  return { x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2 };
}

/**
 * Normalize an array of X-coordinate column dividers.
 * @param {any} arr
 * @returns {number[]|null}
 */
function sanitizeDividers(arr) {
  if (!Array.isArray(arr)) return null;
  const clean = arr
    .filter((v) => Number.isFinite(v))
    .map((v) => Number(v))
    .sort((a, b) => a - b);
  return clean.length > 0 ? clean : null;
}

export { sanitizeSheetName } from "./utils/table-utils.js";

/**
 * Build a portable JSON template config from current Tabula crop/cut state.
 * If no global template is set yet, falls back to `currentPage`'s crop/cuts
 * so exported templates work immediately when imported into other documents.
 *
 * @param {Object} params
 * @param {'lattice'|'stream'} [params.mode]
 * @param {'page'|'file'} [params.scope]
 * @param {number} [params.yTolerance]
 * @param {boolean} [params.detectRowBands]
 * @param {boolean} [params.pruneEmptyCols]
 * @param {CropArea|null} [params.globalCropArea]
 * @param {number[]|null} [params.globalColumnDividers]
 * @param {Record<string|number, CropArea>} [params.pageCropAreas]
 * @param {Record<string|number, number[]>} [params.customColumnDividers]
 * @param {Record<string|number, boolean>} [params.pageOverrideFlags]
 * @param {number} [params.currentPage]
 * @returns {TabulaTemplateConfig}
 */
export function buildTabulaTemplateConfig(params = {}) {
  const currentKey = params.currentPage != null ? String(params.currentPage) : null;
  const pageCropAreas = {};
  for (const [k, v] of Object.entries(params.pageCropAreas || {})) {
    const cloned = cloneCropArea(v);
    if (cloned) pageCropAreas[String(k)] = cloned;
  }

  const customColumnDividers = {};
  for (const [k, v] of Object.entries(params.customColumnDividers || {})) {
    const clean = sanitizeDividers(v);
    if (clean) customColumnDividers[String(k)] = clean;
  }

  const pageOverrideFlags = {};
  for (const [k, v] of Object.entries(params.pageOverrideFlags || {})) {
    if (v) pageOverrideFlags[String(k)] = true;
  }

  const globalCropArea =
    cloneCropArea(params.globalCropArea) ||
    (currentKey ? cloneCropArea(pageCropAreas[currentKey]) : null);

  const globalColumnDividers =
    sanitizeDividers(params.globalColumnDividers) ||
    (currentKey ? sanitizeDividers(customColumnDividers[currentKey]) : null);

  return {
    version: 1,
    app: "tabula-table-extractor",
    exportedAt: new Date().toISOString(),
    mode: params.mode === "stream" || params.mode === "lattice" ? params.mode : undefined,
    scope: params.scope === "page" || params.scope === "file" ? params.scope : undefined,
    yTolerance: Number.isFinite(params.yTolerance) ? params.yTolerance : undefined,
    detectRowBands: typeof params.detectRowBands === "boolean" ? params.detectRowBands : undefined,
    pruneEmptyCols: typeof params.pruneEmptyCols === "boolean" ? params.pruneEmptyCols : undefined,
    globalCropArea,
    globalColumnDividers,
    pageCropAreas,
    customColumnDividers,
    pageOverrideFlags,
  };
}

/**
 * Parse and validate an imported Tabula template JSON string or object.
 *
 * @param {string|Object} input
 * @returns {TabulaTemplateConfig}
 */
export function parseTabulaTemplateConfig(input) {
  let raw;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (err) {
      throw new Error(`Invalid JSON file: ${err.message}`);
    }
  } else if (input && typeof input === "object") {
    raw = input;
  } else {
    throw new Error("Template config must be a JSON object.");
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Template config must be a JSON object.");
  }

  const hasKnownKey =
    "globalCropArea" in raw ||
    "globalColumnDividers" in raw ||
    "pageCropAreas" in raw ||
    "customColumnDividers" in raw;

  if (!hasKnownKey) {
    throw new Error("JSON does not contain valid Tabula crop or cut template fields.");
  }

  const pageCropAreas = {};
  if (raw.pageCropAreas && typeof raw.pageCropAreas === "object") {
    for (const [k, v] of Object.entries(raw.pageCropAreas)) {
      const pageNum = parseInt(k, 10);
      const cloned = cloneCropArea(v);
      if (Number.isInteger(pageNum) && pageNum > 0 && cloned) {
        pageCropAreas[String(pageNum)] = cloned;
      }
    }
  }

  const customColumnDividers = {};
  if (raw.customColumnDividers && typeof raw.customColumnDividers === "object") {
    for (const [k, v] of Object.entries(raw.customColumnDividers)) {
      const pageNum = parseInt(k, 10);
      const clean = sanitizeDividers(v);
      if (Number.isInteger(pageNum) && pageNum > 0 && clean) {
        customColumnDividers[String(pageNum)] = clean;
      }
    }
  }

  const pageOverrideFlags = {};
  if (raw.pageOverrideFlags && typeof raw.pageOverrideFlags === "object") {
    for (const [k, v] of Object.entries(raw.pageOverrideFlags)) {
      const pageNum = parseInt(k, 10);
      if (Number.isInteger(pageNum) && pageNum > 0 && v) {
        pageOverrideFlags[String(pageNum)] = true;
      }
    }
  }

  return {
    version: Number.isFinite(raw.version) ? raw.version : 1,
    app: typeof raw.app === "string" ? raw.app : "tabula-table-extractor",
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : new Date().toISOString(),
    mode: raw.mode === "stream" || raw.mode === "lattice" ? raw.mode : undefined,
    scope: raw.scope === "page" || raw.scope === "file" ? raw.scope : undefined,
    yTolerance:
      Number.isFinite(raw.yTolerance) && raw.yTolerance >= 1 && raw.yTolerance <= 30
        ? raw.yTolerance
        : undefined,
    detectRowBands: typeof raw.detectRowBands === "boolean" ? raw.detectRowBands : undefined,
    pruneEmptyCols: typeof raw.pruneEmptyCols === "boolean" ? raw.pruneEmptyCols : undefined,
    globalCropArea: cloneCropArea(raw.globalCropArea),
    globalColumnDividers: sanitizeDividers(raw.globalColumnDividers),
    pageCropAreas,
    customColumnDividers,
    pageOverrideFlags,
  };
}

const DEFAULT_DATE_ANCHOR_RX = /^\s*\d{1,2}[-/](?:\d{1,2}|[A-Za-z]{3})[-/]\d{2,4}\b/;
const DEFAULT_TYPE_ANCHOR_RX = /^\s*(?:Dr\.?|Cr\.?)\s*$/i;
const MONETARY_VALUE_RX = /^\s*(?:\(|-)?\s*[₹$€£]?\s*(?:\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,4})?\s*[-)]?\s*(?:Dr\.?|Cr\.?)?\s*$/i;

/**
 * Resolve the anchor column index and compiled RegExp for detecting logical transaction starts.
 * @param {string[][]} matrix
 * @param {string|RegExp|undefined} anchorPattern
 * @param {number|'auto'|string|undefined} anchorCol
 * @returns {{ col: number, regex: RegExp } | null}
 */
function resolveAnchorSpec(matrix, anchorPattern, anchorCol) {
  if (!Array.isArray(matrix) || matrix.length === 0) return null;
  const numCols = Math.max(...matrix.map((r) => r.length));
  if (numCols === 0) return null;

  let customRx = null;
  if (anchorPattern instanceof RegExp) {
    customRx = anchorPattern;
  } else if (typeof anchorPattern === "string" && anchorPattern.trim().length > 0) {
    try {
      customRx = new RegExp(anchorPattern.trim());
    } catch {
      return null;
    }
  }

  const explicitCol =
    typeof anchorCol === "number" && Number.isInteger(anchorCol) && anchorCol >= 0 && anchorCol < numCols
      ? anchorCol
      : (typeof anchorCol === "string" && anchorCol !== "auto" && /^\d+$/.test(anchorCol.trim())
          ? Math.min(numCols - 1, parseInt(anchorCol.trim(), 10))
          : null);

  const candidates = customRx ? [customRx] : [DEFAULT_DATE_ANCHOR_RX, DEFAULT_TYPE_ANCHOR_RX];
  const colsToCheck = explicitCol !== null ? [explicitCol] : Array.from({ length: numCols }, (_, i) => i);

  let best = null;
  for (const rx of candidates) {
    for (const col of colsToCheck) {
      let hits = 0;
      for (let r = 0; r < matrix.length; r++) {
        const cell = (matrix[r][col] || "").trim();
        if (cell && rx.test(cell)) hits++;
      }
      if (hits > 0 && (!best || hits > best.hits)) {
        best = { col, regex: rx, hits };
      }
    }
  }

  return best ? { col: best.col, regex: best.regex } : null;
}

/**
 * Determine which column holds the narration/description text to receive merged continuation lines.
 * @param {string[][]} matrix
 * @param {number} anchorCol
 * @param {RegExp} anchorRx
 * @param {number|'auto'|string|undefined} narrationCol
 * @returns {number}
 */
function resolveNarrationCol(matrix, anchorCol, anchorRx, narrationCol) {
  const numCols = Math.max(...matrix.map((r) => r.length));
  if (typeof narrationCol === "number" && Number.isInteger(narrationCol) && narrationCol >= 0 && narrationCol < numCols) {
    return narrationCol;
  }
  if (typeof narrationCol === "string" && narrationCol !== "auto" && /^\d+$/.test(narrationCol.trim())) {
    const parsed = parseInt(narrationCol.trim(), 10);
    if (parsed >= 0 && parsed < numCols) return parsed;
  }

  // Score columns on non-anchor rows (after the first anchor row) and non-numeric text length
  const contColCounts = new Array(numCols).fill(0);
  const textLenScores = new Array(numCols).fill(0);
  let seenAnchor = false;

  for (const row of matrix) {
    const anchorVal = (row[anchorCol] || "").trim();
    const isAnchor = anchorVal.length > 0 && anchorRx.test(anchorVal);
    if (isAnchor) seenAnchor = true;

    for (let c = 0; c < numCols; c++) {
      if (c === anchorCol) continue;
      const val = (row[c] || "").trim();
      if (!val) continue;
      if (seenAnchor && !isAnchor && !MONETARY_VALUE_RX.test(val)) {
        contColCounts[c] += 1;
      }
      if (!MONETARY_VALUE_RX.test(val)) {
        textLenScores[c] += val.length;
      }
    }
  }

  let bestCol = -1;
  let bestScore = -1;
  for (let c = 0; c < numCols; c++) {
    if (c === anchorCol) continue;
    const score = contColCounts[c] * 1000 + textLenScores[c];
    if (score > bestScore) {
      bestScore = score;
      bestCol = c;
    }
  }

  if (bestCol !== -1) return bestCol;
  return anchorCol === 0 && numCols > 1 ? 1 : 0;
}

/**
 * Merge multi-line continuation rows in a Stream-parsed table matrix into the
 * preceding logical transaction row and remove orphaned continuation rows.
 *
 * @param {string[][]} matrix
 * @param {Object} [options]
 * @param {string|RegExp} [options.anchorPattern] - Regex identifying a new logical row (default: auto Date or Dr/Cr)
 * @param {number|'auto'|string} [options.anchorCol='auto'] - 0-based anchor column index or 'auto'
 * @param {number|'auto'|string} [options.narrationCol='auto'] - 0-based narration column index or 'auto'
 * @returns {string[][]}
 */
export function mergeContinuationRows(matrix, options = {}) {
  if (!Array.isArray(matrix) || matrix.length <= 1) return matrix || [];

  const anchorSpec = resolveAnchorSpec(matrix, options.anchorPattern, options.anchorCol);
  if (!anchorSpec) return matrix;

  const { col: anchorCol, regex: anchorRx } = anchorSpec;
  const narCol = resolveNarrationCol(matrix, anchorCol, anchorRx, options.narrationCol);

  const merged = [];
  let hasSeenAnchor = false;

  for (const rawRow of matrix) {
    const row = [...rawRow];
    const anchorVal = (row[anchorCol] || "").trim();
    const isAnchorRow = anchorVal.length > 0 && anchorRx.test(anchorVal);

    if (isAnchorRow) {
      hasSeenAnchor = true;
      merged.push(row);
      continue;
    }

    // Preserve header/title rows before the first logical transaction row starts
    if (!hasSeenAnchor || merged.length === 0) {
      merged.push(row);
      continue;
    }

    // Check if this row carries main numeric/monetary values in non-narration columns (e.g. a Total row)
    let hasMainValue = false;
    for (let c = 0; c < row.length; c++) {
      if (c === narCol || c === anchorCol) continue;
      const val = (row[c] || "").trim();
      if (val && MONETARY_VALUE_RX.test(val)) {
        hasMainValue = true;
        break;
      }
    }

    const contParts = row.map((cell) => (cell || "").trim()).filter((v) => v.length > 0);
    if (anchorVal.length === 0 && !hasMainValue && contParts.length > 0) {
      const prevRow = merged[merged.length - 1];
      while (prevRow.length <= narCol) prevRow.push("");
      const contText = contParts.join(" ");
      prevRow[narCol] = prevRow[narCol] ? `${prevRow[narCol].trim()} ${contText}` : contText;
      continue;
    }

    merged.push(row);
  }

  return merged;
}
