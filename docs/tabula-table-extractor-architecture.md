# Tabula Table Extractor — Architecture Overview

A brief guide to how `tabula-table-extractor` works under the hood (100% client-side, zero build step).

## 1. Files & Responsibilities

- **`pages/tabula-table-extractor.html`**: Entry shell loading Libadwaita styles (`unified-theme.css`, `nd-switch.css`), `<app-layout>`, CDN libraries (PDF.js `3.11.174`, SheetJS `xlsx 0.18.5`, Tesseract.js `v5`), and custom canvas/batch/drop-overlay CSS.
- **`pages/tabula-table-extractor.js`**: Main application controller, state store, PDF/OCR rendering, Lattice/Stream extraction engines, interactive overlay handlers, batch queue, and `lit-html` UI components.
- **`pages/tabula-row-bands.js`**: Pure helpers (`extractFilledRectsFromOpList`, `detectRowBackgroundBands`, `groupTextNodesWithRowBands`) for detecting zebra/alternating row background fills in Stream mode.
- **`pages/tabula-utils.js`**: Pure helpers (`sanitizeSheetName`, `buildTabulaTemplateConfig`, `parseTabulaTemplateConfig`) for Excel worksheet naming and portable JSON crop/cut templates.
- **`pages/tabula-parsers.js`**: Pure built-in layout parsers for SAP FBL1N/ALV and Tally ledger exports (`detectBuiltinParserLayout`, `cleanupMatrixForParser`). Derives crop boxes, column dividers and amount/row cleanup without DOM or PDF.js dependencies.

## 2. State Management & Rendering

- Uses a lightweight Redux-like `Store` (`appReducer` + `initialState`) rather than Haunted hooks.
- Any `store.dispatch(...)` notifies `updateUI()`, which re-renders `App(state, dispatch)` into `#app` via `lit-html` and re-binds canvas/window listeners (`setupDragListeners()`, `setupGlobalDropListeners()`).
- Advanced extraction/OCR parameters are persisted in `localStorage` under `tabula_advanced_settings`.

## 3. Document Ingestion & Rendering Pipeline

```text
File Input / Window Drop (PDF, Image, or JSON Template)
  ├── .json ──▶ importTemplateFile() ──▶ restores global & per-page crop/cuts
  └── PDF / Image ──▶ handleUploadedFiles()
        ├── 1 file  ──▶ loads directly into viewport
        └── N files ──▶ populates batchFiles queue & previews first file
              └── fileToPdfSource() (images wrapped in PDF via canvasToPdfBuffer)
                    └── loadPDF() ──▶ renderPage(pageNum)
                          ├── draws PDF page onto #pdfCanvas
                          ├── extracts native text items (page.getTextContent)
                          └── auto-selects mode & detects crop area (or applies global template)
```

## 4. Table Extraction Engines (`extractTableFromPdfDoc`)

Both single-file interactive runs (`runExtraction`) and multi-file batch runs (`batchExtractAll`) share `extractTableFromPdfDoc`:

1. **Lattice Mode (`parseTabulaLattice`)**:
   - Inspects `page.getOperatorList()` for horizontal/vertical strokes and thin filled border rectangles.
   - Clusters intersecting coordinates into a grid and assigns text nodes into bounding cells.
   - In `scope === "file"` (multi-page), pages without ruling lines automatically fall back to Stream mode.
2. **Stream Mode (`parseTabulaStream`)**:
   - Filters text items inside the active crop box (`getEffectiveCrop(pageNum)`).
   - Optionally detects alternating row background bands (`detectPageRowBands` -> `pages/tabula-row-bands.js`) to keep wrapped multi-line rows together.
   - Splits columns using either user-defined cut dividers (`getEffectiveCuts(pageNum)`) or auto-detected whitespace gutters (`minGutterWidth`), then optionally prunes empty rows/columns.
3. **OCR Fallback (`runOcrEngine`)**:
   - Preprocesses the rendered `#pdfCanvas` (thresholding, upscale, optional 3x3 median denoise/invert) and runs Tesseract.js to synthesize word bounding boxes into `rawPageTextItems`.

## 5. Crop/Cut Templates & Multi-Sheet Batch Export

- **Template Hierarchy**: Per-page edits (`pageCropAreas`, `customColumnDividers`, `pageOverrideFlags`) take precedence over document-wide templates (`globalCropArea`, `globalColumnDividers`) set via **Apply All**.
- **JSON Configs**: `exportTemplateJson()` / `importTemplateFile()` serialize and validate crop coordinates, vertical column dividers, and extraction settings (`mode`, `scope`, `yTolerance`, `detectRowBands`, `pruneEmptyCols`).
- **Sequential Batch Processing**: `batchExtractAll()` processes `batchFiles` one-by-one (calling `pdfDoc.destroy()` after each file to keep browser memory bounded), and `exportBatchXlsx()` writes each extracted document to its own sanitized, deduplicated worksheet (`<= 31` chars) in one `.xlsx` workbook.
