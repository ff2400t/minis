/**
 * custom-extractor.js — Experimental custom PDF data extractor workspace.
 *
 * Loads the Tabula library as a standalone engine and lets you write
 * custom JavaScript extraction functions to transform raw PDF tables
 * into clean, structured data.
 *
 * Features:
 *   • PDF upload + render to canvas
 *   • TabulaExtractor (lattice / stream) for raw table extraction
 *   • Code editor for custom transform functions (runs in a sandbox)
 *   • Live table preview of extracted/transformed data
 *   • Export to CSV or Excel (.xlsx)
 *   • Save/load extractor configs to localStorage
 *   • Built-in templates (Tally ledger, GST invoice, generic table)
 *
 * The custom extractor function signature:
 *
 *   function extract(matrix, opts) {
 *     // matrix: string[][] — raw table from Tabula
 *     // opts:   { fileName, pageNum, skipHeaderRows, ... }
 *     // returns: string[][] — cleaned table
 *   }
 *
 * The function runs with `TabulaExtractor` available globally via `window.TabulaExtractor`.
 */

import { html } from "/vendor/lit-html.js";
import { component, useState, useEffect, useRef } from "/vendor/haunted.js";
import { TabulaExtractor } from "/tabula-library.js";
import {
  matrixToCsv,
  matrixToTsv,
} from "/utils/table-utils.js";
import {
  downloadBlob,
  readStorageJson,
  writeStorageJson,
  setupWindowFileDrop,
} from "/utils/browser-utils.js";
import {
  lwBadge,
  lwMenuButton,
  lwMenuItem,
  lwSplitButton,
  lwSpinner,
  lwDialog,
  lwExpanderRow,
  lwEntryRow,
  lwSelectRow,
  lwSwitchRow,
  lwTabs,
} from "/components/libadwaita-ui.js";

// ---------------------------------------------------------------------------
// Built-in extractor templates
// ---------------------------------------------------------------------------

const TEMPLATES = [
  {
    id: "generic",
    title: "Generic Table",
    desc: "Extracts any grid-like table. Drops empty rows/cols, trims whitespace.",
    tags: ["generic", "tables"],
    mode: "lattice",
    code: `function extract(matrix, opts) {
  // Trim whitespace from every cell
  return matrix.map(row =>
    row.map(cell => (cell || "").trim())
  ).filter(row =>
    // Drop fully-empty rows
    row.some(cell => cell.length > 0)
  );
}`,
  },
  {
    id: "tally-ledger",
    title: "Tally Ledger",
    desc: "For Tally ERP ledger PDFs. Stream mode (whitespace columns) — no ruled lines needed.",
    tags: ["tally", "ledger", "accounting"],
    mode: "stream",
    code: `function extract(matrix, opts) {
  const rows = matrix.map(r => r.map(c => (c || "").trim()));

  // Find the header row ("Date" + "Particulars")
  const headerIdx = TallyHelpers.findHeaderRow(rows);
  if (headerIdx === -1) {
    return rows.filter(r => r.some(c => c.length > 0));
  }

  const header = rows[headerIdx];

  // Detect column positions by header names
  const colIndex = (name) => header.findIndex((c) =>
    (c || "").toLowerCase().includes(name.toLowerCase())
  );
  const dateCol  = colIndex("date") !== -1 ? colIndex("date") : 0;
  const narrCol  = colIndex("particular") !== -1 ? colIndex("particular") :
                   colIndex("narration") !== -1 ? colIndex("narration") : 1;
  const drCol    = colIndex("debit") !== -1 ? colIndex("debit") : 2;
  const crCol    = colIndex("credit") !== -1 ? colIndex("credit") : 3;

  // Data rows start after header
  const dataRows = rows.slice(headerIdx + 1);

  // Use TallyHelpers to group entries (handles multi-row narration, date carry-forward, Dr/Cr detection)
  const grouped = TallyHelpers.groupTallyEntries(dataRows, {
    dateCol, drCol, crCol, narrationCol: narrCol,
  });

  return [header, ...grouped];
}`,
  },
  {
    id: "gst-invoice",
    title: "GST Invoice",
    desc: "Extract GST invoice line items: HSN, Description, Qty, Rate, Amount, Tax.",
    tags: ["gst", "invoice", "tax"],
    mode: "lattice",
    code: `function extract(matrix, opts) {
  const rows = matrix.map(r => r.map(c => (c || "").trim()));
  const cleaned = [];

  // Find header row
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const joined = rows[i].join(" ").toLowerCase();
    if ((joined.includes("hsn") || joined.includes("sac")) && joined.includes("amount")) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx !== -1) {
    cleaned.push(rows[headerIdx]);
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      // GST line items usually have a numeric HSN/SAC in first or second col
      const hsn = (row[0] || "").trim();
      if (/^\\d{4,8}$/.test(hsn)) {
        cleaned.push(row);
      }
    }
  } else {
    return rows.filter(r => r.some(c => c.length > 0));
  }

  return cleaned;
}`,
  },
  {
    id: "bank-statement",
    title: "Bank Statement",
    desc: "Extract bank statement rows: Date, Description, Debit, Credit, Balance.",
    tags: ["bank", "statement", "finance"],
    mode: "stream",
    code: `function extract(matrix, opts) {
  const rows = matrix.map(r => r.map(c => (c || "").trim()));
  const cleaned = [];

  // Find header row
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const joined = rows[i].join(" ").toLowerCase();
    if (joined.includes("date") && (joined.includes("debit") || joined.includes("credit") || joined.includes("balance"))) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx !== -1) {
    cleaned.push(rows[headerIdx]);
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const dateCol = (row[0] || "").trim();
      if (/\\d{1,2}[-/]\\w{3}[-/]\\d{4}|\\d{1,2}[-/]\\d{1,2}[-/]\\d{4}/.test(dateCol)) {
        cleaned.push(row);
      }
    }
  } else {
    return rows.filter(r => r.some(c => c.length > 0));
  }

  return cleaned;
}`,
  },
];

// ---------------------------------------------------------------------------
// TallyHelpers — shared helpers for Tally ledger extraction
// Available globally as window.TallyHelpers inside the custom extractor sandbox.
// ---------------------------------------------------------------------------

const TallyHelpers = {
  /** Regex matching common Tally date formats: DD-MMM-YYYY, DD/MM/YYYY, DD-MM-YYYY */
  DATE_RE: /^\d{1,2}[-/](?:\d{1,2}|[A-Za-z]{3})[-/]\d{4}$/,

  /** Regex matching a Dr/Cr amount (may include commas and optional negative parens) */
  AMOUNT_RE: /^\(?[\d,]+(\.\d{1,2})?\)?$/,

  /**
   * Find the index of the header row containing "Date" and "Particulars"
   * within the first N rows.
   */
  findHeaderRow(matrix, maxRows = 10) {
    const rows = matrix.slice(0, maxRows);
    for (let i = 0; i < rows.length; i++) {
      const joined = rows[i].join(" ").toLowerCase();
      if (joined.includes("date") && joined.includes("particular")) {
        return i;
      }
    }
    return -1;
  },

  /**
   * Test whether a cell looks like a Dr/Cr amount column.
   */
  isAmount(cell) {
    return this.AMOUNT_RE.test((cell || "").trim());
  },

  /**
   * Test whether a cell looks like a date.
   */
  isDate(cell) {
    return this.DATE_RE.test((cell || "").trim());
  },

  /**
   * Tally-aware row grouping.
   *
   * Tally ledgers often have:
   *   • Multi-row narration (wraps across several lines)
   *   • Date only on the first row of a multi-row entry (subsequent rows inherit)
   *   • Dr/Cr amount determines when a new entry starts
   *
   * @param {string[][]} rows — raw rows (already trimmed)
   * @param {number} dateCol — index of the Date column
   * @param {number} drCol — index of the Debit column
   * @param {number} crCol — index of the Credit column
   * @param {number} narrationCol — index of the Narration/Particulars column
   * @returns {string[][]} grouped rows — one row per ledger entry with narration joined
   */
  groupTallyEntries(rows, { dateCol = 0, drCol = 1, crCol = 2, narrationCol = 3 } = {}) {
    const result = [];
    let current = null;

    const startNewEntry = (row) => {
      const entry = Array(Math.max(dateCol, drCol, crCol, narrationCol) + 1).fill("");
      entry[dateCol] = row[dateCol] || "";
      entry[narrationCol] = (row[narrationCol] || "").trim();
      entry[drCol] = row[drCol] || "";
      entry[crCol] = row[crCol] || "";
      // Copy any extra columns beyond narration
      for (let i = narrationCol + 1; i < row.length; i++) {
        entry[i] = row[i] || "";
      }
      return entry;
    };

    for (const row of rows) {
      const trimmed = row.map((c) => (c || "").trim());
      const hasDate = this.isDate(trimmed[dateCol]);
      const hasAmount = this.isAmount(trimmed[drCol]) || this.isAmount(trimmed[crCol]);

      // A new entry starts when we have a date AND an amount (or just amount on a new date line)
      if (hasDate && hasAmount) {
        if (current) result.push(current);
        current = startNewEntry(trimmed);
      } else if (hasAmount && !current) {
        // Amount without date — start entry with inherited (empty) date
        current = startNewEntry(trimmed);
      } else if (current) {
        // Continuation: append narration if this row has text in narration col
        const narr = (trimmed[narrationCol] || "").trim();
        if (narr) {
          current[narrationCol] = (current[narrationCol] + " " + narr).trim();
        }
        // If this row has amounts but no date, it might be a new entry on same date
        if (hasAmount && !hasDate) {
          result.push(current);
          current = startNewEntry(trimmed);
          current[dateCol] = result[result.length - 2]?.[dateCol] || ""; // inherit prev date
        }
        // Fill in missing amount columns on continuation rows
        if (!current[drCol] && trimmed[drCol]) current[drCol] = trimmed[drCol];
        if (!current[crCol] && trimmed[crCol]) current[crCol] = trimmed[crCol];
      }
    }

    if (current) result.push(current);
    return result;
  },
};

// Expose globally so custom extractor functions can use it
window.TallyHelpers = TallyHelpers;

// ---------------------------------------------------------------------------
// Default extractor code (fallback if none selected)
// ---------------------------------------------------------------------------

const DEFAULT_CODE = TEMPLATES[0].code;

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

function CustomExtractorApp() {
  // --- UI state ---
  const [pdfFile, setPdfFile] = useState(null);
  const [pdfFileName, setPdfFileName] = useState("");
  const [pdfLoaded, setPdfLoaded] = useState(false);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [canvasUrl, setCanvasUrl] = useState(null);

  // --- Extraction state ---
  const [rawMatrix, setRawMatrix] = useState([]);
  const [finalMatrix, setFinalMatrix] = useState([]);
  const [extractionMode, setExtractionMode] = useState("lattice");
  const [skipHeaderRows, setSkipHeaderRows] = useState(0);
  const [skipFooterRows, setSkipFooterRows] = useState(0);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState(null);
  const [meta, setMeta] = useState(null);

  // --- Custom code state ---
  const [templateId, setTemplateId] = useState("generic");
  const [extractorCode, setExtractorCode] = useState(DEFAULT_CODE);
  const [customOutput, setCustomOutput] = useState([]);
  const [hasCustomChanges, setHasCustomChanges] = useState(false);

  // --- UI status ---
  const [status, setStatus] = useState("ready"); // ready | processing | error
  const [statusMsg, setStatusMsg] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTitle, setDialogTitle] = useState("");
  const [dialogContent, setDialogContent] = useState(null);

  // --- Refs ---
  const fileInputRef = useRef(null);
  const scaleRef = useRef(1.5);
  const cleanupDropRef = useRef(null);

  // --- Lifecycle: load last used code ---
  useEffect(() => {
    const saved = readStorageJson("custom_extractor_code", null);
    if (saved) {
      setExtractorCode(saved.code);
      setTemplateId(saved.templateId || "generic");
      setHasCustomChanges(false);
    }
  }, []);

  // --- Auto-save code on change ---
  useEffect(() => {
    if (extractorCode && extractorCode.trim().length > 0) {
      writeStorageJson("custom_extractor_code", {
        code: extractorCode,
        templateId,
        updatedAt: Date.now(),
      });
      setHasCustomChanges(true);
    }
  }, [extractorCode, templateId]);

  // --- File drop handling ---
  useEffect(() => {
    cleanupDropRef.value = setupWindowFileDrop({
      onFiles: (files) => {
        if (files.length > 0) handleFileSelect(files[0]);
      },
    });
    return () => { if (cleanupDropRef.value) cleanupDropRef.value(); };
  }, []);

  // --- Helpers ---

  const setStatusBanner = (s, msg) => {
    setStatus(s);
    setStatusMsg(msg);
  };

  const handleFileSelect = (file) => {
    if (!file || file.type !== "application/pdf") {
      setStatusBanner("error", "Please select a PDF file.");
      return;
    }
    setPdfFile(file);
    setPdfFileName(file.name);
    setPdfLoaded(false);
    setCanvasUrl(null);
    setRawMatrix([]);
    setFinalMatrix([]);
    setCustomOutput([]);
    setExtractError(null);
    setStatusBanner("ready", `Loaded ${file.name}`);
    renderPdf(file);
  };

  const renderPdf = async (file) => {
    setStatusBanner("processing", "Rendering PDF...");
    try {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      setNumPages(pdf.numPages);
      setCurrentPage(1);
      await renderPage(pdf, 1);
      setPdfLoaded(true);
      setStatusBanner("ready", `PDF loaded — ${pdf.numPages} page(s)`);
    } catch (e) {
      console.error(e);
      setStatusBanner("error", "Failed to render PDF: " + (e?.message || String(e)));
    }
  };

  const renderPage = async (pdfDoc, pageNum) => {
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: scaleRef.current });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    canvas.width = viewport.width;
    canvas.height = viewport.height;

    await page.render({
      canvasContext: context,
      viewport,
    }).promise;

    const url = canvas.toDataURL("image/png");
    setCanvasUrl(url);
  };

  const goToPage = async (delta) => {
    const next = currentPage + delta;
    if (next < 1 || next > numPages) return;
    if (!pdfFile) return;
    setCurrentPage(next);
    setStatusBanner("processing", `Rendering page ${next}...`);
    try {
      const arrayBuffer = await pdfFile.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      await renderPage(pdf, next);
      setStatusBanner("ready", `Page ${next} of ${numPages}`);
    } catch (e) {
      setStatusBanner("error", "Failed to render page: " + (e?.message || String(e)));
    }
  };

  // --- Extraction ---

  const runExtraction = async () => {
    if (!pdfFile) {
      setStatusBanner("error", "No PDF loaded.");
      return;
    }

    setIsExtracting(true);
    setExtractError(null);
    setStatusBanner("processing", "Extracting tables...");

    try {
      const arrayBuffer = await pdfFile.arrayBuffer();
      const extractor = new TabulaExtractor({
        mode: extractionMode,
        skipHeaderRows,
        skipFooterRows,
        pruneEmptyCols: true,
        pruneEmptyRows: true,
        onProgress: (page, total) => {
          setStatusBanner("processing", `Extracting page ${page}/${total}...`);
        },
      });

      const result = await extractor.extract(arrayBuffer);
      setRawMatrix(result.matrix);
      setMeta(result.meta);

      // Run custom extractor function
      const transformed = runCustomExtractor(result.matrix, {
        fileName: pdfFileName,
        pageNum: currentPage,
        mode: extractionMode,
        skipHeaderRows,
        skipFooterRows,
      });
      setFinalMatrix(transformed);
      setCustomOutput(transformed);

      setStatusBanner("ready", `Extracted ${result.matrix.length} rows × ${result.matrix[0]?.length || 0} cols`);
    } catch (e) {
      console.error(e);
      setExtractError(e?.message || String(e));
      setStatusBanner("error", "Extraction failed: " + (e?.message || String(e)));
    } finally {
      setIsExtracting(false);
    }
  };

  /**
   * Run the user's custom extractor function against the raw matrix.
   */
  const runCustomExtractor = (matrix, opts) => {
    try {
      const code = extractorCode.trim();
      if (!code) return matrix;

      const fn = new Function(
        "matrix",
        "opts",
        "TabulaExtractor",
        `"use strict";\n${code}\nreturn extract(matrix, opts);`
      );

      const result = fn(matrix, opts, TabulaExtractor);

      if (!Array.isArray(result) || !result.every((r) => Array.isArray(r))) {
        console.warn("Custom extractor did not return a string[][]. Returning raw matrix.");
        return matrix;
      }

      return result;
    } catch (e) {
      console.error("Custom extractor error:", e);
      setExtractError("Custom extractor error: " + (e?.message || String(e)));
      return matrix;
    }
  };

  // --- Template handling ---

  const applyTemplate = (id) => {
    const t = TEMPLATES.find((t) => t.id === id);
    if (!t) return;
    setTemplateId(id);
    setExtractorCode(t.code);
    setExtractionMode(t.mode || "lattice");
    setHasCustomChanges(false);
  };

  const resetCode = () => {
    const t = TEMPLATES.find((t) => t.id === templateId);
    setExtractorCode(t ? t.code : DEFAULT_CODE);
    setHasCustomChanges(false);
  };

  // --- Preview transform ---

  const previewTransform = () => {
    if (rawMatrix.length === 0) {
      setStatusBanner("error", "No extracted data to transform. Run extraction first.");
      return;
    }
    const transformed = runCustomExtractor(rawMatrix, {
      fileName: pdfFileName,
      pageNum: currentPage,
      mode: extractionMode,
      skipHeaderRows,
      skipFooterRows,
    });
    setFinalMatrix(transformed);
    setCustomOutput(transformed);
    setStatusBanner("ready", `Preview updated — ${transformed.length} rows`);
  };

  // --- Export ---

  const exportCsv = () => {
    if (finalMatrix.length === 0) {
      setStatusBanner("error", "No data to export.");
      return;
    }
    const csv = matrixToCsv(finalMatrix);
    downloadBlob(csv, "extracted-data.csv", "text/csv;charset=utf-8");
    setStatusBanner("ready", "CSV downloaded.");
  };

  const exportXlsx = () => {
    if (finalMatrix.length === 0) {
      setStatusBanner("error", "No data to export.");
      return;
    }
    try {
      if (typeof XLSX !== "undefined") {
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet(finalMatrix);
        XLSX.utils.book_append_sheet(wb, ws, "Extracted Data");

        const xlsxBytes = XLSX.write(wb, { bookType: "xlsx", type: "array" });
        const blob = new Blob([xlsxBytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
        downloadBlob(blob, "extracted-data.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        setStatusBanner("ready", "Excel file downloaded.");
      } else {
        const tsv = matrixToTsv(finalMatrix);
        downloadBlob(tsv, "extracted-data.tsv", "text/tab-separated-values");
        setStatusBanner("warning", "SheetJS not available — saved as TSV.");
      }
    } catch (e) {
      console.error(e);
      setStatusBanner("error", "Excel export failed: " + (e?.message || String(e)));
    }
  };

  const copyToClipboardFn = async () => {
    if (finalMatrix.length === 0) return;
    const tsv = matrixToTsv(finalMatrix);
    try {
      await navigator.clipboard.writeText(tsv);
      setStatusBanner("ready", "Copied to clipboard (TSV).");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = tsv;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      setStatusBanner("ready", "Copied to clipboard (TSV).");
    }
  };

  // --- Config save/load ---

  const saveConfig = () => {
    const config = {
      name: `extractor_${Date.now()}`,
      templateId,
      code: extractorCode,
      extractionMode,
      skipHeaderRows,
      skipFooterRows,
      createdAt: Date.now(),
    };
    const existing = readStorageJson("custom_extractor_configs", []);
    existing.push(config);
    writeStorageJson("custom_extractor_configs", existing);
    setStatusBanner("ready", "Extractor config saved.");
  };

  const loadConfigDialog = () => {
    const configs = readStorageJson("custom_extractor_configs", []);
    if (configs.length === 0) {
      setDialogTitle("No Saved Configs");
      setDialogContent(html`<p>No saved extractor configurations found.</p>`);
      setDialogOpen(true);
      return;
    }
    setDialogTitle("Load Extractor Config");
    setDialogContent(html`
      <div class="template-list">
        ${configs.map((cfg) => html`
          <div class="template-card" @click=${() => applyConfig(cfg)}>
            <div class="template-title">${cfg.name}</div>
            <div class="template-desc">${cfg.templateId} · ${new Date(cfg.createdAt).toLocaleString()}</div>
            <div class="template-tags">
              <span class="template-tag">${cfg.extractionMode}</span>
              <span class="template-tag">skip H:${cfg.skipHeaderRows}</span>
              <span class="template-tag">skip F:${cfg.skipFooterRows}</span>
            </div>
          </div>
        `)}
      </div>
    `);
    setDialogOpen(true);
  };

  const applyConfig = (cfg) => {
    setTemplateId(cfg.templateId || "generic");
    setExtractorCode(cfg.code || DEFAULT_CODE);
    setExtractionMode(cfg.extractionMode || "lattice");
    setSkipHeaderRows(cfg.skipHeaderRows || 0);
    setSkipFooterRows(cfg.skipFooterRows || 0);
    setHasCustomChanges(false);
    setDialogOpen(false);
    setStatusBanner("ready", `Config "${cfg.name}" applied.`);
  };

  // --- Render helpers ---

  const renderMatrixTable = (matrix) => {
    if (!matrix || matrix.length === 0) {
      return html`
        <div class="table-info">No data. Upload a PDF and run extraction.</div>
      `;
    }

    const colCount = Math.max(...matrix.map((r) => r.length), 0);
    const displayRows = matrix.slice(0, 200);

    return html`
      <div class="table-info">
        ${matrix.length} rows × ${colCount} cols ${matrix.length > 200 ? "(preview: first 200 rows)" : ""}
      </div>
      <div class="table-preview">
        <table class="extracted-table">
          <thead>
            <tr>
              ${Array.from({ length: colCount }, (_, i) => html`<th>Col ${i + 1}</th>`)}
            </tr>
          </thead>
          <tbody>
            ${displayRows.map((row) => html`
              <tr>
                ${Array.from({ length: colCount }, (_, i) => {
                  const val = row[i] !== undefined ? row[i] : "";
                  const isNum = /^-?[\d,\.]+$/.test(val);
                  return html`<td class="${isNum ? "num" : ""}">${val}</td>`;
                })}
              </tr>
            `)}
          </tbody>
        </table>
      </div>
    `;
  };

  // --- Main template ---

  return html`
    <app-layout title="Custom Extractor — Experimental">
      <div class="custom-extractor-main">
        ${!pdfLoaded ? html`
          <div class="status-bar">
            <div class="status-item">
              <span class="status-dot ready"></span>
              <span>Ready — upload a PDF</span>
            </div>
            <div class="status-item">${pdfFileName || ""}</div>
          </div>

          <div class="workspace">
            <!-- Left: File upload -->
            <div class="panel">
              <div class="panel-header">PDF File</div>
              <div class="panel-body" style="flex-direction: column;">
                <div class="drop-zone" @click=${() => document.getElementById("pdfFileInput").click()} @dragover=${(e) => e.preventDefault()} @drop=${(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files.length) handleFileSelect(e.dataTransfer.files[0]);
                }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                    <polyline points="17 8 12 3 7 8"/>
                    <line x1="12" y1="3" x2="12" y2="15"/>
                  </svg>
                  <div>Drop PDF here or click to browse</div>
                  <input type="file" id="pdfFileInput" accept=".pdf" class="hidden" @change=${(e) => {
                    if (e.target.files.length) handleFileSelect(e.target.files[0]);
                  }} />
                </div>
                ${extractError ? html`<div style="color: var(--adw-destructive-bg); font-size: 0.75rem; margin-top: 0.5rem;">${extractError}</div>` : null}
              </div>
            </div>

            <!-- Center: PDF canvas (placeholder) -->
            <div class="panel" style="flex: 1; min-height: 400px;">
              <div class="panel-header">PDF Preview</div>
              <div class="panel-body" style="flex-direction: column;">
                <div class="canvas-wrapper">
                  <div style="color: var(--text-muted); text-align: center; padding-top: 20%;">
                    <div style="font-size: 3rem; opacity: 0.3;">📄</div>
                    <div style="margin-top: 1rem; font-weight: 600;">No PDF loaded</div>
                    <div style="font-size: 0.75rem; color: var(--text-muted);">Upload a PDF to preview</div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Right: Templates -->
            <div class="panel">
              <div class="panel-header">Templates</div>
              <div class="panel-body">
                <div class="template-list">
                  ${TEMPLATES.map((t) => html`
                    <div class="template-card ${templateId === t.id ? "selected" : ""}" @click=${() => applyTemplate(t.id)}>
                      <div class="template-title">${t.title}</div>
                      <div class="template-desc">${t.desc}</div>
                      <div class="template-tags">
                        ${t.tags.map((tag) => html`<span class="template-tag">${tag}</span>`)}
                      </div>
                    </div>
                  `)}
                </div>
                <div style="margin-top: 0.75rem; padding-top: 0.5rem; border-top: 1px solid var(--adw-card-border);">
                  <button class="btn btn-secondary btn-small" @click=${resetCode}>Reset to Template</button>
                </div>
              </div>
            </div>
          </div>
        ` : html`
          <!-- PDF loaded: full workspace -->
          <div class="status-bar">
            <div class="status-item">
              <span class="status-dot ${status === 'processing' ? 'processing' : status === 'error' ? 'error' : 'ready'}"></span>
              <span>${statusMsg}</span>
            </div>
            <div class="status-item">${pdfFileName} (${numPages} page${numPages !== 1 ? 's' : ''})</div>
          </div>

          <div class="workspace">
            <!-- Left: PDF viewer + extraction controls -->
            <div class="panel" style="min-height: 0;">
              <div class="panel-header">
                PDF Viewer
                <span class="value-badge">p.${currentPage} / ${numPages}</span>
              </div>
              <div class="panel-body" style="flex-direction: column;">
                <div class="canvas-wrapper" style="flex: 1;">
                  ${canvasUrl ? html`
                    <img id="pdfCanvas" src=${canvasUrl} alt="PDF page preview" />
                  ` : html`
                    <lw-spinner></lw-spinner>
                  `}
                </div>
                <div style="display: flex; gap: 0.5rem; margin-top: 0.5rem; flex-wrap: wrap;">
                  <button class="btn btn-secondary btn-small" @click=${() => goToPage(-1)} disabled=${currentPage === 1}>← Prev</button>
                  <button class="btn btn-secondary btn-small" @click=${() => goToPage(1)} disabled=${currentPage === numPages}>Next →</button>
                  <lw-select-row
                    title="Mode"
                    .value=${extractionMode}
                    .options=${[
                      { label: "Lattice (ruled lines)", value: "lattice" },
                      { label: "Stream (whitespace)", value: "stream" },
                    ]}
                    .onChange=${(e) => setExtractionMode(e.target.value)}
                  />
                  <lw-entry-row
                    title="Skip Header"
                    .value=${String(skipHeaderRows)}
                    .onInput=${(e) => setSkipHeaderRows(parseInt(e.target.value) || 0)}
                    placeholder="0"
                    maxWidth="80px"
                  />
                  <lw-entry-row
                    title="Skip Footer"
                    .value=${String(skipFooterRows)}
                    .onInput=${(e) => setSkipFooterRows(parseInt(e.target.value) || 0)}
                    placeholder="0"
                    maxWidth="80px"
                  />
                </div>
                <div style="margin-top: 0.75rem;">
                  <button class="btn btn-primary btn-small" @click=${runExtraction} disabled=${isExtracting} style="width: 100%;">
                    ${isExtracting ? html`<lw-spinner size="small"></lw-spinner> Extracting...` : "Run Extraction"}
                  </button>
                </div>
              </div>
            </div>

            <!-- Center: Code editor -->
            <div class="panel code-editor" style="min-height: 0; display: flex; flex-direction: column;">
              <div class="panel-header">
                Custom Extractor Code
                <span class="value-badge ${hasCustomChanges ? 'value-badge-warn' : ''}">${hasCustomChanges ? 'unsaved' : 'saved'}</span>
              </div>
              <div class="panel-body" style="flex-direction: column;">
                <div class="editor-toolbar">
                  <button class="btn btn-secondary btn-small" @click=${previewTransform} disabled=${rawMatrix.length === 0}>Preview Transform</button>
                  <button class="btn btn-secondary btn-small" @click=${saveConfig}>Save Config</button>
                  <button class="btn btn-secondary btn-small" @click=${loadConfigDialog}>Load Config</button>
                </div>
                <textarea
                  id="extractorCode"
                  .value=${extractorCode}
                  @input=${(e) => setExtractorCode(e.target.value)}
                  placeholder="// Write your custom extractor function here...\nfunction extract(matrix, opts) { ... }"
                  spellcheck="false"
                ></textarea>
                <div class="hint">
                  Function signature: <code>extract(matrix, opts)</code> → returns <code>string[][]</code><br>
                  <code>TabulaExtractor</code> is available globally for re-extraction.<br>
                  Use <code>opts.fileName</code>, <code>opts.pageNum</code>, <code>opts.mode</code> for context.
                </div>
              </div>
            </div>

            <!-- Right: Results preview + export -->
            <div class="panel" style="min-height: 0; display: flex; flex-direction: column;">
              <div class="panel-header">
                Results
                <span class="value-badge">${finalMatrix.length} rows</span>
              </div>
              <div class="panel-body" style="flex-direction: column;">
                ${renderMatrixTable(finalMatrix)}
              </div>
              <div style="padding: 0.5rem 0.75rem; border-top: 1px solid var(--adw-card-border); display: flex; gap: 0.5rem; flex-wrap: wrap;">
                <button class="btn btn-secondary btn-small" @click=${exportCsv} disabled=${finalMatrix.length === 0}>Export CSV</button>
                <button class="btn btn-secondary btn-small" @click=${exportXlsx} disabled=${finalMatrix.length === 0}>Export XLSX</button>
                <button class="btn btn-secondary btn-small" @click=${copyToClipboardFn} disabled=${finalMatrix.length === 0}>Copy TSV</button>
              </div>
            </div>
          </div>
        `}
      </div>
    </app-layout>
  `;
}

const CustomExtractor = component(CustomExtractorApp, { useShadowDOM: false });

customElements.define("custom-extractor-app", CustomExtractor);

// ---------------------------------------------------------------------------
// Mount
// ---------------------------------------------------------------------------

const appRoot = document.getElementById("app");
if (appRoot) {
  appRoot.innerHTML = "<custom-extractor-app></custom-extractor-app>";
}
