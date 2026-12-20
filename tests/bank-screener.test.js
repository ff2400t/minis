import test from "node:test";
import assert from "node:assert/strict";
import {
  detectColumns,
  getDefaultRules,
  normalizeTransactions,
  parseAmountCell,
  parseDateCell,
  screenTransactions,
} from "../pages/bank-screener-engine.js";

test("parseAmountCell handles Indian formatting, Dr/Cr, and parentheses", () => {
  assert.deepEqual(parseAmountCell("1,25,000.50"), { value: 125000.5, drcr: null });
  assert.deepEqual(parseAmountCell("₹ 45,000 Dr"), { value: 45000, drcr: "DR" });
  assert.deepEqual(parseAmountCell("12,340.00 Cr"), { value: 12340, drcr: "CR" });
  assert.deepEqual(parseAmountCell("(5,500.25)"), { value: -5500.25, drcr: null });
  assert.deepEqual(parseAmountCell("-"), { value: null, drcr: null });
});

test("parseDateCell handles DD-MM-YYYY, DD-MMM-YY, and Excel serial numbers", () => {
  const d1 = parseDateCell("01-04-2024");
  assert.equal(d1.dateStr, "2024-04-01");
  assert.equal(d1.monthKey, "2024-04");

  const d2 = parseDateCell("15-May-24");
  assert.equal(d2.dateStr, "2024-05-15");

  // Excel serial 45383 = 2024-04-01
  const d3 = parseDateCell(45383);
  assert.equal(d3.dateStr, "2024-04-01");
});

test("detectColumns, normalizeTransactions, and screenTransactions flag ASM red flags", () => {
  const rawRows = [
    ["ABC Manufacturing Pvt Ltd - CC A/c"],
    ["Txn Date", "Narration", "Chq/Ref No", "Debit", "Credit", "Balance"],
    ["01-04-2024", "NEFT/ABC SISTER INFRA/123456", "UTR001", "5,00,000.00", "", "10,00,000.00 Dr"],
    ["01-04-2024", "RTGS INWARD FROM XYZ", "UTR002", "", "5,00,000.00", "5,00,000.00 Dr"],
    ["02-04-2024", "ATM CASH WDL SELF", "ATM01", "60,000.00", "", "5,60,000.00 Dr"],
    ["03-04-2024", "GST CHALLAN PAYMENT", "GST01", "42,500.00", "", "6,02,500.00 Dr"],
    ["04-04-2024", "NORMAL VENDOR PAYMENT", "NEFT9", "12,345.00", "", "6,14,845.00 Dr"],
  ];

  const mapping = detectColumns(rawRows);
  assert.equal(mapping.headerRowIndex, 1);
  assert.equal(mapping.dateCol, 0);
  assert.equal(mapping.narrationCol, 1);
  assert.equal(mapping.debitCol, 3);
  assert.equal(mapping.creditCol, 4);

  const txns = normalizeTransactions(rawRows, mapping);
  assert.equal(txns.length, 5);

  const rules = getDefaultRules();
  const res = screenTransactions(txns, rules);

  assert.equal(res.kpis.totalTxns, 5);
  assert.equal(res.kpis.totalCredits, 500000);
  assert.equal(res.kpis.totalDebits, 614845);
  // Row 3 (sister + round_tripping + round_figure), Row 4 (round_tripping + round_figure), Row 5 (cash), Row 6 (statutory)
  assert.equal(res.kpis.flaggedCount, 4);

  const sisterTxn = res.txns[0];
  assert.ok(sisterTxn.matches.some((m) => m.ruleId === "related_party"));
  assert.ok(sisterTxn.matches.some((m) => m.ruleId === "round_tripping"));
  assert.ok(sisterTxn.matches.some((m) => m.ruleId === "round_figure"));

  const cashTxn = res.txns[2];
  assert.ok(cashTxn.matches.some((m) => m.ruleId === "cash_withdrawal"));

  const normalTxn = res.txns[4];
  assert.equal(normalTxn.matches.length, 0);
});
