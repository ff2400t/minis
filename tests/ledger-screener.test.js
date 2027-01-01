import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeLedgerTxns,
  buildVoucherSummary,
  computeHeaderSignature,
  detectLedgerColumns,
  findMatchingProfile,
  getDefaultLedgerRules,
  normalizeLedgerRows,
  normalizeLedgerRowsDetailed,
  parseAmountCell,
  parseDateCell,
  parseTabDelimited,
  screenTransactions,
} from "../pages/ledger-screener-engine.js";

const tallyRows = [
  ["ABC Traders — Sales Ledger (01-04-2024 to 31-03-2025)"],
  [],
  ["Date", "Voucher Type", "Voucher No.", "Party's A/c Name", "Particulars", "Bill No.", "Debit", "Credit"],
  ["01-04-2024", "Sales", "INV-001", "Shree Traders", "Sale of goods", "BILL-101", "", "1,25,000.00"],
  ["02-04-2024", "Sales", "INV-002", "Mohan Enterprises", "Sale of goods", "BILL-102", "", "75,000.00"],
  ["03-04-2024", "Sales", "INV-003", "Shree Traders", "Duplicate invoice entry", "BILL-101", "", "1,25,000.00"],
  ["05-04-2024", "Receipt", "RCPT-001", "Shree Traders", "Amount received", "", "1,25,000.00", ""],
  ["06-04-2024", "Receipt", "RCPT-001", "Shree Traders", "Amount received", "", "1,25,000.00", ""],
  ["07-04-2024", "Payment", "PMT-001", "DIRECTOR", "Payment to director", "", "25,000.00", ""],
  ["08-04-2024", "Sales", "INV-004", "Cash", "CASH SALE", "", "", "50,000.00"],
  ["", "", "", "", "Total", "", "2,00,000.00", "3,75,000.00"],
];

const sapRows = [
  ["SAP Easy Access — FAGLL03 Line Item Display"],
  ["Company Code", "1000"],
  ["Fiscal Year", "2025"],
  [],
  [
    "Company Code",
    "G/L Account",
    "Document Number",
    "Fiscal Year",
    "Posting Date",
    "Document Type",
    "Reference",
    "Text",
    "Debit/Credit Indicator",
    "Amount in Local Currency",
    "User Name",
  ],
  ["1000", "400100", "5100001234", "2025", "01.04.2025", "KR", "INV-9001", "Purchase from Shree Traders", "S", "1.234,56", "AUDITOR1"],
  ["1000", "400100", "5100001234", "2025", "01.04.2025", "KR", "INV-9001", "Freight component", "S", "500,00", "AUDITOR1"],
  ["1000", "400100", "5100009999", "2025", "03.04.2025", "KR", "INV-9001", "Duplicate bill booking", "S", "1.734,56", "AUDITOR1"],
  ["1000", "400100", "5100001240", "2025", "05.04.2025", "KZ", "PMT-77", "Payment to vendor", "H", "1.734,56", "AUDITOR2"],
  ["1000", "400100", "5100001241", "2025", "06.04.2025", "KR", "", "Round sum booking", "S", "2.000,00", "AUDITOR2"],
  ["", "", "", "", "", "", "", "Total", "", "", ""],
];

test("parseAmountCell handles SAP/European formats and trailing minus", () => {
  assert.deepEqual(parseAmountCell("1.234,56"), { value: 1234.56, drcr: null });
  assert.deepEqual(parseAmountCell("2.000,00"), { value: 2000, drcr: null });
  assert.deepEqual(parseAmountCell("500,00"), { value: 500, drcr: null });
  assert.deepEqual(parseAmountCell("1,234.56-"), { value: -1234.56, drcr: null });
  assert.deepEqual(parseAmountCell("*"), { value: null, drcr: null });
  // Existing Indian formatting remains intact
  assert.deepEqual(parseAmountCell("1,25,000.50"), { value: 125000.5, drcr: null });
  assert.deepEqual(parseAmountCell("₹ 45,000 Dr"), { value: 45000, drcr: "DR" });
});

test("parseDateCell handles SAP dotted and compact dates", () => {
  assert.equal(parseDateCell("01.04.2025").dateStr, "2025-04-01");
  assert.equal(parseDateCell("31.12.2025").monthKey, "2025-12");
  assert.equal(parseDateCell("20250401").dateStr, "2025-04-01");
  assert.equal(parseDateCell("2025.04.01").dateStr, "2025-04-01");
  assert.equal(parseDateCell("01-04-2024").dateStr, "2024-04-01");
});

test("detectLedgerColumns understands Tally ledger exports", () => {
  const mapping = detectLedgerColumns(tallyRows);
  assert.equal(mapping.headerRowIndex, 2);
  assert.equal(mapping.dateCol, 0);
  assert.equal(mapping.voucherTypeCol, 1);
  assert.equal(mapping.voucherNoCol, 2);
  assert.equal(mapping.ledgerCol, 3);
  assert.equal(mapping.narrationCol, 4);
  assert.equal(mapping.refCol, 5);
  assert.equal(mapping.debitCol, 6);
  assert.equal(mapping.creditCol, 7);
  assert.equal(mapping.amountCol, -1);
  assert.equal(mapping.companyCodeCol, -1);
  assert.equal(mapping.fiscalYearCol, -1);
  assert.equal(mapping.accountNameCol, -1);
  assert.equal(mapping.userNameCol, -1);
});

test("detectLedgerColumns understands SAP ALV/FAGLL03 exports with metadata rows", () => {
  const mapping = detectLedgerColumns(sapRows);
  assert.equal(mapping.headerRowIndex, 4);
  assert.equal(mapping.dateCol, 4);
  assert.equal(mapping.voucherNoCol, 2);
  assert.equal(mapping.voucherTypeCol, 5);
  assert.equal(mapping.ledgerCol, 1);
  assert.equal(mapping.narrationCol, 7);
  assert.equal(mapping.refCol, 6);
  assert.equal(mapping.debitCol, -1);
  assert.equal(mapping.creditCol, -1);
  assert.equal(mapping.amountCol, 9);
  assert.equal(mapping.drcrCol, 8);
  assert.equal(mapping.companyCodeCol, 0);
  assert.equal(mapping.fiscalYearCol, 3);
  assert.equal(mapping.accountNameCol, -1);
  assert.equal(mapping.userNameCol, 10);
});

test("normalizeLedgerRowsDetailed parses Tally rows and skips totals", () => {
  const mapping = detectLedgerColumns(tallyRows);
  const { txns, skipped } = normalizeLedgerRowsDetailed(tallyRows, mapping);
  assert.equal(txns.length, 7);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].rowIndex, 11);
  assert.equal(skipped[0].reason, "Summary / total row");

  assert.equal(txns[0].dateStr, "2024-04-01");
  assert.equal(txns[0].voucherNo, "INV-001");
  assert.equal(txns[0].voucherType, "Sales");
  assert.equal(txns[0].ledger, "Shree Traders");
  assert.equal(txns[0].credit, 125000);
  assert.equal(txns[0].debit, 0);

  assert.equal(normalizeLedgerRows(tallyRows, mapping).length, 7);

  const diag = analyzeLedgerTxns(txns, skipped);
  assert.equal(diag.rowCount, 7);
  assert.equal(diag.voucherCount, 7);
  assert.equal(diag.totalDebit, 275000);
  assert.equal(diag.totalCredit, 375000);
  assert.equal(diag.skippedCount, 1);
  assert.equal(diag.unparsedDateCount, 0);
});

test("normalizeLedgerRowsDetailed parses SAP amounts, dates and S/H indicators", () => {
  const mapping = detectLedgerColumns(sapRows);
  const { txns, skipped } = normalizeLedgerRowsDetailed(sapRows, mapping);
  assert.equal(txns.length, 5);
  assert.equal(skipped.length, 1);

  assert.equal(txns[0].dateStr, "2025-04-01");
  assert.equal(txns[0].voucherNo, "5100001234");
  assert.equal(txns[0].voucherType, "KR");
  assert.equal(txns[0].ledger, "400100");
  assert.equal(txns[0].companyCode, "1000");
  assert.equal(txns[0].fiscalYear, "2025");
  assert.equal(txns[0].userName, "AUDITOR1");
  assert.equal(txns[0].refNo, "INV-9001");
  assert.equal(txns[0].debit, 1234.56);
  assert.equal(txns[0].credit, 0);

  // Multi-line document, second line
  assert.equal(txns[1].voucherNo, "5100001234");
  assert.equal(txns[1].debit, 500);

  // H indicator -> Credit side
  const payment = txns.find((t) => t.voucherNo === "5100001240");
  assert.ok(payment);
  assert.equal(payment.credit, 1734.56);
  assert.equal(payment.debit, 0);

  const diag = analyzeLedgerTxns(txns, skipped);
  assert.equal(diag.voucherCount, 4);
  assert.equal(diag.totalDebit, 5469.12);
  assert.equal(diag.totalCredit, 1734.56);
});

test("default ledger rules flag duplicate invoices, duplicate vouchers and related parties", () => {
  const mapping = detectLedgerColumns(tallyRows);
  const txns = normalizeLedgerRows(tallyRows, mapping);
  const result = screenTransactions(txns, getDefaultLedgerRules());

  assert.equal(result.kpis.totalTxns, 7);
  assert.equal(result.kpis.flaggedCount, 5);

  // BILL-101 appears on INV-001 and INV-003 -> duplicate invoice
  const dupInvoiceRows = result.flaggedTxns
    .filter((t) => t.matches.some((m) => m.ruleId === "duplicate_invoice"))
    .map((t) => t.rowIndex);
  assert.deepEqual(dupInvoiceRows, [4, 6]);

  // RCPT-001 identical leg posted on two dates -> duplicate voucher
  const dupVoucherRows = result.flaggedTxns
    .filter((t) => t.matches.some((m) => m.ruleId === "duplicate_voucher"))
    .map((t) => t.rowIndex);
  assert.deepEqual(dupVoucherRows, [7, 8]);

  // Payment to DIRECTOR -> related party keyword rule
  const relatedRows = result.flaggedTxns
    .filter((t) => t.matches.some((m) => m.ruleId === "related_party"))
    .map((t) => t.rowIndex);
  assert.deepEqual(relatedRows, [9]);

  // Top parties prefer ledger column
  assert.equal(result.topParties[0].narration, "Shree Traders");
});

test("SAP multi-line document is not flagged as duplicate invoice; duplicate bill across docs is", () => {
  const mapping = detectLedgerColumns(sapRows);
  const txns = normalizeLedgerRows(sapRows, mapping);
  const result = screenTransactions(txns, getDefaultLedgerRules());

  const dupRefRows = result.flaggedTxns
    .filter((t) => t.matches.some((m) => m.ruleId === "duplicate_invoice"))
    .map((t) => t.rowIndex);
  // Rows 6 & 7 are two lines of the same document (5100001234) with INV-9001,
  // row 8 is a second document (5100009999) with the same reference.
  assert.deepEqual(dupRefRows, [6, 7, 8]);

  // No duplicate-voucher hits for the legitimate multi-line document
  const dupVoucherHits = result.txns.filter((t) => t.matches.some((m) => m.ruleId === "duplicate_voucher"));
  assert.equal(dupVoucherHits.length, 0);
});

test("SAP technical field names and account names are mapped", () => {
  const sapDetailedRows = [
    [
      "BUKRS",
      "HKONT",
      "Account Name",
      "BELNR",
      "GJAHR",
      "BUDAT",
      "BLART",
      "XBLNR",
      "SGTXT",
      "SHKZG",
      "DMBTR",
      "USNAM",
    ],
    ["1000", "400100", "Purchases - Domestic", "100000001", "2025", "01.04.2025", "KR", "INV-1", "Purchase booking", "S", "1.234,56", "JDOE"],
    ["2000", "400100", "Purchases - Domestic", "100000001", "2025", "01.04.2025", "KR", "INV-1", "Purchase booking", "S", "1.234,56", "JDOE"],
  ];
  const mapping = detectLedgerColumns(sapDetailedRows);
  assert.equal(mapping.headerRowIndex, 0);
  assert.equal(mapping.companyCodeCol, 0);
  assert.equal(mapping.ledgerCol, 1);
  assert.equal(mapping.accountNameCol, 2);
  assert.equal(mapping.voucherNoCol, 3);
  assert.equal(mapping.fiscalYearCol, 4);
  assert.equal(mapping.dateCol, 5);
  assert.equal(mapping.voucherTypeCol, 6);
  assert.equal(mapping.refCol, 7);
  assert.equal(mapping.narrationCol, 8);
  assert.equal(mapping.drcrCol, 9);
  assert.equal(mapping.amountCol, 10);
  assert.equal(mapping.userNameCol, 11);

  const txns = normalizeLedgerRows(sapDetailedRows, mapping);
  assert.equal(txns.length, 2);
  assert.equal(txns[0].ledger, "400100");
  assert.equal(txns[0].accountName, "Purchases - Domestic");
  assert.equal(txns[0].companyCode, "1000");
  assert.equal(txns[0].fiscalYear, "2025");
  assert.equal(txns[0].debit, 1234.56);

  // Same reference/document number in two different company codes is NOT a duplicate.
  const result = screenTransactions(txns, getDefaultLedgerRules());
  assert.equal(result.kpis.flaggedCount, 0);

  // Top parties label combines account code + name.
  assert.equal(result.topParties[0].narration, "400100 - Purchases - Domestic");
});

test("SAP duplicate checks are scoped by company code and fiscal year", () => {
  const rows = [
    ["Company Code", "G/L Account", "Document Number", "Fiscal Year", "Posting Date", "Document Type", "Reference", "Text", "Debit/Credit Indicator", "Amount in Local Currency"],
    ["1000", "400100", "100000001", "2025", "01.04.2025", "KR", "INV-500", "Purchase A", "S", "1,000.00"],
    ["1000", "400100", "100000002", "2025", "02.04.2025", "KR", "INV-500", "Purchase A duplicate", "S", "1,000.00"],
    ["2000", "400100", "100000001", "2025", "01.04.2025", "KR", "INV-500", "Same doc no other company", "S", "1,000.00"],
  ];
  const mapping = detectLedgerColumns(rows);
  const txns = normalizeLedgerRows(rows, mapping);
  const result = screenTransactions(txns, getDefaultLedgerRules());

  // Within company 1000, INV-500 appears on two documents -> flagged.
  const dupRefRows = result.flaggedTxns
    .filter((t) => t.matches.some((m) => m.ruleId === "duplicate_invoice"))
    .map((t) => t.rowIndex);
  assert.deepEqual(dupRefRows, [2, 3]);
});

test("header signature + profile matching", () => {
  const mapping = detectLedgerColumns(tallyRows);
  const signature = computeHeaderSignature(tallyRows, mapping.headerRowIndex);
  assert.match(signature, /^h[0-9a-f]{8}$/);
  assert.equal(signature, computeHeaderSignature(tallyRows, mapping.headerRowIndex));

  const profiles = [
    {
      id: "prof_1",
      name: "Tally Sales Ledger",
      signature,
      createdAt: "2026-01-01T00:00:00.000Z",
      mapping,
    },
  ];
  assert.equal(findMatchingProfile(profiles, tallyRows, mapping.headerRowIndex)?.name, "Tally Sales Ledger");
  assert.equal(findMatchingProfile(profiles, sapRows, 4), null);
});

test("parseTabDelimited parses SAP ALV text exports", () => {
  const rows = parseTabDelimited(
    "\uFEFFDate\tVoucher No.\tAmount\tText\n01-04-2024\tV-1\t1,000.00\t\"Sale, domestic\"\n",
  );
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ["Date", "Voucher No.", "Amount", "Text"]);
  assert.deepEqual(rows[1], ["01-04-2024", "V-1", "1,000.00", "Sale, domestic"]);
});

test("weekend_entry rule flags Saturday/Sunday postings and respects opt-in", () => {
  const mapping = detectLedgerColumns(sapRows);
  const txns = normalizeLedgerRows(sapRows, mapping);

  // Disabled by default
  const defaults = screenTransactions(txns, getDefaultLedgerRules());
  assert.equal(defaults.txns.some((t) => t.matches.some((m) => m.ruleId === "weekend_posting")), false);

  const rules = getDefaultLedgerRules().map((r) =>
    r.id === "weekend_posting" ? { ...r, enabled: true } : r,
  );
  const result = screenTransactions(txns, rules);
  const weekendRows = result.txns
    .filter((t) => t.matches.some((m) => m.ruleId === "weekend_posting"))
    .map((t) => t.rowIndex);
  // 05.04.2025 is Saturday, 06.04.2025 is Sunday.
  assert.deepEqual(weekendRows, [9, 10]);
  const match = result.txns.find((t) => t.rowIndex === 9).matches.find((m) => m.ruleId === "weekend_posting");
  assert.match(match.reason, /Saturday/);
});

test("buildVoucherSummary collapses multi-line SAP documents", () => {
  const mapping = detectLedgerColumns(sapRows);
  const txns = normalizeLedgerRows(sapRows, mapping);
  const result = screenTransactions(txns, getDefaultLedgerRules());
  const summary = buildVoucherSummary(result.txns);

  assert.equal(summary.length, 4);
  const first = summary.find((v) => v.voucherNo === "5100001234");
  assert.ok(first);
  assert.equal(first.lineCount, 2);
  assert.equal(first.debitTotal, 1734.56);
  assert.equal(first.creditTotal, 0);
  assert.equal(first.party, "400100");
  assert.equal(first.companyCode, "1000");
  assert.equal(first.fiscalYear, "2025");
  assert.equal(first.flaggedCount, 2);
  assert.equal(first.highestSeverity, "high");

  const payment = summary.find((v) => v.voucherNo === "5100001240");
  assert.ok(payment);
  assert.equal(payment.lineCount, 1);
  assert.equal(payment.creditTotal, 1734.56);
  assert.equal(payment.debitTotal, 0);
  assert.equal(payment.flaggedCount, 0);

  // Flagged vouchers sort before clean ones.
  assert.equal(summary[0].voucherNo, "5100001234");
});

test("SAP ALV summary/group rows are skipped cleanly", () => {
  const rows = [
    ["Company Code", "G/L Account", "Document Number", "Fiscal Year", "Posting Date", "Text", "Debit/Credit Indicator", "Amount in Local Currency"],
    ["1000", "400100", "100000001", "2025", "01.04.2025", "Purchase", "S", "1.000,00"],
    ["1000", "400100", "100000002", "2025", "02.04.2025", "Purchase 2", "S", "2.000,00"],
    ["", "", "", "", "", "Overall Result", "", "3.000,00"],
    ["", "", "", "", "", "Selected items", "", "3.000,00"],
    ["", "", "", "", "", "Subtotal", "", "3.000,00"],
    ["", "", "", "", "", "*+", "", ""],
    ["", "400100", "", "", "", "Group total without date or voucher", "S", "3.000,00"],
  ];
  const mapping = detectLedgerColumns(rows);
  const { txns, skipped } = normalizeLedgerRowsDetailed(rows, mapping);
  assert.equal(txns.length, 2);
  const reasons = skipped.map((s) => s.reason);
  assert.equal(reasons.filter((r) => r === "Summary / total row").length, 4);
  assert.equal(reasons.filter((r) => r === "Missing date and voucher no").length, 1);
});
