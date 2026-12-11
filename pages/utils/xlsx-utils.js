/**
 * Shared SheetJS (.xlsx) workbook helpers.
 * Expects global `XLSX` loaded from CDN.
 */
import { sanitizeSheetName } from "/utils/table-utils.js";

/**
 * Serialize a SheetJS workbook into an object URL for download links.
 * @param {any} wb
 * @returns {string}
 */
export function workbookToBlobUrl(wb) {
  // @ts-ignore: XLSX is loaded globally via CDN script
  const wbout = XLSX.write(wb, {
    bookType: "xlsx",
    type: "array",
    compression: true,
    bookSST: true,
  });
  return URL.createObjectURL(new Blob([wbout], { type: "application/octet-stream" }));
}

/**
 * Coerce a cell value: if it's a string that looks like a plain number,
 * return a real JavaScript number so Excel treats it as numeric.
 * Otherwise return the value unchanged.
 *
 * Leading zeros ("0123"), scientific notation ("1e3"), and non-numeric
 * strings are preserved as-is to avoid silent data corruption.
 *
 * @param {any} val
 * @returns {any}
 */
export function coerceCellValue(val) {
  if (typeof val !== "string" || val.trim() === "") return val;
  const trimmed = val.trim();
  // Reject scientific notation
  if (/[eE]/.test(trimmed)) return val;
  // Try to parse as a number
  const num = Number(trimmed);
  if (Number.isNaN(num)) return val;
  // Reject leading zeros (e.g. "0123", "007") but allow "0" and "0.5"
  if (/^0\d/.test(trimmed)) return val;
  return num;
}

/**
 * Coerce every cell in a matrix so numeric strings become real numbers.
 * This ensures Excel recognizes them as numeric cells instead of text.
 *
 * @param {any[][]} rows
 * @returns {any[][]}
 */
export function coerceMatrix(rows) {
  return rows.map((row) => row.map((cell) => coerceCellValue(cell)));
}

/**
 * Export one or more tables (`{ name, rows }[]` or a single `any[][]` matrix) as an `.xlsx` download.
 * Automatically sanitizes and deduplicates worksheet names (<= 31 chars).
 * Numeric strings are coerced to real numbers so Excel treats them as numeric cells.
 *
 * @param {Array<{ name: string, rows: any[][] }> | any[][]} sheetsOrMatrix
 * @param {string} [filename='export.xlsx']
 * @param {Object} [options]
 * @param {string} [options.defaultSheetName='Sheet1']
 * @returns {boolean}
 */
export function exportSheetsToXlsx(sheetsOrMatrix, filename = "export.xlsx", options = {}) {
  // @ts-ignore: XLSX is loaded globally via CDN script
  if (typeof XLSX === "undefined") return false;

  const { defaultSheetName = "Sheet1" } = options;
  const isSingleMatrix =
    Array.isArray(sheetsOrMatrix) &&
    (sheetsOrMatrix.length === 0 || Array.isArray(sheetsOrMatrix[0]));

  const sheetEntries = isSingleMatrix
    ? [{ name: defaultSheetName, rows: coerceMatrix(/** @type {any[][]} */ (sheetsOrMatrix)) }]
    : /** @type {Array<{ name: string, rows: any[][] }>} */ (sheetsOrMatrix).map((entry) => ({
      name: entry.name,
      rows: coerceMatrix(entry.rows || []),
    }));

  if (sheetEntries.length === 0) return false;

  // @ts-ignore
  const wb = XLSX.utils.book_new();
  const usedNames = new Set();

  for (const entry of sheetEntries) {
    const safeName = sanitizeSheetName(entry.name || defaultSheetName, usedNames);
    // @ts-ignore
    const ws = XLSX.utils.aoa_to_sheet(entry.rows || []);
    // @ts-ignore
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  }

  // @ts-ignore
  XLSX.writeFile(wb, filename);
  return true;
}
