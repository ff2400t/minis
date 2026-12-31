import { component, useEffect, useMemo, useReducer, useRef } from "/vendor/haunted.js";
import { html, nothing, when } from "/vendor/lit-html.js";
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
  detectColumns,
  formatINR,
  getDefaultRules,
  normalizeTransactions,
  screenTransactions,
} from "/bank-screener-engine.js";
import {
  copySplitButton,
  downloadSplitButton,
  loadSplitButton,
} from "/components/action-components.js";
import { iconDownload, iconRotateCcw } from "/components/icons.js";
import { sanitizeSheetName } from "/utils/table-utils.js";
import { coerceMatrix } from "/utils/xlsx-utils.js";

const STORAGE_KEY = "minis_bank_screener_rules_v1";

/**
 * Load saved rules from localStorage with safe fallback.
 * @returns {import("/bank-screener-engine.js").ScreenerRule[]}
 */
function loadSavedRules() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultRules();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // Ignore storage errors
  }
  return getDefaultRules();
}

/**
 * Read a File as ArrayBuffer.
 * @param {File} file
 * @returns {Promise<ArrayBuffer>}
 */
function readFileAsync(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(/** @type {ArrayBuffer} */ (e.target?.result));
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsArrayBuffer(file);
  });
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
    windowDays: 1,
    tolerancePct: 1,
    description: "",
  };
}

const initialState = {
  fileName: "",
  sheetNames: /** @type {string[]} */ ([]),
  selectedSheet: "",
  rawSheets: /** @type {Record<string, any[][]>} */ ({}),
  mapping: /** @type {import("/bank-screener-engine.js").ColumnMapping | null} */ (null),
  showMapping: false,

  rules: loadSavedRules(),
  expandedRuleId: /** @type {string | null} */ (null),
  showAddDialog: false,
  draftRule: createBlankRule(),

  activeTab: /** @type {'flagged' | 'monthly' | 'rules_summary' | 'parties'} */ ("flagged"),
  severityFilter: /** @type {'all' | 'high' | 'medium' | 'info'} */ ("all"),
  ruleFilter: "all",
  searchQuery: "",

  banner: /** @type {null | { message: string, type: 'info' | 'success' | 'error' }} */ (null),
};

function reducer(state, action) {
  switch (action.type) {
    case "LOAD_WORKBOOK": {
      const { fileName, sheetNames, selectedSheet, rawSheets, mapping } = action.payload;
      return {
        ...state,
        fileName,
        sheetNames,
        selectedSheet,
        rawSheets,
        mapping,
        banner: {
          message: `Loaded "${fileName}" (${(rawSheets[selectedSheet] || []).length} raw rows).`,
          type: "success",
        },
      };
    }
    case "SELECT_SHEET": {
      const sheetName = action.payload;
      const rows = state.rawSheets[sheetName] || [];
      return {
        ...state,
        selectedSheet: sheetName,
        mapping: detectColumns(rows),
      };
    }
    case "UPDATE_MAPPING":
      return {
        ...state,
        mapping: { ...state.mapping, [action.key]: Number(action.value) },
      };
    case "TOGGLE_MAPPING":
      return { ...state, showMapping: !state.showMapping };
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
    case "SET_TAB":
      return { ...state, activeTab: action.payload };
    case "SET_FILTER":
      return { ...state, [action.key]: action.value };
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

function BankStatementScreenerApp() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const tableRef = useRef(/** @type {any} */ (null));

  // Persist rules to localStorage whenever they change
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.rules));
    } catch {
      // Ignore storage quota / security errors
    }
  }, [state.rules]);

  const currentRows = useMemo(() => {
    if (!state.selectedSheet) return [];
    return state.rawSheets[state.selectedSheet] || [];
  }, [state.rawSheets, state.selectedSheet]);

  const normalizedTxns = useMemo(() => {
    if (!state.mapping || currentRows.length === 0) return [];
    return normalizeTransactions(currentRows, state.mapping);
  }, [currentRows, state.mapping]);

  const screeningResult = useMemo(() => {
    if (normalizedTxns.length === 0) return null;
    return screenTransactions(normalizedTxns, state.rules);
  }, [normalizedTxns, state.rules]);

  const filteredFlagged = useMemo(() => {
    if (!screeningResult) return [];
    const q = state.searchQuery.trim().toLowerCase();
    return screeningResult.flaggedTxns.filter((t) => {
      if (state.severityFilter !== "all" && t.highestSeverity !== state.severityFilter) {
        return false;
      }
      if (state.ruleFilter !== "all" && !t.matches.some((m) => m.ruleId === state.ruleFilter)) {
        return false;
      }
      if (q && !`${t.narration} ${t.refNo} ${t.matches.map((m) => m.ruleName).join(" ")}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [screeningResult, state.severityFilter, state.ruleFilter, state.searchQuery]);

  // Build table matrix for <simple-table> based on active tab
  const activeTableMatrix = useMemo(() => {
    if (!screeningResult) return [];

    if (state.activeTab === "flagged") {
      const header = ["Row", "Date", "Narration", "Ref/Chq", "Debit (₹)", "Credit (₹)", "Severity", "Matched Rules & Reasons"];
      const body = filteredFlagged.map((t) => [
        String(t.rowIndex),
        t.dateStr,
        t.narration,
        t.refNo,
        t.debit > 0 ? formatINR(t.debit) : "",
        t.credit > 0 ? formatINR(t.credit) : "",
        (t.highestSeverity || "").toUpperCase(),
        t.matches.map((m) => `[${m.ruleName}] ${m.reason}`).join(" | "),
      ]);
      return [header, ...body];
    }

    if (state.activeTab === "monthly") {
      const header = ["Month", "Txns", "Total Credits (₹)", "Total Debits (₹)", "Net Cash Flow (₹)", "Flagged Txns", "Flagged Value (₹)"];
      const body = screeningResult.monthlySummary.map((m) => [
        m.month,
        String(m.txns),
        formatINR(m.credits),
        formatINR(m.debits),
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

    const header = ["Narration / Party Pattern", "Txn Count", "Total Debit (₹)", "Total Credit (₹)"];
    const body = screeningResult.topParties.map((p) => [
      p.narration,
      String(p.count),
      formatINR(p.totalDebit),
      formatINR(p.totalCredit),
    ]);
    return [header, ...body];
  }, [screeningResult, state.activeTab, filteredFlagged]);

  // (table data is bound directly via .data=${activeTableMatrix})

  const handleFileSelected = async (e) => {
    const files = e.detail;
    if (!files || files.length === 0) return;
    const file = files[0];

    try {
      const buf = await readFileAsync(file);
      // @ts-ignore: XLSX loaded from CDN
      const wb = XLSX.read(buf, { type: "array", cellDates: false });
      /** @type {Record<string, any[][]>} */
      const rawSheets = {};
      for (const name of wb.SheetNames) {
        // @ts-ignore
        rawSheets[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "" });
      }
      const firstSheet = wb.SheetNames[0];
      const mapping = detectColumns(rawSheets[firstSheet] || []);
      dispatch({
        type: "LOAD_WORKBOOK",
        payload: {
          fileName: file.name,
          sheetNames: wb.SheetNames,
          selectedSheet: firstSheet,
          rawSheets,
          mapping,
        },
      });
    } catch (err) {
      dispatch({
        type: "SET_BANNER",
        payload: { message: err instanceof Error ? err.message : "Failed to parse file.", type: "error" },
      });
    }
  };

  const handleExportExcel = () => {
    if (!screeningResult) return;
    // @ts-ignore
    if (typeof XLSX === "undefined") {
      dispatch({ type: "SET_BANNER", payload: { message: "Excel library not loaded yet.", type: "error" } });
      return;
    }

    const { kpis, monthlySummary, ruleSummary, flaggedTxns, txns } = screeningResult;

    const summaryRows = [
      ["Bank Statement Cash-Flow & Diversion Screening Working Paper"],
      ["Source File", state.fileName, "Sheet", state.selectedSheet],
      ["Generated On", new Date().toLocaleString("en-IN")],
      [],
      ["Metric", "Value"],
      ["Total Transactions", kpis.totalTxns],
      ["Total Credits (₹)", Number(kpis.totalCredits.toFixed(2))],
      ["Total Debits (₹)", Number(kpis.totalDebits.toFixed(2))],
      ["Net Cash Flow (₹)", Number(kpis.netCashFlow.toFixed(2))],
      ["Flagged Transactions", kpis.flaggedCount],
      ["High-Severity Alerts", kpis.highSeverityCount],
      [],
      ["Monthly Cash-Flow Summary"],
      ["Month", "Txns", "Credits (₹)", "Debits (₹)", "Net Flow (₹)", "Flagged Txns", "Flagged Value (₹)"],
      ...monthlySummary.map((m) => [
        m.month,
        m.txns,
        Number(m.credits.toFixed(2)),
        Number(m.debits.toFixed(2)),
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
      ["Orig Row", "Date", "Narration", "Ref/Chq", "Debit (₹)", "Credit (₹)", "Balance (₹)", "Highest Severity", "Matched Rules", "Match Reasons"],
      ...flaggedTxns.map((t) => [
        t.rowIndex,
        t.dateStr,
        t.narration,
        t.refNo,
        t.debit || 0,
        t.credit || 0,
        t.balance ?? "",
        (t.highestSeverity || "").toUpperCase(),
        t.matches.map((m) => m.ruleName).join("; "),
        t.matches.map((m) => m.reason).join(" | "),
      ]),
    ];

    const allRows = [
      ["Orig Row", "Date", "Narration", "Ref/Chq", "Debit (₹)", "Credit (₹)", "Balance (₹)", "Severity", "Flags"],
      ...txns.map((t) => [
        t.rowIndex,
        t.dateStr,
        t.narration,
        t.refNo,
        t.debit || 0,
        t.credit || 0,
        t.balance ?? "",
        t.highestSeverity ? t.highestSeverity.toUpperCase() : "",
        t.matches.map((m) => `[${m.ruleName}] ${m.reason}`).join(" | "),
      ]),
    ];

    const rulesRows = [
      ["Rule ID", "Name", "Enabled", "Severity", "Category", "Type", "Direction", "Min Amount (₹)", "Keywords / Regex", "Extra Params"],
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
      ]),
    ];

    // @ts-ignore
    const wb = XLSX.utils.book_new();
    const usedNames = new Set();
    const sheets = [
      { name: "Executive Summary", rows: summaryRows },
      { name: "Flagged Transactions", rows: flaggedRows },
      { name: "All Transactions", rows: allRows },
      { name: "Rules Applied", rows: rulesRows },
    ];

    for (const s of sheets) {
      const safeName = sanitizeSheetName(s.name, usedNames);
      // @ts-ignore
      const ws = XLSX.utils.aoa_to_sheet(coerceMatrix(s.rows));
      // @ts-ignore
      XLSX.utils.book_append_sheet(wb, ws, safeName);
    }

    const baseName = (state.fileName || "bank_statement").replace(/\.[^/.]+$/, "");
    // @ts-ignore
    XLSX.writeFile(wb, `${baseName}_ASM_Screened.xlsx`);
    dispatch({
      type: "SET_BANNER",
      payload: { message: `Exported "${baseName}_ASM_Screened.xlsx" with 4 audit working paper tabs.`, type: "success" },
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

  return html`
    <app-layout title="Bank Statement Screener">
      <div class="max-w-5xl mx-auto p-6 space-y-6">
        ${when(state.banner, () => lwBanner(
          state.banner.message,
          state.banner.type,
          () => dispatch({ type: "SET_BANNER", payload: null }),
        ))}

        ${lwGroup("1. Upload Bank Statement", lwCard(html`
          <div class="p-4">
            <drop-zone
              accepted=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
              subtitle="Excel (.xlsx, .xls) or CSV bank statement — processed 100% locally in your browser"
              @file-selected="${handleFileSelected}"
            ></drop-zone>
          </div>
          ${when(state.sheetNames.length > 1, () => lwSelectRow(
            "Worksheet",
            state.sheetNames.map((n) => ({ label: n, value: n })),
            state.selectedSheet,
            (e) => dispatch({ type: "SELECT_SHEET", payload: e.target.value }),
            "Multiple sheets detected — pick the statement tab",
          ))}
          ${when(state.mapping, () => lwExpanderRow(
            "Column Mapping",
            `Header Row: ${state.mapping.headerRowIndex + 1} • Parsed ${normalizedTxns.length} transaction(s)`,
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
                ${lwSelectRow("Narration / Particulars", headerOptions, String(state.mapping.narrationCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "narrationCol", value: e.target.value }))}
                ${lwSelectRow("Debit / Withdrawal", headerOptions, String(state.mapping.debitCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "debitCol", value: e.target.value }))}
                ${lwSelectRow("Credit / Deposit", headerOptions, String(state.mapping.creditCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "creditCol", value: e.target.value }))}
                ${lwSelectRow("Single Amount Col (Optional)", headerOptions, String(state.mapping.amountCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "amountCol", value: e.target.value }), "Use if Debit & Credit share one column")}
                ${lwSelectRow("Dr/Cr Indicator Col (Optional)", headerOptions, String(state.mapping.drcrCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "drcrCol", value: e.target.value }))}
                ${lwSelectRow("Balance Column (Optional)", headerOptions, String(state.mapping.balanceCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "balanceCol", value: e.target.value }))}
                ${lwSelectRow("Ref / Chq / UTR (Optional)", headerOptions, String(state.mapping.refCol), (e) => dispatch({ type: "UPDATE_MAPPING", key: "refCol", value: e.target.value }))}
              </div>
            `,
          ))}
        `))}

        ${when(screeningResult, () => html`
          ${lwGroup("2. Cash-Flow & Screening Overview", lwCard(html`
            <div class="grid grid-cols-2 md:grid-cols-5 gap-4 p-4">
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Transactions</div>
                <div class="text-xl font-bold">${screeningResult.kpis.totalTxns}</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Total Credits</div>
                <div class="text-xl font-bold text-green-600">₹${formatINR(screeningResult.kpis.totalCredits)}</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Total Debits</div>
                <div class="text-xl font-bold text-red-600">₹${formatINR(screeningResult.kpis.totalDebits)}</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Net Cash Flow</div>
                <div class="text-xl font-bold">₹${formatINR(screeningResult.kpis.netCashFlow)}</div>
              </div>
              <div>
                <div class="text-xs opacity-60 uppercase font-semibold">Flagged / High</div>
                <div class="text-xl font-bold">
                  ${screeningResult.kpis.flaggedCount}
                  <span class="text-sm font-normal opacity-75">(${screeningResult.kpis.highSeverityCount} high)</span>
                </div>
              </div>
            </div>
            ${lwRow(
              "Export Audit Working Paper (.xlsx)",
              "Includes Executive Summary, Flagged Transactions, All Transactions, and Rules Applied",
              html`<button class="btn btn-primary flex items-center gap-1.5" @click="${handleExportExcel}">${iconDownload(15)}<span>Download .xlsx</span></button>`,
            )}
          `))}

          ${lwGroup("3. Screening Results", lwCard(html`
            <div class="p-4 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex-1 min-w-[260px]">
                  ${lwSegmentedControl([
                    { label: `Flagged (${screeningResult.flaggedTxns.length})`, active: state.activeTab === "flagged", onClick: () => dispatch({ type: "SET_TAB", payload: "flagged" }) },
                    { label: "Monthly Cash Flow", active: state.activeTab === "monthly", onClick: () => dispatch({ type: "SET_TAB", payload: "monthly" }) },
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
                      filename: `bank-screener-${state.activeTab}`,
                      defaultFormat: "csv",
                      formats: ["csv", "tsv", "json", "xlsx"],
                      sheetName: state.activeTab,
                      variant: "secondary",
                    })}
                  </div>
                `)}
              </div>

              ${when(state.activeTab === "flagged", () => html`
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
                    placeholder="Filter narration / UTR..."
                    .value="${state.searchQuery}"
                    @input="${(e) => dispatch({ type: "SET_FILTER", key: "searchQuery", value: e.target.value })}"
                  />
                </div>
              `)}

              ${activeTableMatrix.length > 1
                ? html`<div class="overflow-auto max-h-[540px]"><simple-table .data=${activeTableMatrix}></simple-table></div>`
                : lwStatusPage("✓", "No Matching Rows", "No transactions matched the current filter or enabled rules.")}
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
                  filename: "asm-bank-screener-rules",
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
                    dispatch({ type: "SET_RULES", payload: getDefaultRules() });
                    dispatch({ type: "SET_BANNER", payload: { message: "Reset rules to default ASM / Stock Audit preset.", type: "info" } });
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
                  [
                    { label: "Keyword / Regex Match", value: "keyword" },
                    { label: "Cash Threshold", value: "cash_threshold" },
                    { label: "Round-Figure Multiple", value: "round_figure" },
                    { label: "Round-Tripping (In/Out)", value: "round_tripping" },
                    { label: "High-Value Amount", value: "high_value" },
                  ],
                  rule.type,
                  (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { type: e.target.value } }),
                )}
                ${lwSelectRow(
                  "Direction",
                  [
                    { label: "Both Debit & Credit", value: "all" },
                    { label: "Debit (Outflow) Only", value: "debit" },
                    { label: "Credit (Inflow) Only", value: "credit" },
                  ],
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
                    String(rule.windowDays ?? 1),
                    (e) => dispatch({ type: "UPDATE_RULE", id: rule.id, patch: { windowDays: Number(e.target.value) || 0 } }),
                    "1",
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
        "Add Custom Screening Rule",
        html`
          <div class="space-y-2">
            ${lwEntryRow("Rule Name", state.draftRule.name, (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { name: e.target.value } }), "e.g. Specific Vendor Check", "240px")}
            ${lwEntryRow("Category", state.draftRule.category, (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { category: e.target.value } }), "e.g. End-Use", "240px")}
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
              [
                { label: "Keyword / Regex Match", value: "keyword" },
                { label: "Cash Threshold", value: "cash_threshold" },
                { label: "Round-Figure Multiple", value: "round_figure" },
                { label: "Round-Tripping (In/Out)", value: "round_tripping" },
                { label: "High-Value Amount", value: "high_value" },
              ],
              state.draftRule.type,
              (e) => dispatch({ type: "UPDATE_DRAFT_RULE", patch: { type: e.target.value } }),
            )}
            ${lwSelectRow(
              "Direction",
              [
                { label: "Both", value: "all" },
                { label: "Debit Only", value: "debit" },
                { label: "Credit Only", value: "credit" },
              ],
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

customElements.define("bank-statement-screener-app", component(BankStatementScreenerApp, { useShadowDOM: false }));
