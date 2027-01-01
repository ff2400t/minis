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
});
