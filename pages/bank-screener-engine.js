/**
 * Pure Bank Statement Cash-Flow & End-Use / Diversion Screener Engine.
 * Zero DOM dependencies — can be used in browser or tested directly in Node.js.
 */

/**
 * @typedef {'high' | 'medium' | 'info'} RuleSeverity
 * @typedef {'keyword' | 'cash_threshold' | 'round_figure' | 'round_tripping' | 'high_value'} RuleType
 * @typedef {'all' | 'debit' | 'credit'} TxnDirection
 *
 * @typedef {Object} ScreenerRule
 * @property {string} id
 * @property {string} name
 * @property {boolean} enabled
 * @property {RuleSeverity} severity
 * @property {string} category
 * @property {RuleType} type
 * @property {TxnDirection} direction
 * @property {number} minAmount
 * @property {string} [keywords] - Comma-separated keywords or regex pattern
 * @property {'any' | 'regex'} [matchMode]
 * @property {number} [multipleOf] - For round_figure rules (e.g. 100000)
 * @property {number} [windowDays] - For round_tripping rules
 * @property {number} [tolerancePct] - For round_tripping rules
 * @property {string} [description]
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
 *
 * @typedef {Object} NormalizedTxn
 * @property {number} rowIndex - 1-based original row number
 * @property {string} dateStr - Normalized YYYY-MM-DD or original string
 * @property {number | null} timestamp - Epoch ms if date parsed
 * @property {string} monthKey - YYYY-MM or 'Unknown'
 * @property {string} narration
 * @property {string} refNo
 * @property {number} debit
 * @property {number} credit
 * @property {number | null} balance
 * @property {Array<{ ruleId: string, ruleName: string, severity: RuleSeverity, category: string, reason: string }>} matches
 * @property {RuleSeverity | null} highestSeverity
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
 * Parse an Indian/standard numeric cell value into a finite number (or 0/null).
 * Handles commas ("1,25,000.50"), currency symbols ("₹", "Rs."), parentheses "(12,340)", and trailing "Dr"/"Cr".
 * @param {any} raw
 * @returns {{ value: number | null, drcr: 'DR' | 'CR' | null }}
 */
export function parseAmountCell(raw) {
  if (raw === null || raw === undefined || raw === "") {
    return { value: null, drcr: null };
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? { value: raw, drcr: null } : { value: null, drcr: null };
  }

  let str = String(raw).trim();
  if (!str || str === "-" || str === "--") {
    return { value: null, drcr: null };
  }

  /** @type {'DR' | 'CR' | null} */
  let drcr = null;
  if (/\bdr\.?$/i.test(str)) {
    drcr = "DR";
    str = str.replace(/\bdr\.?$/i, "").trim();
  } else if (/\bcr\.?$/i.test(str)) {
    drcr = "CR";
    str = str.replace(/\bcr\.?$/i, "").trim();
  }

  let negative = false;
  if (str.startsWith("(") && str.endsWith(")")) {
    negative = true;
    str = str.slice(1, -1).trim();
  }

  // Strip currency symbols, spaces, and commas
  str = str.replace(/[₹,\s]/g, "").replace(/^(Rs\.?|INR)/i, "").trim();
  if (!str) return { value: null, drcr };

  const num = Number(str);
  if (!Number.isFinite(num)) {
    return { value: null, drcr };
  }
  return { value: negative ? -num : num, drcr };
}

const MONTH_MAP = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};

/**
 * Format a UTC Date into YYYY-MM-DD and YYYY-MM.
 * @param {Date} dt
 * @returns {{ dateStr: string, timestamp: number, monthKey: string }}
 */
function formatUtcDate(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return {
    dateStr: `${y}-${m}-${d}`,
    timestamp: dt.getTime(),
    monthKey: `${y}-${m}`,
  };
}

/**
 * Parse Excel serial dates or common Indian date strings (DD-MM-YYYY, DD/MM/YYYY, DD-MMM-YY, YYYY-MM-DD).
 * @param {any} raw
 * @returns {{ dateStr: string, timestamp: number | null, monthKey: string }}
 */
export function parseDateCell(raw) {
  if (raw === null || raw === undefined || raw === "") {
    return { dateStr: "", timestamp: null, monthKey: "Unknown" };
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const utc = new Date(Date.UTC(raw.getFullYear(), raw.getMonth(), raw.getDate()));
    return formatUtcDate(utc);
  }

  // Excel serial number (e.g. 45380)
  if (typeof raw === "number" && raw > 20000 && raw < 80000) {
    const epoch = Date.UTC(1899, 11, 30);
    const utc = new Date(epoch + Math.round(raw) * 86400000);
    return formatUtcDate(utc);
  }

  const str = String(raw).trim();
  if (!str) return { dateStr: "", timestamp: null, monthKey: "Unknown" };

  // ISO YYYY-MM-DD
  let m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo, d));
    if (!Number.isNaN(dt.getTime())) return formatUtcDate(dt);
  }

  // DD-MMM-YYYY or DD-MMM-YY (e.g. 01-Apr-2024, 1/Apr/24)
  m = str.match(/^(\d{1,2})[-/\s]([A-Za-z]{3,4})[-/\s](\d{2,4})/);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_MAP[m[2].toLowerCase()];
    let y = Number(m[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    if (mo !== undefined) {
      const dt = new Date(Date.UTC(y, mo, d));
      if (!Number.isNaN(dt.getTime())) return formatUtcDate(dt);
    }
  }

  // DD-MM-YYYY or DD/MM/YYYY or DD-MM-YY (Indian standard)
  m = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]) - 1;
    let y = Number(m[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    if (mo >= 0 && mo <= 11 && d >= 1 && d <= 31) {
      const dt = new Date(Date.UTC(y, mo, d));
      if (!Number.isNaN(dt.getTime())) return formatUtcDate(dt);
    }
  }

  return { dateStr: str, timestamp: null, monthKey: "Unknown" };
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

const SEVERITY_RANK = { high: 3, medium: 2, info: 1 };

/**
 * Compile keyword list or regex string safely.
 * @param {ScreenerRule} rule
 * @returns {{ test: (text: string) => string | null }}
 */
function buildKeywordMatcher(rule) {
  const raw = (rule.keywords || "").trim();
  if (!raw) return { test: () => null };

  if (rule.matchMode === "regex") {
    try {
      const re = new RegExp(raw, "i");
      return {
        test: (text) => {
          const m = text.match(re);
          return m ? `Matched regex "${m[0]}"` : null;
        },
      };
    } catch {
      return { test: () => null };
    }
  }

  const terms = raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  if (terms.length === 0) return { test: () => null };

  return {
    test: (text) => {
      const upper = text.toUpperCase();
      for (const term of terms) {
        if (upper.includes(term.toUpperCase())) {
          return `Keyword "${term}"`;
        }
      }
      return null;
    },
  };
}

/**
 * Check if transaction direction & minimum amount match a rule.
 * @param {NormalizedTxn} txn
 * @param {ScreenerRule} rule
 * @returns {number | null} Effective amount if eligible, else null
 */
function getEligibleAmount(txn, rule) {
  const minAmt = Number(rule.minAmount) || 0;
  if (rule.direction === "debit") {
    return txn.debit > 0 && txn.debit >= minAmt ? txn.debit : null;
  }
  if (rule.direction === "credit") {
    return txn.credit > 0 && txn.credit >= minAmt ? txn.credit : null;
  }
  const amt = Math.max(txn.debit, txn.credit);
  return amt > 0 && amt >= minAmt ? amt : null;
}

/**
 * Format INR number for human-readable match reasons.
 * @param {number} n
 * @returns {string}
 */
export function formatINR(n) {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/**
 * Run all enabled rules against normalized transactions and compute audit summaries.
 * @param {NormalizedTxn[]} inputTxns
 * @param {ScreenerRule[]} rules
 */
export function screenTransactions(inputTxns, rules) {
  // Clone transactions so screening is pure/idempotent
  const txns = inputTxns.map((t) => ({
    ...t,
    matches: /** @type {NormalizedTxn['matches']} */ ([]),
    highestSeverity: /** @type {RuleSeverity | null} */ (null),
  }));

  const enabledRules = rules.filter((r) => r.enabled);

  const addMatch = (txn, rule, reason) => {
    txn.matches.push({
      ruleId: rule.id,
      ruleName: rule.name,
      severity: rule.severity,
      category: rule.category,
      reason,
    });
    if (!txn.highestSeverity || SEVERITY_RANK[rule.severity] > SEVERITY_RANK[txn.highestSeverity]) {
      txn.highestSeverity = rule.severity;
    }
  };

  for (const rule of enabledRules) {
    if (rule.type === "keyword" || rule.type === "cash_threshold") {
      const matcher = buildKeywordMatcher(rule);
      for (const txn of txns) {
        const amt = getEligibleAmount(txn, rule);
        if (amt === null) continue;
        const hit = matcher.test(`${txn.narration} ${txn.refNo}`);
        if (hit) {
          addMatch(txn, rule, hit);
        }
      }
    } else if (rule.type === "round_figure") {
      const mult = Math.max(1, Number(rule.multipleOf) || 100000);
      for (const txn of txns) {
        const amt = getEligibleAmount(txn, rule);
        if (amt === null) continue;
        if (Math.abs(amt % mult) < 0.001) {
          addMatch(txn, rule, `Exact multiple of ₹${formatINR(mult)}`);
        }
      }
    } else if (rule.type === "high_value") {
      for (const txn of txns) {
        const amt = getEligibleAmount(txn, rule);
        if (amt !== null) {
          addMatch(txn, rule, `Amount ₹${formatINR(amt)} >= ₹${formatINR(rule.minAmount)}`);
        }
      }
    } else if (rule.type === "round_tripping") {
      const minAmt = Number(rule.minAmount) || 100000;
      const windowMs = (Number(rule.windowDays) ?? 1) * 86400000;
      const tol = Math.max(0, Number(rule.tolerancePct) ?? 1) / 100;

      const credits = txns.filter((t) => t.credit >= minAmt && t.timestamp !== null);
      const debits = txns.filter((t) => t.debit >= minAmt && t.timestamp !== null);

      const matchedCreditRows = new Set();
      const matchedDebitRows = new Set();

      for (const cr of credits) {
        for (const dr of debits) {
          if (cr.rowIndex === dr.rowIndex) continue;
          const timeDiff = Math.abs(/** @type {number} */ (dr.timestamp) - /** @type {number} */ (cr.timestamp));
          if (timeDiff > windowMs) continue;

          const diff = Math.abs(cr.credit - dr.debit);
          if (diff <= cr.credit * tol) {
            if (!matchedCreditRows.has(cr.rowIndex)) {
              matchedCreditRows.add(cr.rowIndex);
              addMatch(cr, rule, `Matches debit of ₹${formatINR(dr.debit)} on ${dr.dateStr} (Row ${dr.rowIndex})`);
            }
            if (!matchedDebitRows.has(dr.rowIndex)) {
              matchedDebitRows.add(dr.rowIndex);
              addMatch(dr, rule, `Matches credit of ₹${formatINR(cr.credit)} on ${cr.dateStr} (Row ${cr.rowIndex})`);
            }
          }
        }
      }
    }
  }

  // Compute summaries
  let totalCredits = 0;
  let totalDebits = 0;
  let flaggedCount = 0;
  let highSeverityCount = 0;

  /** @type {Map<string, { month: string, credits: number, debits: number, net: number, txns: number, flagged: number, flaggedAmt: number }>} */
  const monthlyMap = new Map();

  /** @type {Map<string, { ruleId: string, ruleName: string, severity: RuleSeverity, category: string, hits: number, debitTotal: number, creditTotal: number }>} */
  const ruleStatsMap = new Map();
  for (const r of enabledRules) {
    ruleStatsMap.set(r.id, {
      ruleId: r.id,
      ruleName: r.name,
      severity: r.severity,
      category: r.category,
      hits: 0,
      debitTotal: 0,
      creditTotal: 0,
    });
  }

  /** @type {Map<string, { narration: string, count: number, totalDebit: number, totalCredit: number }>} */
  const partyMap = new Map();

  for (const txn of txns) {
    totalCredits += txn.credit;
    totalDebits += txn.debit;
    const isFlagged = txn.matches.length > 0;
    if (isFlagged) flaggedCount++;
    if (txn.highestSeverity === "high") highSeverityCount++;

    const mEntry = monthlyMap.get(txn.monthKey) || {
      month: txn.monthKey,
      credits: 0,
      debits: 0,
      net: 0,
      txns: 0,
      flagged: 0,
      flaggedAmt: 0,
    };
    mEntry.credits += txn.credit;
    mEntry.debits += txn.debit;
    mEntry.net = mEntry.credits - mEntry.debits;
    mEntry.txns += 1;
    if (isFlagged) {
      mEntry.flagged += 1;
      mEntry.flaggedAmt += Math.max(txn.debit, txn.credit);
    }
    monthlyMap.set(txn.monthKey, mEntry);

    for (const m of txn.matches) {
      const rs = ruleStatsMap.get(m.ruleId);
      if (rs) {
        rs.hits += 1;
        rs.debitTotal += txn.debit;
        rs.creditTotal += txn.credit;
      }
    }

    // Group recurring narrations (normalize trailing numbers/UTR noise lightly)
    const key = txn.narration.replace(/\d{6,}/g, "#").slice(0, 60).trim() || "(Blank)";
    const pEntry = partyMap.get(key) || {
      narration: key,
      count: 0,
      totalDebit: 0,
      totalCredit: 0,
    };
    pEntry.count += 1;
    pEntry.totalDebit += txn.debit;
    pEntry.totalCredit += txn.credit;
    partyMap.set(key, pEntry);
  }

  const monthlySummary = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));
  const ruleSummary = Array.from(ruleStatsMap.values()).sort((a, b) => b.hits - a.hits);
  const topParties = Array.from(partyMap.values())
    .sort((a, b) => (b.totalDebit + b.totalCredit) - (a.totalDebit + a.totalCredit))
    .slice(0, 15);

  return {
    txns,
    flaggedTxns: txns.filter((t) => t.matches.length > 0),
    kpis: {
      totalTxns: txns.length,
      totalCredits,
      totalDebits,
      netCashFlow: totalCredits - totalDebits,
      flaggedCount,
      highSeverityCount,
    },
    monthlySummary,
    ruleSummary,
    topParties,
  };
}
