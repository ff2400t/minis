import { component, useEffect, useMemo, useReducer } from "/vendor/haunted.js";
import { html, when } from "/vendor/lit-html.js";
import "/components/drop-zone.js";
import "/components/simple-table.js";
import "/components/status-message.js";
import {
  lwBadge,
  lwBanner,
  lwCard,
  lwDialog,
  lwEntryRow,
  lwExpanderRow,
  lwGroup,
  lwRow,
  lwSegmentedControl,
  lwSelectRow,
  lwStatusPage,
  lwSwitchRow,
} from "/components/libadwaita-ui.js";
import {
  analyzeLedgerTxns,
  buildVoucherSummary,
  computeHeaderSignature,
  detectLedgerColumns,
  findMatchingProfile,
  formatINR,
  getDefaultLedgerRules,
  normalizeLedgerRowsDetailed,
  screenTransactions,
} from "/ledger-screener-engine.js";
import {
  copySplitButton,
  downloadSplitButton,
  loadSplitButton,
} from "/components/action-components.js";
import { iconDownload, iconRotateCcw, iconSave, iconTrash } from "/components/icons.js";
import { readStorageJson, writeStorageJson } from "/utils/browser-utils.js";
import { sanitizeSheetName } from "/utils/table-utils.js";
import {
  SPREADSHEET_ACCEPT,
  pickInitialSheet,
  readSpreadsheetFile,
} from "/utils/sheet-import.js";
import { coerceMatrix } from "/utils/xlsx-utils.js";

const RULES_STORAGE_KEY = "minis_ledger_screener_rules_v1";
const PROFILES_STORAGE_KEY = "minis_ledger_screener_profiles_v1";

/**
 * Load saved rules from localStorage with safe fallback.
 * @returns {import("/ledger-screener-engine.js").ScreenerRule[]}
 */
function loadSavedRules() {
  const parsed = readStorageJson(RULES_STORAGE_KEY, null);
  if (Array.isArray(parsed) && parsed.length > 0) {
    return /** @type {import("/ledger-screener-engine.js").ScreenerRule[]} */ (parsed);
  }
  return getDefaultLedgerRules();
}

/**
 * Load saved column-mapping profiles from localStorage.
 * @returns {import("/ledger-screener-engine.js").LedgerMappingProfile[]}
 */
function loadSavedProfiles() {
  const parsed = readStorageJson(PROFILES_STORAGE_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return /** @type {import("/ledger-screener-engine.js").LedgerMappingProfile[]} */ (
    parsed.filter(
      (p) =>
        p &&
        typeof p === "object" &&
        typeof p.id === "string" &&
        typeof p.name === "string" &&
        typeof p.signature === "string" &&
        p.mapping &&
        typeof p.mapping === "object",
    )
  );
}

/**
 * Convert 0-based column index to Excel column letter (0 -> A, 26 -> AA).
 * @param {number} idx
 * @returns {string}
 */
function colLetter(idx) {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function createBlankRule() {
  return {
    id: `custom_${Date.now()}`,
    name: "New Custom Rule",
    enabled: true,
    severity: "medium",
    category: "Custom",
    type: "keyword",
    direction: "all",
    minAmount: 0,
    keywords: "",
    matchMode: "any",
    multipleOf: 100000,
    windowDays: 7,
    tolerancePct: 1,
    description: "",
  };
}

const MAPPING_COLUMN_KEYS = [
  "dateCol",
  "voucherNoCol",
  "voucherTypeCol",
  "ledgerCol",
  "narrationCol",
  "refCol",
  "debitCol",
  "creditCol",
  "amountCol",
  "drcrCol",
  "balanceCol",
  "companyCodeCol",
  "fiscalYearCol",
  "accountNameCol",
  "userNameCol",
];

/**
 * Merge a saved profile mapping over a freshly detected mapping. Missing keys
 * (e.g. profiles saved before SAP code columns existed) fall back to detection.
 * @param {any} profileMapping
 * @param {import("/ledger-screener-engine.js").LedgerColumnMapping} detected
 * @returns {import("/ledger-screener-engine.js").LedgerColumnMapping}
 */
function mergeProfileMapping(profileMapping, detected) {
  const merged = { ...detected };
  for (const key of MAPPING_COLUMN_KEYS) {
    const value = profileMapping ? profileMapping[key] : undefined;
    if (typeof value === "number" && Number.isFinite(value)) {
      merged[key] = value;
    }
  }
  merged.headerRowIndex = detected.headerRowIndex;
  return merged;
}

/**
 * @param {any[][]} rows
 * @param {import("/ledger-screener-engine.js").LedgerMappingProfile[]} profiles
 */
function detectAndResolveMapping(rows, profiles) {
  const detected = detectLedgerColumns(rows);
  const match = findMatchingProfile(profiles, rows, detected.headerRowIndex);
  if (match) {
    return {
      mapping: mergeProfileMapping(match.mapping, detected),
      appliedProfileName: match.name,
    };
  }
  return { mapping: detected, appliedProfileName: "" };
}

const initialState = {
  fileName: "",
  sheetNames: /** @type {string[]} */ ([]),
  selectedSheet: "",
  rawSheets: /** @type {Record<string, any[][]>} */ ({}),
  mapping: /** @type {import("/ledger-screener-engine.js").LedgerColumnMapping | null} */ (null),
  showMapping: false,
  showDiagnostics: false,

  profiles: loadSavedProfiles(),
  profileName: "",
  appliedProfileName: "",

  rules: loadSavedRules(),
  expandedRuleId: /** @type {string | null} */ (null),
  showAddDialog: false,
  draftRule: createBlankRule(),

  activeTab: /** @type {'flagged' | 'vouchers' | 'monthly' | 'rules_summary' | 'parties'} */ ("flagged"),
  severityFilter: /** @type {'all' | 'high' | 'medium' | 'info'} */ ("all"),
  ruleFilter: "all",
  searchQuery: "",
  dateFrom: "",
  dateTo: "",
  minAmount: "",
  partyFilter: "all",

  banner: /** @type {null | { message: string, type: 'info' | 'success' | 'error' }} */ (null),
};

function reducer(state, action) {
  switch (action.type) {
    case "LOAD_WORKBOOK": {
      const { fileName, sheetNames, selectedSheet, rawSheets } = action.payload;
      const rows = rawSheets[selectedSheet] || [];
      const { mapping, appliedProfileName } = detectAndResolveMapping(rows, state.profiles);
      const suffix = appliedProfileName ? ` Applied saved profile "${appliedProfileName}".` : "";
      return {
        ...state,
        fileName,
        sheetNames,
        selectedSheet,
        rawSheets,
        mapping,
        appliedProfileName,
        banner: {
          message: `Loaded "${fileName}" (${rows.length} raw rows).${suffix}`,
          type: "success",
        },
      };
    }
    case "SELECT_SHEET": {
      const sheetName = action.payload;
      const rows = state.rawSheets[sheetName] || [];
      const { mapping, appliedProfileName } = detectAndResolveMapping(rows, state.profiles);
      return {
        ...state,
        selectedSheet: sheetName,
        mapping,
        appliedProfileName,
      };
    }
    case "UPDATE_MAPPING": {
      const mapping = { ...state.mapping, [action.key]: Number(action.value) };
      return {
        ...state,
        mapping,
        appliedProfileName: action.key === "headerRowIndex" ? state.appliedProfileName : "",
      };
    }
    case "TOGGLE_MAPPING":
      return { ...state, showMapping: !state.showMapping };
    case "TOGGLE_DIAGNOSTICS":
      return { ...state, showDiagnostics: !state.showDiagnostics };
    case "SET_RULES":
      return { ...state, rules: action.payload };
    case "UPDATE_RULE":
      return {
        ...state,
        rules: state.rules.map((r) => (r.id === action.id ? { ...r, ...action.patch } : r)),
      };
    case "DELETE_RULE":
      return {
        ...state,
        rules: state.rules.filter((r) => r.id !== action.id),
        expandedRuleId: state.expandedRuleId === action.id ? null : state.expandedRuleId,
      };
    case "TOGGLE_RULE_EXPAND":
      return {
        ...state,
        expandedRuleId: state.expandedRuleId === action.id ? null : action.id,
      };
    case "OPEN_ADD_DIALOG":
      return { ...state, showAddDialog: true, draftRule: createBlankRule() };
    case "CLOSE_ADD_DIALOG":
      return { ...state, showAddDialog: false };
    case "UPDATE_DRAFT_RULE":
      return { ...state, draftRule: { ...state.draftRule, ...action.patch } };
    case "SAVE_DRAFT_RULE":
      return {
        ...state,
        showAddDialog: false,
        rules: [...state.rules, state.draftRule],
        expandedRuleId: state.draftRule.id,
        banner: { message: `Added rule "${state.draftRule.name}".`, type: "success" },
      };
    case "SET_PROFILE_NAME":
      return { ...state, profileName: action.payload };
    case "SAVE_PROFILE": {
      const name = String(action.name || "").trim();
      if (!name || !state.mapping || !state.selectedSheet) {
        return {
          ...state,
          banner: { message: "Enter a profile name before saving the mapping.", type: "error" },
        };
      }
      const rows = state.rawSheets[state.selectedSheet] || [];
      const signature = computeHeaderSignature(rows, state.mapping.headerRowIndex);
      const profile = {
        id: `prof_${Date.now()}`,
        name,
        signature,
        createdAt: new Date().toISOString(),
        mapping: { ...state.mapping },
      };
      const profiles = [...state.profiles.filter((p) => p.name !== name), profile];
      return {
        ...state,
        profiles,
        profileName: "",
        appliedProfileName: name,
        banner: { message: `Saved mapping profile "${name}".`, type: "success" },
      };
    }
    case "APPLY_PROFILE": {
      const profile = state.profiles.find((p) => p.id === action.id);
      if (!profile) return state;
      const headerRowIndex = state.mapping ? state.mapping.headerRowIndex : profile.mapping.headerRowIndex;
      const fallback = state.mapping || /** @type {any} */ ({ headerRowIndex });
      return {
        ...state,
        mapping: mergeProfileMapping(profile.mapping, { ...fallback, headerRowIndex }),
        appliedProfileName: profile.name,
        banner: { message: `Applied mapping profile "${profile.name}".`, type: "success" },
      };
    }
    case "DELETE_PROFILE": {
      const target = state.profiles.find((p) => p.id === action.id);
      return {
        ...state,
        profiles: state.profiles.filter((p) => p.id !== action.id),
        appliedProfileName: target && target.name === state.appliedProfileName ? "" : state.appliedProfileName,
        banner: { message: target ? `Deleted profile "${target.name}".` : "Profile not found.", type: "info" },
      };
    }
    case "SET_TAB":
      return { ...state, activeTab: action.payload };
    case "SET_FILTER":
      return { ...state, [action.key]: action.value };
    case "CLEAR_FILTERS":
      return {
        ...state,
        severityFilter: "all",
        ruleFilter: "all",
        searchQuery: "",
        dateFrom: "",
        dateTo: "",
        minAmount: "",
        partyFilter: "all",
      };
    case "SET_BANNER":
      return { ...state, banner: action.payload };
    default:
      return state;
  }
}

function severityBadge(sev) {
  if (sev === "high") return lwBadge("HIGH", "red");
  if (sev === "medium") return lwBadge("MEDIUM", "yellow");
  return lwBadge("INFO", "blue");
}

const RULE_TYPE_OPTIONS = [
  { label: "Keyword / Regex Match", value: "keyword" },
  { label: "Cash Threshold", value: "cash_threshold" },
  { label: "Round-Figure Multiple", value: "round_figure" },
  { label: "Round-Tripping / Circular", value: "round_tripping" },
  { label: "High-Value Amount", value: "high_value" },
  { label: "Duplicate Invoice / Bill Ref", value: "duplicate_ref" },
  { label: "Duplicate Voucher Entry", value: "duplicate_voucher" },
  { label: "Same Amount on Same Date", value: "same_amount_date" },
  { label: "Weekend Posting (Sat/Sun)", value: "weekend_entry" },
];

const DIRECTION_OPTIONS = [
  { label: "Both Debit & Credit", value: "all" },
  { label: "Debit Only", value: "debit" },
  { label: "Credit Only", value: "credit" },
];

function LedgerScreenerApp() {
  const [state, dispatch] = useReducer(reducer, initialState);

  // Persist rules & mapping profiles to localStorage
  useEffect(() => {
    writeStorageJson(RULES_STORAGE_KEY, state.rules);
  }, [state.rules]);

  useEffect(() => {
    writeStorageJson(PROFILES_STORAGE_KEY, state.profiles);
  }, [state.profiles]);

  const currentRows = useMemo(() => {
    if (!state.selectedSheet) return [];
    return state.rawSheets[state.selectedSheet] || [];
  }, [state.rawSheets, state.selectedSheet]);

  const normalizedResult = useMemo(() => {
    if (!state.mapping || currentRows.length === 0) {
      return { txns: [], skipped: [] };
    }
    return normalizeLedgerRowsDetailed(currentRows, state.mapping);
  }, [currentRows, state.mapping]);

  const diagnostics = useMemo(
    () => analyzeLedgerTxns(normalizedResult.txns, normalizedResult.skipped),
    [normalizedResult],
  );

  const screeningResult = useMemo(() => {
    if (normalizedResult.txns.length === 0) return null;
    return screenTransactions(normalizedResult.txns, state.rules);
  }, [normalizedResult, state.rules]);

  const voucherSummary = useMemo(() => {
    if (!screeningResult) return [];
    return buildVoucherSummary(screeningResult.txns);
  }, [screeningResult]);

  const partyOptions = useMemo(() => {
    if (!screeningResult) return [];
    const labels = new Set();
    for (const t of screeningResult.txns) {
      const ledger = String(t.ledger || "").trim();
      const acct = String(t.accountName || "").trim();
      const label = ledger && acct ? `${ledger} - ${acct}` : ledger || acct;
      if (label) labels.add(label);
    }
    return Array.from(labels).sort((a, b) => a.localeCompare(b));
  }, [screeningResult]);

  const ruleWarnings = useMemo(() => {
    if (!state.mapping) return [];
    const warnings = [];
    for (const rule of state.rules.filter((r) => r.enabled)) {
      if (rule.type === "duplicate_ref" && state.mapping.refCol < 0) {
        warnings.push(`${rule.name}: map a Ref / Invoice / Bill No column`);
      }
      if (rule.type === "duplicate_voucher" && state.mapping.voucherNoCol < 0) {
        warnings.push(`${rule.name}: map a Voucher No column`);
      }
      if (
        (rule.type === "round_tripping" ||
          rule.type === "same_amount_date" ||
          rule.type === "weekend_entry") &&
        state.mapping.dateCol < 0
      ) {
        warnings.push(`${rule.name}: map a Date column`);
      }
    }
    return warnings;
  }, [state.mapping, state.rules]);

  const filteredFlagged = useMemo(() => {
    if (!screeningResult) return [];
    const q = state.searchQuery.trim().toLowerCase();
    const minAmt = Number(state.minAmount) || 0;
    return screeningResult.flaggedTxns.filter((t) => {
      if (state.severityFilter !== "all" && t.highestSeverity !== state.severityFilter) {
        return false;
      }
      if (state.ruleFilter !== "all" && !t.matches.some((m) => m.ruleId === state.ruleFilter)) {
        return false;
      }
      if (state.dateFrom && (!t.timestamp || t.dateStr < state.dateFrom)) return false;
      if (state.dateTo && (!t.timestamp || t.dateStr > state.dateTo)) return false;
      if (minAmt > 0 && Math.max(t.debit, t.credit) < minAmt) return false;
      if (state.partyFilter !== "all") {
        const ledger = String(t.ledger || "").trim();
        const acct = String(t.accountName || "").trim();
        const label = ledger && acct ? `${ledger} - ${acct}` : ledger || acct;
        if (label !== state.partyFilter) return false;
      }
      if (q) {
        const hay = `${t.voucherNo || ""} ${t.voucherType || ""} ${t.ledger || ""} ${t.accountName || ""} ${t.companyCode || ""} ${t.fiscalYear || ""} ${t.userName || ""} ${t.narration} ${t.refNo} ${t.matches
          .map((m) => m.ruleName)
          .join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    screeningResult,
    state.severityFilter,
    state.ruleFilter,
    state.searchQuery,
    state.dateFrom,
    state.dateTo,
    state.minAmount,
    state.partyFilter,
  ]);

  // Build table matrix for <simple-table> based on active tab
  const activeTableMatrix = useMemo(() => {
    if (!screeningResult) return [];

    if (state.activeTab === "flagged") {
      const map = state.mapping;
      const hasCompany = Boolean(map && map.companyCodeCol >= 0);
      const hasFy = Boolean(map && map.fiscalYearCol >= 0);
      const hasAccountName = Boolean(map && map.accountNameCol >= 0);
      const hasUser = Boolean(map && map.userNameCol >= 0);

      const header = ["Row", "Date"];
      if (hasCompany) header.push("Co Code");
      if (hasFy) header.push("FY");
      header.push("Voucher No", "Type", "Party / Ledger");
      if (hasAccountName) header.push("Account Name");
      header.push("Narration", "Ref / Invoice", "Debit (₹)", "Credit (₹)");
      if (hasUser) header.push("User");
      header.push("Severity", "Matched Rules & Reasons");

      const body = filteredFlagged.map((t) => {
        const row = [String(t.rowIndex), t.dateStr];
        if (hasCompany) row.push(t.companyCode || "");
        if (hasFy) row.push(t.fiscalYear || "");
        row.push(t.voucherNo || "", t.voucherType || "", t.ledger || "");
        if (hasAccountName) row.push(t.accountName || "");
        row.push(
          t.narration,
          t.refNo,
          t.debit > 0 ? formatINR(t.debit) : "",
          t.credit > 0 ? formatINR(t.credit) : "",
        );
        if (hasUser) row.push(t.userName || "");
        row.push(
          (t.highestSeverity || "").toUpperCase(),
          t.matches.map((m) => `[${m.ruleName}] ${m.reason}`).join(" | "),
        );
        return row;
      });
      return [header, ...body];
    }

    if (state.activeTab === "vouchers") {
      const header = [
        "Date",
        "Company Code",
        "Fiscal Year",
        "Voucher No",
        "Voucher Type",
        "Party / Ledger",
        "Lines",
        "Debit Total (₹)",
        "Credit Total (₹)",
        "Flagged Lines",
        "Highest Severity",
      ];
      const body = voucherSummary.map((v) => [
        v.dateStr,
        v.companyCode,
        v.fiscalYear,
        v.voucherNo,
        v.voucherType,
        v.party,
        String(v.lineCount),
        formatINR(v.debitTotal),
        formatINR(v.creditTotal),
        String(v.flaggedCount),
        v.highestSeverity ? v.highestSeverity.toUpperCase() : "",
      ]);
      return [header, ...body];
    }

    if (state.activeTab === "monthly") {
      const header = [
        "Month",
        "Rows",
        "Total Debits (₹)",
        "Total Credits (₹)",
        "Net (Cr − Dr) (₹)",
        "Flagged Rows",
        "Flagged Value (₹)",
      ];
      const body = screeningResult.monthlySummary.map((m) => [
        m.month,
        String(m.txns),
        formatINR(m.debits),
        formatINR(m.credits),
        formatINR(m.net),
        String(m.flagged),
        formatINR(m.flaggedAmt),
      ]);
      return [header, ...body];
    }

    if (state.activeTab === "rules_summary") {
      const header = ["Rule Name", "Category", "Severity", "Hits", "Flagged Debits (₹)", "Flagged Credits (₹)"];
      const body = screeningResult.ruleSummary.map((r) => [
        r.ruleName,
        r.category,
        r.severity.toUpperCase(),
        String(r.hits),
        formatINR(r.debitTotal),
        formatINR(r.creditTotal),
      ]);
      return [header, ...body];
    }

    const header = ["Party / Ledger (or Narration Pattern)", "Row Count", "Total Debit (₹)", "Total Credit (₹)"];
    const body = screeningResult.topParties.map((p) => [
      p.narration,
      String(p.count),
      formatINR(p.totalDebit),
      formatINR(p.totalCredit),
    ]);
    return [header, ...body];
  }, [screeningResult, state.activeTab, filteredFlagged, state.mapping, voucherSummary]);

  const handleFileSelected = async (e) => {
    const files = e.detail;
    if (!files || files.length === 0) return;
    const file = files[0];

    try {
      const { sheetNames, rawSheets } = await readSpreadsheetFile(file);
      const firstSheet = pickInitialSheet(rawSheets, sheetNames);
      if (!firstSheet) throw new Error("No sheets found in file.");

      dispatch({
        type: "LOAD_WORKBOOK",
        payload: {
          fileName: file.name,
          sheetNames,
          selectedSheet: firstSheet,
          rawSheets,
        },
      });
    } catch (err) {
      dispatch({
        type: "SET_BANNER",
        payload: { message: err instanceof Error ? err.message : "Failed to parse file.", type: "error" },
      });
    }
  };

  const exportWorkingPaper = () => {
    if (!screeningResult || !state.mapping) return;
    // @ts-ignore
    if (typeof XLSX === "undefined") {
      dispatch({ type: "SET_BANNER", payload: { message: "Excel library not loaded yet.", type: "error" } });
      return;
    }

    const { kpis, monthlySummary, ruleSummary, flaggedTxns, txns } = screeningResult;
    const vouchers = buildVoucherSummary(txns);
    const currentHeaderRow = currentRows[state.mapping.headerRowIndex] || [];
    const describeCol = (col) => {
      if (col < 0) return "(not mapped)";
      const label = String(currentHeaderRow[col] ?? "").trim();
      return `Col ${colLetter(col)}${label ? `: ${label}` : ""}`;
    };

    const summaryRows = [
      ["Ledger Audit Screening Working Paper (Tally / SAP)"],
      ["Source File", state.fileName, "Sheet", state.selectedSheet],
      ["Mapping Profile", state.appliedProfileName || "Auto-detected / manual"],
      ["Generated On", new Date().toLocaleString("en-IN")],
      [],
      ["Metric", "Value"],
      ["Ledger Rows Parsed", kpis.totalTxns],
      ["Distinct Vouchers", diagnostics.voucherCount],
      ["Total Debits (₹)", Number(kpis.totalDebits.toFixed(2))],
      ["Total Credits (₹)", Number(kpis.totalCredits.toFixed(2))],
      ["Net Dr − Cr (₹)", Number((kpis.totalDebits - kpis.totalCredits).toFixed(2))],
      ["Flagged Rows", kpis.flaggedCount],
      ["High-Severity Alerts", kpis.highSeverityCount],
      ["Skipped Rows", diagnostics.skippedCount],
      ["Unparsed Dates", diagnostics.unparsedDateCount],
      [],
      ["Monthly Summary"],
      ["Month", "Rows", "Debits (₹)", "Credits (₹)", "Net (Cr − Dr) (₹)", "Flagged Rows", "Flagged Value (₹)"],
      ...monthlySummary.map((m) => [
        m.month,
        m.txns,
        Number(m.debits.toFixed(2)),
        Number(m.credits.toFixed(2)),
        Number(m.net.toFixed(2)),
        m.flagged,
        Number(m.flaggedAmt.toFixed(2)),
      ]),
      [],
      ["Rule Hit Summary"],
      ["Rule Name", "Category", "Severity", "Hits", "Flagged Debits (₹)", "Flagged Credits (₹)"],
      ...ruleSummary.map((r) => [
        r.ruleName,
        r.category,
        r.severity.toUpperCase(),
        r.hits,
        Number(r.debitTotal.toFixed(2)),
        Number(r.creditTotal.toFixed(2)),
      ]),
    ];

    const flaggedRows = [
      [
        "Orig Row",
        "Date",
        "Company Code",
        "Fiscal Year",
        "Voucher No",
        "Voucher Type",
        "Party / Ledger",
        "Account Name",
        "Narration",
        "Ref / Invoice",
        "Debit (₹)",
        "Credit (₹)",
        "Balance (₹)",
        "User Name",
        "Highest Severity",
        "Matched Rules",
        "Match Reasons",
      ],
      ...flaggedTxns.map((t) => [
        t.rowIndex,
        t.dateStr,
        t.companyCode || "",
        t.fiscalYear || "",
        t.voucherNo || "",
        t.voucherType || "",
        t.ledger || "",
        t.accountName || "",
        t.narration,
        t.refNo,
        t.debit || 0,
        t.credit || 0,
        t.balance ?? "",
        t.userName || "",
        (t.highestSeverity || "").toUpperCase(),
        t.matches.map((m) => m.ruleName).join("; "),
        t.matches.map((m) => m.reason).join(" | "),
      ]),
    ];

    const allRows = [
      [
        "Orig Row",
        "Date",
        "Company Code",
        "Fiscal Year",
        "Voucher No",
        "Voucher Type",
        "Party / Ledger",
        "Account Name",
        "Narration",
        "Ref / Invoice",
        "Debit (₹)",
        "Credit (₹)",
        "Balance (₹)",
        "User Name",
        "Severity",
        "Flags",
      ],
      ...txns.map((t) => [
        t.rowIndex,
        t.dateStr,
        t.companyCode || "",
        t.fiscalYear || "",
        t.voucherNo || "",
        t.voucherType || "",
        t.ledger || "",
        t.accountName || "",
        t.narration,
        t.refNo,
        t.debit || 0,
        t.credit || 0,
        t.balance ?? "",
        t.userName || "",
        t.highestSeverity ? t.highestSeverity.toUpperCase() : "",
        t.matches.map((m) => `[${m.ruleName}] ${m.reason}`).join(" | "),
      ]),
    ];

    const voucherRows = [
      [
        "Date",
        "Company Code",
        "Fiscal Year",
        "Voucher No",
        "Voucher Type",
        "Party / Ledger",
        "Lines",
        "Debit Total (₹)",
        "Credit Total (₹)",
        "Flagged Lines",
        "Highest Severity",
      ],
      ...vouchers.map((v) => [
        v.dateStr,
        v.companyCode,
        v.fiscalYear,
        v.voucherNo,
        v.voucherType,
        v.party,
        v.lineCount,
        Number(v.debitTotal.toFixed(2)),
        Number(v.creditTotal.toFixed(2)),
        v.flaggedCount,
        v.highestSeverity ? v.highestSeverity.toUpperCase() : "",
      ]),
    ];

    const rulesRows = [
      ["Rule ID", "Name", "Enabled", "Severity", "Category", "Type", "Direction", "Min Amount (₹)", "Keywords / Regex", "Extra Params", "Description"],
      ...state.rules.map((r) => [
        r.id,
        r.name,
        r.enabled ? "YES" : "NO",
        r.severity.toUpperCase(),
        r.category,
        r.type,
        r.direction,
        r.minAmount,
        r.keywords || "",
        r.type === "round_figure"
          ? `Multiple of ${r.multipleOf}`
          : r.type === "round_tripping"
            ? `Window ${r.windowDays}d, Tol ${r.tolerancePct}%`
            : "",
        r.description || "",
      ]),
    ];

    const diagnosticsRows = [
      ["Mapping & Parsing Diagnostics"],
      ["Source File", state.fileName, "Sheet", state.selectedSheet],
      ["Mapping Profile", state.appliedProfileName || "Auto-detected / manual"],
      ["Header Row (1-based)", state.mapping.headerRowIndex + 1],
      [],
      ["Field", "Mapped Column"],
      ["Date", describeCol(state.mapping.dateCol)],
      ["Voucher No", describeCol(state.mapping.voucherNoCol)],
      ["Voucher Type", describeCol(state.mapping.voucherTypeCol)],
      ["Party / Ledger", describeCol(state.mapping.ledgerCol)],
      ["Narration / Particulars", describeCol(state.mapping.narrationCol)],
      ["Ref / Invoice / Bill No", describeCol(state.mapping.refCol)],
      ["Debit", describeCol(state.mapping.debitCol)],
      ["Credit", describeCol(state.mapping.creditCol)],
      ["Single Amount", describeCol(state.mapping.amountCol)],
      ["Dr/Cr Indicator", describeCol(state.mapping.drcrCol)],
      ["Balance", describeCol(state.mapping.balanceCol)],
      ["Company Code", describeCol(state.mapping.companyCodeCol)],
      ["Fiscal Year", describeCol(state.mapping.fiscalYearCol)],
      ["Account Name", describeCol(state.mapping.accountNameCol)],
      ["User Name", describeCol(state.mapping.userNameCol)],
      [],
      ["Parsed Rows", diagnostics.rowCount],
      ["Distinct Vouchers", diagnostics.voucherCount],
      ["Skipped Rows", diagnostics.skippedCount],
      ["Unparsed Dates", diagnostics.unparsedDateCount],
      [],
      ["Skipped Orig Row", "Skip Reason"],
      ...normalizedResult.skipped.map((s) => [s.rowIndex, s.reason]),
    ];

    // @ts-ignore
    const wb = XLSX.utils.book_new();
    const usedNames = new Set();
    const sheets = [
      { name: "Executive Summary", rows: summaryRows },
      { name: "Flagged Rows", rows: flaggedRows },
      { name: "Voucher Summary", rows: voucherRows },
      { name: "All Rows", rows: allRows },
      { name: "Rules Applied", rows: rulesRows },
      { name: "Mapping & Diagnostics", rows: diagnosticsRows },
    ];

    for (const s of sheets) {
      const safeName = sanitizeSheetName(s.name, usedNames);
      // @ts-ignore
      const ws = XLSX.utils.aoa_to_sheet(coerceMatrix(s.rows));
      // @ts-ignore
      XLSX.utils.book_append_sheet(wb, ws, safeName);
    }

    const baseName = (state.fileName || "ledger").replace(/\.[^/.]+$/, "");
    // @ts-ignore
    XLSX.writeFile(wb, `${baseName}_Ledger_Screened.xlsx`);
    dispatch({
      type: "SET_BANNER",
      payload: { message: `Exported "${baseName}_Ledger_Screened.xlsx" with 6 audit working paper tabs.`, type: "success" },
    });
  };

  const importRulesFromText = (text, sourceLabel = "clipboard") => {
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error("Invalid rules JSON: expected an array.");
      dispatch({ type: "SET_RULES", payload: parsed });
      dispatch({ type: "SET_BANNER", payload: { message: `Imported ${parsed.length} rule(s) from ${sourceLabel}.`, type: "success" } });
    } catch (err) {
      dispatch({
        type: "SET_BANNER",
        payload: { message: err instanceof Error ? err.message : "Failed to import rules JSON.", type: "error" },
      });
    }
  };

  const handleImportRulesFile = async (file) => {
    try {
      importRulesFromText(await file.text(), `"${file.name}"`);
    } catch (err) {
      dispatch({
        type: "SET_BANNER",
        payload: { message: err instanceof Error ? err.message : "Failed to read rules JSON file.", type: "error" },
      });
    }
  };

  const headerOptions = useMemo(() => {
    if (!state.mapping || currentRows.length === 0) return [];
    const headerRow = currentRows[state.mapping.headerRowIndex] || [];
    const maxCols = Math.max(headerRow.length, 10);
    const opts = [{ label: "(None)", value: "-1" }];
    for (let i = 0; i < maxCols; i++) {
      const labelText = String(headerRow[i] ?? "").trim();
      opts.push({
        label: `Col ${colLetter(i)}${labelText ? `: ${labelText.slice(0, 28)}` : ""}`,
        value: String(i),
      });
    }
    return opts;
  }, [currentRows, state.mapping]);

  const relatedPartyRule = state.rules.find((r) => r.id === "related_party");
  const skippedReasonEntries = Object.entries(diagnostics.skippedByReason);

  return html`
    <app-layout title="Ledger Screener — Tally & SAP">
      <div class="max-w-5xl mx-auto p-6 space-y-6">
        ${when(state.banner, () => lwBanner(
          state.banner.message,
          state.banner.type,
          () => dispatch({ type: "SET_BANNER", payload: null }),
        ))}

        ${lwGroup("1. Upload Ledger Export", lwCard(html`
          <div class="p-4">
            <drop-zone
              accepted="${SPREADSHEET_ACCEPT}"
              subtitle="Tally/SAP Excel, Tabula PDF-to-Excel (.xlsx/.xls), CSV, TSV — processed 100% locally in your browser"
              @file-selected="${handleFileSelected}"
            ></drop-zone>
          </div>
          ${when(state.sheetNames.length > 1, () => lwSelectRow(
            "Worksheet",
            state.sheetNames.map((n) => ({ label: n, value: n })),
            state.selectedSheet,
            (e) => dispatch({ type: "SELECT_SHEET", payload: e.target.value }),
            "Multiple sheets detected — pick the ledger tab",
          ))}
          ${when(state.mapping, () => lwExpanderRow(
            "Column Mapping",
            `Header Row: ${state.mapping.headerRowIndex + 1} • Parsed ${normalizedResult.txns.length} row(s)${state.appliedProfileName ? ` • Profile: ${state.appliedProfileName}` : ""}`,
            state.showMapping,
            () => dispatch({ type: "TOGGLE_MAPPING" }),
            html`
              <div class="divide-y">
                ${lwEntryRow(
                  "Header Row (1-based)",
                  String(state.mapping.headerRowIndex + 1),
                  (e) => {
                    const v = Math.max(1, Number(e.target.value) || 1) - 1;
                    dispatch({ type: "UPDATE_MAPPING", key: "headerRowIndex", value: v });
                  },
                  "1",
                  "100px",
                )}
                ${lwSelectRow("Date Column", headerOptions, String(state.mapping.dateCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "dateCol", value: e.target.value }))}
                ${lwSelectRow("Voucher No / Document No", headerOptions, String(state.mapping.voucherNoCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "voucherNoCol", value: e.target.value }))}
                ${lwSelectRow("Voucher Type / Document Type", headerOptions, String(state.mapping.voucherTypeCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "voucherTypeCol", value: e.target.value }))}
                ${lwSelectRow("Party / Ledger / Account", headerOptions, String(state.mapping.ledgerCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "ledgerCol", value: e.target.value }))}
                ${lwSelectRow("Narration / Particulars / Text", headerOptions, String(state.mapping.narrationCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "narrationCol", value: e.target.value }))}
                ${lwSelectRow("Ref / Invoice / Bill No", headerOptions, String(state.mapping.refCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "refCol", value: e.target.value }))}
                ${lwSelectRow("Debit", headerOptions, String(state.mapping.debitCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "debitCol", value: e.target.value }))}
                ${lwSelectRow("Credit", headerOptions, String(state.mapping.creditCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "creditCol", value: e.target.value }))}
                ${lwSelectRow("Single Amount Col (Optional)", headerOptions, String(state.mapping.amountCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "amountCol", value: e.target.value }), "Use if Debit & Credit share one column (SAP style)")}
                ${lwSelectRow("Dr/Cr Indicator Col (Optional)", headerOptions, String(state.mapping.drcrCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "drcrCol", value: e.target.value }), "SAP S/H or Debit/Credit indicator")}
                ${lwSelectRow("Balance Column (Optional)", headerOptions, String(state.mapping.balanceCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "balanceCol", value: e.target.value }))}
                ${lwSelectRow("Company Code (SAP, Optional)", headerOptions, String(state.mapping.companyCodeCol ?? -1), (e) => dispatch({ type: "UPDATE_MAPPING", key: "companyCodeCol", value: e.target.value }))}
                ${lwSelectRow("Fiscal Year (SAP, Optional)", headerOptions, String(state.mapping.fiscalYearCol ?? -1), (e) => dispatch({ type: "UPDATE_MAPPING", key: "fiscalYearCol", value: e.target.value }))}
                ${lwSelectRow("Account Name / Description (Optional)", headerOptions, String(state.mapping.accountNameCol ?? -1), (e) => dispatch({ type: "UPDATE_MAPPING", key: "accountNameCol", value: e.target.value }))}
                ${lwSelectRow("User Name / Posted By (Optional)", headerOptions, String(state.mapping.userNameCol ?? -1), (e) => dispatch({ type: "UPDATE_MAPPING", key: "userNameCol", value: e.target.value }))}
              </div>
              <div class="p-4 space-y-2 border-t">
                <div class="text-xs font-bold uppercase opacity-60">Mapping Profiles</div>
                ${lwEntryRow(
                  "Save Current Mapping As",
                  state.profileName,
                  (e) => dispatch({ type: "SET_PROFILE_NAME", payload: e.target.value }),
                  "e.g. Tally Sales Ledger, SAP FAGLL03",
                  "260px",
                )}
                ${lwRow(
                  "Save Mapping Profile",
                  "Profiles auto-apply next time an export has identical column headers.",
                  html`<button class="btn btn-primary flex items-center gap-1.5" @click="${() => dispatch({ type: "SAVE_PROFILE", name: state.profileName })}">${iconSave(14)}<span>Save Profile</span></button>`,
                )}
                ${state.profiles.map((p) => lwRow(
                  p.name,
                  `Saved ${new Date(p.createdAt).toLocaleDateString("en-IN")} • ${p.signature}`,
                  html`
                    <div class="flex flex-wrap gap-2">
                      <button class="btn btn-secondary" @click="${() => dispatch({ type: "APPLY_PROFILE", id: p.id })}">Apply</button>
                      <button class="btn btn-flat" title="Delete profile" @click="${() => dispatch({ type: "DELETE_PROFILE", id: p.id })}">${iconTrash(14)}</button>
                    </div>
                  `,
                ))}
              </div>
            `,
          ))}
        `))}

        ${when(state.mapping && normalizedResult.txns.length === 0, () => lwGroup("Parsed Ledger Check", lwCard(html`
          <div class="p-4 space-y-2 text-sm">
            <div>
              No valid ledger rows parsed yet. Detected header row: ${state.mapping.headerRowIndex + 1}.
              Skipped rows: ${diagnostics.skippedCount}.
            </div>
            ${skippedReasonEntries.map(([reason, count]) => html`<div class="opacity-70">• ${reason}: ${count}</div>`)}
            <div class="opacity-70">Adjust the header row / column mapping above (check that Date + Debit/Credit or Amount columns are mapped).</div>
          </div>
        `)))}

        ${when(screeningResult, () => html`
          ${lwGroup("2. Ledger Overview", lwCard(html`
            <div class="grid grid-cols-2 md:grid-cols-5 gap-4 p-4">
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Rows / Vouchers</div>
                <div class="text-xl font-bold">${screeningResult.kpis.totalTxns}</div>
                <div class="text-xs opacity-60">${diagnostics.voucherCount} voucher(s)</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Total Debits</div>
                <div class="text-xl font-bold text-red-600">₹${formatINR(screeningResult.kpis.totalDebits)}</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Total Credits</div>
                <div class="text-xl font-bold text-green-600">₹${formatINR(screeningResult.kpis.totalCredits)}</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Net (Dr − Cr)</div>
                <div class="text-xl font-bold">₹${formatINR(screeningResult.kpis.totalDebits - screeningResult.kpis.totalCredits)}</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Flagged / High</div>
                <div class="text-xl font-bold">
                  ${screeningResult.kpis.flaggedCount}
                  <span class="text-sm font-normal opacity-75">(${screeningResult.kpis.highSeverityCount} high)</span>
                </div>
              </div>
            </div>
            ${lwExpanderRow(
              "Parsing Diagnostics",
              `${diagnostics.skippedCount} skipped row(s) • ${diagnostics.unparsedDateCount} unparsed date(s)`,
              state.showDiagnostics,
              () => dispatch({ type: "TOGGLE_DIAGNOSTICS" }),
              html`
                <div class="p-4 space-y-3 text-sm">
                  <div>
                    Parsed rows: ${diagnostics.rowCount} • Distinct vouchers: ${diagnostics.voucherCount} •
                    Debits: ₹${formatINR(diagnostics.totalDebit)} • Credits: ₹${formatINR(diagnostics.totalCredit)} •
                    Net Dr − Cr: ₹${formatINR(diagnostics.totalDebit - diagnostics.totalCredit)}
                  </div>
                  <div class="opacity-70">
                    Note: a single-account ledger normally does not have equal debit and credit totals. If you expect a balanced
                    full ledger, a large mismatch usually means a column is mapped wrongly.
                  </div>
                  ${when(skippedReasonEntries.length > 0, () => html`
                    <div>
                      ${skippedReasonEntries.map(([reason, count]) => html`<div class="opacity-80">• ${reason}: ${count}</div>`)}
                    </div>
                  `)}
                  ${when(normalizedResult.skipped.length > 0, () => html`
                    <div class="overflow-auto max-h-[260px]">
                      <simple-table .data=${[
                        ["Orig Row", "Skip Reason"],
                        ...normalizedResult.skipped.slice(0, 200).map((s) => [String(s.rowIndex), s.reason]),
                      ]}></simple-table>
                    </div>
                  `)}
                </div>
              `,
            )}
            ${when(ruleWarnings.length > 0, () => html`
              <div class="p-4 pt-0 text-sm space-y-1">
                <div class="font-semibold opacity-70">Enabled rules needing mapped columns:</div>
                ${ruleWarnings.map((w) => html`<div class="opacity-70">• ${w}</div>`)}
              </div>
            `)}
            ${lwRow(
              "Export Audit Working Paper (.xlsx)",
              "Includes Executive Summary, Flagged Rows, Voucher Summary, All Rows, Rules Applied, and Mapping & Diagnostics",
              html`<button class="btn btn-primary flex items-center gap-1.5" @click="${exportWorkingPaper}">${iconDownload(15)}<span>Download .xlsx</span></button>`,
            )}
          `))}

          ${lwGroup("3. Screening Results", lwCard(html`
            <div class="p-4 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex-1 min-w-[260px]">
                  ${lwSegmentedControl([
                    { label: `Flagged (${screeningResult.flaggedTxns.length})`, active: state.activeTab === "flagged", onClick: () => dispatch({ type: "SET_TAB", payload: "flagged" }) },
                    { label: `Vouchers (${voucherSummary.length})`, active: state.activeTab === "vouchers", onClick: () => dispatch({ type: "SET_TAB", payload: "vouchers" }) },
                    { label: "Monthly Summary", active: state.activeTab === "monthly", onClick: () => dispatch({ type: "SET_TAB", payload: "monthly" }) },
                    { label: "Rule Hits", active: state.activeTab === "rules_summary", onClick: () => dispatch({ type: "SET_TAB", payload: "rules_summary" }) },
                    { label: "Top Parties", active: state.activeTab === "parties", onClick: () => dispatch({ type: "SET_TAB", payload: "parties" }) },
                  ])}
                </div>
                ${when(activeTableMatrix.length > 1, () => html`
                  <div class="flex items-center gap-2">
                    ${copySplitButton(activeTableMatrix, {
                      label: "Copy",
                      defaultFormat: "tsv",
                      formats: ["tsv", "csv", "json", "plain"],
                      variant: "secondary",
                    })}
                    ${downloadSplitButton(activeTableMatrix, {
                      label: "Export",
                      filename: `ledger-screener-${state.activeTab}`,
                      defaultFormat: "csv",
                      formats: ["csv", "tsv", "json", "xlsx"],
                      sheetName: state.activeTab,
                      variant: "secondary",
                    })}
                  </div>
                `)}
              </div>

              ${when(state.activeTab === "flagged", () => html`
                <div class="space-y-3">
                  <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div class="lw-select">
                      <select .value="${state.severityFilter}" @change="${(e) => dispatch({ type: "SET_FILTER", key: "severityFilter", value: e.target.value })}">
                        <option value="all">All Severities</option>
                        <option value="high">High Severity Only</option>
                        <option value="medium">Medium Severity Only</option>
                        <option value="info">Info Only</option>
                      </select>
                    </div>
                    <div class="lw-select">
                      <select .value="${state.ruleFilter}" @change="${(e) => dispatch({ type: "SET_FILTER", key: "ruleFilter", value: e.target.value })}">
                        <option value="all">All Rules</option>
                        ${state.rules.map((r) => html`<option value="${r.id}">${r.name}</option>`)}
                      </select>
                    </div>
                    <input
                      type="text"
                      class="adw-entry-input"
                      placeholder="Filter voucher, party, narration, ref..."
                      .value="${state.searchQuery}"
                      @input="${(e) => dispatch({ type: "SET_FILTER", key: "searchQuery", value: e.target.value })}"
                    />
                  </div>
                  <div class="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div class="space-y-1">
                      <div class="text-xs opacity-60">From Date</div>
                      <input
                        type="date"
                        class="adw-entry-input"
                        .value="${state.dateFrom}"
                        @input="${(e) => dispatch({ type: "SET_FILTER", key: "dateFrom", value: e.target.value })}"
                      />
                    </div>
                    <div class="space-y-1">
                      <div class="text-xs opacity-60">To Date</div>
                      <input
                        type="date"
                        class="adw-entry-input"
                        .value="${state.dateTo}"
                        @input="${(e) => dispatch({ type: "SET_FILTER", key: "dateTo", value: e.target.value })}"
                      />
                    </div>
                    <div class="space-y-1">
                      <div class="text-xs opacity-60">Min Amount (₹)</div>
                      <input
                        type="number"
                        min="0"
                        class="adw-entry-input"
                        placeholder="0"
                        .value="${state.minAmount}"
                        @input="${(e) => dispatch({ type: "SET_FILTER", key: "minAmount", value: e.target.value })}"
                      />
                    </div>
                    <div class="space-y-1">
                      <div class="text-xs opacity-60">Party / Ledger</div>
                      <div class="lw-select">
                        <select .value="${state.partyFilter}" @change="${(e) => dispatch({ type: "SET_FILTER", key: "partyFilter", value: e.target.value })}">
                          <option value="all">All Parties</option>
                          ${partyOptions.map((p) => html`<option value="${p}">${p}</option>`)}
                        </select>
                      </div>
                    </div>
                  </div>
                  <div class="flex items-center justify-between gap-2">
                    <div class="text-xs opacity-60">
                      Showing ${filteredFlagged.length} of ${screeningResult.flaggedTxns.length} flagged row(s)
                    </div>
                    ${when(
                      state.severityFilter !== "all" ||
                        state.ruleFilter !== "all" ||
                        state.searchQuery ||
                        state.dateFrom ||
                        state.dateTo ||
                        state.minAmount ||
                        state.partyFilter !== "all",
                      () => html`
                        <button class="btn btn-flat" @click="${() => dispatch({ type: "CLEAR_FILTERS" })}">Clear Filters</button>
                      `,
                    )}
                  </div>
                </div>
              `)}

              ${activeTableMatrix.length > 1
                ? html`<div class="overflow-auto max-h-[540px]"><simple-table .data=${activeTableMatrix}></simple-table></div>`
                : lwStatusPage("✓", "No Matching Rows", "No ledger rows matched the current filter or enabled rules.")}
            </div>
          `))}
        `)}

        ${lwGroup("4. Customizable Screening Rules", lwCard(html`
          ${when(relatedPartyRule, () => lwEntryRow(
            "Quick Edit: Related Parties / Group Names",
            relatedPartyRule.keywords || "",
            (e) => dispatch({ type: "UPDATE_RULE", id: "related_party", patch: { keywords: e.target.value } }),
            "Comma-separated names, e.g. ABC INFRA, XYZ HOLDINGS, DIRECTOR",
            "420px",
          ))}

          ${lwRow(
            "Rule Set Management",
            `${state.rules.filter((r) => r.enabled).length} of ${state.rules.length} rules active (auto-saved locally)`,
            html`
              <div class="flex flex-wrap gap-2">
                <button class="btn btn-primary" @click="${() => dispatch({ type: "OPEN_ADD_DIALOG" })}">+ Add Rule</button>
                ${downloadSplitButton(state.rules, {
                  label: "Export Rules",
                  filename: "ledger-screener-rules",
                  defaultFormat: "json",
                  formats: ["json"],
                  variant: "secondary",
                })}
                ${loadSplitButton({
                  label: "Import Rules",
                  defaultAction: "file",
                  accept: ".json,application/json",
                  variant: "secondary",
                  toast: false,
                  onFile: handleImportRulesFile,
                  onPaste: (text) => importRulesFromText(text, "clipboard"),
                })}
                <button
                  class="btn btn-flat flex items-center gap-1.5"
                  @click="${() => {
                    dispatch({ type: "SET_RULES", payload: getDefaultLedgerRules() });
                    dispatch({ type: "SET_BANNER", payload: { message: "Reset rules to default Tally / SAP ledger preset.", type: "info" } });
                  }}"
                >${iconRotateCcw(14)}<span>Reset Defaults</span></button>
              </div>
            `,
          )}

          ${state.rules.map((rule) => lwExpanderRow(
            html`<span class="flex items-center gap-2">${severityBadge(rule.severity)} <span>${rule.name}</span></span>`,
            `${rule.category} • ${rule.enabled ? "Enabled" : "Disabled"} • Min ₹${formatINR(rule.minAmount || 0)}`,
            state.expandedRuleId === rule.id,
            () => dispatch({ type: "TOGGLE_RULE_EXPAND", id: rule.id }),
            html`
              <div class="divide-y">
                ${lwSwitchRow("Rule Enabled", rule.enabled, (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { enabled: e.target.checked } }))}
                ${lwEntryRow("Rule Name", rule.name, (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { name: e.target.value } }), "", "280px")}
                ${lwEntryRow("Category", rule.category, (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { category: e.target.value } }), "", "240px")}
                ${lwSelectRow(
                  "Severity",
                  [
                    { label: "High (Red Flag)", value: "high" },
                    { label: "Medium (Review)", value: "medium" },
                    { label: "Info (Compliance Tag)", value: "info" },
                  ],
                  rule.severity,
                  (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { severity: e.target.value } }),
                )}
                ${lwSelectRow(
                  "Rule Type",
                  RULE_TYPE_OPTIONS,
                  rule.type,
                  (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { type: e.target.value } }),
                )}
                ${lwSelectRow(
                  "Direction",
                  DIRECTION_OPTIONS,
                  rule.direction,
                  (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { direction: e.target.value } }),
                )}
                ${lwEntryRow(
                  "Minimum Amount (₹)",
                  String(rule.minAmount ?? 0),
                  (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { minAmount: Number(e.target.value) || 0 } }),
                  "0",
                  "160px",
                )}
                ${when(rule.type === "keyword" || rule.type === "cash_threshold", () => html`
                  ${lwEntryRow(
                    rule.matchMode === "regex" ? "Regex Pattern" : "Keywords (comma-separated)",
                    rule.keywords || "",
                    (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { keywords: e.target.value } }),
                    "KEYWORD1, KEYWORD2",
                    "340px",
                  )}
                  ${lwSelectRow(
                    "Match Mode",
                    [
                      { label: "Any Keyword (Case-Insensitive)", value: "any" },
                      { label: "Regular Expression (Regex)", value: "regex" },
                    ],
                    rule.matchMode || "any",
                    (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { matchMode: e.target.value } }),
                  )}
                `)}
                ${when(rule.type === "round_figure", () => lwEntryRow(
                  "Multiple Of (₹)",
                  String(rule.multipleOf ?? 100000),
                  (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { multipleOf: Number(e.target.value) || 100000 } }),
                  "100000",
                  "160px",
                ))}
                ${when(rule.type === "round_tripping", () => html`
                  ${lwEntryRow(
                    "Day Window (± days)",
                    String(rule.windowDays ?? 7),
                    (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { windowDays: Number(e.target.value) || 0 } }),
                    "7",
                    "120px",
                  )}
                  ${lwEntryRow(
                    "Amount Tolerance (%)",
                    String(rule.tolerancePct ?? 1),
                    (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { tolerancePct: Number(e.target.value) || 0 } }),
                    "1",
                    "120px",
                  )}
                `)}
                ${when(rule.description, () => html`
                  <div class="px-4 py-2 text-sm opacity-70">${rule.description}</div>
                `)}
                ${lwRow("Delete Rule", "Remove this rule from your saved ruleset", html`
                  <button class="btn btn-destructive" @click="${() => dispatch({ type: "DELETE_RULE", id: rule.id })}">Delete</button>
                `)}
              </div>
            `,
          ))}
        `))}
      </div>

      ${lwDialog(
        state.showAddDialog,
        "Add Custom Ledger Screening Rule",
        html`
          <div class="space-y-2">
            ${lwEntryRow("Rule Name", state.draftRule.name, (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { name: e.target.value } }), "e.g. Specific Vendor Check", "240px")}
            ${lwEntryRow("Category", state.draftRule.category, (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { category: e.target.value } }), "e.g. Duplicate Posting", "240px")}
            ${lwSelectRow(
              "Severity",
              [
                { label: "High", value: "high" },
                { label: "Medium", value: "medium" },
                { label: "Info", value: "info" },
              ],
              state.draftRule.severity,
              (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { severity: e.target.value } }),
            )}
            ${lwSelectRow(
              "Rule Type",
              RULE_TYPE_OPTIONS,
              state.draftRule.type,
              (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { type: e.target.value } }),
            )}
            ${lwSelectRow(
              "Direction",
              DIRECTION_OPTIONS,
              state.draftRule.direction,
              (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { direction: e.target.value } }),
            )}
            ${lwEntryRow("Min Amount (₹)", String(state.draftRule.minAmount), (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { minAmount: Number(e.target.value) || 0 } }), "0", "160px")}
            ${when(state.draftRule.type === "keyword" || state.draftRule.type === "cash_threshold", () => lwEntryRow(
              "Keywords (comma-separated)",
              state.draftRule.keywords,
              (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { keywords: e.target.value } }),
              "PARTY1, PARTY2",
              "240px",
            ))}
          </div>
        `,
        [
          { label: "Cancel", variant: "secondary", onClick: () => dispatch({ type: "CLOSE_ADD_DIALOG" }) },
          { label: "Add Rule", variant: "primary", onClick: () => dispatch({ type: "SAVE_DRAFT_RULE" }) },
        ],
        () => dispatch({ type: "CLOSE_ADD_DIALOG" }),
      )}
    </app-layout>
  `;
}

customElements.define("ledger-screener-app", component(LedgerScreenerApp, { useShadowDOM: false }));
