/**
 * Pure, DOM-free table, sheet-naming, CSV/TSV formatting, and sequential queue utilities.
 * Safe to import in both browser ES modules and Node.js unit tests.
 */

/**
 * Strip the final file extension from a filename.
 * @param {string} filename
 * @returns {string}
 */
export function stripExtension(filename) {
  return String(filename || "").replace(/\.[^/.]+$/, "");
}

/**
 * Sanitize a raw name into a valid, unique Excel worksheet name
 * (<= 31 chars, no \ / ? * [ ] : characters, no leading/trailing apostrophes).
 * Mutates `usedNames` by adding the returned name.
 *
 * @param {string} rawName
 * @param {Set<string>} [usedNames]
 * @param {Object} [options]
 * @param {boolean} [options.stripExt=true] - Strip known document/table file extensions
 * @param {string} [options.prefix] - Optional prefix to try first on collision before numeric suffixing
 * @param {string} [options.fallback='Sheet'] - Fallback name when sanitized base is empty
 * @returns {string}
 */
export function sanitizeSheetName(rawName, usedNames = new Set(), options = {}) {
  const { stripExt = true, prefix = "", fallback = "Sheet" } = options;

  let working = String(rawName || "").trim();
  if (stripExt) {
    working = working.replace(/\.(pdf|png|jpe?g|webp|xlsx?|csv)$/i, "").trim();
  }

  let base = working
    .replace(/[\\/?*[\]:]/g, "_")
    .replace(/^'+|'+$/g, "")
    .trim();

  if (!base) base = fallback;

  let candidate = base.slice(0, 31).replace(/^'+|'+$/g, "") || fallback;
  if (!usedNames.has(candidate)) {
    usedNames.add(candidate);
    return candidate;
  }

  if (prefix) {
    const cleanPrefix = String(prefix).replace(/[\\/?*[\]:']/g, "_").trim();
    if (cleanPrefix) {
      const prefixed = `${cleanPrefix}_${base}`.slice(0, 31).replace(/^'+|'+$/g, "") || fallback;
      if (!usedNames.has(prefixed)) {
        usedNames.add(prefixed);
        return prefixed;
      }
      base = prefixed;
    }
  }

  let counter = 2;
  while (counter < 10000) {
    const suffix = `_${counter}`;
    const maxBaseLen = Math.max(1, 31 - suffix.length);
    const trimmed = base.slice(0, maxBaseLen).replace(/^'+|'+$/g, "") || fallback;
    candidate = `${trimmed}${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
    counter++;
  }

  const emergency = `${fallback}_${Date.now()}`.slice(0, 31);
  usedNames.add(emergency);
  return emergency;
}

/**
 * Serialize a 2D array of cells into an RFC-4180 CSV string.
 * @param {any[][]} rows
 * @returns {string}
 */
export function matrixToCsv(rows) {
  if (!Array.isArray(rows)) return "";
  return rows
    .map((row) =>
      (Array.isArray(row) ? row : [])
        .map((cell) => {
          const str = cell == null ? "" : String(cell);
          return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
        })
        .join(","),
    )
    .join("\n");
}

/**
 * Serialize a 2D array of cells into a tab-separated (TSV) string for spreadsheet paste.
 * @param {any[][]} rows
 * @returns {string}
 */
export function matrixToTsv(rows) {
  if (!Array.isArray(rows)) return "";
  return rows
    .map((row) =>
      (Array.isArray(row) ? row : [])
        .map((cell) => (cell == null ? "" : String(cell)).replace(/[\t\r\n]+/g, " "))
        .join("\t"),
    )
    .join("\n");
}

/**
 * Process items sequentially (never unbounded Promise.all) with optional UI yields.
 *
 * @template T, R
 * @param {T[]} items
 * @param {(item: T, index: number, total: number) => Promise<R>} worker
 * @param {Object} [options]
 * @param {(index: number, total: number, item: T) => void} [options.onProgress]
 * @param {boolean} [options.yieldBetween=true] - Yield to macrotask queue between items
 * @returns {Promise<R[]>}
 */
export async function runSequential(items, worker, options = {}) {
  const { onProgress, yieldBetween = true } = options;
  const list = Array.isArray(items) ? items : [];
  /** @type {R[]} */
  const results = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (onProgress) onProgress(i, list.length, item);
    if (yieldBetween) {
      await new Promise((r) => setTimeout(r, 0));
    }
    results.push(await worker(item, i, list.length));
  }

  return results;
}
