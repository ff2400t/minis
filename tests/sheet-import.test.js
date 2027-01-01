import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSheetCell,
  normalizeSheetRows,
  parseDelimitedText,
  pickInitialSheet,
  readWorkbookFromBuffer,
} from "../pages/utils/sheet-import.js";

test("normalizeSheetCell cleans Tabula PDF-extraction whitespace", () => {
  assert.equal(normalizeSheetCell("  Purchase\u00A0from\nShree   Traders "), "Purchase from Shree Traders");
  assert.equal(normalizeSheetCell(1234.56), 1234.56);
  assert.equal(normalizeSheetCell(null), null);
});

test("normalizeSheetRows trims every cell without dropping rows", () => {
  const rows = normalizeSheetRows([
    [" Date ", "Particulars\n"],
    ["01/04/2025", "  Sale of goods "],
  ]);
  assert.deepEqual(rows, [
    ["Date", "Particulars"],
    ["01/04/2025", "Sale of goods"],
  ]);
});

test("parseDelimitedText parses quoted CSV including commas and newlines", () => {
  const rows = parseDelimitedText(
    'Date,Particulars,Debit,Credit\n01/04/2025,"Sale, domestic",,"1,25,000.00"\n02/04/2025,"Line one\nline two","500.00",\n',
    ",",
  );
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ["Date", "Particulars", "Debit", "Credit"]);
  assert.deepEqual(rows[1], ["01/04/2025", "Sale, domestic", "", "1,25,000.00"]);
  assert.deepEqual(rows[2], ["02/04/2025", "Line one line two", "500.00", ""]);
});

test("parseDelimitedText parses TSV and auto-detects delimiter", () => {
  const rows = parseDelimitedText('Date\tParticulars\tAmount\n01-04-2025\t"Sale, domestic"\t1,000.00\n');
  assert.deepEqual(rows, [
    ["Date", "Particulars", "Amount"],
    ["01-04-2025", "Sale, domestic", "1,000.00"],
  ]);
});

test("readWorkbookFromBuffer reads all sheets and normalizes cells", () => {
  /** @type {any[]} */
  const calls = [];
  const fakeLib = {
    read: () => ({
      SheetNames: ["Empty", "Statement"],
      Sheets: {
        Empty: { rows: [] },
        Statement: { rows: [[" Date ", "Particulars"], ["01/04/2025", "  Sale\tgoods "]] },
      },
    }),
    utils: {
      sheet_to_json: (ws, options) => {
        calls.push(options);
        return ws.rows;
      },
    },
  };
  const result = readWorkbookFromBuffer(new ArrayBuffer(0), fakeLib);
  assert.deepEqual(result.sheetNames, ["Empty", "Statement"]);
  assert.deepEqual(result.rawSheets.Statement, [
    ["Date", "Particulars"],
    ["01/04/2025", "Sale goods"],
  ]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].header, 1);
  assert.equal(calls[0].defval, "");
});

test("pickInitialSheet prefers the first sheet with content", () => {
  const rawSheets = {
    Empty: [[], ["", ""]],
    Tabula: [["Date", "Particulars"], ["01/04/2025", "Sale"]],
    Other: [["x"]],
  };
  assert.equal(pickInitialSheet(rawSheets, ["Empty", "Tabula", "Other"]), "Tabula");
  assert.equal(pickInitialSheet({ Empty: [[], []] }, ["Empty"]), "Empty");
});
