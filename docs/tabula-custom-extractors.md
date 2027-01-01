# Tabula Table Extractor — Writing Custom Extractors

A developer guide to the extraction utilities bundled with `pages/tabula-table-extractor`. It covers `pages/tabula-utils.js` (crop templates, anchor detection, continuation-row merging, background-band detection, text clustering, and the canvas viewport controller) and `pages/tabula-parsers.js` (SAP/Tally layout presets). The parsing/matrix helpers have **no DOM dependencies**, so you can import them directly into your own scripts, unit-test them in Node, or reuse them outside the Tabula app.

---

## 1. Module Inventory

| Module | Purpose | Key Exports |
|---|---|---|
| `pages/tabula-library.js` | Shared standalone Lattice/Stream table extraction engine used by the interactive app | `TabulaExtractor`, `parseTabulaStream`, `parseTabulaLattice`, `detectPageRowBands`, `pruneEmptyColumns`, `autoDetectTableArea` |
| `pages/tabula-utils.js` | Crop/cut templates, continuation-row merging, PDF graphics/row-band detection, text clustering, and viewport crop/cut controller | `buildTabulaTemplateConfig`, `parseTabulaTemplateConfig`, `isValidCropArea`, `mergeContinuationRows`, `normalizePdfFillColor`, `isNearWhite`, `colorsMatch`, `extractFilledRectsFromOpList`, `detectRowBackgroundBands`, `clusterRowsByYTolerance`, `groupTextNodesWithRowBands`, `createViewportController` |
| `pages/tabula-parsers.js` | Built-in layout detection for SAP FBL1N/ALV and Tally ledger exports, plus an Auto mode that tries both (crop/cut derivation, amount normalization, header/row cleanup) | `detectBuiltinParserLayout`, `detectSapLedgerLayout`, `detectTallyLedgerLayout`, `detectAutoLedgerLayout`, `cleanupMatrixForParser`, `normalizeParserMoneyCell`, `TABULA_PARSERS`, `TABULA_PARSER_OPTIONS` |

---

## 2. tabula-utils.js — Template & Matrix Helpers

### 2.1 Crop areas

A crop area is a rectangle `{ x1, y1, y2, x2 }` in PDF points (origin top-left).

#### `isValidCropArea(box)`
Returns `true` if `box` is a well-formed crop rectangle.

```js
import { isValidCropArea } from "./tabula-utils.js";

const good = { x1: 40, y1: 600, x2: 560, y2: 700 };
const bad = { x1: 10, y1: 10, x2: 5, y2: 20 };

isValidCropArea(good); // true
isValidCropArea(bad);  // false (x2 < x1)
```

### 2.2 Building & parsing template configs

The Tabula app uses JSON templates to save crop areas, column dividers, and extraction settings.

#### `buildTabulaTemplateConfig(params)`
Produces a serializable `TabulaTemplateConfig` object. Recommended for saving state from your own extractor.

```js
import { buildTabulaTemplateConfig } from "./tabula-utils.js";

const config = buildTabulaTemplateConfig({
  mode: "lattice",                    // 'lattice' | 'stream'
  scope: "page",                      // 'page' | 'file'
  yTolerance: 6,
  detectRowBands: true,
  pruneEmptyCols: true,
  globalCropArea: { x1: 40, y1: 420, x2: 562, y2: 695 },
  globalColumnDividers: [240, 350, 440],
  pageCropAreas: { "1": { x1: 45, y1: 450, x2: 520, y2: 717 } },
  customColumnDividers: { "1": [155, 260, 390, 470] },
  pageOverrideFlags: { "1": true },
  currentPage: 1,
});

const json = JSON.stringify(config);
// save json to file / localStorage / IndexedDB
```

#### `parseTabulaTemplateConfig(input)`
Validates and normalizes an imported JSON string or object. Throws on malformed input.

```js
import { parseTabulaTemplateConfig } from "./tabula-utils.js";

const config = parseTabulaTemplateConfig(jsonString);
// config.globalCropArea   -> CropArea | null
// config.globalColumnDividers -> number[] | null
// config.pageCropAreas    -> Record<string, CropArea>
// config.customColumnDividers -> Record<string, number[]>
```

### 2.3 Anchor detection for logical row starts

Stream-mode tables often wrap descriptions across multiple lines. `mergeContinuationRows` needs to know which column signals a new logical row.

Internally `tabula-utils.js` exposes:

| Helper | What it does |
|---|---|
| `resolveAnchorSpec(matrix, anchorPattern, anchorCol)` | Returns `{ col, regex }` for the best anchor column, or `null` |
| `resolveNarrationCol(matrix, anchorCol, anchorRx, narrationCol)` | Picks the column most likely to hold wrapped description text |

Default anchor patterns (when `anchorPattern` is omitted):
* Date-like: `^\s*\d{1,2}[-/](?:\d{1,2}\|[A-Za-z]{3})[-/]\d{2,4}\b`
* Dr/Cr markers: `^\s*(?:Dr\.?\|Cr\.?)\s*$`

#### Example: detecting row anchors yourself

```js
import { mergeContinuationRows } from "./tabula-utils.js";

const matrix = [
  ["INV-001", "Widgets", "10", "5.00"],
  ["", "continued description part 1", "", ""],
  ["", "continued description part 2", "", ""],
  ["INV-002", "Gadgets", "3", "12.00"],
];

// Column 0 is the anchor (INV-001, INV-002). Column 1 holds narration.
const merged = mergeContinuationRows(matrix, {
  anchorPattern: /^INV-\d{3}$/,
  anchorCol: 0,
  narrationCol: 1,
});

/*
merged === [
  ["INV-001", "Widgets continued description part 1 continued description part 2", "10", "5.00"],
  ["INV-002", "Gadgets", "3", "12.00"],
]
*/
```

#### `mergeContinuationRows(matrix, options)`

Merges rows whose anchor cell is empty into the preceding anchor row, appending their text into the narration column. Rows that contain monetary values in non-narration columns (e.g. totals) are preserved as standalone rows.

```ts
mergeContinuationRows(matrix, {
  anchorPattern?: string | RegExp,   // default: auto Date or Dr/Cr
  anchorCol?: number | 'auto',       // default: 'auto'
  narrationCol?: number | 'auto',    // default: 'auto'
}): string[][]
```

---

## 3. tabula-utils.js — PDF Graphics & Row Bands

These functions operate on **PDF.js operator lists** (`page.getOperatorList()`), which is how Tabula inspects the vector graphics of a page without rendering to canvas.

### 3.1 Normalizing fill colors

```js
import { normalizePdfFillColor, isNearWhite, colorsMatch } from "./tabula-utils.js";

// rgb() string -> [255, 0, 0]
normalizePdfFillColor(OPS.setFillRGBColor, ["rgb(255,0,0)"], OPS);
// hex string -> [255, 255, 255]
normalizePdfFillColor(OPS.setFillRGBColor, ["#FFFFFF"], OPS);
// gray 0.5 -> [128, 128, 128]
normalizePdfFillColor(OPS.setFillGray, [0.5], OPS);

isNearWhite([255, 255, 255]); // true
colorsMatch([255, 0, 0], [255, 5, 3]); // true (within default tolerance 10)
```

> `OPS` is `pdfjsLib.OPS`. Pass it from your PDF.js setup: `import * as pdfjsLib from "..."`.

### 3.2 Extracting filled rectangles from operator lists

```js
import { extractFilledRectsFromOpList } from "./tabula-utils.js";

const opList = await page.getOperatorList();
const rects = extractFilledRectsFromOpList(opList, pdfjsLib.OPS, {
  minBandHeight: 8,   // pt
  maxBandHeight: 160, // pt
  minBandWidth: 40,   // pt
  pageObjs: pagesRef, // optional: resolves Form XObjects
});
```

Returns `FilledRect[]`:
```ts
interface FilledRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  height: number;
  color: [number, number, number];
  colorKey: string;
}
```

Only rectangles that are actually **filled** (via `fill`, `eoFill`, `fillStroke`, `eoFillStroke`) are emitted. Stroke-only ruling lines are ignored here (the lattice engine handles those separately).

### 3.3 Detecting alternating row background bands

```js
import { detectRowBackgroundBands } from "./tabula-utils.js";

const bands = detectRowBackgroundBands(rects, area, {
  minRowHeight: 8,
  minBandWidth: 40,
});
```

Returns `RowBand[]`:
```ts
interface RowBand {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: [number, number, number] | null;   // null for inferred unshaded gaps
  colorKey: string;                           // "rgb(...)" or "unshaded"
  isInferred: boolean;                        // true for unshaded gaps between shaded rows
}
```

The detector merges per-cell shaded rectangles into full-width row bands, then infers unshaded alternate-row bands in the gaps between them. Use `area` to restrict detection to your crop box.

### 3.4 Clustering text nodes into rows

PDF.js text content items (`page.getTextContent().items`) are individual text runs with `{ str, dir, transform, width, height }`.

```js
import { clusterRowsByYTolerance, groupTextNodesWithRowBands } from "./tabula-utils.js";

const textContent = await page.getTextContent();
// Normalize into { text, x, y, width, height } top-to-bottom
const nodes = textContent.items.map((item) => {
  const [x, y] = [item.transform[4], item.transform[5]];
  return { text: item.str, x, y, width: item.width || 0, height: item.height || 0 };
});

// Simple y-tolerance clustering
const rows = clusterRowsByYTolerance(nodes, 6); // 6 pt tolerance

// Or cluster using detected zebra bands (keeps wrapped rows together)
const bandedRows = groupTextNodesWithRowBands(nodes, bands, 6);
```

`groupTextNodesWithRowBands` assigns each text node to the band whose vertical center is closest. Nodes falling outside all bands are clustered by `yTolerance` and appended, preserving overall top-to-bottom order.

---

## 4. Putting It Together — Custom Extractor Skeleton

Below is a minimal custom extractor that reads a PDF page, detects zebra bands, clusters text into rows, and merges wrapped continuation rows.

```js
import * as pdfjsLib from "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
import {
  extractFilledRectsFromOpList,
  detectRowBackgroundBands,
  groupTextNodesWithRowBands,
} from "./tabula-utils.js";
import { mergeContinuationRows } from "./tabula-utils.js";

async function extractMyTable(pdfDoc, pageNumber = 1, cropArea) {
  const page = await pdfDoc.getPage(pageNumber);
  const [opList, textContent] = await Promise.all([
    page.getOperatorList(),
    page.getTextContent(),
  ]);

  // 1. Detect background bands inside crop area
  const rects = extractFilledRectsFromOpList(opList, pdfjsLib.OPS, {
    pageObjs: pdfDoc._objs, // optional, for Form XObject resolution
  });
  const bands = detectRowBackgroundBands(rects, cropArea, {
    minRowHeight: 8,
    minBandWidth: 40,
  });

  // 2. Turn text items into nodes, sort top-to-bottom then left-to-right
  const nodes = textContent.items
    .map((item) => ({
      text: item.str,
      x: item.transform[4],
      y: item.transform[5],
      width: item.width || 0,
      height: item.height || 0,
    }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  // 3. Cluster into visual rows
  const visualRows = groupTextNodesWithRowBands(nodes, bands, 6);

  // 4. Turn each row into a string matrix (column-aware split would go here)
  const matrix = visualRows.map((row) =>
    row.map((node) => node.text.trim())
  );

  // 5. Merge wrapped continuation rows (Stream mode)
  const merged = mergeContinuationRows(matrix, {
    anchorPattern: /^(INV|ORD)-\d{4}$/, // your logical row marker
    anchorCol: 0,
    narrationCol: 1,
  });

  return merged;
}
```

---

## 5. Integration Points in the Main App

If you want to hook your custom extractor into the Tabula UI rather than run it standalone:

| App concept | Where it lives | How to extend |
|---|---|---|
| Extraction mode (`lattice` \| `stream`) | `store.dispatch({ type: 'SET_MODE', payload })` | Add a third mode and branch in `extractTableFromPdfDoc` |
| Crop / cut templates | `buildTabulaTemplateConfig` / `parseTabulaTemplateConfig` | Reuse for saving/loading your own extractor presets |
| Batch processing | `batchExtractAll()` in `tabula-table-extractor.js` | Call your extractor per file instead of the built-in engine |
| XLSX export | `exportBatchXlsx()` / `exportSheetsToXlsx` from `/utils/xlsx-utils.js` | Feed your matrix output directly into SheetJS |

---

## 6. Conventions to Follow

1. **No build steps**: Keep custom extractors as native ES modules importable directly in the browser or Node.
2. **Light DOM**: If you build a UI component for your extractor, register it with `useShadowDOM: false` so Libadwaita styles penetrate.
3. **Sequential heavy work**: Process PDF pages one at a time and call `pdfDoc.destroy()` between files to bound memory.
4. **JSDoc types**: Document public functions with `@param`, `@returns`, and `@typedef` so the repo's `jsconfig.json` type checking stays happy.
5. **Dashboard registration**: If you add a standalone `.html` tool, link it from `pages/index.html`.

---

## 7. Testing

Unit tests run with Node's built-in test runner:

```bash
./run-tests.sh               # all tests
./run-tests.sh data-parser   # filter by name
```

Add fixtures for your extractor in `tests/test.json` and write a `*.test.js` under `tests/`.
