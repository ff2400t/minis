# Tabula Table Extractor — User Guide

A simple guide to extracting tables from PDFs and scanned images into Excel or CSV using **Tabula Table Extractor**. All processing runs locally in your browser—no files are uploaded to any server.

---

## 1. Loading Files

1. Open **Tabula Table Extractor** from the main dashboard.
2. Upload or drag-and-drop onto the page:
   - **A single PDF or image** — opens directly in the viewer for preview and extraction.
   - **Multiple PDFs/images** — adds them to the **batch queue** so you can extract all of them into one multi-sheet Excel file.
   - **A `.json` template** — restores saved crop area, column cuts, and extraction settings.
3. Use the **Demos** button if you want to try the tool on built-in sample documents first.

---

## 2. Choosing an Extraction Mode

| Mode | Best For | How It Works |
|---|---|---|
| **Lattice** | Tables with clear horizontal and vertical grid lines | Detects vector borders and splits text into grid cells |
| **Stream** | Borderless tables, bank statements, Tally/ERP exports, Print-to-PDF ledgers | Uses whitespace gaps (or your manual column cuts) and optional row shading to group rows and columns |

> **Tip:** Auto Mode chooses a mode when a page loads. If **Lattice** misses rows/columns or reports insufficient ruling lines (common on dense reports or Print-to-PDF ledgers), switch to **Stream** mode manually.

---

## 2.1 Built-in Ledger Parsers (SAP / Tally / Auto)

For common accounting exports you can skip manual cut setup:

1. Open the PDF, then choose **Parser** in the main toolbar.
2. Pick **Auto (SAP / Tally)**, **SAP Ledger (FBL1N / FAGLL03)**, or **Tally Ledger**.
   - **Auto** tries SAP first, then Tally, and uses whichever ledger style matches the page header. The matched preset is used for amount/row cleanup.
   - **SAP Ledger:** recognises ALV ledger headers with broad keyword families, measures columns from header positions (so minor column renames/new versions still work), and normalizes trailing-minus amounts (`1,234.56-` → `-1234.56`).
   - **Tally Ledger:** recognises ledger headers and derives columns from data-row gutters, adds an unlabeled `Dr/Cr` column when present, normalizes amounts, and drops repeated headers/page-break rows.
3. Tabula detects the table header, switches to **Stream** mode, fits the crop box, and places column dividers automatically.
4. Use **File** scope to apply the parser across all pages (each page is detected independently).
5. Selecting **None** disables the preset; editing a crop box or column cut manually also switches back to generic extraction.

> **Note:** Built-in parsers work on text-based PDFs. For scanned ledgers, run **OCR** first.

---

## 3. Selecting the Table Area (Crop Box)

- **Auto Crop** automatically wraps a box around the detected text area on the page.
- **Drag on the PDF** to draw a new crop box around just the table (excluding page headers, logos, and footers).
- **Drag the corner/edge handles** to fine-tune the box.
- **Manual Bounds** lets you enter exact PDF point coordinates (`X1`, `X2`, `Y1`, `Y2`) if you need precise alignment.

---

## 4. Editing Column Cuts (Stream Mode)

1. Switch to **Stream** mode and click **✂️ Cuts**.
2. **Add a divider:** tap or click where you want to split two columns.
3. **Move a divider:** drag an existing vertical red line left or right.
4. **Delete a divider:** right-click or double-click a divider line (desktop).
5. **Multi-page documents:**
   - Use **Apply All** to reuse the current page's crop box and column cuts across every page.
   - Edits made on a single page after **Apply All** become a per-page override; you can reset that page back to the shared template anytime.

> **Note:** Column cuts apply in **Stream** mode. If you don't see your red cut lines, check that you are in **Stream** mode and that bounds visibility is turned on.

---

## 5. Multi-Page Scope & Batch Extraction

- **Scope:** Choose **Page** to extract only the current page, or **File** to combine all pages of the PDF into one table (repeated headers are skipped automatically when they match).
- **Batch Queue:** When multiple files are loaded, click any file chip to preview/adjust it, then run batch extraction to export all extracted tables as separate tabs in a single `.xlsx` workbook.

---

## 6. Scanned PDFs & Images (OCR)

If a PDF has no selectable text (scanned paper or screenshot):
1. Click the OCR option to run **Tesseract OCR** directly in your browser.
2. Adjust OCR options in **Advanced Settings** if recognition needs improvement:
   - **Image Preprocessing:** *Otsu* (default for clean scans), *Adaptive* (uneven lighting/shadows), *Contrast Boost*, or *None*.
   - **Upscale (DPI Boost):** *2×* is a good default; try *3×* for small text.
   - **Page Segmentation (PSM):** *PSM 6* (uniform table block) works best for most tables.
   - **Character Whitelist:** restrict to *Numeric* for amount-heavy regions if letters creep into numbers.
   - **Min Confidence:** hides very low-confidence noise boxes.
3. After OCR finishes, adjust the crop box or Stream column cuts normally.

---

## 7. Advanced Settings Explained

All size values are in **PDF points** (`72 pt = 1 inch`). Smaller fonts and tighter tables need smaller point values.

### Lattice Mode (Grid Lines)
- **Min Line Length (pt):** ignores border segments shorter than this value. Lower it if vertical borders between rows are drawn as short per-row dashes.
- **Min Col Width (pt):** merges vertical lines closer than this distance. Lower it if narrow columns (like `Dr/Cr` or serial numbers) get merged.
- **Min Row Height (pt):** merges horizontal lines closer than this distance. Lower it for tightly packed rows.
- **Max Bar Thickness (pt):** maximum thickness for a filled bar to count as a ruling line instead of a shaded cell.

### Stream Mode (Whitespace & Multi-Line Rows)
- **Y-Gap Tolerance (pt):** controls how close vertically text lines must be to stay in the same row. Lower it if adjacent rows merge together; raise it if slightly misaligned cells split onto separate rows.
- **Min Gutter Width (pt):** minimum horizontal whitespace gap needed to auto-create a column split.
- **Detect Alternate Row Background Colors:** keeps wrapped multi-line entries inside the same zebra-shaded row.
- **Merge Continuation Rows:** joins wrapped narration/description lines that don't start with a row anchor (such as a date or `Dr`/`Cr`). You can customize the **Row Anchor Regex**, **Anchor Col**, and **Narration Col** if needed.
- **Prune Empty Rows / Columns:** removes blank rows and columns from the final table.

### Quick Starting Presets
- **Standard PDFs (10–12 pt text):** `Min Line Length: 14`, `Min Col Width: 14`, `Min Row Height: 8`, `Y-Gap Tolerance: 6`
- **Dense Ledgers / Tally / Print-to-PDF (6–8 pt text):** switch to **Stream** (or lower Lattice to `Min Line Length: 5–8`, `Min Col Width: 7–10`, `Min Row Height: 5–6`), and set `Y-Gap Tolerance: 3–4`.

---

## 8. Saving Templates

If you process the same statement or ledger format regularly:
1. Set up the crop box, column cuts, and mode/settings once.
2. Click the **Export Template (`.json`)** button to save the layout.
3. Next time, drop the `.json` file into Tabula after loading a matching PDF to apply the exact same layout instantly.

---

## 9. Exporting Results

Once the preview table looks right:
- **Excel (`.xlsx`)** — downloads a formatted spreadsheet (numeric values are converted cleanly to numbers).
- **CSV / TSV / JSON** — download as a file or copy directly to your clipboard to paste into Excel or Google Sheets.
- **Batch Excel** — exports every file in the batch queue as its own worksheet in a single `.xlsx` workbook.

---

## Troubleshooting

- **Rows are merging together in Stream mode:** lower **Y-Gap Tolerance (pt)**.
- **A single column is split into two (or two columns are merged):** toggle **✂️ Cuts** in Stream mode and drag/remove or add a divider.
- **Lattice mode returns no table:** switch to **Stream** mode, or lower **Min Line Length (pt)** in Advanced Settings.
- **Headers/totals pollute the table:** drag the **Crop Box** tightly around only the table rows.
