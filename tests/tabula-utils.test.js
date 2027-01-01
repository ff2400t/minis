import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isValidCropArea,
  sanitizeSheetName,
  buildTabulaTemplateConfig,
  parseTabulaTemplateConfig,
  mergeContinuationRows,
} from "../pages/tabula-utils.js";

describe("tabula-utils: sanitizeSheetName", () => {
  it("strips extensions, replaces illegal Excel characters, and truncates to 31 chars", () => {
    const used = new Set();
    const s1 = sanitizeSheetName("Invoice [Jan/2026]: Very Long Customer Name.pdf", used);
    assert.ok(s1.length <= 31);
    assert.ok(!/[\\/?*[\]:]/.test(s1));
    assert.equal(s1, "Invoice _Jan_2026__ Very Long C");
  });

  it("deduplicates colliding sheet names within 31 chars", () => {
    const used = new Set();
    const a = sanitizeSheetName("VeryLongStatementFilename_January.pdf", used);
    const b = sanitizeSheetName("VeryLongStatementFilename_January.pdf", used);
    const c = sanitizeSheetName("VeryLongStatementFilename_January.pdf", used);
    assert.notEqual(a, b);
    assert.notEqual(b, c);
    assert.ok(a.length <= 31);
    assert.ok(b.length <= 31 && b.endsWith("_2"));
    assert.ok(c.length <= 31 && c.endsWith("_3"));
  });

  it("falls back to Sheet when name is empty", () => {
    assert.equal(sanitizeSheetName("'''.pdf"), "Sheet");
  });
});

describe("tabula-utils: template config build & parse", () => {
  it("builds a config and promotes currentPage crop/cuts when global is unset", () => {
    const cfg = buildTabulaTemplateConfig({
      mode: "stream",
      scope: "file",
      yTolerance: 8,
      detectRowBands: true,
      pruneEmptyCols: false,
      globalCropArea: null,
      globalColumnDividers: null,
      pageCropAreas: { 1: { x1: 20, y1: 50, x2: 580, y2: 720 } },
      customColumnDividers: { 1: [300, 120, 450] },
      pageOverrideFlags: {},
      currentPage: 1,
    });

    assert.equal(cfg.version, 1);
    assert.equal(cfg.mode, "stream");
    assert.deepEqual(cfg.globalCropArea, { x1: 20, y1: 50, x2: 580, y2: 720 });
    assert.deepEqual(cfg.globalColumnDividers, [120, 300, 450]);
  });

  it("parses and validates serialized template JSON", () => {
    const raw = JSON.stringify({
      version: 1,
      mode: "lattice",
      yTolerance: 5,
      globalCropArea: { x1: 10, y1: 20, x2: 500, y2: 700 },
      globalColumnDividers: [250, 100],
      pageCropAreas: {
        "2": { x1: 30, y1: 40, x2: 550, y2: 750 },
        "bad": { x1: 100, y1: 100, x2: 50, y2: 50 },
      },
      customColumnDividers: { "2": [400, "nope", 200] },
      pageOverrideFlags: { "2": true },
    });

    const parsed = parseTabulaTemplateConfig(raw);
    assert.equal(parsed.mode, "lattice");
    assert.equal(parsed.yTolerance, 5);
    assert.deepEqual(parsed.globalColumnDividers, [100, 250]);
    assert.deepEqual(parsed.pageCropAreas, { "2": { x1: 30, y1: 40, x2: 550, y2: 750 } });
    assert.deepEqual(parsed.customColumnDividers, { "2": [200, 400] });
    assert.deepEqual(parsed.pageOverrideFlags, { "2": true });
  });

  it("rejects invalid JSON or unrelated JSON objects", () => {
    assert.throws(() => parseTabulaTemplateConfig("{bad json"), /Invalid JSON/);
    assert.throws(() => parseTabulaTemplateConfig('{"foo": 123}'), /valid Tabula/);
    assert.equal(isValidCropArea({ x1: 10, y1: 20, x2: 5, y2: 50 }), false);
  });
});

describe("tabula-utils: mergeContinuationRows", () => {
  it("merges multi-line continuation rows into previous row narration and removes orphans (Date anchor)", () => {
    const input = [
      ["Date", "Particulars", "Amount", "Balance"],
      ["01/04/2026", "NEFT TRANSFER TO", "1,500.00", "10,000.00"],
      ["", "ACME CORP REF 9981", "", ""],
      ["", "INVOICE #42", "", ""],
      ["02-04-2026", "ATM WITHDRAWAL", "500.00", "9,500.00"],
      ["", "Closing Total", "2,000.00", "9,500.00"],
    ];

    const out = mergeContinuationRows(input);
    assert.deepEqual(out, [
      ["Date", "Particulars", "Amount", "Balance"],
      ["01/04/2026", "NEFT TRANSFER TO ACME CORP REF 9981 INVOICE #42", "1,500.00", "10,000.00"],
      ["02-04-2026", "ATM WITHDRAWAL", "500.00", "9,500.00"],
      ["", "Closing Total", "2,000.00", "9,500.00"],
    ]);
  });

  it("supports Dr/Cr type anchor in a non-zero column", () => {
    const input = [
      ["Description", "Type", "Amount"],
      ["UPI PAYMENT", "Dr", "250.00"],
      ["MERCHANT XYZ", "", ""],
      ["SALARY CREDIT", "Cr", "50,000.00"],
    ];

    const out = mergeContinuationRows(input, { anchorPattern: "^(Dr|Cr)$" });
    assert.deepEqual(out, [
      ["Description", "Type", "Amount"],
      ["UPI PAYMENT MERCHANT XYZ", "Dr", "250.00"],
      ["SALARY CREDIT", "Cr", "50,000.00"],
    ]);
  });

  it("keeps rows carrying Indian-grouped or trailing-minus monetary values", () => {
    const input = [
      ["Date", "Particulars", "Debit", "Credit"],
      ["01-Apr-2024", "Sales", "1,00,636.540", ""],
      ["", "Receipt", "", "3,00,000.000"],
      ["", "Carried Over", "31,94,149.719", "22,76,963.449"],
      ["02-Apr-2024", "Purchase", "19,523,292.15-", ""],
    ];
    const out = mergeContinuationRows(input, { anchorPattern: "^\\d{1,2}-[A-Za-z]{3}-\\d{2,4}$" });
    assert.equal(out.length, 5);
    assert.deepEqual(out[2], ["", "Receipt", "", "3,00,000.000"]);
    assert.deepEqual(out[3], ["", "Carried Over", "31,94,149.719", "22,76,963.449"]);
    assert.deepEqual(out[4], ["02-Apr-2024", "Purchase", "19,523,292.15-", ""]);
  });

  it("supports custom regex patterns and leaves non-matching tables untouched", () => {
    const txnTable = [
      ["ID", "Details", "Amt"],
      ["TXN-101", "Office", "120.00"],
      ["", "Supplies", ""],
      ["TXN-102", "Travel", "300.00"],
    ];
    assert.deepEqual(
      mergeContinuationRows(txnTable, { anchorPattern: "^TXN-\\d+$" }),
      [
        ["ID", "Details", "Amt"],
        ["TXN-101", "Office Supplies", "120.00"],
        ["TXN-102", "Travel", "300.00"],
      ],
    );

    const generic = [
      ["Item", "Qty"],
      ["Widget", "10"],
      ["", "Note"],
    ];
    assert.deepEqual(mergeContinuationRows(generic), generic);
  });

  it("merges multi-line narration spanning 3+ continuation rows", () => {
    const input = [
      ["Date", "Description", "Amount", "Balance"],
      ["01/04/2026", "INVOICE PAYMENT", "1,000.00", "5,000.00"],
      ["", "FOR SERVICES RENDERED", "", ""],
      ["", "IN MARCH 2026", "", ""],
      ["", "PER CONTRACT #ABC-123", "", ""],
      ["02/04/2026", "INTEREST CREDIT", "50.00", "6,050.00"],
    ];
    const out = mergeContinuationRows(input);
    assert.deepEqual(out, [
      ["Date", "Description", "Amount", "Balance"],
      ["01/04/2026", "INVOICE PAYMENT FOR SERVICES RENDERED IN MARCH 2026 PER CONTRACT #ABC-123", "1,000.00", "5,000.00"],
      ["02/04/2026", "INTEREST CREDIT", "50.00", "6,050.00"],
    ]);
  });

  it("handles mixed anchor types: Date in col 0, Dr/Cr in col 1", () => {
    const input = [
      ["Date", "Type", "Description", "Amount"],
      ["01/04/2026", "Dr", "Payment to Vendor", "100.00"],
      ["", "", "Invoice #123", ""],
      ["02/04/2026", "Cr", "Refund Received", "50.00"],
      ["", "", "Partial refund", ""],
    ];
    // Custom anchor: match either Date in col 0 OR Dr/Cr in col 1
    const out = mergeContinuationRows(input, {
      anchorPattern: "^(?:\\d{1,2}/\\d{1,2}/\\d{2,4}|Dr|Cr)$",
      anchorCol: "auto",
    });
    assert.equal(out.length, 3); // header + 2 merged rows
    assert.ok(out[1][2].includes("Invoice #123"));
    assert.ok(out[2][2].includes("Partial refund"));
  });

  it("merges continuation rows when anchor in non-zero column and narration elsewhere", () => {
    const input = [
      ["Ref", "Date", "Type", "Narration", "Amt"],
      ["A1", "01/04/2026", "Dr", "Payment", "100.00"],
      ["", "", "", "to ABC Corp", ""],
      ["B2", "02/04/2026", "Cr", "Receipt", "200.00"],
      ["", "", "", "from XYZ Ltd", ""],
    ];
    // Anchor on Date column (index 1), narration in column 3
    const out = mergeContinuationRows(input, {
      anchorPattern: "^\\d{1,2}/\\d{1,2}/\\d{2,4}$",
      anchorCol: 1,
      narrationCol: 3,
    });
    assert.equal(out.length, 3); // header + 2 rows
    assert.equal(out[1][3], "Payment to ABC Corp");
    assert.equal(out[2][3], "Receipt from XYZ Ltd");
  });

  it("handles empty narration column gracefully", () => {
    const input = [
      ["Date", "Type", "Amount", "Notes"],
      ["01/04/2026", "Dr", "100.00", ""],
      ["", "", "", "Note only"],
      ["02/04/2026", "Cr", "50.00", ""],
    ];
    const out = mergeContinuationRows(input, { anchorPattern: "^(Dr|Cr)$", anchorCol: 1 });
    assert.equal(out.length, 3);
    assert.equal(out[1][3], "Note only");
  });

  it("does not crash when anchor pattern matches header row", () => {
    const input = [
      ["Date", "Dr/Cr", "Amount"], // header contains "Dr/Cr"
      ["01/04/2026", "Dr", "100.00"],
      ["", "", "Note"],
    ];
    const out = mergeContinuationRows(input, { anchorPattern: "^(Dr|Cr)$", anchorCol: 1 });
    assert.equal(out.length, 2); // header + 1 data row (continuation merged)
    assert.equal(out[1][2], "100.00 Note");
  });
});
