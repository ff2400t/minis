/**
 * Pure Bank Statement Cash-Flow & End-Use / Diversion Screener Engine.
 * Zero DOM dependencies — can be used in browser or tested directly in Node.js.
 *
 * Shared parsing and rule evaluation live in `transaction-screener-engine.js`;
 * this module adds the bank-statement preset, column detection and normalizer.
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
 * @typedef {Object} ColumnMapping
 * @property {number} headerRowIndex
 * @property {number} dateCol
 * @property {number} narrationCol
 * @property {number} debitCol
 * @property {number} creditCol
 * @property {number} amountCol - Optional single amount column when debit/credit are combined
 * @property {number} drcrCol - Optional Dr/Cr indicator column
 * @property {number} balanceCol
 * @property {number} refCol
 */

/** @returns {ScreenerRule[]} */
export function getDefaultRules() {
  return [
    {
      id: "related_party",
      name: "Related Party / Group / Sister Concern",
      enabled: true,
      severity: "high",
      category: "Diversion / Related Party",
      type: "keyword",
      direction: "all",
      minAmount: 0,
      keywords: "SISTER, GROUP, HOLDINGS, ASSOCIATES, DIRECTOR, PROPRIETOR, PARTNER, RELATIVE, PROMOTER",
      matchMode: "any",
      description: "Flags transfers to/from related parties, directors, or group entities. Add client-specific party names here.",
    },
    {
      id: "cash_withdrawal",
      name: "High-Value Cash Withdrawals",
      enabled: true,
      severity: "high",
      category: "Cash Withdrawal",
      type: "cash_threshold",
      direction: "debit",
      minAmount: 50000,
      keywords: "CASH, ATM, SELF, WDL, CHQ PAID SELF, WITHDRAWAL",
      matchMode: "any",
      description: "Flags cash withdrawals at or above the threshold (default ₹50,000).",
    },
    {
      id: "round_tripping",
      name: "Potential Round-Tripping (In & Out Match)",
      enabled: true,
      severity: "high",
      category: "Round-Tripping",
      type: "round_tripping",
      direction: "all",
      minAmount: 100000,
      windowDays: 1,
      tolerancePct: 1,
      description: "Flags matching/near-matching Credit & Debit amounts within the configured day window.",
    },
    {
      id: "cheque_bounce_penal",
      name: "Cheque Return / Bounce / Penal Charges",
      enabled: true,
      severity: "high",
      category: "Statutory / Default",
      type: "keyword",
      direction: "all",
      minAmount: 0,
      keywords: "BOUNCE, CHQ RET, CHEQUE RET, INSUFFICIENT, PENAL, OVERDUE, ECS RET, NACH RET, DISHONOUR, RETURN CHG",
      matchMode: "any",
      description: "Flags cheque returns, ECS/NACH bounces, and penal interest/default charges.",
    },
    {
      id: "non_business_outflow",
      name: "Non-Business / Personal / Capital Market Outflows",
      enabled: true,
      severity: "medium",
      category: "End-Use Diversion",
      type: "keyword",
      direction: "debit",
      minAmount: 10000,
      keywords: "MUTUAL FUND, DEMAT, BROKING, ZERODHA, GROWW, SHARE, JEWELLERY, CREDIT CARD, PERSONAL, CRYPTO, CLUB, HOLIDAY",
      matchMode: "any",
      description: "Flags outflows from CC/OD/TRA accounts toward investments, credit cards, or personal expenses.",
    },
    {
      id: "round_figure",
      name: "Round-Figure High-Value Transfers",
      enabled: true,
      severity: "medium",
      category: "Round-Figure",
      type: "round_figure",
      direction: "all",
      minAmount: 100000,
      multipleOf: 100000,
      description: "Flags exact multiples of ₹1,00,000 (or configured unit) above the minimum threshold.",
    },
    {
      id: "high_value_txn",
      name: "Large Single-Transaction Alert",
      enabled: true,
      severity: "medium",
      category: "High Value",
      type: "high_value",
      direction: "all",
      minAmount: 2500000,
      description: "Flags any single debit or credit at or above ₹25,00,000 for vouching.",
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
      description: "Tags statutory & tax payments for quick ASM compliance verification.",
    },
  ];
}

/**
 * Auto-detect the header row and column indices from a raw 2D sheet matrix.
 * @param {any[][]} rows
 * @returns {ColumnMapping}
 */
export function detectColumns(rows) {
  let headerRowIndex = 0;
  let bestScore = -1;

  const limit = Math.min(rows.length, 40);
  for (let r = 0; r < limit; r++) {
    const row = rows[r] || [];
    const cells = row.map((c) => String(c ?? "").trim().toLowerCase());
    let score = 0;
    if (cells.some((c) => /\b(date|txn\s*date|tran\s*date|value\s*date|posting\s*date)\b/.test(c))) score += 2;
    if (cells.some((c) => /(narration|particulars|description|remarks|details|transaction\s*remarks)/.test(c))) score += 2;
    if (cells.some((c) => /(debit|withdrawal|dr\s*amt|paid\s*out)/.test(c))) score += 2;
    if (cells.some((c) => /(credit|deposit|cr\s*amt|paid\s*in)/.test(c))) score += 2;
    if (cells.some((c) => /(balance|closing|running\s*bal)/.test(c))) score += 1;
    if (cells.some((c) => /(amount|amt)/.test(c))) score += 1;

    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = r;
    }
  }

  const headerRow = (rows[headerRowIndex] || []).map((c) => String(c ?? "").trim().toLowerCase());

  const findCol = (patterns, excludeIdx = new Set()) => {
    for (const pat of patterns) {
      const idx = headerRow.findIndex((h, i) => !excludeIdx.has(i) && pat.test(h));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const used = new Set();
  const dateCol = findCol([/^(txn|tran|transaction)?\s*date$/, /value\s*date/, /date/], used);
  if (dateCol !== -1) used.add(dateCol);

  const narrationCol = findCol([/narration/, /particulars/, /description/, /transaction\s*remarks/, /remarks/, /details/], used);
  if (narrationCol !== -1) used.add(narrationCol);

  const debitCol = findCol([/debit/, /withdrawal/, /\bdr\.?\s*(amount|amt)?\b/], used);
  if (debitCol !== -1) used.add(debitCol);

  const creditCol = findCol([/credit/, /deposit/, /\bcr\.?\s*(amount|amt)?\b/], used);
  if (creditCol !== -1) used.add(creditCol);

  const balanceCol = findCol([/balance/, /\bbal\b/], used);
  if (balanceCol !== -1) used.add(balanceCol);

  const refCol = findCol([/chq|cheque|ref|utr|instrument|voucher/], used);
  if (refCol !== -1) used.add(refCol);

  let amountCol = -1;
  let drcrCol = -1;
  if (debitCol === -1 && creditCol === -1) {
    amountCol = findCol([/amount/, /\bamt\b/], used);
    if (amountCol !== -1) used.add(amountCol);
    drcrCol = findCol([/dr\s*\/?\s*cr/, /type/, /txn\s*type/], used);
  }

  return {
    headerRowIndex,
    dateCol,
    narrationCol,
    debitCol,
    creditCol,
    amountCol,
    drcrCol,
    balanceCol,
    refCol,
  };
}

/**
 * Normalize raw sheet rows into structured bank transactions using the given ColumnMapping.
 * Skips blank rows and repeated header / opening-closing summary lines without amounts.
 * @param {any[][]} rows
 * @param {ColumnMapping} mapping
 * @returns {NormalizedTxn[]}
 */
export function normalizeTransactions(rows, mapping) {
  /** @type {NormalizedTxn[]} */
  const txns = [];

  for (let i = mapping.headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === "")) {
      continue;
    }

    const rawDate = mapping.dateCol >= 0 ? row[mapping.dateCol] : "";
    const narration = mapping.narrationCol >= 0 ? String(row[mapping.narrationCol] ?? "").trim() : "";
    const refNo = mapping.refCol >= 0 ? String(row[mapping.refCol] ?? "").trim() : "";

    // Skip repeated page-break header rows
    if (
      mapping.narrationCol >= 0 &&
      /^(narration|particulars|description)$/i.test(narration) &&
      mapping.dateCol >= 0 &&
      /date/i.test(String(rawDate ?? ""))
    ) {
      continue;
    }

    let debit = 0;
    let credit = 0;

    if (mapping.debitCol >= 0 || mapping.creditCol >= 0) {
      const dParsed = mapping.debitCol >= 0 ? parseAmountCell(row[mapping.debitCol]) : { value: null };
      const cParsed = mapping.creditCol >= 0 ? parseAmountCell(row[mapping.creditCol]) : { value: null };
      debit = dParsed.value !== null ? Math.abs(dParsed.value) : 0;
      credit = cParsed.value !== null ? Math.abs(cParsed.value) : 0;
    } else if (mapping.amountCol >= 0) {
      const aParsed = parseAmountCell(row[mapping.amountCol]);
      if (aParsed.value !== null) {
        const drcrRaw = mapping.drcrCol >= 0 ? String(row[mapping.drcrCol] ?? "").trim().toUpperCase() : "";
        const indicator = aParsed.drcr || (drcrRaw.startsWith("DR") || drcrRaw === "D" ? "DR" : drcrRaw.startsWith("CR") || drcrRaw === "C" ? "CR" : null);
        if (indicator === "DR") {
          debit = Math.abs(aParsed.value);
        } else if (indicator === "CR") {
          credit = Math.abs(aParsed.value);
        } else if (aParsed.value < 0) {
          debit = Math.abs(aParsed.value);
        } else {
          credit = Math.abs(aParsed.value);
        }
      }
    }

    // Skip summary/footer rows that have neither debit nor credit
    if (debit === 0 && credit === 0) {
      continue;
    }

    // Skip obvious Total / Grand Total rows
    if (/^(total|grand\s*total|sub\s*total|closing\s*balance|opening\s*balance)\b/i.test(narration)) {
      continue;
    }

    const balParsed = mapping.balanceCol >= 0 ? parseAmountCell(row[mapping.balanceCol]) : { value: null, drcr: null };
    let balance = balParsed.value;
    if (balance !== null && balParsed.drcr === "DR" && balance > 0) {
      balance = -balance;
    }

    const dateInfo = parseDateCell(rawDate);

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
      matches: [],
      highestSeverity: null,
    });
  }

  return txns;
}
