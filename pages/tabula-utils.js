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

/**
 * Sanitize a filename or label into a valid, unique Excel worksheet name
 * (<= 31 chars, no \ / ? * [ ] : characters, no leading/trailing apostrophes).
 * Mutates `usedNames` by adding the returned name.
 *
 * @param {string} rawName
 * @param {Set<string>} [usedNames]
 * @returns {string}
 */
export function sanitizeSheetName(rawName, usedNames = new Set()) {
  const withoutExt = String(rawName || "")
    .replace(/\.(pdf|png|jpe?g|webp|xlsx?|csv)$/i, "")
    .trim();

  let base = withoutExt
    .replace(/[\\/?*[\]:]/g, "_")
    .replace(/^'+|'+$/g, "")
    .trim();

  if (!base) base = "Sheet";

  let candidate = base.slice(0, 31).replace(/^'+|'+$/g, "") || "Sheet";
  if (!usedNames.has(candidate)) {
    usedNames.add(candidate);
    return candidate;
  }

  let counter = 2;
  while (counter < 10000) {
    const suffix = `_${counter}`;
    const maxBaseLen = Math.max(1, 31 - suffix.length);
    const trimmed = base.slice(0, maxBaseLen).replace(/^'+|'+$/g, "") || "Sheet";
    candidate = `${trimmed}${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
    counter++;
  }

  const fallback = `Sheet_${Date.now()}`.slice(0, 31);
  usedNames.add(fallback);
  return fallback;
}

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
