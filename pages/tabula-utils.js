/**
 * Shared utilities for Tabula Table Extractor:
 * - Excel sheet-name sanitization & deduplication
 * - Crop/cut template JSON serialization & validation
 * - Multi-line continuation-row merging
 * - PDF graphics / row background band detection
 * - Canvas crop/cut viewport interaction controller
 *
 * Row-band helpers are pure and Node-testable. The viewport controller is
 * browser-only at runtime but defines its global listeners lazily so the
 * module can still be imported by Node tests.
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

// ---------------------------------------------------------------------------
// PDF graphics & row background band detection
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} PdfArea
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 */

/**
 * @typedef {Object} FilledRect
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 * @property {number} width
 * @property {number} height
 * @property {[number, number, number]} color
 * @property {string} colorKey
 */

/**
 * @typedef {Object} RowBand
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 * @property {[number, number, number] | null} color
 * @property {string} colorKey
 * @property {boolean} isInferred
 */

/**
 * @typedef {Object} TextNode
 * @property {string} text
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

/**
 * Multiply two 2D affine transformation matrices [a, b, c, d, e, f].
 * @param {number[]} m1
 * @param {number[]} m2
 * @returns {number[]}
 */
function multiplyMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Transform a 2D point by an affine matrix.
 * @param {[number, number]} p
 * @param {number[]} m
 * @returns {[number, number]}
 */
function transformPoint(p, m) {
  return [
    m[0] * p[0] + m[2] * p[1] + m[4],
    m[1] * p[0] + m[3] * p[1] + m[5],
  ];
}

/**
 * Parse a CSS hex or rgb() string or numeric channel tuple into [r, g, b] (0..255).
 * @param {number} fn
 * @param {any[]} args
 * @param {Record<string, number>} OPS
 * @returns {[number, number, number] | null}
 */
export function normalizePdfFillColor(fn, args, OPS) {
  if (!args || args.length === 0) return null;

  if (fn === OPS.setFillRGBColor) {
    const first = args[0];
    if (typeof first === "string") {
      const hex = first.trim();
      if (hex.startsWith("#") && hex.length === 7) {
        return [
          parseInt(hex.slice(1, 3), 16),
          parseInt(hex.slice(3, 5), 16),
          parseInt(hex.slice(5, 7), 16),
        ];
      }
      if (hex.startsWith("#") && hex.length === 4) {
        return [
          parseInt(hex[1] + hex[1], 16),
          parseInt(hex[2] + hex[2], 16),
          parseInt(hex[3] + hex[3], 16),
        ];
      }
      const rgbMatch = hex.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (rgbMatch) {
        return [
          parseInt(rgbMatch[1], 10),
          parseInt(rgbMatch[2], 10),
          parseInt(rgbMatch[3], 10),
        ];
      }
      return null;
    }

    const raw = Array.isArray(first) || ArrayBuffer.isView(first) ? first : args;
    if (raw.length >= 3) {
      const r = Number(raw[0]);
      const g = Number(raw[1]);
      const b = Number(raw[2]);
      const maxVal = Math.max(r, g, b);
      if (maxVal <= 1) {
        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
      }
      return [Math.round(r), Math.round(g), Math.round(b)];
    }
  }

  if (fn === OPS.setFillGray) {
    const val = Number(args[0]);
    const g = val <= 1 ? Math.round(val * 255) : Math.round(val);
    return [g, g, g];
  }

  if (fn === OPS.setFillCMYKColor && args.length >= 4) {
    const c = Number(args[0]);
    const m = Number(args[1]);
    const y = Number(args[2]);
    const k = Number(args[3]);
    return [
      Math.round(255 * (1 - c) * (1 - k)),
      Math.round(255 * (1 - m) * (1 - k)),
      Math.round(255 * (1 - y) * (1 - k)),
    ];
  }

  return null;
}

/**
 * Check whether an RGB color is effectively white / page background.
 * @param {[number, number, number] | null} rgb
 * @returns {boolean}
 */
export function isNearWhite(rgb) {
  if (!rgb) return true;
  return rgb[0] >= 250 && rgb[1] >= 250 && rgb[2] >= 250;
}

/**
 * Check whether two RGB colors are visually similar within a channel tolerance.
 * @param {[number, number, number] | null} c1
 * @param {[number, number, number] | null} c2
 * @param {number} [tolerance=10]
 * @returns {boolean}
 */
export function colorsMatch(c1, c2, tolerance = 10) {
  if (!c1 || !c2) return c1 === c2;
  return (
    Math.abs(c1[0] - c2[0]) <= tolerance &&
    Math.abs(c1[1] - c2[1]) <= tolerance &&
    Math.abs(c1[2] - c2[2]) <= tolerance
  );
}

/**
 * Extract filled horizontal rectangles from a PDF.js operator list.
 * Tracks graphics state (CTM and fill color) and only emits rectangles that
 * are actually filled (via fill / eoFill / fillStroke / eoFillStroke).
 *
 * @param {{ fnArray: number[], argsArray: any[] }} opList
 * @param {Record<string, number>} OPS
 * @param {{ minBandHeight?: number, maxBandHeight?: number, minBandWidth?: number, pageObjs?: any }} [options]
 * @returns {FilledRect[]}
 */
export function extractFilledRectsFromOpList(opList, OPS, options = {}) {
  const minBandHeight = options.minBandHeight ?? 8;
  const maxBandHeight = options.maxBandHeight ?? 160;
  const minBandWidth = options.minBandWidth ?? 40;
  const pageObjs = options.pageObjs ?? null;

  /** @type {FilledRect[]} */
  const filledRects = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  /** @type {[number, number, number]} */
  let fillColor = [0, 0, 0];
  /** @type {{ ctm: number[], fillColor: [number, number, number] }[]} */
  const stateStack = [];
  /** @type {{ x1: number, y1: number, x2: number, y2: number }[]} */
  let pendingRects = [];

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} w
   * @param {number} h
   */
  function pushPendingRect(x, y, w, h) {
    const p1 = transformPoint([x, y], ctm);
    const p2 = transformPoint([x + w, y], ctm);
    const p3 = transformPoint([x + w, y + h], ctm);
    const p4 = transformPoint([x, y + h], ctm);
    const x1 = Math.min(p1[0], p2[0], p3[0], p4[0]);
    const x2 = Math.max(p1[0], p2[0], p3[0], p4[0]);
    const y1 = Math.min(p1[1], p2[1], p3[1], p4[1]);
    const y2 = Math.max(p1[1], p2[1], p3[1], p4[1]);
    pendingRects.push({ x1, y1, x2, y2 });
  }

  function flushFilledRects() {
    for (const r of pendingRects) {
      const width = r.x2 - r.x1;
      const height = r.y2 - r.y1;
      if (height > minBandHeight && height <= maxBandHeight && width >= minBandWidth) {
        filledRects.push({
          x1: r.x1,
          y1: r.y1,
          x2: r.x2,
          y2: r.y2,
          width,
          height,
          color: [fillColor[0], fillColor[1], fillColor[2]],
          colorKey: `rgb(${fillColor[0]},${fillColor[1]},${fillColor[2]})`,
        });
      }
    }
    pendingRects = [];
  }

  /**
   * @param {number[]} fnArray
   * @param {any[]} argsArray
   */
  function parseOps(fnArray, argsArray) {
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];

      if (fn === OPS.save) {
        stateStack.push({ ctm: [...ctm], fillColor: [fillColor[0], fillColor[1], fillColor[2]] });
      } else if (fn === OPS.restore) {
        const prev = stateStack.pop();
        if (prev) {
          ctm = prev.ctm;
          fillColor = prev.fillColor;
        }
      } else if (fn === OPS.transform && args) {
        ctm = multiplyMatrix(ctm, args);
      } else if (fn === OPS.setFillRGBColor || fn === OPS.setFillGray || fn === OPS.setFillCMYKColor) {
        const parsed = normalizePdfFillColor(fn, args, OPS);
        if (parsed) fillColor = parsed;
      } else if (fn === OPS.rectangle && args) {
        pushPendingRect(args[0], args[1], args[2], args[3]);
      } else if (fn === OPS.constructPath && args) {
        const subOps = args[0] || [];
        const coords = args[1] || [];
        let cIdx = 0;
        for (const subOp of subOps) {
          if (subOp === OPS.moveTo || subOp === OPS.lineTo) {
            cIdx += 2;
          } else if (subOp === OPS.curveTo) {
            cIdx += 6;
          } else if (subOp === OPS.curveTo2 || subOp === OPS.curveTo3) {
            cIdx += 4;
          } else if (subOp === OPS.rectangle) {
            pushPendingRect(coords[cIdx], coords[cIdx + 1], coords[cIdx + 2], coords[cIdx + 3]);
            cIdx += 4;
          }
        }
      } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke || fn === OPS.eoFillStroke) {
        flushFilledRects();
      } else if (fn === OPS.stroke || fn === OPS.closeStroke || fn === OPS.endPath || fn === OPS.clip || fn === OPS.eoClip) {
        pendingRects = [];
      } else if (fn === OPS.paintFormXObject && pageObjs && args && args[0]) {
        try {
          const xobj = pageObjs.get(args[0]);
          if (xobj && xobj.opList) {
            parseOps(xobj.opList.fnArray, xobj.opList.argsArray);
          }
        } catch {
          // Ignore unavailable XObjects
        }
      }
    }
  }

  if (opList && opList.fnArray && opList.argsArray) {
    parseOps(opList.fnArray, opList.argsArray);
  }
  return filledRects;
}

/**
 * Detect alternating row background bands from filled PDF rectangles.
 * Merges per-cell background rectangles into full-row bands and infers
 * unshaded alternate row bands in the gaps between shaded bands.
 *
 * @param {FilledRect[]} filledRects
 * @param {PdfArea | null} [area=null]
 * @param {{ minRowHeight?: number, minBandWidth?: number }} [options={}]
 * @returns {RowBand[]}
 */
export function detectRowBackgroundBands(filledRects, area = null, options = {}) {
  if (!filledRects || filledRects.length === 0) return [];

  const minRowHeight = options.minRowHeight ?? 8;
  const minBandWidth = options.minBandWidth ?? 40;

  // 1. Filter to non-white rects overlapping the crop area (if any)
  let candidates = filledRects.filter((r) => !isNearWhite(r.color));
  if (area) {
    candidates = candidates.filter((r) => {
      const overlapX = Math.min(r.x2, area.x2) - Math.max(r.x1, area.x1);
      const overlapY = Math.min(r.y2, area.y2) - Math.max(r.y1, area.y1);
      return overlapX > 4 && overlapY > 2;
    });
  }

  if (candidates.length < 2) return [];

  // 2. Merge per-cell rectangles on the same horizontal row with matching fill color
  candidates.sort((a, b) => b.y2 - a.y2 || a.x1 - b.x1);

  /** @type {{ x1: number, y1: number, x2: number, y2: number, color: [number, number, number], colorKey: string, count: number }[]} */
  const merged = [];
  for (const r of candidates) {
    const existing = merged.find(
      (b) =>
        Math.abs(b.y1 - r.y1) <= 2.5 &&
        Math.abs(b.y2 - r.y2) <= 2.5 &&
        colorsMatch(b.color, r.color)
    );
    if (existing) {
      existing.x1 = Math.min(existing.x1, r.x1);
      existing.x2 = Math.max(existing.x2, r.x2);
      existing.y1 = (existing.y1 * existing.count + r.y1) / (existing.count + 1);
      existing.y2 = (existing.y2 * existing.count + r.y2) / (existing.count + 1);
      existing.count += 1;
    } else {
      merged.push({
        x1: r.x1,
        y1: r.y1,
        x2: r.x2,
        y2: r.y2,
        color: r.color,
        colorKey: r.colorKey,
        count: 1,
      });
    }
  }

  // 3. Keep bands that span a meaningful fraction of the table width
  const refWidth = area
    ? area.x2 - area.x1
    : Math.max(...merged.map((b) => b.x2 - b.x1), 0);
  const widthThreshold = Math.max(minBandWidth, refWidth * 0.35);

  const shadedBands = merged
    .filter((b) => b.x2 - b.x1 >= widthThreshold)
    .sort((a, b) => b.y2 - a.y2);

  if (shadedBands.length < 2) return [];

  // 4. Deduplicate vertically overlapping bands (keep wider band)
  /** @type {typeof shadedBands} */
  const cleanShaded = [];
  for (const band of shadedBands) {
    if (cleanShaded.length === 0) {
      cleanShaded.push(band);
      continue;
    }
    const prev = cleanShaded[cleanShaded.length - 1];
    const overlapY = Math.min(prev.y2, band.y2) - Math.max(prev.y1, band.y1);
    const minH = Math.min(prev.y2 - prev.y1, band.y2 - band.y1);
    if (overlapY > minH * 0.5) {
      if (band.x2 - band.x1 > prev.x2 - prev.x1) {
        cleanShaded[cleanShaded.length - 1] = band;
      }
    } else {
      cleanShaded.push(band);
    }
  }

  if (cleanShaded.length < 2) return [];

  // Compute median shaded band height to bound inferred alternate-row gaps
  const sortedHeights = cleanShaded.map((b) => b.y2 - b.y1).sort((a, b) => a - b);
  const medianHeight = sortedHeights[Math.floor(sortedHeights.length / 2)];
  const minGapH = minRowHeight * 0.6;
  const maxGapH = Math.max(medianHeight * 2.5, 50);

  // 5. Build full alternating band list (shaded bands + inferred unshaded gaps)
  /** @type {RowBand[]} */
  const allBands = [];
  for (let i = 0; i < cleanShaded.length; i++) {
    const cur = cleanShaded[i];
    allBands.push({
      x1: cur.x1,
      y1: cur.y1,
      x2: cur.x2,
      y2: cur.y2,
      color: cur.color,
      colorKey: cur.colorKey,
      isInferred: false,
    });

    if (i < cleanShaded.length - 1) {
      const next = cleanShaded[i + 1];
      const gapTop = cur.y1;
      const gapBottom = next.y2;
      const gapH = gapTop - gapBottom;
      if (gapH >= minGapH && gapH <= maxGapH) {
        allBands.push({
          x1: Math.min(cur.x1, next.x1),
          y1: gapBottom,
          x2: Math.max(cur.x2, next.x2),
          y2: gapTop,
          color: null,
          colorKey: "unshaded",
          isInferred: true,
        });
      }
    }
  }

  return allBands;
}

/**
 * Cluster sorted text nodes into rows using standard yTolerance.
 * @param {TextNode[]} nodes
 * @param {number} yTolerance
 * @returns {TextNode[][]}
 */
export function clusterRowsByYTolerance(nodes, yTolerance = 6) {
  /** @type {TextNode[][]} */
  const rows = [];
  /** @type {TextNode[]} */
  let currentRow = [];
  /** @type {number | null} */
  let currentY = null;

  for (const node of nodes) {
    if (currentY === null || Math.abs(currentY - node.y) <= yTolerance) {
      currentRow.push(node);
      currentY = node.y;
    } else {
      rows.push(currentRow);
      currentRow = [node];
      currentY = node.y;
    }
  }
  if (currentRow.length) rows.push(currentRow);
  return rows;
}

/**
 * Group sorted text nodes into table rows using detected alternating row bands
 * when available, falling back to yTolerance clustering for nodes outside bands.
 *
 * @param {TextNode[]} textNodes - Already sorted top-to-bottom, left-to-right
 * @param {RowBand[] | null | undefined} rowBands
 * @param {number} [yTolerance=6]
 * @returns {TextNode[][]}
 */
export function groupTextNodesWithRowBands(textNodes, rowBands, yTolerance = 6) {
  if (!rowBands || rowBands.length === 0) {
    return clusterRowsByYTolerance(textNodes, yTolerance);
  }

  /** @type {TextNode[][]} */
  const bandBuckets = rowBands.map(() => []);
  /** @type {TextNode[]} */
  const unbandedNodes = [];

  for (const node of textNodes) {
    const midY = node.y + (node.height || 10) / 2;
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < rowBands.length; i++) {
      const band = rowBands[i];
      if (midY >= band.y1 - 1.5 && midY <= band.y2 + 1.5) {
        const center = (band.y1 + band.y2) / 2;
        const dist = Math.abs(midY - center);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
    }

    if (bestIdx !== -1) {
      bandBuckets[bestIdx].push(node);
    } else {
      unbandedNodes.push(node);
    }
  }

  /** @type {{ sortY: number, nodes: TextNode[] }[]} */
  const combined = [];

  for (let i = 0; i < rowBands.length; i++) {
    if (bandBuckets[i].length > 0) {
      // Preserve top-to-bottom line order, and left-to-right within each visual line
      bandBuckets[i].sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x));
      combined.push({
        sortY: (rowBands[i].y1 + rowBands[i].y2) / 2,
        nodes: bandBuckets[i],
      });
    }
  }

  const unbandedRows = clusterRowsByYTolerance(unbandedNodes, yTolerance);
  for (const row of unbandedRows) {
    if (row.length > 0) {
      combined.push({
        sortY: row[0].y,
        nodes: row,
      });
    }
  }

  combined.sort((a, b) => b.sortY - a.sortY);
  return combined.map((entry) => entry.nodes);
}

// ---------------------------------------------------------------------------
// Viewport crop/cut interaction controller
// ---------------------------------------------------------------------------

const boundElements = new WeakSet();

// Modifier key state (tracked globally so cut shortcuts work without entering cuts mode)
let modifierKeys = { alt: false, shift: false, ctrl: false };

// Touch long-press timers
let touchLongPressTimer = null;
let touchStartCoords = { x: 0, y: 0 };
const TOUCH_LONG_PRESS_MS = 600;
const TOUCH_MOVE_THRESHOLD = 15;

// Track modifier keys globally (browser only; keeps this module Node-safe for tests).
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Alt') modifierKeys.alt = true;
    if (e.key === 'Shift') modifierKeys.shift = true;
    if (e.key === 'Control') modifierKeys.ctrl = true;
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'Alt') modifierKeys.alt = false;
    if (e.key === 'Shift') modifierKeys.shift = false;
    if (e.key === 'Control') modifierKeys.ctrl = false;
  });
}

/**
 * Create a standalone viewport interaction controller
 *
 * @param {object} callbacks
 * @param {() => any} callbacks.getViewport
 * @param {() => { pageNum: number, mode: string, isEditCutsMode: boolean }} callbacks.getModeState
 * @param {(pageNum: number) => ({ x1: number, x2: number, y1: number, y2: number } | null)} callbacks.getCrop
 * @param {(pageNum: number) => number[]} callbacks.getCuts
 * @param {(draftCrop: { x1: number, x2: number, y1: number, y2: number } | null, draftCuts: number[] | null, hoveredIdx: number) => void} callbacks.onPreview
 * @param {(pageNum: number, crop: { x1: number, x2: number, y1: number, y2: number }) => void} callbacks.onCommitCrop
 * @param {(pageNum: number, cuts: number[], action: 'add' | 'move' | 'remove') => void} callbacks.onCommitCuts
 */
export function createViewportController(callbacks) {
  let dragAction = 'none'; // 'none' | 'createCrop' | 'resizeCrop' | 'moveCut'
  let activeHandle = null;
  let dragCutIdx = -1;
  let hoveredCutIdx = -1;
  let dragStartX = 0;
  let dragStartY = 0;
  let initialCropState = null;
  let draftCrop = null;
  let draftCuts = null;
  let rafId = null;

  let currentWrapper = null;
  let currentCropBox = null;
  let currentCleanups = [];
  let lastTapTime = 0;
  let lastTapCutIdx = -1;
  let didJustAddOrMoveCut = false;
  const DOUBLE_TAP_MS = 320;

  function getEventCoords(e, wrapper) {
    const rect = wrapper.getBoundingClientRect();
    const touch = (e.touches && e.touches.length > 0)
      ? e.touches[0]
      : (e.changedTouches && e.changedTouches.length > 0 ? e.changedTouches[0] : null);
    const clientX = touch ? touch.clientX : e.clientX;
    const clientY = touch ? touch.clientY : e.clientY;
    return {
      x: Math.max(0, Math.min(rect.width, clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, clientY - rect.top)),
      isTouch: Boolean(touch),
    };
  }

  function findNearestCut(cuts, vp, cursorX, hitRadius) {
    let nearestIdx = -1;
    let minDist = hitRadius;
    for (let i = 0; i < cuts.length; i++) {
      const [px] = vp.convertToViewportPoint(cuts[i], 0);
      const dist = Math.abs(px - cursorX);
      if (dist < minDist) {
        minDist = dist;
        nearestIdx = i;
      }
    }
    return nearestIdx;
  }

  function schedulePreview(nextCrop, nextCuts, nextHover) {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      callbacks.onPreview(nextCrop, nextCuts, nextHover);
    });
  }

  function cancelPendingPreview() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function resetGesture() {
    dragAction = 'none';
    activeHandle = null;
    dragCutIdx = -1;
    initialCropState = null;
    draftCrop = null;
    draftCuts = null;
    cancelPendingPreview();
  }

  function handleDragStart(e, wrapper, cropBox) {
    const vp = callbacks.getViewport();
    if (!vp) return;

    const coords = getEventCoords(e, wrapper);
    const { pageNum, mode, isEditCutsMode } = callbacks.getModeState();
    const existingCrop = callbacks.getCrop(pageNum);
    const cuts = callbacks.getCuts(pageNum) || [];

    // 1. Resize existing crop box handle
    const handleTarget = e.target && e.target.closest ? e.target.closest('.crop-handle') : null;
    if (handleTarget && existingCrop) {
      dragAction = 'resizeCrop';
      activeHandle = handleTarget.dataset.handle;
      initialCropState = { ...existingCrop };
      draftCrop = { ...existingCrop };
      dragStartX = coords.x;
      dragStartY = coords.y;
      if (e.stopPropagation) e.stopPropagation();
      return;
    }

    // Modifier key check: Alt enables cut operations without entering cuts mode
    const modifierCut = modifierKeys.alt || modifierKeys.shift || modifierKeys.ctrl;

    // 2. Hit-test existing vertical cut divider (wider radius for touch)
    const hitRadius = coords.isTouch ? 18 : 8;
    const hitIdx = (mode === 'stream' || cuts.length > 0)
      ? findNearestCut(cuts, vp, coords.x, hitRadius)
      : -1;

    const canEditCuts = isEditCutsMode || modifierCut;

    if (hitIdx !== -1 && (canEditCuts || hoveredCutIdx !== -1)) {
      hoveredCutIdx = hitIdx;
      dragAction = 'moveCut';
      dragCutIdx = hitIdx;
      draftCuts = [...cuts];
      dragStartX = coords.x;
      dragStartY = coords.y;
      if (e.stopPropagation) e.stopPropagation();
      callbacks.onPreview(null, draftCuts, hoveredCutIdx);
      return;
    }

    // 3. Optimistic cut addition (Alt+click to add without entering cuts mode)
    if (canEditCuts) {
      const [pdfX] = vp.convertToPdfPoint(coords.x, coords.y);
      const nextCuts = [...cuts, pdfX];
      hoveredCutIdx = nextCuts.length - 1;
      callbacks.onPreview(null, nextCuts, hoveredCutIdx);
      callbacks.onCommitCuts(pageNum, nextCuts, 'add');
      return;
    }

    // 4. Create new crop box (DOM-only preview until drag end)
    dragAction = 'createCrop';
    dragStartX = coords.x;
    dragStartY = coords.y;
    cropBox.style.left = `${dragStartX}px`;
    cropBox.style.top = `${dragStartY}px`;
    cropBox.style.width = '0px';
    cropBox.style.height = '0px';
    cropBox.style.display = 'block';
  }

  function handleDragMove(e, wrapper, cropBox) {
    const vp = callbacks.getViewport();
    if (!vp) return;

    const coords = getEventCoords(e, wrapper);
    const { pageNum, mode, isEditCutsMode } = callbacks.getModeState();

    if (dragAction === 'none') {
      // Hover detection is mouse-only (touch already hit-tests in dragStart)
      if (!coords.isTouch) {
        const cuts = callbacks.getCuts(pageNum) || [];
        const nearestIdx = (mode === 'stream' || cuts.length > 0) && cuts.length > 0
          ? findNearestCut(cuts, vp, coords.x, 8)
          : -1;
        if (nearestIdx !== hoveredCutIdx) {
          hoveredCutIdx = nearestIdx;
          wrapper.style.cursor = hoveredCutIdx !== -1
            ? 'col-resize'
            : (isEditCutsMode ? 'crosshair' : 'default');
          schedulePreview(null, null, hoveredCutIdx);
        }
      }
      return;
    }

    if (e.preventDefault) e.preventDefault();

    if (dragAction === 'resizeCrop' && initialCropState && activeHandle) {
      const [pdfX1, pdfY1] = vp.convertToPdfPoint(dragStartX, dragStartY);
      const [pdfX2, pdfY2] = vp.convertToPdfPoint(coords.x, coords.y);
      const dx = pdfX2 - pdfX1;
      const dy = pdfY2 - pdfY1;

      let { x1, y1, x2, y2 } = initialCropState;
      if (activeHandle.includes('w')) x1 += dx;
      if (activeHandle.includes('e')) x2 += dx;
      if (activeHandle.includes('s')) y1 += dy;
      if (activeHandle.includes('n')) y2 += dy;

      draftCrop = {
        x1: Math.min(x1, x2 - 10),
        x2: Math.max(x2, x1 + 10),
        y1: Math.min(y1, y2 - 10),
        y2: Math.max(y2, y1 + 10),
      };
      schedulePreview(draftCrop, null, hoveredCutIdx);
    } else if (dragAction === 'moveCut' && dragCutIdx !== -1 && draftCuts) {
      const [pdfX] = vp.convertToPdfPoint(coords.x, coords.y);
      draftCuts[dragCutIdx] = pdfX;
      schedulePreview(null, draftCuts, hoveredCutIdx);
    } else if (dragAction === 'createCrop' && cropBox) {
      const left = Math.min(dragStartX, coords.x);
      const top = Math.min(dragStartY, coords.y);
      const width = Math.abs(coords.x - dragStartX);
      const height = Math.abs(coords.y - dragStartY);
      cropBox.style.left = `${left}px`;
      cropBox.style.top = `${top}px`;
      cropBox.style.width = `${width}px`;
      cropBox.style.height = `${height}px`;
    }
  }

  function handleDragEnd(e, wrapper) {
    if (dragAction === 'none') return;
    const vp = callbacks.getViewport();
    if (!vp) {
      resetGesture();
      return;
    }

    const coords = getEventCoords(e, wrapper);
    const { pageNum } = callbacks.getModeState();
    const action = dragAction;
    const committedCrop = draftCrop ? { ...draftCrop } : null;
    const committedCuts = draftCuts ? [...draftCuts] : null;
    const movedDistance = Math.hypot(coords.x - dragStartX, coords.y - dragStartY);

    resetGesture();

    if (action === 'createCrop' && Math.abs(coords.x - dragStartX) > 20 && Math.abs(coords.y - dragStartY) > 20) {
      const [pdfX1, pdfY1] = vp.convertToPdfPoint(Math.min(dragStartX, coords.x), Math.max(dragStartY, coords.y));
      const [pdfX2, pdfY2] = vp.convertToPdfPoint(Math.max(dragStartX, coords.x), Math.min(dragStartY, coords.y));
      callbacks.onCommitCrop(pageNum, {
        x1: Math.min(pdfX1, pdfX2),
        x2: Math.max(pdfX1, pdfX2),
        y1: Math.min(pdfY1, pdfY2),
        y2: Math.max(pdfY1, pdfY2),
      });
    } else if (action === 'resizeCrop' && committedCrop) {
      callbacks.onCommitCrop(pageNum, committedCrop);
    } else if (action === 'moveCut' && committedCuts) {
      // Only re-extract if the user actually moved the divider
      if (movedDistance >= 1) {
        callbacks.onCommitCuts(pageNum, committedCuts, 'move');
      }
    }
  }

  function removeHoveredCut(e) {
    if (hoveredCutIdx === -1) return false;
    if (e && e.preventDefault) e.preventDefault();
    const { pageNum } = callbacks.getModeState();
    const cuts = [...(callbacks.getCuts(pageNum) || [])];
    if (hoveredCutIdx < 0 || hoveredCutIdx >= cuts.length) return false;
    cuts.splice(hoveredCutIdx, 1);
    hoveredCutIdx = -1;
    callbacks.onPreview(null, cuts, hoveredCutIdx);
    callbacks.onCommitCuts(pageNum, cuts, 'remove');
    return true;
  }

  function bind(wrapper, cropBox) {
    if (!wrapper || !cropBox) return;
    if (currentWrapper === wrapper && boundElements.has(wrapper)) {
      currentCropBox = cropBox;
      return;
    }

    destroy();
    if (boundElements.has(wrapper)) return;

    currentWrapper = wrapper;
    currentCropBox = cropBox;
    boundElements.add(wrapper);

    const onMouseDown = (e) => handleDragStart(e, wrapper, currentCropBox);
    const onMouseMove = (e) => handleDragMove(e, wrapper, currentCropBox);
    const onMouseUp = (e) => handleDragEnd(e, wrapper);

    const onContextMenu = (e) => {
      if (modifierKeys.alt) {
        e.preventDefault();
        removeHoveredCut(e);
      }
    };
    const onDblClick = (e) => {
      if (modifierKeys.alt) {
        e.preventDefault();
        removeHoveredCut(e);
      }
    };

    // Touch long-press for adding cuts (touchscreen alternative to Alt+click)
    const onTouchStart = (e) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      touchStartCoords = { x: touch.clientX, y: touch.clientY };
      didJustAddOrMoveCut = false;
      const { isEditCutsMode } = callbacks.getModeState();
      const prevHovered = hoveredCutIdx;
      handleDragStart(e, wrapper, currentCropBox);
      if (dragAction !== 'none' || hoveredCutIdx !== prevHovered) {
        didJustAddOrMoveCut = true;
      }

      // Only start long-press timer when NOT already in Cuts mode and NOT dragging a handle/cut
      if (!isEditCutsMode && dragAction === 'createCrop') {
        touchLongPressTimer = setTimeout(() => {
          touchLongPressTimer = null;
          const rect = wrapper.getBoundingClientRect();
          const cx = touch.clientX - rect.left;
          const cy = touch.clientY - rect.top;
          const vp = callbacks.getViewport();
          if (!vp) return;
          const { pageNum, mode } = callbacks.getModeState();
          const cuts = callbacks.getCuts(pageNum) || [];
          if (mode !== 'stream' && cuts.length === 0) return;
          const [pdfX] = vp.convertToPdfPoint(cx, cy);
          const nextCuts = [...cuts, pdfX];
          hoveredCutIdx = nextCuts.length - 1;
          didJustAddOrMoveCut = true;
          callbacks.onPreview(null, nextCuts, hoveredCutIdx);
          callbacks.onCommitCuts(pageNum, nextCuts, 'add');
        }, TOUCH_LONG_PRESS_MS);
      }
    };
    const onTouchMove = (e) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = Math.abs(touch.clientX - touchStartCoords.x);
      const dy = Math.abs(touch.clientY - touchStartCoords.y);
      // Cancel long-press if finger moves too much
      if (dx > TOUCH_MOVE_THRESHOLD || dy > TOUCH_MOVE_THRESHOLD) {
        clearTimeout(touchLongPressTimer);
        touchLongPressTimer = null;
      }
      e.preventDefault();
      handleDragMove(e, wrapper, currentCropBox);
    };
    const onTouchEnd = (e) => {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
      // Double-tap on an existing cut to remove it (never remove on the same tap that added/moved it)
      if (!didJustAddOrMoveCut && e.changedTouches && e.changedTouches.length > 0) {
        const touch = e.changedTouches[0];
        const rect = wrapper.getBoundingClientRect();
        const cx = touch.clientX - rect.left;
        const vp = callbacks.getViewport();
        if (vp && hoveredCutIdx !== -1) {
          const { pageNum: tpPageNum } = callbacks.getModeState();
          const cuts = callbacks.getCuts(tpPageNum) || [];
          const cutVal = cuts[hoveredCutIdx];
          if (cutVal !== undefined) {
            const [px] = vp.convertToViewportPoint(cutVal, 0);
            if (Math.abs(px - cx) < 20) {
              const now = Date.now();
              if (lastTapCutIdx === hoveredCutIdx && now - lastTapTime <= DOUBLE_TAP_MS) {
                lastTapTime = 0;
                lastTapCutIdx = -1;
                removeHoveredCut(e);
                return;
              }
              lastTapTime = now;
              lastTapCutIdx = hoveredCutIdx;
            }
          }
        }
      }
      didJustAddOrMoveCut = false;
      handleDragEnd(e, wrapper);
    };
    const onTouchCancel = () => {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
      resetGesture();
    };

    let pageNumForTouch = 0;

    wrapper.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    wrapper.addEventListener('touchstart', onTouchStart, { passive: false });
    wrapper.addEventListener('touchmove', onTouchMove, { passive: false });
    wrapper.addEventListener('touchend', onTouchEnd, { passive: true });
    wrapper.addEventListener('touchcancel', onTouchCancel, { passive: true });

    wrapper.addEventListener('contextmenu', onContextMenu);
    wrapper.addEventListener('dblclick', onDblClick);

    currentCleanups = [
      () => wrapper.removeEventListener('mousedown', onMouseDown),
      () => window.removeEventListener('mousemove', onMouseMove),
      () => window.removeEventListener('mouseup', onMouseUp),
      () => wrapper.removeEventListener('touchstart', onTouchStart),
      () => wrapper.removeEventListener('touchmove', onTouchMove),
      () => wrapper.removeEventListener('touchend', onTouchEnd),
      () => wrapper.removeEventListener('touchcancel', onTouchCancel),
      () => wrapper.removeEventListener('contextmenu', onContextMenu),
      () => wrapper.removeEventListener('dblclick', onDblClick),
    ];
  }

  function destroy() {
    resetGesture();
    for (const cleanup of currentCleanups) cleanup();
    currentCleanups = [];
    if (currentWrapper) {
      boundElements.delete(currentWrapper);
      currentWrapper = null;
    }
    currentCropBox = null;
  }

  return {
    bind,
    destroy,
    getHoveredCutIdx: () => hoveredCutIdx,
    clearHover: () => { hoveredCutIdx = -1; },
  };
}
