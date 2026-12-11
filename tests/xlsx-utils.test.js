import test from "node:test";
import assert from "node:assert";

const { coerceCellValue, coerceMatrix, exportSheetsToXlsx } = await import(
  "../pages/utils/xlsx-utils.js"
);

// --- Mock global XLSX for exportSheetsToXlsx tests ---
const capturedSheets = [];

global.XLSX = {
  utils: {
    book_new: () => ({ sheets: [] }),
    book_append_sheet: () => {},
    aoa_to_sheet: (rows) => {
      capturedSheets.push(rows);
      return { rows };
    },
  },
  writeFile: () => {},
};

test.beforeEach(() => {
  capturedSheets.length = 0;
});

function lastSheetRows() {
  return capturedSheets[capturedSheets.length - 1] || [];
}

// --- Unit tests for coerceCellValue ---

test("coerceCellValue converts plain numeric strings to numbers", () => {
  assert.strictEqual(coerceCellValue("123.45"), 123.45);
  assert.strictEqual(coerceCellValue("42"), 42);
  assert.strictEqual(coerceCellValue("0"), 0);
  assert.strictEqual(typeof coerceCellValue("123.45"), "number");
});

test("coerceCellValue preserves strings with leading zeros", () => {
  assert.strictEqual(coerceCellValue("00123"), "00123");
  assert.strictEqual(coerceCellValue("07"), "07");
  assert.strictEqual(typeof coerceCellValue("00123"), "string");
});

test("coerceCellValue preserves scientific notation strings", () => {
  assert.strictEqual(coerceCellValue("1e3"), "1e3");
  assert.strictEqual(typeof coerceCellValue("1e3"), "string");
});

test("coerceCellValue coerces numeric strings including decimals and whitespace", () => {
  assert.strictEqual(coerceCellValue("123.45"), 123.45);
  assert.strictEqual(coerceCellValue("42"), 42);
  assert.strictEqual(coerceCellValue("0"), 0);
  assert.strictEqual(coerceCellValue("12.0"), 12);
  assert.strictEqual(coerceCellValue("  42  "), 42);
  assert.strictEqual(typeof coerceCellValue("123.45"), "number");
  assert.strictEqual(typeof coerceCellValue("  42  "), "number");
});

test("coerceCellValue leaves non-numeric strings untouched", () => {
  assert.strictEqual(coerceCellValue("abc"), "abc");
  assert.strictEqual(coerceCellValue("active"), "active");
  assert.strictEqual(coerceCellValue("Hello World"), "Hello World");
});

test("coerceCellValue passes through non-string values unchanged", () => {
  assert.strictEqual(coerceCellValue(42), 42);
  assert.strictEqual(coerceCellValue(null), null);
  assert.strictEqual(coerceCellValue(undefined), undefined);
  assert.strictEqual(coerceCellValue(true), true);
  assert.strictEqual(coerceCellValue(""), "");
});

// --- Unit tests for coerceMatrix ---

test("coerceMatrix coerces every numeric string cell", () => {
  const rows = [
    ["Name", "Amount"],
    ["Alice", "100.50"],
    ["Bob", "200"],
  ];
  const result = coerceMatrix(rows);
  assert.strictEqual(result[0][0], "Name");
  assert.strictEqual(result[0][1], "Amount");
  assert.strictEqual(result[1][1], 100.50);
  assert.strictEqual(result[2][1], 200);
  assert.strictEqual(typeof result[1][1], "number");
  assert.strictEqual(typeof result[2][1], "number");
});

test("coerceMatrix does not mutate the original matrix", () => {
  const original = [["A", "100"], ["B", "200"]];
  const originalFirstRow = original[0];
  const originalSecondRow = original[1];
  coerceMatrix(original);
  assert.strictEqual(original[0][1], "100"); // original unchanged
  assert.strictEqual(original[1][1], "200");
  // Also checks that a new array was returned
  assert.notStrictEqual(coerceMatrix(original), original);
});

// --- Integration tests for exportSheetsToXlsx ---

test("exportSheetsToXlsx coerces plain numeric strings to numbers", () => {
  const data = [
    ["Name", "Amount", "Qty"],
    ["Alice", "100.50", "3"],
    ["Bob", "200", "10"],
  ];

  exportSheetsToXlsx(data, "test.xlsx");

  const rows = lastSheetRows();
  assert.strictEqual(rows[1][1], 100.50);
  assert.strictEqual(rows[1][2], 3);
  assert.strictEqual(rows[2][1], 200);
  assert.strictEqual(rows[2][2], 10);
  assert.strictEqual(typeof rows[1][1], "number");
  assert.strictEqual(typeof rows[1][2], "number");
});

test("exportSheetsToXlsx preserves strings with leading zeros and scientific notation", () => {
  const data = [["Code", "Value"], ["00123", "456"], ["07", "1e3"]];

  exportSheetsToXlsx(data, "test.xlsx");

  const rows = lastSheetRows();
  assert.strictEqual(rows[1][0], "00123"); // leading zeros -> string
  assert.strictEqual(rows[2][0], "07"); // leading zeros -> string
  assert.strictEqual(rows[1][1], 456); // plain number string -> number
  assert.strictEqual(rows[2][1], "1e3"); // scientific notation -> string
  assert.strictEqual(typeof rows[1][0], "string");
  assert.strictEqual(typeof rows[2][0], "string");
  assert.strictEqual(typeof rows[2][1], "string");
});

test("exportSheetsToXlsx coerces decimals and whitespace-padded numbers", () => {
  const data = [["Label", "Num"], ["12.0", "7"], ["  42  ", "89"]];

  exportSheetsToXlsx(data, "test.xlsx");

  const rows = lastSheetRows();
  assert.strictEqual(rows[1][0], 12); // "12.0" -> 12
  assert.strictEqual(rows[1][1], 7);
  assert.strictEqual(rows[2][0], 42); // "  42  " -> 42
  assert.strictEqual(rows[2][1], 89);
  assert.strictEqual(typeof rows[1][0], "number");
  assert.strictEqual(typeof rows[2][0], "number");
});

test("exportSheetsToXlsx leaves non-numeric strings untouched", () => {
  const data = [["Name", "Status"], ["Alice", "active"], ["Bob", "pending"]];

  exportSheetsToXlsx(data, "test.xlsx");

  const rows = lastSheetRows();
  assert.strictEqual(rows[1][0], "Alice");
  assert.strictEqual(rows[1][1], "active");
  assert.strictEqual(typeof rows[1][0], "string");
  assert.strictEqual(typeof rows[1][1], "string");
});

test("exportSheetsToXlsx handles empty cells and mixed types", () => {
  const data = [
    ["Item", "Price", "Notes"],
    ["Widget", "", "in stock"],
    ["Gadget", "0", ""],
  ];

  exportSheetsToXlsx(data, "test.xlsx");

  const rows = lastSheetRows();
  assert.strictEqual(rows[1][1], "");
  assert.strictEqual(rows[2][1], 0);
  assert.strictEqual(rows[2][2], "");
  assert.strictEqual(typeof rows[2][1], "number");
});

test("exportSheetsToXlsx processes multiple sheets independently", () => {
  const sheets = [
    { name: "Sheet1", rows: [["A", "B"], ["1", "2"]] },
    { name: "Sheet2", rows: [["X", "Y"], ["10", "20"]] },
  ];

  exportSheetsToXlsx(sheets, "multi.xlsx");

  assert.strictEqual(capturedSheets.length, 2);
  assert.strictEqual(typeof capturedSheets[0][1][1], "number");
  assert.strictEqual(typeof capturedSheets[1][1][1], "number");
});

test("exportSheetsToXlsx returns false when XLSX is undefined", () => {
  const originalXLSX = global.XLSX;
  delete global.XLSX;

  const result = exportSheetsToXlsx([["a"]], "test.xlsx");

  assert.strictEqual(result, false);

  global.XLSX = originalXLSX;
});
