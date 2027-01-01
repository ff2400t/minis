/**
 * Shared spreadsheet import helpers for tools that consume Excel / CSV / TSV
 * files. Designed to work cleanly with Tabula PDF-table exports (.xlsx/.csv),
 * Tally/SAP Excel exports, and generic delimited text.
 *
 * The pure matrix/delimited helpers have no DOM dependency; the file readers
 * are browser-only and use the global SheetJS `XLSX` loaded via CDN.
 */

/** File input `accept` value covering Excel and delimited-text uploads. */
export const SPREADSHEET_ACCEPT =
  ".xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.oasis.opendocument.spreadsheet,text/csv,text/tab-separated-values,text/plain";

/**
 * Normalize a single cell value: trim whitespace, convert non-breaking spaces
 * and collapse line breaks / repeated whitespace from PDF table extraction.
 * Numbers, booleans, null and undefined are returned unchanged.
 * @param {any} cell
 * @returns {any}
 */
export function normalizeSheetCell(cell) {
  if (typeof cell !== "string") return cell;
  return cell.replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Normalize every cell in a raw 2D sheet matrix without changing row count.
 * @param {any[][]} rows
 * @returns {any[][]}
 */
export function normalizeSheetRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) =>
    (Array.isArray(row) ? row : []).map((cell) => normalizeSheetCell(cell)),
  );
}

/**
 * Parse CSV / TSV / tab-delimited text into a normalized 2D matrix.
 * Handles RFC-4180 quotes, escaped quotes ("") and cells spanning newlines.
 * When delimiter is omitted, auto-detects tab vs comma from the first non-empty line.
 * @param {string} text
 * @param {string | null} [delimiter=null]
 * @returns {string[][]}
 */
export function parseDelimitedText(text, delimiter = null) {
  const clean = String(text ?? "").replace(/^\uFEFF/, "");
  let delim = delimiter;
  if (!delim) {
    const firstLine = clean.split(/\r?\n/).find((l) => l.trim() !== "") || "";
    delim = firstLine.includes("\t") ? "\t" : ",";
  }

  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return normalizeSheetRows(rows.map((r) => r.map((cell) => cell.trim())));
}

/**
 * Read an ArrayBuffer Excel workbook using SheetJS and return every sheet as a
 * normalized matrix. Works for .xlsx/.xls/.xlsm/.xlsb/.ods files including
 * Tabula exports (date cells remain Excel serial numbers, parsed later).
 * @param {ArrayBuffer} buffer
 * @param {any} [xlsxLib] - Optional XLSX library override (defaults to global XLSX)
 * @returns {{ sheetNames: string[], rawSheets: Record<string, any[][]> }}
 */
export function readWorkbookFromBuffer(buffer, xlsxLib = undefined) {
  const lib = xlsxLib || /** @type {any} */ (globalThis).XLSX;
  if (!lib) {
    throw new Error("Excel library not loaded yet. Please retry.");
  }
  const wb = lib.read(buffer, { type: "array", cellDates: false });
  const sheetNames = /** @type {string[]} */ (wb.SheetNames || []);
  /** @type {Record<string, any[][]>} */
  const rawSheets = {};
  for (const name of sheetNames) {
    const ws = wb.Sheets[name];
    const rows = lib.utils.sheet_to_json(ws, {
      header: 1,
      defval: "",
      raw: true,
      blankrows: true,
    });
    rawSheets[name] = normalizeSheetRows(/** @type {any[][]} */ (rows));
  }
  return { sheetNames, rawSheets };
}

/**
 * Pick the first sheet that has actual content (Tabula batch workbooks can
 * contain empty placeholder sheets). Falls back to the first sheet name.
 * @param {Record<string, any[][]>} rawSheets
 * @param {string[]} sheetNames
 * @returns {string}
 */
export function pickInitialSheet(rawSheets, sheetNames) {
  for (const name of sheetNames) {
    const rows = rawSheets[name] || [];
    if (
      rows.some((row) =>
        Array.isArray(row) &&
        row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== ""),
      )
    ) {
      return name;
    }
  }
  return sheetNames[0] || "";
}

/**
 * @param {File} file
 * @returns {Promise<ArrayBuffer>}
 */
function readArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(/** @type {ArrayBuffer} */ (e.target?.result));
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Read an uploaded spreadsheet into normalized sheets.
 * - .xlsx/.xls/.xlsm/.xlsb/.ods -> SheetJS workbook (multiple sheets supported)
 * - .csv/.tsv/.txt -> robust delimited-text parser
 * @param {File} file
 * @returns {Promise<{ sheetNames: string[], rawSheets: Record<string, any[][]> }>}
 */
export async function readSpreadsheetFile(file) {
  const lower = String(file.name || "").toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt")) {
    const text = await file.text();
    const delimiter = lower.endsWith(".csv") ? "," : lower.endsWith(".tsv") ? "\t" : null;
    const rows = parseDelimitedText(text, delimiter);
    return { sheetNames: ["Sheet1"], rawSheets: { Sheet1: rows } };
  }
  const buf = await readArrayBuffer(file);
  return readWorkbookFromBuffer(buf);
}
