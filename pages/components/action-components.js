import { html, render, nothing } from "/vendor/lit-html.js";
import { virtual, useState } from "/vendor/haunted.js";
import { copyToClipboard, downloadBlob } from "/utils/browser-utils.js";
import { stripExtension, matrixToCsv, matrixToTsv } from "/utils/table-utils.js";
import { exportSheetsToXlsx } from "/utils/xlsx-utils.js";
import { lwSplitButton, lwMenuItem } from "/components/libadwaita-ui.js";
import {
  renderIcon,
  iconCopy,
  iconDownload,
  iconUpload,
  iconClipboardPaste,
  iconFlaskConical,
  iconPrinter,
  iconShare2,
  iconLink,
  iconFileText,
  iconX,
  iconZoomIn,
  iconZoomOut,
  iconRotateCcw,
  iconChevronLeft,
  iconChevronRight,
} from "/components/icons.js";

/* ========================================================================== */
/*  Shared Action Components                                                  */
/*  Consolidated reusable "form & function" controls built on Libadwaita UI:  */
/*  - showToast (dedicated floating toast manager)                            */
/*  - copySplitButton + dataToCopyFormat / toRows / COPY_FORMAT_META          */
/*  - downloadSplitButton + downloadDataInFormat / DOWNLOAD_FORMAT_META       */
/*  - loadSplitButton (paste / upload file / load sample data)                */
/*  - shareSplitButton (print / save PDF / Web Share / copy link or text)     */
/*  - canvasViewer (stage + zoom + page nav + toolbar composite)              */
/* ========================================================================== */

/* -------------------------------------------------------------------------- */
/*  1. Shared Toast Manager                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Get or create a dedicated fixed-position toast container so action
 * components never interfere with a page's own `.lw-toast-container` tree.
 * @returns {HTMLElement | null}
 */
function getActionToastContainer() {
  if (typeof document === "undefined") return null;
  let container = /** @type {HTMLElement | null} */ (
    document.querySelector(".lw-toast-container[data-action-toasts]")
  );
  if (!container) {
    container = document.createElement("div");
    container.className = "lw-toast-container";
    container.setAttribute("data-action-toasts", "");
    document.body.appendChild(container);
  }
  return container;
}

let _lastToastMsg = "";
let _lastToastAt = 0;

/**
 * Render a single Libadwaita toast notification.
 * @param {string} message
 * @param {'info'|'success'|'error'|'warning'} type
 * @param {() => void} onClose
 */
function renderToast(message, type, onClose) {
  return html`
    <div class="lw-toast lw-toast-${type}">
      <span class="text-sm font-bold tracking-tight">${message}</span>
      <button class="lw-toast-close" @click="${onClose}" title="Close" aria-label="Close notification">
        ${iconX(16)}
      </button>
    </div>
  `;
}

/**
 * Show a transient floating toast notification.
 * Deduplicates identical messages fired within 1 second and replaces any
 * currently visible toast with the same text instead of stacking duplicates.
 * @param {string} message
 * @param {'info'|'success'|'error'|'warning'} [type='success']
 * @param {number} [duration=2600]
 * @returns {() => void} Dismiss function
 */
export function showToast(message, type = "success", duration = 2600) {
  const container = getActionToastContainer();
  if (!container) return () => {};

  const now = Date.now();
  if (message === _lastToastMsg && now - _lastToastAt < 1000) return () => {};
  _lastToastMsg = message;
  _lastToastAt = now;

  // Replace existing identical toast instead of stacking duplicates
  const existing = Array.from(container.children).find(
    (el) => el instanceof HTMLElement && el.dataset?.toastMsg === message,
  );
  if (existing) existing.remove();

  const host = document.createElement("div");
  host.dataset.toastMsg = message;
  container.appendChild(host);

  let timer = null;
  let dismissed = false;

  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    render(html``, host);
    host.remove();
  };

  render(renderToast(message, type, dismiss), host);
  if (duration > 0) {
    timer = setTimeout(dismiss, duration);
  }
  return dismiss;
}

/* -------------------------------------------------------------------------- */
/*  2. Shared Format Metadata & Data Conversion Helpers                       */
/* -------------------------------------------------------------------------- */

/**
 * Metadata for supported copy formats.
 * @type {Record<string, {label: string, hint: string, icon: string | null}>}
 */
export const COPY_FORMAT_META = {
  plain: { label: "Plain Text", hint: "Raw text, one row per line", icon: "file-text" },
  csv:   { label: "CSV", hint: "Comma-separated (RFC 4180)", icon: "file-spreadsheet" },
  tsv:   { label: "TSV", hint: "Tab-separated, ready for Excel/Sheets paste", icon: "table" },
  json:  { label: "JSON", hint: "Structured JSON (2-space indent)", icon: "braces" },
};

/**
 * Metadata for supported download/export formats.
 * @type {Record<string, {label: string, hint: string, ext: string, mime: string, icon: string | null}>}
 */
export const DOWNLOAD_FORMAT_META = {
  csv:  { label: "CSV", hint: "Comma-separated (.csv)", ext: "csv", mime: "text/csv;charset=utf-8", icon: "file-spreadsheet" },
  tsv:  { label: "TSV", hint: "Tab-separated (.tsv)", ext: "tsv", mime: "text/tab-separated-values;charset=utf-8", icon: "table" },
  json: { label: "JSON", hint: "Structured JSON (.json)", ext: "json", mime: "application/json;charset=utf-8", icon: "braces" },
  txt:  { label: "Plain Text", hint: "Raw text (.txt)", ext: "txt", mime: "text/plain;charset=utf-8", icon: "file-text" },
  xlsx: { label: "Excel", hint: "Spreadsheet workbook (.xlsx)", ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", icon: "file-spreadsheet" },
};

/**
 * Collect the union of object keys in order of first appearance.
 * @param {any[]} data
 * @returns {string[]}
 */
function collectObjectKeys(data) {
  /** @type {Set<string>} */
  const keySet = new Set();
  for (const row of data) {
    if (row && typeof row === "object" && !Array.isArray(row)) {
      for (const key of Object.keys(row)) keySet.add(key);
    }
  }
  return Array.from(keySet);
}

/**
 * Normalize tabular data to a 2D array of rows (arrays of cells).
 * - array of arrays -> returned as-is
 * - array of objects -> union of keys across all objects (order of first appearance)
 * - anything else -> empty array
 *
 * @param {any} data
 * @returns {any[][]}
 */
export function toRows(data) {
  if (!Array.isArray(data) || data.length === 0) return [];
  if (Array.isArray(data[0])) return data;
  if (data[0] && typeof data[0] === "object") {
    const keys = collectObjectKeys(data);
    if (keys.length === 0) return [];
    return data.map((row) =>
      keys.map((k) => (row && typeof row === "object" && k in row ? row[k] : "")),
    );
  }
  return [];
}

/**
 * Convert data to a copyable string for the given format.
 * @param {any} data - String, 2D array of cells, array of objects, or JSON-serializable value.
 * @param {string} format - One of "plain", "csv", "tsv", "json".
 * @returns {string}
 */
export function dataToCopyFormat(data, format) {
  const rows = toRows(data);
  switch (format) {
    case "csv":
      return rows.length > 0 ? matrixToCsv(rows) : String(data ?? "");
    case "tsv":
      return rows.length > 0 ? matrixToTsv(rows) : String(data ?? "");
    case "json":
      return JSON.stringify(data ?? null, null, 2);
    case "plain":
    default:
      if (typeof data === "string") return data;
      if (rows.length > 0) {
        return rows.map((row) => row.join("\t")).join("\n");
      }
      return JSON.stringify(data ?? null, null, 2);
  }
}

/**
 * Resolve data into sheets/matrix form accepted by `exportSheetsToXlsx`.
 * @param {any} data
 * @returns {Array<{ name: string, rows: any[][] }> | any[][]}
 */
function toXlsxInput(data) {
  if (Array.isArray(data) && data.length > 0) {
    if (
      data[0] &&
      typeof data[0] === "object" &&
      !Array.isArray(data[0]) &&
      "rows" in data[0] &&
      Array.isArray(data[0].rows)
    ) {
      return data;
    }
    if (Array.isArray(data[0])) {
      return data;
    }
    if (data[0] && typeof data[0] === "object") {
      const headers = collectObjectKeys(data);
      const body = toRows(data);
      return headers.length > 0 ? [headers, ...body] : [];
    }
  }
  if (typeof data === "string") {
    return data.split(/\r?\n/).map((line) => [line]);
  }
  return [[data == null ? "" : JSON.stringify(data)]];
}

/**
 * Export data as a downloadable file in the specified format.
 *
 * @param {any} data - String, 2D array, array of objects, sheet descriptors, or JSON value.
 * @param {string} format - One of "csv", "tsv", "json", "txt", "xlsx".
 * @param {Object} [options]
 * @param {string} [options.filename='export'] - Base filename (without extension).
 * @param {string} [options.sheetName='Sheet1'] - Worksheet name for single-sheet `.xlsx` exports.
 * @returns {{ ok: boolean, filename: string, error?: string }}
 */
export function downloadDataInFormat(data, format, options = {}) {
  const { filename = "export", sheetName = "Sheet1" } = options;
  const meta = DOWNLOAD_FORMAT_META[format] || DOWNLOAD_FORMAT_META.txt;
  const baseName = stripExtension(filename) || "export";
  const outFilename = `${baseName}.${meta.ext}`;

  if (format === "xlsx") {
    const ok = exportSheetsToXlsx(toXlsxInput(data), outFilename, { defaultSheetName: sheetName });
    if (!ok) {
      return {
        ok: false,
        filename: outFilename,
        error: "Excel export requires SheetJS (XLSX) to be loaded",
      };
    }
    return { ok: true, filename: outFilename };
  }

  const copyFormat = format === "txt" ? "plain" : format;
  const content = dataToCopyFormat(data, copyFormat);
  downloadBlob(content, outFilename, meta.mime);
  return { ok: true, filename: outFilename };
}

/* -------------------------------------------------------------------------- */
/*  3. Copy Split Button                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Reusable Copy Split Button — pairs a primary "Copy" action (using `defaultFormat`)
 * with a dropdown menu to copy the same data in other formats.
 *
 * @param {any} data - String, 2D array of cells, array of objects, or JSON value.
 * @param {Object} [options]
 * @param {string} [options.label='Copy']
 * @param {string} [options.defaultFormat='plain']
 * @param {string[]} [options.formats=['plain','csv','tsv','json']]
 * @param {boolean} [options.disabled=false]
 * @param {boolean} [options.pill=false]
 * @param {'primary'|'secondary'|'destructive'} [options.variant='primary']
 * @param {import("lit-html").TemplateResult | null} [options.icon=null]
 * @param {string} [options.placement='bottom-end']
 * @param {number} [options.offsetDistance=4]
 * @param {boolean} [options.toast=true]
 * @param {((format: string, text: string) => void) | null} [options.onCopied=null]
 */
export const copySplitButton = virtual((data, {
  label = "Copy",
  defaultFormat = "plain",
  formats = ["plain", "csv", "tsv", "json"],
  disabled = false,
  pill = false,
  variant = "primary",
  icon = iconCopy(15),
  placement = "bottom-end",
  offsetDistance = 4,
  toast = true,
  onCopied = null,
} = {}) => {
  const handleCopy = async (format) => {
    const meta = COPY_FORMAT_META[format] || COPY_FORMAT_META.plain;
    const text = dataToCopyFormat(data, format);
    try {
      await copyToClipboard(text);
      if (toast) showToast(`Copied as ${meta.label}`, "success", 2400);
      if (onCopied) onCopied(format, text);
    } catch {
      if (toast) showToast(`Failed to copy as ${meta.label}`, "error", 3200);
    }
  };

  const menuItems = html`
    ${formats.map((f) => {
      const meta = COPY_FORMAT_META[f] || COPY_FORMAT_META.plain;
      return lwMenuItem(
        `${meta.label} — ${meta.hint}`,
        () => handleCopy(f),
        disabled,
        meta.icon ? renderIcon(meta.icon, 15) : null,
      );
    })}
  `;

  return lwSplitButton(label, () => handleCopy(defaultFormat), menuItems, {
    placement,
    offsetDistance,
    variant,
    pill,
    icon,
    disabled,
  });
});

/* -------------------------------------------------------------------------- */
/*  4. Download / Export Split Button                                         */
/* -------------------------------------------------------------------------- */

/**
 * Reusable Download/Export Split Button — pairs a primary download action
 * (using `defaultFormat`) with a dropdown menu of additional export formats.
 *
 * @param {any} data - String, 2D array, array of objects, sheet descriptors, or JSON value.
 * @param {Object} [options]
 * @param {string} [options.label='Download']
 * @param {string} [options.filename='export']
 * @param {string} [options.defaultFormat='csv']
 * @param {string[]} [options.formats=['csv','tsv','json','txt','xlsx']]
 * @param {string} [options.sheetName='Sheet1']
 * @param {boolean} [options.disabled=false]
 * @param {boolean} [options.pill=false]
 * @param {'primary'|'secondary'|'destructive'} [options.variant='primary']
 * @param {import("lit-html").TemplateResult | null} [options.icon=null]
 * @param {string} [options.placement='bottom-end']
 * @param {number} [options.offsetDistance=4]
 * @param {boolean} [options.toast=true]
 * @param {((format: string, filename: string) => void) | null} [options.onDownloaded=null]
 */
export const downloadSplitButton = virtual((data, {
  label = "Download",
  filename = "export",
  defaultFormat = "csv",
  formats = ["csv", "tsv", "json", "txt", "xlsx"],
  sheetName = "Sheet1",
  disabled = false,
  pill = false,
  variant = "primary",
  icon = iconDownload(15),
  placement = "bottom-end",
  offsetDistance = 4,
  toast = true,
  onDownloaded = null,
} = {}) => {
  const handleDownload = (format) => {
    const meta = DOWNLOAD_FORMAT_META[format] || DOWNLOAD_FORMAT_META.txt;
    try {
      const result = downloadDataInFormat(data, format, { filename, sheetName });
      if (!result.ok) {
        if (toast) showToast(result.error || `Failed to export ${meta.label}`, "error", 3600);
        return;
      }
      if (toast) showToast(`Downloaded ${result.filename}`, "success", 2600);
      if (onDownloaded) onDownloaded(format, result.filename);
    } catch {
      if (toast) showToast(`Failed to export ${meta.label}`, "error", 3600);
    }
  };

  const menuItems = html`
    ${formats.map((f) => {
      const meta = DOWNLOAD_FORMAT_META[f] || DOWNLOAD_FORMAT_META.txt;
      return lwMenuItem(
        `${meta.label} — ${meta.hint}`,
        () => handleDownload(f),
        disabled,
        meta.icon ? renderIcon(meta.icon, 15) : null,
      );
    })}
  `;

  return lwSplitButton(label, () => handleDownload(defaultFormat), menuItems, {
    placement,
    offsetDistance,
    variant,
    pill,
    icon,
    disabled,
  });
});

/* -------------------------------------------------------------------------- */
/*  5. Load / Paste Data Split Button                                         */
/* -------------------------------------------------------------------------- */

/**
 * Reusable Data Loader Split Button — combines clipboard paste, file upload,
 * and optional sample data loading in one compact control.
 *
 * @param {Object} [options]
 * @param {string} [options.label='Load Data']
 * @param {string} [options.sampleLabel='Load Sample Data']
 * @param {'paste'|'file'|'sample'} [options.defaultAction] - Defaults to `'paste'` if `onPaste` provided, else `'file'`.
 * @param {string} [options.accept='.csv,.tsv,.json,.txt,.xlsx,.xls'] - File input accept attribute.
 * @param {boolean} [options.disabled=false]
 * @param {boolean} [options.pill=false]
 * @param {'primary'|'secondary'|'destructive'} [options.variant='secondary']
 * @param {import("lit-html").TemplateResult | null} [options.icon=null]
 * @param {string} [options.placement='bottom-end']
 * @param {number} [options.offsetDistance=4]
 * @param {boolean} [options.toast=true]
 * @param {((text: string) => void) | null} [options.onPaste=null]
 * @param {((file: File) => void) | null} [options.onFile=null]
 * @param {(() => void) | null} [options.onSample=null]
 */
export const loadSplitButton = virtual(({
  label = "Load Data",
  sampleLabel = "Load Sample Data",
  defaultAction = undefined,
  accept = ".csv,.tsv,.json,.txt,.xlsx,.xls",
  disabled = false,
  pill = false,
  variant = "secondary",
  icon = iconUpload(15),
  placement = "bottom-end",
  offsetDistance = 4,
  toast = true,
  onPaste = null,
  onFile = null,
  onSample = null,
} = {}) => {
  const resolvedDefault = defaultAction || (onPaste ? "paste" : onFile ? "file" : "sample");

  const handlePaste = async () => {
    if (!onPaste) return;
    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      if (toast) showToast("Clipboard read is not available in this browser", "error", 3200);
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        if (toast) showToast("Clipboard is empty", "info", 2200);
        return;
      }
      onPaste(text);
      if (toast) showToast("Pasted data from clipboard", "success", 2400);
    } catch {
      if (toast) showToast("Clipboard permission denied", "error", 3200);
    }
  };

  const triggerFilePicker = () => {
    if (!onFile || disabled || typeof document === "undefined") return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.display = "none";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      onFile(file);
      if (toast) showToast(`Loaded ${file.name}`, "success", 2400);
    }, { once: true });
    document.body.appendChild(input);
    input.click();
  };

  const handleSample = () => {
    if (!onSample) return;
    onSample();
    if (toast) showToast("Loaded sample data", "success", 2200);
  };

  const runAction = (action) => {
    if (action === "paste") handlePaste();
    else if (action === "file") triggerFilePicker();
    else if (action === "sample") handleSample();
  };

  const menuItems = html`
    ${onPaste ? lwMenuItem("Paste from Clipboard — CSV, TSV, JSON, or text", handlePaste, disabled, iconClipboardPaste(15)) : ""}
    ${onFile ? lwMenuItem("Upload File — Pick from device", triggerFilePicker, disabled, iconUpload(15)) : ""}
    ${onSample ? lwMenuItem(`${sampleLabel} — Try with example data`, handleSample, disabled, iconFlaskConical(15)) : ""}
  `;

  return lwSplitButton(label, () => runAction(resolvedDefault), menuItems, {
    placement,
    offsetDistance,
    variant,
    pill,
    icon,
    disabled,
  });
});

/* -------------------------------------------------------------------------- */
/*  6. Share / Print / Save-as-PDF Split Button                               */
/* -------------------------------------------------------------------------- */

/**
 * Reusable Share / Print / Save-as-PDF Split Button — useful for report views
 * and summary pages.
 *
 * @param {Object} [options]
 * @param {string} [options.label='Print / PDF']
 * @param {string} [options.title=''] - Document title for Web Share.
 * @param {string} [options.text=''] - Text body for Web Share / Copy Text.
 * @param {string} [options.url=''] - URL for Web Share / Copy Link (defaults to `window.location.href`).
 * @param {'print'|'share'|'copyLink'|'copyText'} [options.defaultAction='print']
 * @param {boolean} [options.disabled=false]
 * @param {boolean} [options.pill=false]
 * @param {'primary'|'secondary'|'destructive'} [options.variant='secondary']
 * @param {import("lit-html").TemplateResult | null} [options.icon=null]
 * @param {string} [options.placement='bottom-end']
 * @param {number} [options.offsetDistance=4]
 * @param {boolean} [options.toast=true]
 * @param {(() => void) | null} [options.onPrint=null]
 * @param {((action: string) => void) | null} [options.onShared=null]
 */
export const shareSplitButton = virtual(({
  label = "Print / PDF",
  title = "",
  text = "",
  url = "",
  defaultAction = "print",
  disabled = false,
  pill = false,
  variant = "secondary",
  icon = iconPrinter(15),
  placement = "bottom-end",
  offsetDistance = 4,
  toast = true,
  onPrint = null,
  onShared = null,
} = {}) => {
  const getTargetUrl = () => url || (typeof window !== "undefined" ? window.location.href : "");

  const handlePrint = () => {
    if (onPrint) {
      onPrint();
    } else if (typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
    }
    if (onShared) onShared("print");
  };

  const handleShare = async () => {
    const shareUrl = getTargetUrl();
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          ...(title ? { title } : {}),
          ...(text ? { text } : {}),
          ...(shareUrl ? { url: shareUrl } : {}),
        });
        if (onShared) onShared("share");
      } catch (err) {
        if (err && err.name === "AbortError") return;
        if (toast) showToast("Unable to share", "error", 2800);
      }
      return;
    }

    // Fallback when Web Share API is unavailable
    const fallback = text || shareUrl;
    if (!fallback) {
      if (toast) showToast("Sharing is not supported in this browser", "info", 2600);
      return;
    }
    try {
      await copyToClipboard(fallback);
      if (toast) showToast("Copied share content to clipboard", "info", 2600);
      if (onShared) onShared("share");
    } catch {
      if (toast) showToast("Failed to copy share content", "error", 2800);
    }
  };

  const handleCopyLink = async () => {
    const target = getTargetUrl();
    if (!target) return;
    try {
      await copyToClipboard(target);
      if (toast) showToast("Copied link to clipboard", "success", 2400);
      if (onShared) onShared("copyLink");
    } catch {
      if (toast) showToast("Failed to copy link", "error", 2800);
    }
  };

  const handleCopyText = async () => {
    if (!text) return;
    try {
      await copyToClipboard(text);
      if (toast) showToast("Copied text to clipboard", "success", 2400);
      if (onShared) onShared("copyText");
    } catch {
      if (toast) showToast("Failed to copy text", "error", 2800);
    }
  };

  const runAction = (action) => {
    if (action === "share") handleShare();
    else if (action === "copyLink") handleCopyLink();
    else if (action === "copyText") handleCopyText();
    else handlePrint();
  };

  const menuItems = html`
    ${lwMenuItem("Print / Save as PDF — Open print dialog", handlePrint, disabled, iconPrinter(15))}
    ${lwMenuItem("Share — System share sheet or copy fallback", handleShare, disabled, iconShare2(15))}
    ${lwMenuItem("Copy Link — Copy page URL", handleCopyLink, disabled, iconLink(15))}
    ${text ? lwMenuItem("Copy Text — Copy summary text", handleCopyText, disabled, iconFileText(15)) : ""}
  `;

  return lwSplitButton(label, () => runAction(defaultAction), menuItems, {
    placement,
    offsetDistance,
    variant,
    pill,
    icon,
    disabled,
  });
});

/* -------------------------------------------------------------------------- */
/*  7. Composite Canvas Viewer                                                */
/* -------------------------------------------------------------------------- */

/**
 * Composite Canvas Viewer — bundles a scrollable preview stage, zoom controls,
 * optional page navigation, metadata, and extra toolbar actions into one
 * reusable component. Works with any canvas/image content and can run
 * uncontrolled (`defaultZoom`) or controlled (`zoom` + `onZoomChange`).
 *
 * @param {Object} [options]
 * @param {any} [options.content=null] - TemplateResult or `(viewState) => TemplateResult`.
 * @param {'fit'|number} [options.zoom] - Controlled zoom value. Omit to manage state internally.
 * @param {'fit'|number} [options.defaultZoom='fit'] - Initial/reset zoom when uncontrolled.
 * @param {number} [options.minZoom=0.25]
 * @param {number} [options.maxZoom=3]
 * @param {number} [options.step=0.1]
 * @param {number} [options.naturalWidth=0] - Content width in px; used to size the frame at explicit zoom.
 * @param {number} [options.page=1]
 * @param {number} [options.pageCount=0]
 * @param {((page: number) => void) | null} [options.onPageChange=null]
 * @param {((zoom: 'fit'|number) => void) | null} [options.onZoomChange=null]
 * @param {any} [options.meta=null] - Left-side toolbar metadata.
 * @param {any} [options.toolbarExtra=null] - Extra toolbar controls.
 * @param {boolean} [options.showToolbar=true]
 * @param {boolean} [options.showZoom=true]
 * @param {boolean} [options.showFit=true]
 * @param {boolean} [options.showReset=true]
 * @param {boolean} [options.showPageNav=true]
 * @param {string} [options.stageClass='']
 * @param {string} [options.frameClass='']
 * @param {string} [options.frameStyle='']
 * @param {string} [options.stageId='']
 * @param {string} [options.frameId='']
 * @param {boolean} [options.scaleContent=true] - Auto-scale direct `img`/`canvas` children to the frame in zoomed mode. Set false when content manages its own sizing.
 * @param {boolean} [options.dragOver=false]
 * @param {string} [options.emptyMessage='No preview available']
 * @param {string} [options.ariaLabel='Canvas preview']
 * @param {((e: Event) => void) | null} [options.onStageDragOver=null]
 * @param {((e: Event) => void) | null} [options.onStageDragLeave=null]
 * @param {((e: Event) => void) | null} [options.onStageDrop=null]
 */
export const canvasViewer = virtual(({
  content = null,
  zoom = undefined,
  defaultZoom = "fit",
  minZoom = 0.25,
  maxZoom = 3,
  step = 0.1,
  naturalWidth = 0,
  page = 1,
  pageCount = 0,
  onPageChange = null,
  onZoomChange = null,
  meta = null,
  toolbarExtra = null,
  showToolbar = true,
  showZoom = true,
  showFit = true,
  showReset = true,
  showPageNav = true,
  stageClass = "",
  frameClass = "",
  frameStyle = "",
  stageId = "",
  frameId = "",
  scaleContent = true,
  dragOver = false,
  emptyMessage = "No preview available",
  ariaLabel = "Canvas preview",
  onStageDragOver = null,
  onStageDragLeave = null,
  onStageDrop = null,
} = {}) => {
  const [internalZoom, setInternalZoom] = useState(defaultZoom);
  const currentZoom = zoom !== undefined ? zoom : internalZoom;
  const isFit = currentZoom === "fit";
  const numericZoom = isFit ? 1 : Number(currentZoom);

  const clampZoom = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return 1;
    return Math.min(maxZoom, Math.max(minZoom, Math.round(n * 100) / 100));
  };

  const applyZoom = (next) => {
    const normalized = next === "fit" ? "fit" : clampZoom(next);
    if (zoom === undefined) setInternalZoom(normalized);
    if (onZoomChange) onZoomChange(normalized);
  };

  const zoomOut = () => applyZoom(isFit ? clampZoom(1 - step) : clampZoom(numericZoom - step));
  const zoomIn = () => applyZoom(isFit ? clampZoom(1 + step) : clampZoom(numericZoom + step));
  const toggleFit = () => applyZoom(isFit ? 1 : "fit");
  const resetZoom = () => applyZoom(defaultZoom);

  const viewState = {
    zoom: currentZoom,
    isFit,
    zoomValue: numericZoom,
    setZoom: applyZoom,
    zoomIn,
    zoomOut,
    toggleFit,
    resetZoom,
  };

  const resolvedContent = typeof content === "function" ? content(viewState) : content;
  const contentWidth = !isFit && scaleContent && naturalWidth > 0
    ? `width:${Math.round(naturalWidth * numericZoom)}px;`
    : "";
  const computedFrameStyle = `${contentWidth}${frameStyle}`;
  const zoomLabel = isFit ? "Fit" : `${Math.round(numericZoom * 100)}%`;
  const stageClasses = [
    "lw-canvas-viewer-stage",
    isFit ? "is-fit" : "",
    dragOver ? "is-drag-over" : "",
    stageClass,
  ].filter(Boolean).join(" ");
  const frameClasses = [
    "lw-canvas-viewer-frame",
    !isFit && scaleContent ? "is-zoomed" : "",
    frameClass,
  ].filter(Boolean).join(" ");


  return html`
    <div class="lw-canvas-viewer">
      <div
        id="${stageId || nothing}"
        class="${stageClasses}"
        role="img"
        aria-label="${ariaLabel}"
        @dragover="${(e) => { if (onStageDragOver) onStageDragOver(e); }}"
        @dragleave="${(e) => { if (onStageDragLeave) onStageDragLeave(e); }}"
        @drop="${(e) => { if (onStageDrop) onStageDrop(e); }}"
      >
        <div
          id="${frameId || nothing}"
          class="${frameClasses}"
          style="${computedFrameStyle}"
        >
          ${resolvedContent ?? html`<div class="lw-canvas-viewer-empty">${emptyMessage}</div>`}
        </div>
      </div>

      ${showToolbar ? html`
        <div class="lw-canvas-viewer-toolbar">
          ${meta ? html`<div class="lw-canvas-viewer-meta">${meta}</div>` : ""}
          <div class="lw-canvas-viewer-controls">
            ${showPageNav && pageCount > 1 ? html`
              <div class="lw-canvas-viewer-pager">
                <button
                  type="button"
                  class="lw-canvas-viewer-btn"
                  title="Previous page"
                  aria-label="Previous page"
                  ?disabled="${page <= 1}"
                  @click="${() => { if (onPageChange && page > 1) onPageChange(page - 1); }}"
                >${iconChevronLeft(14)}</button>
                <select
                  class="lw-canvas-viewer-page-select"
                  aria-label="Page number"
                  title="Select page"
                  .value="${String(page)}"
                  @change="${(e) => {
                    const next = Number(e.target.value);
                    if (!Number.isFinite(next)) return;
                    const clamped = Math.min(pageCount, Math.max(1, Math.round(next)));
                    if (clamped !== page && onPageChange) onPageChange(clamped);
                  }}"
                >
                  ${Array.from({ length: pageCount }, (_, i) => {
                    const n = i + 1;
                    return html`<option value="${n}" .selected="${n === page}">${n}</option>`;
                  })}
                </select>
                <span class="lw-canvas-viewer-page-total">/ ${pageCount}</span>
                <button
                  type="button"
                  class="lw-canvas-viewer-btn"
                  title="Next page"
                  aria-label="Next page"
                  ?disabled="${page >= pageCount}"
                  @click="${() => { if (onPageChange && page < pageCount) onPageChange(page + 1); }}"
                >${iconChevronRight(14)}</button>
              </div>
            ` : ""}
            ${toolbarExtra || ""}
            ${showZoom ? html`
              <div class="lw-canvas-viewer-zoom" role="group" aria-label="Zoom controls">
                <button
                  type="button"
                  class="lw-canvas-viewer-zoom-btn"
                  title="Zoom out"
                  aria-label="Zoom out"
                  @click="${zoomOut}"
                >${iconZoomOut(14)}</button>
                <button
                  type="button"
                  class="lw-canvas-viewer-zoom-value"
                  title="${showFit ? "Toggle fit / 100%" : "Reset to 100%"}"
                  @click="${showFit ? toggleFit : () => applyZoom(1)}"
                >${zoomLabel}</button>
                <button
                  type="button"
                  class="lw-canvas-viewer-zoom-btn"
                  title="Zoom in"
                  aria-label="Zoom in"
                  @click="${zoomIn}"
                >${iconZoomIn(14)}</button>
              </div>
            ` : ""}
            ${showReset && currentZoom !== defaultZoom ? html`
              <button
                type="button"
                class="lw-canvas-viewer-btn"
                title="Reset view"
                aria-label="Reset view"
                @click="${resetZoom}"
              >${iconRotateCcw(14)}</button>
            ` : ""}
          </div>
        </div>
      ` : ""}
    </div>
  `;
});
