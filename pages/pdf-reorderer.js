import { html, nothing } from "/vendor/lit-html.js";
import { component, useReducer, useEffect, useRef } from "/vendor/haunted.js";
import {
  lwBadge,
  lwBanner,
  lwCard,
  lwGroup,
  lwSegmentedControl,
  lwSpinner,
} from "/components/libadwaita-ui.js";

import "/components/drop-zone.js";

// ========== Lazy CDN Script Loaders ==========

/**
 * @param {string} src
 * @returns {Promise<void>}
 */
function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    const existing = /** @type {HTMLScriptElement | null} */ (
      document.querySelector(`script[src="${src}"]`)
    );
    if (existing) {
      if (existing.dataset.loaded === "true") return resolve();
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error(`Failed to load ${src}`)),
        { once: true },
      );
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function ensurePdfJs() {
  // @ts-ignore
  if (!window.pdfjsLib) {
    await loadExternalScript(
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
    );
    // @ts-ignore
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }
  // @ts-ignore
  return window.pdfjsLib;
}

async function ensurePdfLib() {
  // @ts-ignore
  if (!window.PDFLib) {
    await loadExternalScript(
      "https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js",
    );
  }
  // @ts-ignore
  return window.PDFLib;
}

/**
 * @param {Blob} blob
 * @param {string} filename
 */
function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * @param {string} fileName
 * @returns {string}
 */
function getBaseName(fileName) {
  return fileName.replace(/\.pdf$/i, "") || "document";
}

// ========== Reducer ==========

const initialState = {
  /** @type {"idle" | "loading" | "ready"} */
  status: "idle",
  fileName: "",
  numPages: 0,
  /** @type {number[]} */
  pageOrder: [],
  /** @type {Set<number>} */
  selectedPages: new Set(),
  /** @type {"reorder" | "select"} */
  mode: "reorder",
  /** @type {number | null} */
  dragPos: null,
  /** @type {number | null} */
  dragOverPos: null,
  /** @type {Map<number, string>} */
  thumbCache: new Map(),
  exporting: false,
  /** @type {{ message: string, type: "info" | "success" | "error" } | null} */
  banner: null,
  loadId: 0,
};

/**
 * @param {typeof initialState} state
 * @param {any} action
 * @returns {typeof initialState}
 */
function reducer(state, action) {
  switch (action.type) {
    case "SET_LOADING":
      return {
        ...state,
        status: "loading",
        banner: null,
      };
    case "LOAD_PDF": {
      const { fileName, numPages } = action;
      const pageOrder = Array.from({ length: numPages }, (_, i) => i);
      const selectedPages = new Set(pageOrder);
      return {
        ...state,
        status: "ready",
        fileName,
        numPages,
        pageOrder,
        selectedPages,
        mode: "reorder",
        dragPos: null,
        dragOverPos: null,
        thumbCache: new Map(),
        exporting: false,
        banner: null,
        loadId: state.loadId + 1,
      };
    }
    case "RESET":
      return {
        ...initialState,
        banner: action.banner || null,
      };
    case "SET_MODE":
      return {
        ...state,
        mode: action.mode,
        dragPos: null,
        dragOverPos: null,
      };
    case "TOGGLE_PAGE": {
      const next = new Set(state.selectedPages);
      if (next.has(action.pageIdx)) {
        next.delete(action.pageIdx);
      } else {
        next.add(action.pageIdx);
      }
      return { ...state, selectedPages: next };
    }
    case "SELECT_ALL":
      return { ...state, selectedPages: new Set(state.pageOrder) };
    case "CLEAR_SELECTION":
      return { ...state, selectedPages: new Set() };
    case "RESET_ORDER":
      return {
        ...state,
        pageOrder: Array.from({ length: state.numPages }, (_, i) => i),
      };
    case "MOVE_PAGE": {
      const { fromPos, toPos } = action;
      if (
        fromPos === toPos ||
        fromPos < 0 ||
        toPos < 0 ||
        fromPos >= state.pageOrder.length ||
        toPos >= state.pageOrder.length
      ) {
        return state;
      }
      const nextOrder = [...state.pageOrder];
      const [moved] = nextOrder.splice(fromPos, 1);
      nextOrder.splice(toPos, 0, moved);
      return { ...state, pageOrder: nextOrder };
    }
    case "SET_DRAG_POS":
      return { ...state, dragPos: action.pos };
    case "SET_DRAG_OVER_POS":
      return { ...state, dragOverPos: action.pos };
    case "CLEAR_DRAG":
      return { ...state, dragPos: null, dragOverPos: null };
    case "CACHE_THUMB": {
      const nextCache = new Map(state.thumbCache);
      nextCache.set(action.pageIdx, action.dataUrl);
      return { ...state, thumbCache: nextCache };
    }
    case "SET_EXPORTING":
      return { ...state, exporting: action.exporting };
    case "SET_BANNER":
      return { ...state, banner: action.banner };
    case "CLEAR_BANNER":
      return { ...state, banner: null };
    default:
      return state;
  }
}

// ========== Component ==========

function PdfReorderer() {
  const [state, dispatch] = useReducer(reducer, initialState);
  /** @type {{ current: any }} */
  const pdfDocRef = useRef(null);
  /** @type {{ current: Uint8Array | null }} */
  const originalBytesRef = useRef(null);
  /** @type {{ current: number | null }} */
  const dragPosRef = useRef(null);

  // Clean up PDF.js document on unmount
  useEffect(() => {
    return () => {
      if (pdfDocRef.current && typeof pdfDocRef.current.destroy === "function") {
        pdfDocRef.current.destroy();
        pdfDocRef.current = null;
      }
    };
  }, []);

  // Sequentially render thumbnails whenever a new PDF finishes loading
  useEffect(() => {
    if (state.status !== "ready" || !pdfDocRef.current) return;

    const doc = pdfDocRef.current;
    const total = state.numPages;
    let cancelled = false;

    const renderAll = async () => {
      for (let pageIdx = 0; pageIdx < total; pageIdx++) {
        if (cancelled) return;
        try {
          const page = await doc.getPage(pageIdx + 1);
          const unscaled = page.getViewport({ scale: 1 });
          const targetWidth = 280;
          const scale = Math.min(1.0, Math.max(0.25, targetWidth / unscaled.width));
          const viewport = page.getViewport({ scale });

          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;

          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({ canvasContext: ctx, viewport }).promise;
          if (cancelled) return;

          const dataUrl = canvas.toDataURL("image/jpeg", 0.75);
          dispatch({ type: "CACHE_THUMB", pageIdx, dataUrl });
        } catch (err) {
          console.error(`Error rendering thumbnail for page ${pageIdx + 1}:`, err);
        }
      }
    };

    renderAll();

    return () => {
      cancelled = true;
    };
  }, [state.status, state.loadId]);

  // ========== File Selection Handler ==========

  /**
   * @param {CustomEvent<FileList>} e
   */
  const handleFileSelected = async (e) => {
    const files = e.detail;
    if (!files || files.length === 0) return;

    const file = files[0];
    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      dispatch({
        type: "SET_BANNER",
        banner: { message: "Please select a valid PDF file.", type: "error" },
      });
      return;
    }

    dispatch({ type: "SET_LOADING" });

    try {
      const arrayBuffer = await file.arrayBuffer();
      // Keep an independent copy for pdf-lib export (PDF.js may detach the buffer)
      const bytesForExport = new Uint8Array(arrayBuffer.slice(0));

      const pdfjsLib = await ensurePdfJs();
      const doc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

      if (pdfDocRef.current && typeof pdfDocRef.current.destroy === "function") {
        pdfDocRef.current.destroy();
      }

      pdfDocRef.current = doc;
      originalBytesRef.current = bytesForExport;

      dispatch({
        type: "LOAD_PDF",
        fileName: file.name,
        numPages: doc.numPages,
      });
    } catch (err) {
      console.error("PDF load error:", err);
      const message = err instanceof Error ? err.message : "Failed to load PDF.";
      dispatch({
        type: "RESET",
        banner: { message: `Could not open PDF: ${message}`, type: "error" },
      });
    }
  };

  const handleOpenAnother = () => {
    if (pdfDocRef.current && typeof pdfDocRef.current.destroy === "function") {
      pdfDocRef.current.destroy();
    }
    pdfDocRef.current = null;
    originalBytesRef.current = null;
    dragPosRef.current = null;
    dispatch({ type: "RESET" });
  };

  // ========== Export Handlers ==========

  const getOrderedSelectedPages = () =>
    state.pageOrder.filter((pageIdx) => state.selectedPages.has(pageIdx));

  const handleExportPdf = async () => {
    const orderedSelected = getOrderedSelectedPages();
    if (!originalBytesRef.current || orderedSelected.length === 0) {
      dispatch({
        type: "SET_BANNER",
        banner: { message: "Select at least one page to export.", type: "info" },
      });
      return;
    }

    dispatch({ type: "SET_EXPORTING", exporting: true });
    dispatch({
      type: "SET_BANNER",
      banner: {
        message: `Building PDF with ${orderedSelected.length} page${orderedSelected.length === 1 ? "" : "s"}…`,
        type: "info",
      },
    });

    try {
      const { PDFDocument } = await ensurePdfLib();
      const sourceDoc = await PDFDocument.load(originalBytesRef.current);
      const outDoc = await PDFDocument.create();
      const copiedPages = await outDoc.copyPages(sourceDoc, orderedSelected);
      for (const page of copiedPages) {
        outDoc.addPage(page);
      }

      const pdfBytes = await outDoc.save();
      const blob = new Blob([pdfBytes], { type: "application/pdf" });
      triggerDownload(blob, `${getBaseName(state.fileName)}-reordered.pdf`);

      dispatch({
        type: "SET_BANNER",
        banner: {
          message: `Exported ${orderedSelected.length} page${orderedSelected.length === 1 ? "" : "s"} as PDF.`,
          type: "success",
        },
      });
    } catch (err) {
      console.error("PDF export error:", err);
      const message = err instanceof Error ? err.message : "Export failed.";
      dispatch({
        type: "SET_BANNER",
        banner: { message: `PDF export failed: ${message}`, type: "error" },
      });
    } finally {
      dispatch({ type: "SET_EXPORTING", exporting: false });
    }
  };

  const handleExportImages = async () => {
    const orderedSelected = getOrderedSelectedPages();
    if (!pdfDocRef.current || orderedSelected.length === 0) {
      dispatch({
        type: "SET_BANNER",
        banner: { message: "Select at least one page to export.", type: "info" },
      });
      return;
    }

    dispatch({ type: "SET_EXPORTING", exporting: true });
    dispatch({
      type: "SET_BANNER",
      banner: {
        message: `Exporting ${orderedSelected.length} PNG image${orderedSelected.length === 1 ? "" : "s"}…`,
        type: "info",
      },
    });

    try {
      const baseName = getBaseName(state.fileName);
      for (let i = 0; i < orderedSelected.length; i++) {
        const pageIdx = orderedSelected[i];
        const page = await pdfDocRef.current.getPage(pageIdx + 1);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport }).promise;

        const blob = await new Promise((resolve) =>
          canvas.toBlob(resolve, "image/png"),
        );
        if (blob) {
          triggerDownload(blob, `${baseName}-page-${pageIdx + 1}.png`);
        }
      }

      dispatch({
        type: "SET_BANNER",
        banner: {
          message: `Exported ${orderedSelected.length} PNG image${orderedSelected.length === 1 ? "" : "s"}.`,
          type: "success",
        },
      });
    } catch (err) {
      console.error("Image export error:", err);
      const message = err instanceof Error ? err.message : "Export failed.";
      dispatch({
        type: "SET_BANNER",
        banner: { message: `Image export failed: ${message}`, type: "error" },
      });
    } finally {
      dispatch({ type: "SET_EXPORTING", exporting: false });
    }
  };

  // ========== Drag & Drop Handlers ==========

  /**
   * @param {DragEvent} e
   * @param {number} pos
   */
  const handleDragStart = (e, pos) => {
    if (state.mode !== "reorder") {
      e.preventDefault();
      return;
    }
    dragPosRef.current = pos;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(pos));
    }
    dispatch({ type: "SET_DRAG_POS", pos });
  };

  /**
   * @param {DragEvent} e
   * @param {number} pos
   */
  const handleDragOver = (e, pos) => {
    if (state.mode !== "reorder") return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
    if (state.dragOverPos !== pos) {
      dispatch({ type: "SET_DRAG_OVER_POS", pos });
    }
  };

  /**
   * @param {DragEvent} e
   * @param {number} targetPos
   */
  const handleDrop = (e, targetPos) => {
    if (state.mode !== "reorder") return;
    e.preventDefault();
    const fromPos = dragPosRef.current;
    dragPosRef.current = null;
    dispatch({ type: "CLEAR_DRAG" });
    if (fromPos !== null && fromPos !== targetPos) {
      dispatch({ type: "MOVE_PAGE", fromPos, toPos: targetPos });
    }
  };

  const handleDragEnd = () => {
    dragPosRef.current = null;
    dispatch({ type: "CLEAR_DRAG" });
  };

  // ========== Render Helpers ==========

  const selectedCount = state.selectedPages.size;
  const totalPages = state.numPages;

  const renderThumbnailGrid = () => html`
    <div class="pdf-thumb-grid">
      ${state.pageOrder.map((pageIdx, pos) => {
        const isSelected = state.selectedPages.has(pageIdx);
        const isDragging = state.dragPos === pos;
        const isDragOver =
          state.dragOverPos === pos && state.dragPos !== null && state.dragPos !== pos;
        const imgSrc = state.thumbCache.get(pageIdx);
        const wasMoved = pos !== pageIdx;

        const classes = [
          "pdf-thumb-card",
          state.mode === "reorder" ? "is-draggable" : "is-selectable",
          isSelected ? "is-selected" : "",
          isDragging ? "is-dragging" : "",
          isDragOver ? "is-drag-over" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return html`
          <div
            class="${classes}"
            draggable="${state.mode === "reorder" ? "true" : "false"}"
            @dragstart="${(e) => handleDragStart(e, pos)}"
            @dragover="${(e) => handleDragOver(e, pos)}"
            @drop="${(e) => handleDrop(e, pos)}"
            @dragend="${handleDragEnd}"
            @click="${() => {
              if (state.mode === "select") {
                dispatch({ type: "TOGGLE_PAGE", pageIdx });
              }
            }}"
          >
            <div class="pdf-thumb-preview">
              ${imgSrc
                ? html`<img src="${imgSrc}" alt="Page ${pageIdx + 1}" draggable="false" />`
                : html`
                    <div class="pdf-thumb-placeholder">
                      ${lwSpinner("small")}
                      <span>Page ${pageIdx + 1}</span>
                    </div>
                  `}

              <div class="pdf-thumb-overlay-top">
                <input
                  type="checkbox"
                  class="pdf-thumb-checkbox"
                  aria-label="Select page ${pageIdx + 1}"
                  .checked="${isSelected}"
                  @click="${(e) => e.stopPropagation()}"
                  @change="${() => dispatch({ type: "TOGGLE_PAGE", pageIdx })}"
                />
                <span class="pdf-thumb-pos" title="Position ${pos + 1}">
                  ${pos + 1}
                </span>
              </div>
            </div>

            <div class="pdf-thumb-footer">
              <span class="text-slate-500">
                ${wasMoved ? `Orig. p.${pageIdx + 1}` : `Page ${pageIdx + 1}`}
              </span>
              <div class="flex gap-1">
                <button
                  type="button"
                  class="btn btn-secondary pdf-thumb-move-btn"
                  title="Move left"
                  ?disabled="${pos === 0}"
                  @click="${(e) => {
                    e.stopPropagation();
                    dispatch({ type: "MOVE_PAGE", fromPos: pos, toPos: pos - 1 });
                  }}"
                >
                  ←
                </button>
                <button
                  type="button"
                  class="btn btn-secondary pdf-thumb-move-btn"
                  title="Move right"
                  ?disabled="${pos === state.pageOrder.length - 1}"
                  @click="${(e) => {
                    e.stopPropagation();
                    dispatch({ type: "MOVE_PAGE", fromPos: pos, toPos: pos + 1 });
                  }}"
                >
                  →
                </button>
              </div>
            </div>
          </div>
        `;
      })}
    </div>
  `;

  return html`
    <app-layout title="PDF Reorderer & Splitter">
      <div class="max-w-4xl mx-auto p-6 space-y-6">
        ${state.banner
          ? lwBanner(state.banner.message, state.banner.type, () =>
              dispatch({ type: "CLEAR_BANNER" }),
            )
          : nothing}

        ${state.status === "idle"
          ? lwGroup(
              "Select PDF",
              lwCard(html`
                <div class="p-6">
                  <drop-zone
                    id="drop-zone"
                    accepted="application/pdf"
                    subtitle="Select a PDF file to reorder, select, or split pages"
                    @file-selected="${handleFileSelected}"
                  ></drop-zone>
                </div>
              `),
            )
          : nothing}

        ${state.status === "loading"
          ? lwCard(html`
              <div class="p-10 flex flex-col items-center justify-center gap-3">
                ${lwSpinner("medium")}
                <span class="text-sm text-slate-500">Loading PDF…</span>
              </div>
            `)
          : nothing}

        ${state.status === "ready"
          ? html`
              ${lwGroup(
                "Document",
                lwCard(html`
                  <div class="p-4 space-y-4">
                    <div class="pdf-toolbar-row">
                      <div class="pdf-toolbar-group">
                        <span class="pdf-file-name">${state.fileName}</span>
                        ${lwBadge(`${totalPages} page${totalPages === 1 ? "" : "s"}`)}
                        ${lwBadge(`${selectedCount} selected`)}
                      </div>
                      <button
                        type="button"
                        class="btn btn-secondary"
                        ?disabled="${state.exporting}"
                        @click="${handleOpenAnother}"
                      >
                        Open Another PDF
                      </button>
                    </div>

                    <div class="pdf-toolbar-row">
                      <div class="pdf-toolbar-group">
                        ${lwSegmentedControl(
                          [
                            {
                              label: "Reorder",
                              active: state.mode === "reorder",
                              onClick: () =>
                                dispatch({ type: "SET_MODE", mode: "reorder" }),
                            },
                            {
                              label: "Select",
                              active: state.mode === "select",
                              onClick: () =>
                                dispatch({ type: "SET_MODE", mode: "select" }),
                            },
                          ],
                          "180px",
                        )}

                        <button
                          type="button"
                          class="btn btn-secondary"
                          @click="${() => dispatch({ type: "SELECT_ALL" })}"
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          class="btn btn-secondary"
                          @click="${() => dispatch({ type: "CLEAR_SELECTION" })}"
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          class="btn btn-secondary"
                          @click="${() => dispatch({ type: "RESET_ORDER" })}"
                        >
                          Reset Order
                        </button>
                      </div>

                      <div class="pdf-toolbar-group">
                        <button
                          type="button"
                          class="btn btn-primary"
                          ?disabled="${selectedCount === 0 || state.exporting}"
                          @click="${handleExportPdf}"
                        >
                          ${state.exporting ? "Exporting…" : "Export PDF"}
                        </button>
                        <button
                          type="button"
                          class="btn btn-secondary"
                          ?disabled="${selectedCount === 0 || state.exporting}"
                          @click="${handleExportImages}"
                        >
                          Export PNGs
                        </button>
                      </div>
                    </div>
                  </div>
                `),
              )}

              ${lwGroup(
                state.mode === "reorder"
                  ? "Pages — drag cards or use arrows to reorder"
                  : "Pages — click cards to toggle selection",
                renderThumbnailGrid(),
              )}
            `
          : nothing}
      </div>
    </app-layout>
  `;
}

// ========== Custom Element Registration ==========

customElements.define(
  "pdf-reorderer-app",
  component(PdfReorderer, { useShadowDOM: false }),
);
