import { component, useEffect, useReducer } from "/vendor/haunted.js";
import { html, nothing, when } from "/vendor/lit-html.js";
import "/components/drop-zone.js";
import "/components/simple-table.js";
import "/components/status-message.js";
import {
  lwBadge,
  lwCard,
  lwEntryRow,
  lwGroup,
  lwRow,
  lwSegmentedControl,
} from "/components/libadwaita-ui.js";
import {
  copySplitButton,
  downloadSplitButton,
} from "/components/action-components.js";
import { iconDownload } from "/components/icons.js";
import { sanitizeSheetName } from "/utils/table-utils.js";
import { workbookToBlobUrl } from "/utils/xlsx-utils.js";

/**
 * Reads a File asynchronously and returns its ArrayBuffer content.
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
 * Sanitizes a filename to create a clean prefix for Excel sheet names.
 * @param {string} filename
 * @returns {string}
 */
function sanitizeFilename(filename) {
  const name = filename.replace(/\.[^/.]+$/, "");
  return name.substring(0, 20).replace(/[^a-zA-Z0-9]/g, "_");
}

/**
 * Resolves a unique <=31-character Excel sheet name.
 * @param {string} originalSheetName
 * @param {string} filePrefix
 * @param {Set<string>} usedSheetNames
 * @param {'prefix' | 'counter'} collisionMode
 * @returns {string}
 */
function resolveUniqueSheetName(originalSheetName, filePrefix, usedSheetNames, collisionMode) {
  return sanitizeSheetName(originalSheetName, usedSheetNames, {
    stripExt: false,
    prefix: collisionMode === "prefix" ? filePrefix : "",
    fallback: "Sheet",
  });
}

function getInitialMode() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("mode") === "consolidate" ? "consolidate" : "sheets";
  } catch {
    return "sheets";
  }
}

const initialState = {
  mode: getInitialMode(), // 'sheets' | 'consolidate'
  files: /** @type {File[]} */ ([]),
  isProcessing: false,
  statusMessage: "Select Excel (.xlsx / .xls) files above to begin.",
  statusType: /** @type {'info' | 'success' | 'error'} */ ("info"),
  downloadUrl: /** @type {string | null} */ (null),
  downloadFilename: "combined_excel_file.xlsx",

  // Combine Sheets options
  collisionMode: /** @type {'prefix' | 'counter'} */ ("prefix"),
  skipEmptySheets: false,

  // Consolidate Rows options
  headerAnchor: "Date",
  includeSourceCols: true,
  skipEmptyRows: true,
  outputSheetName: "Consolidated",

  // Consolidate preview & metrics
  consolidatedRows: /** @type {any[][]} */ ([]),
  metrics: /** @type {null | { fileCount: number, sheetsJoined: number, rowsConsolidated: number, fileSheetMap: Record<string, { name: string, rows: number }[]> }} */ (null),
};

function reducer(state, action) {
  switch (action.type) {
    case "SET_MODE":
      return {
        ...state,
        mode: action.payload,
        downloadUrl: null,
        consolidatedRows: [],
        metrics: null,
        statusType: "info",
        statusMessage: state.files.length
          ? `${state.files.length} Excel file(s) ready.`
          : "Select Excel (.xlsx / .xls) files above to begin.",
      };
    case "SET_FILES":
      return {
        ...state,
        files: action.payload,
        downloadUrl: null,
        consolidatedRows: [],
        metrics: null,
        statusType: "info",
        statusMessage: action.payload.length
          ? `${action.payload.length} Excel file(s) selected.`
          : "Select Excel (.xlsx / .xls) files above to begin.",
      };
    case "SET_OPTION":
      return {
        ...state,
        [action.key]: action.value,
        downloadUrl: null,
      };
    case "START_PROCESSING":
      return {
        ...state,
        isProcessing: true,
        downloadUrl: null,
        statusType: "info",
        statusMessage: action.payload || "Processing Excel files...",
      };
    case "SET_STATUS":
      return {
        ...state,
        statusType: action.statusType || "info",
        statusMessage: action.message,
      };
    case "FINISH_SHEETS":
      return {
        ...state,
        isProcessing: false,
        downloadUrl: action.url,
        downloadFilename: action.filename,
        statusType: "success",
        statusMessage: action.message,
      };
    case "FINISH_CONSOLIDATE":
      return {
        ...state,
        isProcessing: false,
        downloadUrl: action.url,
        downloadFilename: action.filename,
        consolidatedRows: action.rows,
        metrics: action.metrics,
        statusType: action.rows.length ? "success" : "error",
        statusMessage: action.message,
      };
    case "SET_ERROR":
      return {
        ...state,
        isProcessing: false,
        downloadUrl: null,
        statusType: "error",
        statusMessage: action.payload,
      };
    case "RESET":
      return {
        ...initialState,
        mode: state.mode,
        collisionMode: state.collisionMode,
        skipEmptySheets: state.skipEmptySheets,
        headerAnchor: state.headerAnchor,
        includeSourceCols: state.includeSourceCols,
        skipEmptyRows: state.skipEmptyRows,
        outputSheetName: state.outputSheetName,
      };
    default:
      return state;
  }
}

function ExcelUnifiedApp() {
  const [state, dispatch] = useReducer(reducer, initialState);

  // Revoke previous Blob URLs when replaced or unmounted
  useEffect(() => {
    const url = state.downloadUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [state.downloadUrl]);

  const handleFileSelection = (event) => {
    const rawFiles = event.detail || [];
    const validFiles = Array.from(rawFiles).filter((file) => {
      const lower = file.name.toLowerCase();
      return lower.endsWith(".xlsx") || lower.endsWith(".xls");
    });
    dispatch({ type: "SET_FILES", payload: validFiles });
  };

  const runCombineSheets = async () => {
    const XLSX = /** @type {any} */ (window).XLSX;
    const outputWorkbook = XLSX.utils.book_new();
    const usedSheetNames = new Set();
    let totalSheetsAdded = 0;
    let skippedSheets = 0;

    for (const file of state.files) {
      dispatch({ type: "SET_STATUS", message: `Processing file: ${file.name}...` });
      const data = await readFileAsync(file);
      const inputWorkbook = XLSX.read(data, { type: "array" });
      const filePrefix = sanitizeFilename(file.name);

      for (const originalSheetName of inputWorkbook.SheetNames) {
        const worksheet = inputWorkbook.Sheets[originalSheetName];
        if (state.skipEmptySheets && (!worksheet || !worksheet["!ref"])) {
          skippedSheets++;
          continue;
        }

        const newSheetName = resolveUniqueSheetName(
          originalSheetName,
          filePrefix,
          usedSheetNames,
          state.collisionMode
        );

        XLSX.utils.book_append_sheet(outputWorkbook, worksheet, newSheetName);
        usedSheetNames.add(newSheetName);
        totalSheetsAdded++;
      }
    }

    if (totalSheetsAdded === 0) {
      dispatch({ type: "SET_ERROR", payload: "No non-empty sheets found to combine." });
      return;
    }

    const url = workbookToBlobUrl(outputWorkbook);
    const skippedNote = skippedSheets > 0 ? ` (${skippedSheets} empty skipped)` : "";
    dispatch({
      type: "FINISH_SHEETS",
      url,
      filename: "combined_excel_file.xlsx",
      message: `Merge complete! ${totalSheetsAdded} sheet(s) combined${skippedNote}.`,
    });
  };

  const runConsolidateRows = async () => {
    const XLSX = /** @type {any} */ (window).XLSX;
    /** @type {any[][]} */
    const allRows = [];
    let headersWritten = false;
    let sheetsJoined = 0;
    let rowsConsolidated = 0;
    /** @type {Record<string, { name: string, rows: number }[]>} */
    const fileSheetMap = {};
    const anchor = state.headerAnchor.trim().toLowerCase();

    for (const file of state.files) {
      dispatch({ type: "SET_STATUS", message: `Scanning ${file.name}...` });
      fileSheetMap[file.name] = [];
      const data = await readFileAsync(file);
      const wb = XLSX.read(data, { type: "array" });

      for (const sheetName of wb.SheetNames) {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
          header: 1,
          defval: "",
        });

        const headerIdx = anchor
          ? rows.findIndex((r) =>
              r.some((c) => typeof c === "string" && c.trim().toLowerCase() === anchor)
            )
          : rows.findIndex((r) => r.some((v) => v !== "" && v != null));

        if (headerIdx === -1) continue;

        if (!headersWritten) {
          allRows.push(
            state.includeSourceCols
              ? ["Source File", "Source Sheet", ...rows[headerIdx]]
              : [...rows[headerIdx]]
          );
          headersWritten = true;
        }

        let added = 0;
        for (let i = headerIdx + 1; i < rows.length; i++) {
          const row = rows[i];
          if (state.skipEmptyRows && row.every((v) => v === "" || v == null)) continue;
          allRows.push(state.includeSourceCols ? [file.name, sheetName, ...row] : [...row]);
          added++;
        }

        if (added > 0) {
          sheetsJoined++;
          rowsConsolidated += added;
          fileSheetMap[file.name].push({ name: sheetName, rows: added });
        }
      }
    }

    if (allRows.length === 0) {
      dispatch({
        type: "FINISH_CONSOLIDATE",
        url: null,
        filename: "Consolidated_Excel_Data.xlsx",
        rows: [],
        metrics: {
          fileCount: state.files.length,
          sheetsJoined: 0,
          rowsConsolidated: 0,
          fileSheetMap,
        },
        message: anchor
          ? `No sheets matched target header "${state.headerAnchor}".`
          : "No data rows found in the selected files.",
      });
      return;
    }

    const cleanedRows = allRows.map((r) => {
      let i = r.length - 1;
      while (i >= 0 && (r[i] === "" || r[i] == null)) i--;
      return r.slice(0, i + 1);
    });

    const ws = XLSX.utils.aoa_to_sheet(cleanedRows);
    const wb = XLSX.utils.book_new();
    const safeSheetName = (state.outputSheetName.trim() || "Consolidated").substring(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName);

    const url = workbookToBlobUrl(wb);

    dispatch({
      type: "FINISH_CONSOLIDATE",
      url,
      filename: "Consolidated_Excel_Data.xlsx",
      rows: cleanedRows,
      metrics: {
        fileCount: state.files.length,
        sheetsJoined,
        rowsConsolidated,
        fileSheetMap,
      },
      message: `Consolidated ${rowsConsolidated} row(s) from ${sheetsJoined} sheet(s).`,
    });
  };

  const processFiles = async () => {
    if (state.files.length === 0 || state.isProcessing) return;
    const XLSX = /** @type {any} */ (window).XLSX;
    if (!XLSX) {
      dispatch({ type: "SET_ERROR", payload: "SheetJS library failed to load." });
      return;
    }

    dispatch({
      type: "START_PROCESSING",
      payload:
        state.mode === "sheets"
          ? "Combining sheets into one workbook..."
          : "Consolidating rows across sheets...",
    });

    try {
      if (state.mode === "sheets") {
        await runCombineSheets();
      } else {
        await runConsolidateRows();
      }
    } catch (err) {
      console.error("Excel processing error:", err);
      dispatch({
        type: "SET_ERROR",
        payload: `An error occurred: ${err.message || "Ensure files are valid Excel workbooks."}`,
      });
    }
  };

  return html`
    <app-layout title="Excel Combiner & Consolidator">
      <div class="space-y-6">
        ${lwGroup("Mode & Files", lwCard(html`
          ${lwRow(
            "Operation Mode",
            state.mode === "sheets"
              ? "Merge all sheets as separate tabs in one workbook"
              : "Stack matching rows from all sheets into a single sheet",
            lwSegmentedControl([
              {
                label: "Combine Sheets",
                active: state.mode === "sheets",
                onClick: () => dispatch({ type: "SET_MODE", payload: "sheets" }),
              },
              {
                label: "Consolidate Rows",
                active: state.mode === "consolidate",
                onClick: () => dispatch({ type: "SET_MODE", payload: "consolidate" }),
              },
            ], "50%")
          )}
          <div class="p-4 border-t border-[var(--adw-card-border)]">
            <drop-zone
              ?disabled=${state.isProcessing}
              subtitle="Drop multiple .xlsx or .xls files"
              @file-selected=${handleFileSelection}
            ></drop-zone>
          </div>
        `))}

        ${lwGroup(
          state.mode === "sheets" ? "Sheet Combiner Options" : "Row Consolidator Options",
          lwCard(
            state.mode === "sheets"
              ? html`
                  ${lwRow(
                    "Duplicate Sheet Names",
                    "How to rename sheets with identical names across files",
                    lwSegmentedControl([
                      {
                        label: "Prefix File",
                        active: state.collisionMode === "prefix",
                        onClick: () =>
                          dispatch({ type: "SET_OPTION", key: "collisionMode", value: "prefix" }),
                      },
                      {
                        label: "Numbered",
                        active: state.collisionMode === "counter",
                        onClick: () =>
                          dispatch({ type: "SET_OPTION", key: "collisionMode", value: "counter" }),
                      },
                    ], "50%")
                  )}
                  ${lwRow(
                    "Skip Empty Sheets",
                    "Omit worksheets that contain no cells",
                    html`
                      <input
                        type="checkbox"
                        class="nd-switch"
                        .checked=${state.skipEmptySheets}
                        @change=${(e) =>
                          dispatch({
                            type: "SET_OPTION",
                            key: "skipEmptySheets",
                            value: e.target.checked,
                          })}
                      />
                    `
                  )}
                `
              : html`
                  ${lwEntryRow(
                    "Target Header Anchor",
                    state.headerAnchor,
                    (e) =>
                      dispatch({
                        type: "SET_OPTION",
                        key: "headerAnchor",
                        value: e.target.value,
                      }),
                    "e.g. Date (blank = first row)",
                    "220px"
                  )}
                  ${lwEntryRow(
                    "Output Sheet Name",
                    state.outputSheetName,
                    (e) =>
                      dispatch({
                        type: "SET_OPTION",
                        key: "outputSheetName",
                        value: e.target.value,
                      }),
                    "Consolidated",
                    "220px"
                  )}
                  ${lwRow(
                    "Include Source Columns",
                    "Prepend Source File and Source Sheet columns",
                    html`
                      <input
                        type="checkbox"
                        class="nd-switch"
                        .checked=${state.includeSourceCols}
                        @change=${(e) =>
                          dispatch({
                            type: "SET_OPTION",
                            key: "includeSourceCols",
                            value: e.target.checked,
                          })}
                      />
                    `
                  )}
                  ${lwRow(
                    "Skip Empty Rows",
                    "Ignore completely blank rows below the header",
                    html`
                      <input
                        type="checkbox"
                        class="nd-switch"
                        .checked=${state.skipEmptyRows}
                        @change=${(e) =>
                          dispatch({
                            type: "SET_OPTION",
                            key: "skipEmptyRows",
                            value: e.target.checked,
                          })}
                      />
                    `
                  )}
                `
          )
        )}

        ${when(
          state.files.length > 0,
          () => lwGroup(
            "Selected Files",
            lwCard(html`
              <div class="max-h-60 overflow-y-auto">
                ${state.files.map((file) =>
                  lwRow(file.name, `${(file.size / 1024).toFixed(1)} KB`, lwBadge("Excel"))
                )}
              </div>
            `)
          )
        )}

        <status-message .type=${state.statusType} .message=${state.statusMessage}></status-message>

        <div class="flex flex-col sm:flex-row gap-3">
          <button
            @click=${processFiles}
            .disabled=${state.files.length === 0 || state.isProcessing}
            class="btn btn-primary flex-1 py-3.5 text-base"
          >
            ${state.isProcessing
              ? "Processing..."
              : state.mode === "sheets"
                ? "Combine Sheets"
                : "Consolidate Rows"}
          </button>

          ${when(
            state.files.length > 0 || state.downloadUrl,
            () => html`
              <button
                @click=${() => dispatch({ type: "RESET" })}
                class="btn btn-secondary py-3.5 px-5"
              >
                Reset
              </button>
            `
          )}
        </div>

        ${when(
          state.downloadUrl,
          () => html`
            <a
              href=${state.downloadUrl}
              download=${state.downloadFilename}
              class="btn btn-secondary w-full py-3.5 flex items-center justify-center gap-2 no-underline"
            >
              ${iconDownload(15)}
              <span>Download ${state.downloadFilename}</span>
            </a>
          `
        )}

        ${when(
          state.mode === "consolidate" && state.metrics,
          () => html`
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div class="adw-card p-4 text-center">
                <span class="text-xs font-bold text-slate-500 uppercase">Files</span>
                <div class="text-2xl font-bold text-blue-600">${state.metrics.fileCount}</div>
              </div>
              <div class="adw-card p-4 text-center">
                <span class="text-xs font-bold text-slate-500 uppercase">Sheets Matched</span>
                <div class="text-2xl font-bold text-blue-600">${state.metrics.sheetsJoined}</div>
              </div>
              <div class="adw-card p-4 text-center">
                <span class="text-xs font-bold text-slate-500 uppercase">Rows Consolidated</span>
                <div class="text-2xl font-bold text-blue-600">${state.metrics.rowsConsolidated}</div>
              </div>
            </div>

            ${lwGroup(
              "Sheet Match Breakdown",
              lwCard(html`
                <div>
                  ${Object.entries(state.metrics.fileSheetMap).map(([filename, sheets]) =>
                    lwRow(
                      filename,
                      `${sheets.length} sheet(s) matched`,
                      html`
                        <div class="flex gap-1.5 flex-wrap justify-end">
                          ${sheets.map((s) => lwBadge(`${s.name} (${s.rows})`))}
                        </div>
                      `
                    )
                  )}
                </div>
              `)
            )}
          `
        )}

        ${when(
          state.mode === "consolidate" && state.consolidatedRows.length > 0,
          () => lwGroup(
            "Data Preview (Top 100 Rows)",
            lwCard(html`
              <div class="p-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs text-slate-500">${state.consolidatedRows.length} total row(s)</span>
                <div class="flex items-center gap-2">
                  ${copySplitButton(state.consolidatedRows, {
                    label: "Copy",
                    defaultFormat: "tsv",
                    formats: ["tsv", "csv", "json", "plain"],
                    variant: "secondary",
                  })}
                  ${downloadSplitButton(state.consolidatedRows, {
                    label: "Export",
                    filename: state.downloadFilename.replace(/\.xlsx$/i, "") || "consolidated-excel",
                    defaultFormat: "csv",
                    formats: ["csv", "tsv", "json", "xlsx"],
                    sheetName: "Consolidated",
                    variant: "secondary",
                  })}
                </div>
              </div>
              <div class="overflow-auto max-h-[500px]">
                <simple-table .data=${state.consolidatedRows.slice(0, 100)}></simple-table>
              </div>
            `)
          )
        )}
      </div>
    </app-layout>
  `;
}

customElements.define("excel-unified-app", component(ExcelUnifiedApp, { useShadowDOM: false }));
