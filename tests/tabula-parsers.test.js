import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectBuiltinParserLayout,
  detectAutoLedgerLayout,
  detectSapLedgerLayout,
  detectTallyLedgerLayout,
  cleanupMatrixForParser,
  normalizeParserMoneyCell,
  normalizeParserTextItems,
} from "../pages/tabula-parsers.js";

function item(str, x, y, width, height = 10) {
  return {
    str,
    transform: [1, 0, 0, 1, x, y],
    width,
    height,
  };
}

function makeSapItems() {
  return [
    // Optional report metadata above the table
    item("Vendor Line Item Report", 20, 598.32, 120, 10),
    // Header row (SAP ALV FBL1N layout)
    item("St", 15.33, 564.72, 7.79, 6.49),
    item("G/L Acc", 26.88, 564.72, 26.94, 6.49),
    item("BusA", 57.6, 564.72, 15.39, 6.49),
    item("BP", 76.8, 564.72, 7.73, 6.49),
    item("DocumentNo", 96.0, 564.72, 38.44, 6.49),
    item("Clrng do", 138.24, 564.72, 30.77, 6.49),
    item("Doc. Date", 172.8, 564.72, 34.6, 6.49),
    item("Pstng Date", 215.04, 564.72, 38.44, 6.49),
    item("Ty", 257.28, 564.72, 7.73, 6.49),
    item("Tx", 268.8, 564.72, 7.73, 6.49),
    item("S", 280.32, 564.72, 3.9, 6.49),
    item("Local Crcy Amt", 291.83, 564.72, 53.82, 6.49),
    item("User Name", 349.44, 564.72, 34.6, 6.49),
    item("Text", 391.68, 564.72, 15.39, 6.49),
    item("Reference", 587.52, 564.72, 34.6, 6.49),
    item("OffsetAc", 652.8, 564.72, 30.77, 6.49),
    // Data row
    item("7369020", 26.88, 547.92, 26.94, 6.49),
    item("3347", 57.6, 547.92, 15.39, 6.49),
    item("UT01", 76.8, 547.92, 15.0, 6.49),
    item("331034", 96.0, 547.92, 22.0, 6.49),
    item("12.12.2026", 172.8, 547.92, 34.6, 6.49),
    item("14.12.2026", 215.04, 547.92, 34.6, 6.49),
    item("SA", 257.28, 547.92, 7.73, 6.49),
    item("V0", 268.8, 547.92, 7.73, 6.49),
    item("1,23,456.78-", 291.83, 547.92, 53.82, 6.49),
    item("HCC006044", 349.44, 547.92, 34.6, 6.49),
    item("INV-26 OCT-26", 391.68, 547.92, 70.0, 6.49),
    item("INV-26", 587.52, 547.92, 34.6, 6.49),
    item("1404640", 652.8, 547.92, 30.77, 6.49),
    // Total row
    item("*", 11.52, 532.8, 3.9, 6.49),
    item("-17,354,037.15", 291.83, 532.8, 53.82, 6.49),
  ];
}

function renameItems(items, renames) {
  return items.map((entry) => (
    renames[entry.str] ? { ...entry, str: renames[entry.str] } : entry
  ));
}

function makeTallyItems() {
  return [
    // Page title/metadata above the table (must be cropped out)
    item("SK Traders Ledger Account", 250, 795, 120, 12),
    item("1-Apr-24 to 31-Mar-25", 260, 662, 90, 9),
    // Header row
    item("Date", 62, 629, 19.64, 10),
    item("Particulars", 112, 630, 48.07, 10),
    item("Credit", 546, 630, 26.87, 10),
    item("Debit", 466, 630, 23.25, 10),
    item("Vch No.", 370, 629, 33.08, 10),
    item("Vch Type", 237, 629, 39.28, 10),
    // Opening row: indicator "Cr" sits slightly left of later rows
    item("1-Apr-24", 44, 609, 36.18, 10),
    item("Cr", 88, 609, 9.81, 10),
    item("Opening Balance", 117, 610, 75.97, 10),
    item("8,12,549.220", 428, 610, 54.29, 10),
    // Standard sales row
    item("13-Apr-24", 58, 594, 37.0, 10),
    item("Cr", 102, 593, 9.81, 10),
    item("Interstate GST Sales", 119, 594, 90.0, 10),
    item("1,00,636.540", 428, 594, 54.29, 10),
    item("XCHEM/24-25/077", 326, 594, 75.0, 10),
    item("GST Sales 24-25 25-26", 237, 594, 75.0, 10),
    // Receipt row (right amount column)
    item("14-Apr-24", 58, 581, 37.0, 10),
    item("Dr", 102, 580, 9.81, 10),
    item("Axis Bank Limited", 119, 581, 81.0, 10),
    item("3,00,000.000", 512, 581, 54.29, 10),
    item("SBIN424105061962", 325, 581, 75.0, 10),
    item("AXIS (RECEIPT)", 237, 581, 60.0, 10),
    // Journal row without a date
    item("Cr", 102, 566, 9.81, 10),
    item("Debtors Payment Recd. Xchem Delhi", 119, 567, 110.0, 10),
    item("25,088.260", 437, 567, 47.0, 10),
    item("408", 392, 567, 14.0, 10),
    item("Journal", 237, 567, 30.0, 10),
    // Footer / page break noise
    item("Carried Over", 129, 540, 72.0, 10),
    item("31,94,149.719", 422, 540, 59.0, 10),
    item("22,76,963.449", 506, 540, 59.0, 10),
    item("continued ...", 515, 524, 51.0, 10),
  ];
}

describe("tabula-parsers: SAP ledger layout", () => {
  it("detects the FBL1N header, columns, crop and advanced settings", () => {
    const layout = detectSapLedgerLayout(makeSapItems(), { width: 792, height: 612 });
    assert.ok(layout);
    assert.equal(layout.parserId, "sap");
    assert.equal(layout.mode, "stream");
    assert.equal(layout.columns.length, 16);
    assert.equal(layout.columns[0].key, "st");
    assert.equal(layout.columns[11].key, "amount");
    assert.equal(layout.columnDividers.length, 15);
    assert.equal(layout.advanced.headerRowIndex, 0);
    assert.equal(layout.advanced.detectRowBands, false);
    assert.ok(layout.cropArea.y2 > 564.72);
    assert.ok(layout.cropArea.y1 < 532.8);
  });

  it("still detects renamed SAP columns and includes unknown headers", () => {
    const items = renameItems(makeSapItems(), {
      "G/L Acc": "Account",
      "BusA": "Segment",
      "DocumentNo": "Purchasing Doc",
      "Clrng do": "Clearing Date",
      "Doc. Date": "Document Date",
      "Pstng Date": "Posting Date",
      "Local Crcy Amt": "Amount",
      "User Name": "Posted By",
      "Reference": "Ref",
      "OffsetAc": "Offset Account",
    });
    const layout = detectSapLedgerLayout(items, { width: 792, height: 612 });
    assert.ok(layout);
    assert.equal(layout.columns.length, 16);
    assert.equal(layout.columns[0].key, "st");
    assert.equal(layout.columns[11].key, "amount");
    assert.ok(layout.columns.some((column) => column.key === "segment"));
  });

  it("cleans trailing-minus amounts and deduplicates repeated headers", () => {
    const header = [
      "St", "G/L Acc", "BusA", "BP", "DocumentNo", "Clrng do", "Doc. Date",
      "Pstng Date", "Ty", "Tx", "S", "Local Crcy Amt", "User Name", "Text",
      "Reference", "OffsetAc",
    ];
    const row = [
      "", "7369020", "3347", "UT01", "331034", "", "12.12.2026", "14.12.2026",
      "SA", "V0", "", "1,23,456.78-", "HCC006044", "INV-26", "INV-26", "1404640",
    ];
    const total = ["*", "", "", "", "", "", "", "", "", "", "", "17,354,037.15-", "", "", "", ""];
    const cleaned = cleanupMatrixForParser("sap", [header, row, header, total]);
    assert.equal(cleaned.length, 3);
    assert.equal(cleaned[1][11], "-123456.78");
    assert.equal(cleaned[2][0], "*");
    assert.equal(cleaned[2][11], "-17354037.15");
  });
});

describe("tabula-parsers: Tally ledger layout", () => {
  it("detects table columns with a separate Dr/Cr column and ignores page headings", () => {
    const layout = detectTallyLedgerLayout(makeTallyItems(), { width: 595, height: 841 });
    assert.ok(layout);
    assert.equal(layout.parserId, "tally");
    assert.equal(layout.columns.length, 7);
    assert.deepEqual(
      layout.columns.map((c) => c.key),
      ["date", "drcr", "particulars", "voucherType", "voucherNo", "debit", "credit"]
    );
    assert.equal(layout.columnDividers.length, 6);
    // Crop starts at the header, not the report title/date line.
    assert.ok(layout.cropArea.y2 < 662);
    assert.ok(layout.cropArea.y2 > 630);
    // Amount columns are separated even though header labels are not aligned
    // with the right-aligned data values.
    const debitCol = layout.columns.find((c) => c.key === "debit");
    const creditCol = layout.columns.find((c) => c.key === "credit");
    assert.ok(debitCol && creditCol);
    assert.ok(debitCol.x > layout.columns.find((c) => c.key === "voucherNo").x);
  });

  it("still detects renamed Tally headers and keeps column roles", () => {
    const items = renameItems(makeTallyItems(), {
      "Date": "Txn Date",
      "Particulars": "Narration",
      "Vch Type": "Voucher Type",
      "Vch No.": "Voucher No.",
      "Debit": "Dr",
      "Credit": "Cr",
    });
    const layout = detectTallyLedgerLayout(items, { width: 595, height: 841 });
    assert.ok(layout);
    assert.deepEqual(
      layout.columns.map((c) => c.key),
      ["date", "drcr", "particulars", "voucherType", "voucherNo", "debit", "credit"]
    );
  });

  it("labels the synthetic Dr/Cr header, normalizes amounts and drops page artifacts", () => {
    const header = ["Date", "", "Particulars", "Vch Type", "Vch No.", "Debit", "Credit"];
    const opening = ["1-Apr-24", "Cr", "Opening Balance", "", "", "8,12,549.220", ""];
    const sales = ["13-Apr-24", "Cr", "Interstate GST Sales", "GST Sales 24-25 25-26", "XCHEM/24-25/077", "1,00,636.540", ""];
    const receipt = ["14-Apr-24", "Dr", "Axis Bank Limited", "AXIS (RECEIPT)", "SBIN424105061962", "", "3,00,000.000"];
    const journal = ["", "Cr", "Debtors Payment Recd. Xchem Delhi", "Journal", "408", "25,088.260", ""];
    const carried = ["", "", "Carried Over", "", "", "31,94,149.719", "22,76,963.449"];
    const continued = ["", "", "", "", "", "continued ...", ""];

    const cleaned = cleanupMatrixForParser("tally", [
      header, opening, sales, receipt, header, journal, carried, continued,
    ]);
    assert.equal(cleaned.length, 5);
    assert.equal(cleaned[0][1], "Dr/Cr");
    assert.equal(cleaned[1][5], "812549.220");
    assert.equal(cleaned[2][5], "100636.540");
    assert.equal(cleaned[3][6], "300000.000");
    assert.equal(cleaned[4][0], "");
    assert.equal(cleaned[4][1], "Cr");
    assert.equal(cleaned[4][5], "25088.260");
  });

  it("does not mis-detect SAP or vice versa", () => {
    assert.equal(detectTallyLedgerLayout(makeSapItems(), { width: 792, height: 612 }), null);
    assert.equal(detectSapLedgerLayout(makeTallyItems(), { width: 595, height: 841 }), null);
    assert.equal(detectBuiltinParserLayout("", makeTallyItems()), null);
    assert.equal(detectBuiltinParserLayout("sap", makeTallyItems()), null);
    assert.equal(detectBuiltinParserLayout("tally", makeTallyItems())?.parserId, "tally");
  });

  it("normalizes money cells while preserving text and Dr/Cr suffixes", () => {
    assert.equal(normalizeParserMoneyCell("1,23,456.78-"), "-123456.78");
    assert.equal(normalizeParserMoneyCell("(1,500.50)"), "-1500.50");
    assert.equal(normalizeParserMoneyCell("₹ 1,25,000.00"), "125000.00");
    assert.equal(normalizeParserMoneyCell("1,000.00 Dr"), "1,000.00 Dr");
    assert.equal(normalizeParserMoneyCell("Opening Balance"), "Opening Balance");
  });

  it("splits multi-space PDF text items into positioned nodes", () => {
    const nodes = normalizeParserTextItems([
      item("Date    Amount", 10, 100, 100, 10),
    ]);
    assert.equal(nodes.length, 2);
    assert.equal(nodes[0].text, "Date");
    assert.equal(nodes[1].text, "Amount");
    assert.ok(nodes[1].x > nodes[0].x);
  });
});

describe("tabula-parsers: Auto ledger layout", () => {
  it("detects SAP layout when auto is selected", () => {
    const layout = detectAutoLedgerLayout(makeSapItems(), { width: 792, height: 612 });
    assert.ok(layout);
    assert.equal(layout.parserId, "sap");
    assert.equal(layout.columns.length, 16);
  });

  it("detects Tally layout when auto is selected", () => {
    const layout = detectAutoLedgerLayout(makeTallyItems(), { width: 595, height: 841 });
    assert.ok(layout);
    assert.equal(layout.parserId, "tally");
    assert.equal(layout.columns.length, 7);
  });

  it("detects auto through the shared entry point", () => {
    const sapLayout = detectBuiltinParserLayout("auto", makeSapItems(), { width: 792, height: 612 });
    assert.ok(sapLayout);
    assert.equal(sapLayout.parserId, "sap");

    const tallyLayout = detectBuiltinParserLayout("auto", makeTallyItems(), { width: 595, height: 841 });
    assert.ok(tallyLayout);
    assert.equal(tallyLayout.parserId, "tally");

    const genericLayout = detectBuiltinParserLayout("auto", [
      item("Company Name", 100, 700, 80, 10),
      item("Page 1 of 3", 100, 690, 60, 10),
    ]);
    assert.equal(genericLayout, null);
  });

  it("auto cleanup trims and normalizes money but skips tally-specific rules", () => {
    const header = [
      "St", "G/L Acc", "BusA", "BP", "DocumentNo", "Clrng do", "Doc. Date",
      "Pstng Date", "Ty", "Tx", "S", "Local Crcy Amt", "User Name", "Text",
      "Reference", "OffsetAc",
    ];
    const row = [
      "", "7369020", "3347", "UT01", "331034", "", "12.12.2026", "14.12.2026",
      "SA", "V0", "", "1,23,456.78-", "HCC006044", "INV-26", "INV-26", "1404640",
    ];
    const total = ["*", "", "", "", "", "", "", "", "", "", "", "17,354,037.15-", "", "", "", ""];
    const cleaned = cleanupMatrixForParser("auto", [header, row, header, total]);
    // Repeated header row is dropped; money cells are normalized.
    assert.equal(cleaned.length, 3);
    assert.equal(cleaned[1][11], "-123456.78");
    assert.equal(cleaned[2][11], "-17354037.15");
  });
});
