# Adding a Custom Parser in Tabula Table Extractor

**Short answer:** most of the time you don't need code. A recurring table layout is just a **crop area + column dividers + settings**, which you can save as a JSON template and reuse. Only write a detection function when the layout actually varies between files and needs auto-detection.

---

## 1. The Config-First Approach (No Code)

This is the recommended way to create a "custom parser" for a document family you see repeatedly.

### Step 1 — Configure once in the UI

1. Load a sample PDF in Tabula Table Extractor.
2. Switch to **Stream** mode.
3. Drag the crop box around just the table (exclude titles, page numbers, footers).
4. Drag column cut handles to match your columns, or enter exact divider positions.
5. Set any advanced options you need (row band detection, prune empty columns, etc.).

### Step 2 — Save as a template

Click **Export Template**. You get a JSON file like this:

```json
{
  "mode": "stream",
  "scope": "file",
  "yTolerance": 6,
  "detectRowBands": true,
  "pruneEmptyCols": true,
  "globalCropArea": { "x1": 40, "y1": 420, "x2": 562, "y2": 695 },
  "globalColumnDividers": [240, 350, 440],
  "currentPage": 1
}
```

### Step 3 — Reuse on other files

1. Load a new PDF of the same type.
2. Click **Import Template** and select the JSON.
3. Crop box, column cuts, and settings apply automatically.

> Use **File** scope so the same template applies to every page of multi-page documents.

That's it. You now have a reusable custom layout with zero code.

---

## 2. When You Actually Need Code-Based Detection

Write a detection function only when the layout **varies between files** and you want Tabula to find the table automatically (header row, crop box, and column dividers) without manual setup.

This is what the built-in SAP/Tally/Auto parsers do in `pages/tabula-parsers.js`:
1. Find the header row using broad keyword hints.
2. Measure column positions from header text x-coordinates.
3. Derive a crop box and Stream dividers from that geometry.

If your document family is different enough that SAP/Tally hints don't match, you can register your own detector.

### Minimal example

```js
// In pages/tabula-parsers.js

export const TABULA_PARSERS = {
  // ... existing entries ...
  invoice: {
    id: "invoice",
    label: "Invoice",
    description: "Auto-detect invoice table by header keyword",
  },
};

export const TABULA_PARSER_OPTIONS = [
  // ... existing entries ...
  { value: "invoice", label: "Invoice" },
];

function detectInvoiceLayout(items, pageSize = {}) {
  const nodes = normalizeParserTextItems(items);
  if (nodes.length === 0) return null;
  const rows = groupNodesIntoRows(nodes, 3);

  const headerIdx = rows.findIndex((row) =>
    row.items.some((i) => /invoice/i.test(i.text))
  );
  if (headerIdx === -1) return null;

  const headerItems = rows[headerIdx].items
    .filter((i) => i.text.trim().length > 0)
    .sort((a, b) => a.x - b.x);

  const columns = headerItems.map((i) => ({
    key: i.text.toLowerCase().replace(/\s+/g, "_"),
    label: i.text.trim(),
    x: i.x,
    width: i.width,
  }));

  const dividers = buildHeaderDividers(columns);
  if (columns.length < 2 || dividers.length < 1) return null;

  return buildLayout({
    parserId: "invoice",
    label: "Invoice",
    rows,
    headerIndex: headerIdx,
    columns,
    dividers,
    pageSize,
    advanced: {
      yTolerance: 4,
      minGutterWidth: 3,
      detectRowBands: false,
      mergeWrappedRows: true,
      rowAnchorPattern: "",
      rowAnchorCol: "auto",
      narrationCol: "auto",
      pruneEmptyCols: true,
      pruneEmptyRows: true,
      detectHeader: true,
      ignorePageHeading: true,
      headerMatchPattern: "",
      headerRowIndex: 0,
    },
  });
}

export function detectBuiltinParserLayout(parserId, items, pageSize = {}) {
  if (parserId === "auto") return detectAutoLedgerLayout(items, pageSize);
  if (parserId === "invoice") return detectInvoiceLayout(items, pageSize);
  if (parserId !== "sap" && parserId !== "tally") return null;
  return detectLedgerLayout(parserId, items, pageSize);
}
```

The new option appears in the toolbar dropdown automatically (it renders from `TABULA_PARSER_OPTIONS`).

Reusable helpers from `tabula-parsers.js`:
- `normalizeParserTextItems(items)` — PDF.js items → positioned text nodes
- `groupNodesIntoRows(nodes, tolerance)` — cluster nodes into rows by Y
- `buildHeaderDividers(columns)` — Stream dividers from header x-positions
- `buildLayout({...})` — assemble crop area, dividers, columns, advanced settings

### Optional cleanup rules

If your parser needs amount normalization or repeated-header removal, extend `cleanupMatrixForParser(parserId, matrix)` in `tabula-parsers.js`. The `parserId` flows through from the app automatically — no changes needed in `tabula-table-extractor.js`.

---

## 3. How the Layout Object Is Used

When your parser runs, `tabula-table-extractor.js` consumes the returned layout:

| Layout field | Purpose |
|---|---|
| `cropArea` | Per-page crop box (excludes headers/footers) |
| `columnDividers` | Stream column cut positions |
| `columns` | Metadata labels/keys per column (debug overlay) |
| `advanced` | Overrides Stream settings (`yTolerance`, `pruneEmptyCols`, etc.) |
| `mode` | Always `"stream"` for built-in parsers |

After extraction, `cleanupMatrixForParser(parserId, matrix)` post-processes the raw string matrix (trims cells, drops repeated headers, normalizes money cells).

---

## 4. Testing

Add a test in `tests/tabula-parsers.test.js` for every custom parser so regressions in header detection or dividers are caught early:

```js
it("detects a custom invoice layout", () => {
  const items = [
    item("Invoice No", 50, 700, 60),
    item("Date", 150, 700, 40),
    item("Amount", 250, 700, 50),
    item("INV-1001", 50, 680, 60),
    item("12-Jan-26", 150, 680, 40),
    item("1,250.00", 250, 680, 50),
  ];
  const layout = detectBuiltinParserLayout("invoice", items, { width: 612, height: 792 });
  assert.ok(layout);
  assert.equal(layout.parserId, "invoice");
  assert.equal(layout.columns.length, 3);
});
```

Run:

```bash
bash run-tests.sh tabula-parsers
```

---

## 5. Decision Checklist

| Situation | Recommended approach |
|---|---|
| Same table layout on every file | **Template** (export/import JSON) — no code |
| Header/table position shifts between files | **Code-based detector** in `tabula-parsers.js` |
| Column names vary but structure is similar | Template + broad `yTolerance`, or detector with keyword hints |
| Just need amount normalization on extracted data | `cleanupMatrixForParser` rules for your `parserId` |
| Want to avoid writing any JavaScript | Template only |

---

## 6. Files Involved

| File | Role |
|---|---|
| `pages/tabula-parsers.js` | Parser registry, detection logic, cleanup rules |
| `pages/tabula-table-extractor.js` | App controller — calls detection/cleanup generically |
| `pages/tabula-utils.js` | Shared helpers (continuation merge, row bands, templates) |
| `tests/tabula-parsers.test.js` | Unit tests for parsers |
| `docs/tabula-user-guide.md` | End-user documentation for built-in parsers |
