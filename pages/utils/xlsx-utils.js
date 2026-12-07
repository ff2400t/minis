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
 * Export one or more tables (`{ name, rows }[]` or a single `any[][]` matrix) as an `.xlsx` download.
 * Automatically sanitizes and deduplicates worksheet names (<= 31 chars).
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
    ? [{ name: defaultSheetName, rows: /** @type {any[][]} */ (sheetsOrMatrix) }]
    : /** @type {Array<{ name: string, rows: any[][] }>} */ (sheetsOrMatrix);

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
