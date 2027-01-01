/**
 * Pure Ledger Screener Engine for Tally / SAP / generic ledger exports.
 * Zero DOM dependencies — usable in the browser or directly in Node.js tests.
 *
 * Handles column detection, normalization, mapping profiles, diagnostics and
 * ledger-specific rule presets on top of the shared transaction screener engine.
 */
import {
  parseAmountCell,
  parseDateCell,
  formatINR,
  screenTransactions,
} from "./transaction-screener-engine.js";

export { parseAmountCell, parseDateCell, formatINR, screenTransactions };

/**
 * @typedef {import("./transaction-screener-engine.js").ScreenerRule} ScreenerRule
 * @typedef {import("./transaction-screener-engine.js").NormalizedTxn} NormalizedTxn
 *
 * @typedef {Object} LedgerColumnMapping
 * @property {number} headerRowIndex
 * @property {number} dateCol
 * @property {number} voucherNoCol
 * @property {number} voucherTypeCol
 * @property {number} ledgerCol
 * @property {number} narrationCol
 * @property {number} refCol
 * @property {number} debitCol
 * @property {number} creditCol
 * @property {number} amountCol - Optional single amount column (SAP style)
 * @property {number} drcrCol - Optional Dr/Cr indicator column (SAP S/H or D/C)
 * @property {number} balanceCol
 * @property {number} companyCodeCol - Optional SAP Company Code (BUKRS)
 * @property {number} fiscalYearCol - Optional SAP Fiscal Year (GJAHR)
 * @property {number} accountNameCol - Optional G/L account / ledger description
 * @property {number} userNameCol - Optional user / posted-by (USNAM)
 *
 * @typedef {Object} LedgerMappingProfile
 * @property {string} id
 * @property {string} name
 * @property {string} signature
 * @property {string} createdAt
 * @property {LedgerColumnMapping} mapping
 *
 * @typedef {Object} SkippedRow
 * @property {number} rowIndex
 * @property {string} reason
 */

/** @type {Record<string, RegExp[]>} */
const LEDGER_HEADER_PATTERNS = {
  companyCode: [
    /^company\s*code$/,
    /^co\.?\s*code$/,
    /^co\.?\s*cd\.?$/,
    /^bukrs$/,
  ],
  fiscalYear: [
    /^fiscal\s*year$/,
    /^fiscal\s*yr\.?$/,
    /^financial\s*year$/,
    /^year$/,
    /^fy$/,
    /^gjahr$/,
  ],
  date: [
    /^(voucher|txn|tran|transaction|posting|post\.?|entry)\s*date$/,
    /^budat$/,
    /^date$/,
    /^bldat$/,
    /\bdate$/,
  ],
  voucherNo: [
    /^(voucher|doc\.?|document|entry)\s*(no\.?|number|num|#)$/,
    /^(voucher|doc\.?|document|entry)\s*(no\.?|number|num|#)/,
    /^(inv(oice)?|bill)\s*(no\.?|number|num|#)$/,
    /^belnr$/,
  ],
  voucherType: [
    /^voucher\s*type(\s*name)?$/,
    /^(doc\.?|document)\s*type$/,
    /^blart$/,
    /^type$/,
  ],
  ledger: [
    /^party'?s?\s*(a\/?c\s*)?name$/,
    /^party'?s?\s*a\/?c$/,
    /^party\s*name$/,
    /^ledger(\s*name)?$/,
    /^(vendor|customer|supplier)\s*name$/,
    /^g\/?l\s*account\s*code$/,
    /^account\s*code$/,
    /^g\/?l\s*(account|acct)$/,
    /^gl\s*(account|acct)$/,
    /^hkont$/,
    /^saknr$/,
  ],
  accountName: [
    /^g\/?l\s*account\s*name$/,
    /^g\/?l\s*acct\s*name$/,
    /^g\/?l\s*(account\s*)?description$/,
    /^account\s*(name|description)$/,
    /^name\s*of\s*(g\/?l\s*)?account$/,
  ],
  narration: [
    /^narration$/,
    /^particulars$/,
    /^transaction\s*(remarks|description|narrative)$/,
    /^description$/,
    /^remarks$/,
    /^details$/,
    /^item\s*text$/,
    /^document\s*header\s*text$/,
    /^text$/,
    /^sgtxt$/,
    /^bktxt$/,
  ],
  ref: [
    /^reference$/,
    /^ref(\.?\s*no\.?)?$/,
    /^reference\s*(no\.?|number)?$/,
    /^(bill|invoice)\s*(no\.?|number|num|#)$/,
    /bill\s*(no\.?|number)|invoice\s*(no\.?|number)/,
    /^(bill|invoice)$/,
    /^xblnr$/,
    /^zuonr$/,
    /^assignment$/,
    /challan|chq|cheque|utr|instrument/,
  ],
  drcr: [
    /debit\s*\/?\s*credit\s*(indicator|ind\.?)?/,
    /^d\s*\/\s*c$/,
    /^dr\s*\/?\s*cr$/,
    /^drcr$/,
    /^dc$/,
    /^shkzg$/,
  ],
  debit: [
    /^debit\s*(amount|amt)?$/,
    /^debit/,
    /\bdr\.?\s*(amount|amt)?\b/,
    /^withdrawal/,
  ],
  credit: [
    /^credit\s*(amount|amt)?$/,
    /^credit/,
    /\bcr\.?\s*(amount|amt)?\b/,
    /^deposit/,
  ],
  amount: [
    /^amount\s*in\s*(local|doc|document|company|currency|inr|rs)/,
    /^dmbtr$/,
    /^wrbtr$/,
    /^amount$/,
    /^amt$/,
    /amount|amt/,
  ],
  balance: [
    /^balance$/,
    /balance/,
    /\bbal\b/,
    /closing\s*bal/,
  ],
  userName: [
    /^user\s*name$/,
    /^user$/,
    /^posted\s*by$/,
    /^entered\s*by$/,
    /^created\s*by$/,
    /^usnam$/,
  ],
};

/** @type {Record<string, number>} */
const LEDGER_HEADER_WEIGHTS = {
  companyCode: 1,
  fiscalYear: 1,
  date: 2,
  voucherNo: 2,
  voucherType: 1,
  ledger: 2,
  accountName: 1,
  narration: 2,
  ref: 1,
  drcr: 1,
  debit: 2,
  credit: 2,
  amount: 1,
  balance: 1,
  userName: 1,
};

/** @returns {ScreenerRule[]} */
export function getDefaultLedgerRules() {
  return [
    {
      id: "related_party",
      name: "Related Party / Director / Group",
      enabled: true,
      severity: "high",
      category: "Related Party",
      type: "keyword",
      direction: "all",
      minAmount: 0,
      keywords: "SISTER, GROUP, HOLDINGS, ASSOCIATES, DIRECTOR, PROPRIETOR, PARTNER, RELATIVE, PROMOTER",
      matchMode: "any",
      description: "Flags ledger lines mentioning related parties, directors, or group entities. Add client-specific names here.",
    },
    {
      id: "cash_ledger",
      name: "Cash Purchases / Cash Expenses",
      enabled: true,
      severity: "high",
      category: "Cash Transactions",
      type: "keyword",
      direction: "debit",
      minAmount: 10000,
      keywords: "CASH PURCHASE, CASH PAID, CASH EXP, CASH",
      matchMode: "any",
      description: "Flags cash purchases/expenses at or above ₹10,000.",
    },
    {
      id: "duplicate_invoice",
      name: "Duplicate Invoice / Bill Reference",
      enabled: true,
      severity: "high",
      category: "Duplicate Posting",
      type: "duplicate_ref",
      direction: "all",
      minAmount: 0,
      description: "Flags the same bill/invoice reference posted on more than one voucher on the same side. Multiple lines in one SAP document are allowed.",
    },
    {
      id: "duplicate_voucher",
      name: "Duplicate Voucher Entry",
      enabled: true,
      severity: "high",
      category: "Duplicate Posting",
      type: "duplicate_voucher",
      direction: "all",
      minAmount: 0,
      description: "Flags identical voucher legs (same voucher no, type, party and amount) appearing more than once.",
    },
    {
      id: "round_figure",
      name: "Round-Figure High-Value Entries",
      enabled: true,
      severity: "medium",
      category: "Round-Figure",
      type: "round_figure",
      direction: "all",
      minAmount: 100000,
      multipleOf: 100000,
      description: "Flags exact multiples of ₹1,00,000 above the minimum threshold.",
    },
    {
      id: "high_value_voucher",
      name: "Large Voucher Line",
      enabled: true,
      severity: "medium",
      category: "High Value",
      type: "high_value",
      direction: "all",
      minAmount: 500000,
      description: "Flags any single ledger line at or above ₹5,00,000 for vouching.",
    },
    {
      id: "statutory_dues",
      name: "Statutory & Tax Payments (GST / TDS / PF)",
      enabled: true,
      severity: "info",
      category: "Statutory Compliance",
      type: "keyword",
      direction: "debit",
      minAmount: 0,
      keywords: "GST, CGST, SGST, IGST, TDS, INCOME TAX, ADVANCE TAX, EPF, PF, ESIC, CHALLAN, NSDL, TIN, CBDT, CBIC",
      matchMode: "any",
      description: "Tags statutory & tax payments for quick compliance verification.",
    },
    {
      id: "manual_adjustment",
      name: "Manual / Journal / Adjustment Entries",
      enabled: true,
      severity: "info",
      category: "Manual Journals",
      type: "keyword",
      direction: "all",
      minAmount: 0,
      keywords: "JOURNAL, JV, MANUAL, ADJUSTMENT, SUSPENSE, ROUND OFF, REVERSAL",
      matchMode: "any",
      description: "Tags manual journal / adjustment / reversal entries for audit scrutiny.",
    },
    {
      id: "same_amount_date",
      name: "Same Amount on Same Date",
      enabled: false,
      severity: "medium",
      category: "Possible Split / Duplicate",
      type: "same_amount_date",
      direction: "all",
      minAmount: 100000,
      description: "Flags multiple entries with the exact same amount and direction on the same date. Opt-in — can be noisy for salaries/GST.",
    },
    {
      id: "weekend_posting",
      name: "Weekend Posting",
      enabled: false,
      severity: "medium",
      category: "Cut-off / Timing",
      type: "weekend_entry",
      direction: "all",
      minAmount: 0,
      description: "Flags entries posted on Saturday or Sunday. Opt-in — useful for cut-off testing, but some businesses post on weekends.",
    },
    {
      id: "round_tripping",
      name: "Circular / Round-Tripping (Dr & Cr Match)",
      enabled: false,
      severity: "high",
      category: "Round-Tripping",
      type: "round_tripping",
      direction: "all",
      minAmount: 100000,
      windowDays: 7,
      tolerancePct: 1,
      description: "Flags matching debit & credit amounts within the day window. Opt-in — payment vs invoice in a party ledger will often match.",
    },
  ];
}

/**
 * Normalize a header cell for matching/signature purposes.
 * @param {any} cell
 * @returns {string}
 */
function normalizeHeaderCell(cell) {
  return String(cell ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * True for indicator columns such as "Debit/Credit Indicator" or "D/C".
 * @param {string} header
 * @returns {boolean}
 */
function isIndicatorHeader(header) {
  return /(indicator|debit\s*\/\s*credit|drcr|dr\s*\/\s*cr|^d\s*\/\s*c$)/.test(header);
}

/**
 * Auto-detect the header row and ledger column indices from a raw 2D sheet matrix.
 * Understands Tally ledger exports, SAP ALV/FAGLL03 style exports and generic ledgers.
 * @param {any[][]} rows
 * @returns {LedgerColumnMapping}
 */
export function detectLedgerColumns(rows) {
  let headerRowIndex = 0;
  let bestScore = -1;
  const roles = Object.keys(LEDGER_HEADER_PATTERNS);
  const limit = Math.min(rows.length, 50);

  for (let r = 0; r < limit; r++) {
    const cells = (rows[r] || []).map(normalizeHeaderCell);
    if (cells.filter(Boolean).length < 2) continue;
    let score = 0;
    for (const role of roles) {
      const patterns = LEDGER_HEADER_PATTERNS[role];
      if (cells.some((c) => c && patterns.some((p) => p.test(c)))) {
        score += LEDGER_HEADER_WEIGHTS[role] || 0;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = r;
    }
  }

  const headerRow = (rows[headerRowIndex] || []).map(normalizeHeaderCell);
  const used = new Set();

  /**
   * @param {string} role
   * @param {((header: string) => boolean) | null} [excludeFn]
   * @returns {number}
   */
  const findCol = (role, excludeFn = null) => {
    for (const pat of LEDGER_HEADER_PATTERNS[role]) {
      for (let i = 0; i < headerRow.length; i++) {
        const h = headerRow[i];
        if (!h || used.has(i)) continue;
        if (excludeFn && excludeFn(h)) continue;
        if (pat.test(h)) return i;
      }
    }
    return -1;
  };

  const claim = (/** @type {number} */ col) => {
    if (col !== -1) used.add(col);
    return col;
  };

  const companyCodeCol = claim(findCol("companyCode"));
  const fiscalYearCol = claim(findCol("fiscalYear"));
  const dateCol = claim(findCol("date"));
  const voucherNoCol = claim(findCol("voucherNo"));
  const voucherTypeCol = claim(findCol("voucherType"));
  let ledgerCol = claim(findCol("ledger"));
  let accountNameCol = claim(findCol("accountName"));
  // If only an account name/description column exists (no code), use it as the ledger label.
  if (ledgerCol === -1 && accountNameCol !== -1) {
    ledgerCol = accountNameCol;
    accountNameCol = -1;
  }
  const narrationCol = claim(findCol("narration"));
  const refCol = claim(findCol("ref"));
  const drcrCol = claim(findCol("drcr"));
  const debitCol = claim(findCol("debit", isIndicatorHeader));
  const creditCol = claim(findCol("credit", isIndicatorHeader));

  let amountCol = -1;
  if (debitCol === -1 && creditCol === -1) {
    amountCol = claim(findCol("amount", isIndicatorHeader));
  }
  const balanceCol = claim(findCol("balance"));
  const userNameCol = claim(findCol("userName"));

  return {
    headerRowIndex,
    dateCol,
    voucherNoCol,
    voucherTypeCol,
    ledgerCol,
    narrationCol,
    refCol,
    debitCol,
    creditCol,
    amountCol,
    drcrCol,
    balanceCol,
    companyCodeCol,
    fiscalYearCol,
    accountNameCol,
    userNameCol,
  };
}

/**
 * Resolve a DR/CR side from a parsed amount suffix and/or an indicator cell.
 * Supports SAP S (Soll/Debit) and H (Haben/Credit) indicators.
 * @param {'DR' | 'CR' | null} parsedDrcr
 * @param {any} rawCell
 * @returns {'DR' | 'CR' | null}
 */
function resolveDrcrIndicator(parsedDrcr, rawCell) {
  if (parsedDrcr === "DR" || parsedDrcr === "CR") return parsedDrcr;
  const raw = String(rawCell ?? "").trim().toUpperCase();
  if (!raw) return null;
  if (raw === "S" || raw === "SOLL" || raw === "DR" || raw === "D" || raw === "DEBIT" || raw.startsWith("DR")) {
    return "DR";
  }
  if (raw === "H" || raw === "HABEN" || raw === "CR" || raw === "C" || raw === "CREDIT" || raw.startsWith("CR")) {
    return "CR";
  }
  return null;
}

/**
 * Normalize raw ledger rows using a mapping, returning parsed transactions plus
 * diagnostic details for skipped rows.
 * @param {any[][]} rows
 * @param {LedgerColumnMapping} mapping
 * @returns {{ txns: NormalizedTxn[], skipped: SkippedRow[] }}
 */
export function normalizeLedgerRowsDetailed(rows, mapping) {
  /** @type {NormalizedTxn[]} */
  const txns = [];
  /** @type {SkippedRow[]} */
  const skipped = [];

  const headerCells = (rows[mapping.headerRowIndex] || []).map(normalizeHeaderCell);

  for (let i = mapping.headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === "")) {
      continue;
    }

    const cells = row.map((c) => String(c ?? "").trim());

    // Skip repeated page-break / repeated header rows
    let matchingHeaderCells = 0;
    for (let c = 0; c < Math.min(cells.length, headerCells.length); c++) {
      if (cells[c] && headerCells[c] && normalizeHeaderCell(cells[c]) === headerCells[c]) {
        matchingHeaderCells += 1;
      }
    }
    if (matchingHeaderCells >= 2) {
      skipped.push({ rowIndex: i + 1, reason: "Repeated header row" });
      continue;
    }

    const getCell = (/** @type {number} */ col) => (col >= 0 ? row[col] : "");
    const rawDate = getCell(mapping.dateCol);
    const voucherNo = String(getCell(mapping.voucherNoCol) ?? "").trim();
    const voucherType = String(getCell(mapping.voucherTypeCol) ?? "").trim();
    const ledger = String(getCell(mapping.ledgerCol) ?? "").trim();
    const narration = String(getCell(mapping.narrationCol) ?? "").trim();
    const refNo = String(getCell(mapping.refCol) ?? "").trim();
    const companyCode = String(getCell(mapping.companyCodeCol) ?? "").trim();
    const fiscalYear = String(getCell(mapping.fiscalYearCol) ?? "").trim();
    const accountName = String(getCell(mapping.accountNameCol) ?? "").trim();
    const userName = String(getCell(mapping.userNameCol) ?? "").trim();
    const dateInfo = parseDateCell(rawDate);

    const isSummaryRow = [narration, ledger, voucherNo, dateInfo.dateStr].some((text) => {
      const t = String(text ?? "").trim();
      if (!t) return false;
      return (
        /^(total|grand\s*total|sub\s*total|subtotal|overall\s*result|selected\s*items|opening\s*balance|closing\s*balance|carried\s*forward|brought\s*forward|balance\s*(c\/f|b\/f))\b/i.test(t) ||
        /^[\s*+]+$/.test(t)
      );
    });
    if (isSummaryRow) {
      skipped.push({ rowIndex: i + 1, reason: "Summary / total row" });
      continue;
    }

    // SAP ALV exports often end with group/summary rows that have an amount but
    // no posting date and no document number.
    if (!dateInfo.dateStr && !voucherNo) {
      skipped.push({ rowIndex: i + 1, reason: "Missing date and voucher no" });
      continue;
    }

    let debit = 0;
    let credit = 0;

    if (mapping.debitCol >= 0 || mapping.creditCol >= 0) {
      const dParsed = mapping.debitCol >= 0 ? parseAmountCell(row[mapping.debitCol]) : { value: null, drcr: null };
      const cParsed = mapping.creditCol >= 0 ? parseAmountCell(row[mapping.creditCol]) : { value: null, drcr: null };
      debit = dParsed.value !== null ? Math.abs(dParsed.value) : 0;
      credit = cParsed.value !== null ? Math.abs(cParsed.value) : 0;
    } else if (mapping.amountCol >= 0) {
      const aParsed = parseAmountCell(row[mapping.amountCol]);
      if (aParsed.value !== null) {
        const indicator = resolveDrcrIndicator(
          aParsed.drcr,
          mapping.drcrCol >= 0 ? row[mapping.drcrCol] : "",
        );
        const val = Math.abs(aParsed.value);
        if (indicator === "DR") {
          debit = val;
        } else if (indicator === "CR") {
          credit = val;
        } else if (aParsed.value < 0) {
          debit = val;
        } else {
          credit = val;
        }
      }
    }

    if (debit === 0 && credit === 0) {
      skipped.push({ rowIndex: i + 1, reason: "No debit/credit amount" });
      continue;
    }

    const balParsed = mapping.balanceCol >= 0 ? parseAmountCell(row[mapping.balanceCol]) : { value: null, drcr: null };
    let balance = balParsed.value;
    if (balance !== null && balParsed.drcr === "DR" && balance > 0) {
      balance = -balance;
    }

    txns.push({
      rowIndex: i + 1,
      dateStr: dateInfo.dateStr,
      timestamp: dateInfo.timestamp,
      monthKey: dateInfo.monthKey,
      narration,
      refNo,
      debit,
      credit,
      balance,
      voucherNo,
      voucherType,
      ledger,
      accountName,
      companyCode,
      fiscalYear,
      userName,
      matches: [],
      highestSeverity: null,
    });
  }

  return { txns, skipped };
}

/**
 * Convenience wrapper returning only normalized ledger rows.
 * @param {any[][]} rows
 * @param {LedgerColumnMapping} mapping
 * @returns {NormalizedTxn[]}
 */
export function normalizeLedgerRows(rows, mapping) {
  return normalizeLedgerRowsDetailed(rows, mapping).txns;
}

/**
 * @typedef {Object} VoucherSummary
 * @property {string} dateStr
 * @property {string} companyCode
 * @property {string} fiscalYear
 * @property {string} voucherNo
 * @property {string} voucherType
 * @property {string} party
 * @property {number} lineCount
 * @property {number} debitTotal
 * @property {number} creditTotal
 * @property {number} flaggedCount
 * @property {'high' | 'medium' | 'info' | null} highestSeverity
 */

/** @param {NormalizedTxn} txn */
function getPartyLabel(txn) {
  const ledger = String(txn.ledger || "").trim();
  const accountName = String(txn.accountName || "").trim();
  if (ledger && accountName) return `${ledger} - ${accountName}`;
  return ledger || accountName || "";
}

/**
 * Group normalized transactions into voucher-level summaries. Multi-line SAP
 * documents (same company/fiscal year/voucher/type/date) collapse into one row.
 * Rows without a voucher number stay individual (keyed by row number).
 * @param {NormalizedTxn[]} txns
 * @returns {VoucherSummary[]}
 */
export function buildVoucherSummary(txns) {
  const SEVERITY_RANK = { high: 3, medium: 2, info: 1 };
  /** @type {Map<string, { dateStr: string, companyCode: string, fiscalYear: string, voucherNo: string, voucherType: string, parties: Set<string>, lineCount: number, debitTotal: number, creditTotal: number, flaggedCount: number, highestSeverity: 'high' | 'medium' | 'info' | null }>} */
  const groups = new Map();

  for (const txn of txns) {
    const vno = String(txn.voucherNo || "").trim();
    const key = vno
      ? [
          String(txn.companyCode || "").trim().toUpperCase(),
          String(txn.fiscalYear || "").trim().toUpperCase(),
          vno.toUpperCase(),
          String(txn.voucherType || "").trim().toUpperCase(),
          txn.dateStr || "",
        ].join("|")
      : `row:${txn.rowIndex}`;

    let group = groups.get(key);
    if (!group) {
      group = {
        dateStr: txn.dateStr || "",
        companyCode: String(txn.companyCode || "").trim(),
        fiscalYear: String(txn.fiscalYear || "").trim(),
        voucherNo: vno,
        voucherType: String(txn.voucherType || "").trim(),
        parties: new Set(),
        lineCount: 0,
        debitTotal: 0,
        creditTotal: 0,
        flaggedCount: 0,
        highestSeverity: null,
      };
      groups.set(key, group);
    }
    const party = getPartyLabel(txn);
    if (party) group.parties.add(party);
    group.lineCount += 1;
    group.debitTotal += txn.debit;
    group.creditTotal += txn.credit;
    if (txn.matches.length > 0) group.flaggedCount += 1;
    if (txn.highestSeverity) {
      if (
        !group.highestSeverity ||
        SEVERITY_RANK[txn.highestSeverity] > SEVERITY_RANK[group.highestSeverity]
      ) {
        group.highestSeverity = txn.highestSeverity;
      }
    }
  }

  const summaries = Array.from(groups.values()).map((g) => ({
    dateStr: g.dateStr,
    companyCode: g.companyCode,
    fiscalYear: g.fiscalYear,
    voucherNo: g.voucherNo,
    voucherType: g.voucherType,
    party: Array.from(g.parties).join(", "),
    lineCount: g.lineCount,
    debitTotal: g.debitTotal,
    creditTotal: g.creditTotal,
    flaggedCount: g.flaggedCount,
    highestSeverity: g.highestSeverity,
  }));

  return summaries.sort((a, b) => {
    if (b.flaggedCount !== a.flaggedCount) return b.flaggedCount - a.flaggedCount;
    if (a.dateStr !== b.dateStr) return a.dateStr < b.dateStr ? 1 : -1;
    return a.voucherNo.localeCompare(b.voucherNo);
  });
}

/**
 * Compute parsing diagnostics for the UI/workbook: totals, net, distinct
 * vouchers, skipped rows and unparsed dates.
 * @param {NormalizedTxn[]} txns
 * @param {SkippedRow[]} [skipped]
 */
export function analyzeLedgerTxns(txns, skipped = []) {
  let totalDebit = 0;
  let totalCredit = 0;
  let unparsedDateCount = 0;
  /** @type {Set<string>} */
  const voucherKeys = new Set();

  for (const txn of txns) {
    totalDebit += txn.debit;
    totalCredit += txn.credit;
    if (txn.timestamp === null) unparsedDateCount += 1;

    const vno = String(txn.voucherNo || "").trim().toUpperCase();
    if (vno) {
      voucherKeys.add([
        String(txn.companyCode || "").trim().toUpperCase(),
        String(txn.fiscalYear || "").trim().toUpperCase(),
        vno,
        String(txn.voucherType || "").trim().toUpperCase(),
        txn.dateStr,
      ].join("|"));
    } else {
      voucherKeys.add(`row:${txn.rowIndex}`);
    }
  }

  /** @type {Record<string, number>} */
  const skippedByReason = {};
  for (const s of skipped) {
    skippedByReason[s.reason] = (skippedByReason[s.reason] || 0) + 1;
  }

  const difference = Math.abs(totalDebit - totalCredit);

  return {
    rowCount: txns.length,
    voucherCount: voucherKeys.size,
    totalDebit,
    totalCredit,
    net: totalDebit - totalCredit,
    difference,
    balanced: difference < 0.01,
    unparsedDateCount,
    skippedCount: skipped.length,
    skippedByReason,
  };
}

/**
 * Compute a stable signature for a header row so saved mapping profiles can be
 * matched on future exports with identical column headers.
 * @param {any[][]} rows
 * @param {number} headerRowIndex
 * @returns {string}
 */
export function computeHeaderSignature(rows, headerRowIndex) {
  const raw = (rows[headerRowIndex] || [])
    .map(normalizeHeaderCell)
    .filter(Boolean)
    .join("|");

  // FNV-1a 32-bit hash
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `h${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Find a saved mapping profile whose header signature matches the given rows.
 * @param {LedgerMappingProfile[]} profiles
 * @param {any[][]} rows
 * @param {number} headerRowIndex
 * @returns {LedgerMappingProfile | null}
 */
export function findMatchingProfile(profiles, rows, headerRowIndex) {
  if (!Array.isArray(profiles) || profiles.length === 0) return null;
  const signature = computeHeaderSignature(rows, headerRowIndex);
  return profiles.find((p) => p && p.signature === signature) || null;
}

/**
 * Parse a tab-delimited (or simple quoted-tab) SAP ALV text export into a 2D matrix.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseTabDelimited(text) {
  const clean = String(text ?? "").replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  return lines.map((line) => {
    if (!line.trim()) return [];
    return line.split("\t").map((cell) => {
      const trimmed = cell.trim();
      if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        return trimmed.slice(1, -1).replace(/""/g, '"');
      }
      return trimmed;
    });
  });
}
