/**
 * Shared pure transaction screening engine.
 * Zero DOM dependencies — usable in the browser or directly in Node.js tests.
 *
 * Provides canonical parsing/normalization helpers plus a rule evaluator that
 * works for both bank statements and accounting ledgers (Tally, SAP, etc.).
 */

/**
 * @typedef {'high' | 'medium' | 'info'} RuleSeverity
 * @typedef {'keyword' | 'cash_threshold' | 'round_figure' | 'round_tripping' | 'high_value' | 'duplicate_ref' | 'duplicate_voucher' | 'same_amount_date' | 'weekend_entry'} RuleType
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
 * @property {string} [voucherNo]
 * @property {string} [voucherType]
 * @property {string} [ledger]
 * @property {string} [accountName]
 * @property {string} [companyCode]
 * @property {string} [fiscalYear]
 * @property {string} [userName]
 * @property {Array<{ ruleId: string, ruleName: string, severity: RuleSeverity, category: string, reason: string }>} matches
 * @property {RuleSeverity | null} highestSeverity
 */

const SEVERITY_RANK = { high: 3, medium: 2, info: 1 };

/**
 * Parse an Indian/standard/European numeric cell value into a finite number (or null).
 * Handles commas ("1,25,000.50"), currency symbols ("₹", "Rs."), parentheses "(12,340)",
 * trailing/leading minus ("1,234.56-"), trailing "Dr"/"Cr", SAP/European separators
 * ("1.234,56", "500,00") and placeholder cells ("*", "-").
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
  if (!str || str === "-" || str === "--" || str === "*") {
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
  // SAP/ALV style trailing minus ("1,234.56-")
  if (str.endsWith("-")) {
    negative = true;
    str = str.slice(0, -1).trim();
  }
  if (str.startsWith("-")) {
    negative = true;
    str = str.slice(1).trim();
  }

  // Strip currency symbols, spaces, and INR prefixes
  str = str.replace(/[₹\s]/g, "").replace(/^(Rs\.?|INR)/i, "").trim();
  if (!str) return { value: null, drcr };

  const lastDot = str.lastIndexOf(".");
  const lastComma = str.lastIndexOf(",");

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      // European format: 1.234,56 -> dots are thousands, comma is decimal
      str = str.replace(/\./g, "").replace(/,/g, ".");
    } else {
      // Standard/Indian format: 1,25,000.50 -> commas are thousands
      str = str.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    // Single comma with 1-2 trailing digits (e.g. "500,00") -> European decimal comma.
    // Otherwise treat commas as thousands separators ("45,000").
    if (/^\d+,\d{1,2}$/.test(str)) {
      str = str.replace(",", ".");
    } else {
      str = str.replace(/,/g, "");
    }
  } else if (lastDot !== -1 && str.indexOf(".") !== lastDot) {
    // Multiple dots without comma (e.g. "1.234.567") -> thousands separators
    str = str.replace(/\./g, "");
  }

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
 * Parse Excel serial dates or common date strings.
 * Supports ISO (YYYY-MM-DD), Indian (DD-MM-YYYY, DD/MM/YYYY, DD-MMM-YY),
 * SAP dotted (DD.MM.YYYY) and SAP compact (YYYYMMDD).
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

  // ISO YYYY-MM-DD (also YYYY.MM.DD)
  let m = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo, d));
    if (!Number.isNaN(dt.getTime())) return formatUtcDate(dt);
  }

  // SAP compact YYYYMMDD (e.g. "20250401")
  m = str.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    if (mo >= 0 && mo <= 11 && d >= 1 && d <= 31) {
      const dt = new Date(Date.UTC(y, mo, d));
      if (!Number.isNaN(dt.getTime())) return formatUtcDate(dt);
    }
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

  // DD-MM-YYYY / DD/MM/YYYY / DD.MM.YYYY (Indian / SAP dotted), optionally 2-digit year
  m = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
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
 * Text searched by keyword rules. Includes optional ledger fields.
 * @param {NormalizedTxn} txn
 * @returns {string}
 */
function getMatchText(txn) {
  return [
    txn.narration,
    txn.refNo,
    txn.ledger || "",
    txn.accountName || "",
    txn.voucherNo || "",
    txn.voucherType || "",
  ]
    .filter(Boolean)
    .join(" ");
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
 * Normalize a reference/voucher string for grouping.
 * @param {any} value
 * @returns {string}
 */
function normalizeKeyPart(value) {
  return String(value ?? "").trim().toUpperCase();
}

/**
 * Placeholder refs that should not trigger duplicate-reference rules.
 * @param {string} ref
 * @returns {boolean}
 */
function isPlaceholderRef(ref) {
  return !ref || /^(NA|N\/A|NIL|NONE|NULL|-+|--+)$/.test(ref);
}

/**
 * @param {NormalizedTxn} txn
 * @returns {string}
 */
function getVoucherIdentity(txn) {
  const vno = normalizeKeyPart(txn.voucherNo);
  if (!vno) return `row:${txn.rowIndex}`;
  return [
    normalizeKeyPart(txn.companyCode),
    normalizeKeyPart(txn.fiscalYear),
    vno,
    normalizeKeyPart(txn.voucherType),
    txn.dateStr || "",
  ].join("|");
}

/**
 * Company-code / fiscal-year scope for SAP-style exports. Empty for Tally.
 * @param {NormalizedTxn} txn
 * @returns {string}
 */
function getCompanyScope(txn) {
  return `${normalizeKeyPart(txn.companyCode)}|${normalizeKeyPart(txn.fiscalYear)}`;
}

/**
 * @param {NormalizedTxn} txn
 * @returns {'DR' | 'CR' | 'BOTH'}
 */
function getSide(txn) {
  if (txn.debit > 0 && txn.credit > 0) return "BOTH";
  return txn.debit > 0 ? "DR" : "CR";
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

  /**
   * @param {NormalizedTxn} txn
   * @param {ScreenerRule} rule
   * @param {string} reason
   */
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
        const hit = matcher.test(getMatchText(txn));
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
    } else if (rule.type === "weekend_entry") {
      const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      for (const txn of txns) {
        const amt = getEligibleAmount(txn, rule);
        if (amt === null || txn.timestamp === null) continue;
        const day = new Date(txn.timestamp).getUTCDay();
        if (day === 0 || day === 6) {
          addMatch(txn, rule, `Posted on ${weekdayNames[day]} (${txn.dateStr})`);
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
    } else if (rule.type === "duplicate_ref") {
      // Same invoice/bill reference on the same side across more than one voucher.
      // Multiple lines inside one voucher (e.g. SAP multi-line documents) are allowed.
      /** @type {Map<string, NormalizedTxn[]>} */
      const groups = new Map();
      for (const txn of txns) {
        if (getEligibleAmount(txn, rule) === null) continue;
        const ref = normalizeKeyPart(txn.refNo);
        if (isPlaceholderRef(ref)) continue;
        // SAP document numbers/references are only unique within company code + fiscal year.
        const key = `${getCompanyScope(txn)}|${ref}|${getSide(txn)}`;
        const arr = groups.get(key) || [];
        arr.push(txn);
        groups.set(key, arr);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        const voucherIds = new Set(group.map(getVoucherIdentity));
        if (voucherIds.size < 2) continue;
        for (const txn of group) {
          const others = group
            .filter((t) => t !== txn)
            .map((t) => `Row ${t.rowIndex}${t.dateStr ? ` (${t.dateStr})` : ""}`)
            .join(", ");
          addMatch(
            txn,
            rule,
            `Ref "${String(txn.refNo).trim()}" repeated across ${voucherIds.size} vouchers — also ${others}`,
          );
        }
      }
    } else if (rule.type === "duplicate_voucher") {
      // Identical voucher legs (same voucher no, type, party, debit & credit) repeated.
      /** @type {Map<string, NormalizedTxn[]>} */
      const groups = new Map();
      for (const txn of txns) {
        if (getEligibleAmount(txn, rule) === null) continue;
        const vno = normalizeKeyPart(txn.voucherNo);
        if (!vno) continue;
        const key = [
          getCompanyScope(txn),
          vno,
          normalizeKeyPart(txn.voucherType),
          normalizeKeyPart(txn.ledger),
          txn.debit.toFixed(2),
          txn.credit.toFixed(2),
        ].join("|");
        const arr = groups.get(key) || [];
        arr.push(txn);
        groups.set(key, arr);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        for (const txn of group) {
          const others = group
            .filter((t) => t !== txn)
            .map((t) => `Row ${t.rowIndex}${t.dateStr ? ` (${t.dateStr})` : ""}`)
            .join(", ");
          addMatch(
            txn,
            rule,
            `Voucher "${String(txn.voucherNo).trim()}" identical leg repeated ${group.length} times — also ${others}`,
          );
        }
      }
    } else if (rule.type === "same_amount_date") {
      /** @type {Map<string, NormalizedTxn[]>} */
      const groups = new Map();
      for (const txn of txns) {
        if (getEligibleAmount(txn, rule) === null) continue;
        if (!txn.dateStr || txn.timestamp === null) continue;
        const amt = Math.max(txn.debit, txn.credit);
        const key = `${txn.dateStr}|${getSide(txn)}|${amt.toFixed(2)}`;
        const arr = groups.get(key) || [];
        arr.push(txn);
        groups.set(key, arr);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        for (const txn of group) {
          const others = group
            .filter((t) => t !== txn)
            .map((t) => `Row ${t.rowIndex}`)
            .join(", ");
          addMatch(
            txn,
            rule,
            `Same amount on ${txn.dateStr} appears ${group.length} times — also ${others}`,
          );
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

    // Group recurring parties: prefer the ledger/party column (plus SAP account name) when present.
    const ledgerLabel = (txn.ledger || "").trim();
    const acctName = (txn.accountName || "").trim();
    const hasStructuredLabel = Boolean(ledgerLabel || acctName);
    const baseLabel = ledgerLabel && acctName
      ? `${ledgerLabel} - ${acctName}`
      : ledgerLabel || acctName || txn.narration;
    // Keep account codes intact; only scrub long numbers from free-text narrations.
    const cleanedLabel = hasStructuredLabel ? baseLabel : baseLabel.replace(/\d{6,}/g, "#");
    const key = cleanedLabel.slice(0, 60).trim() || "(Blank)";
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
