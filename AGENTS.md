# AGENTS.md — Contributor & AI Agent Guidelines

This repository (`minis`) contains a collection of fast, privacy-focused, browser-based utilities for document and data processing (PDF, Excel, Word, OCR, and text parsing).

All AI agents and contributors must follow the architectural patterns, styling conventions, and workflows described in this document.

---

## 1. Project Overview & Philosophy

- **100% Client-Side Privacy**: All processing (OCR, PDF extraction, file merges, document generation) executes entirely in the client browser. No user documents or sensitive data are uploaded to external servers.
- **Zero Build-Step Architecture**: Built using native ES modules (`<script type="module">`). There are **no build tools** (no Webpack, Vite, Rollup, or Babel). Avoid introducing Node build pipelines unless explicitly instructed.
- **Hosting & Deployment**: Configured for Cloudflare Pages / Workers static assets via [`wrangler.jsonc`](file:///data/data/com.termux/files/home/repo/minis/wrangler.jsonc) with `"assets": { "directory": "./pages" }`.
- **Navigation Portal**: Every tool is linked from the dashboard in [`pages/index.html`](file:///data/data/com.termux/files/home/repo/minis/pages/index.html).

---

## 2. Directory Structure

```
├── pages/                        # Static site root served by Cloudflare Pages
│   ├── components/               # Shared Web Components and UI primitives
│   │   ├── action-components.js  # Reusable action controls (copy/download/load/share split buttons, canvas viewer, shared showToast)
│   │   ├── app-layout.js         # Shell with Libadwaita header bar and utility drawer
│   │   ├── batch-processor.js    # Multi-file batch queue, status & progress UI
│   │   ├── drop-zone.js          # Drag-and-drop file upload target
│   │   ├── icons.js              # Vendored Lucide SVG icons (37 icons via unsafeSVG)
│   │   ├── libadwaita-ui.js      # Libadwaita UI components (lwCard, lwGroup, etc.)
│   │   ├── simple-table.js       # Reusable data table component
│   │   ├── status-message.js     # Banner alerts (info, success, error)
│   │   └── theme-toggle.js       # Light/dark theme manager and persistence
│   ├── utils/                    # Shared pure/browser utility modules
│   │   ├── browser-utils.js      # Clipboard, Blob download, safe localStorage helpers
│   │   ├── table-utils.js        # CSV/TSV serialization, sheet name sanitization, sequential runner
│   │   └── xlsx-utils.js         # SheetJS export & numeric cell coercion helpers
│   ├── vendor/                   # Vendored client libraries & TypeScript definitions
│   │   ├── floating-ui.js        # Floating UI positioning for menus/popovers
│   │   ├── haunted.js            # React-like hooks for Web Components
│   │   ├── haunted.d.ts          # Haunted type definitions
│   │   ├── lit-html.js           # lit-html templating engine (includes unsafeSVG)
│   │   ├── lit-html.d.ts         # lit-html type definitions
│   │   └── nd-switch.css         # Toggle switch styling
│   ├── data-extractor.js         # Document parser engine (loads rules from extractors-config.json)
│   ├── extractors-config.json    # External built-in extractor config (GST, TDS, Challans)
│   ├── index.html                # Central mini-tools catalog & dashboard
│   ├── libadwaita.css            # Standalone Libadwaita CSS library (design tokens + component styles, imports utils.css)
│   ├── libadwaita-showcase.html  # Interactive Libadwaita component & icon gallery
│   ├── pdf-extractor-utils.js    # Pure PDF extraction helpers (grouping, exports, parser config)
│   ├── utils.css                 # Helper utilities and base CSS (Tailwind-like classes)
│   └── *.html / *.js             # Individual standalone tools
├── tests/                        # Node.js native test suite
│   ├── bank-screener.test.js     # Bank statement screener engine tests
│   ├── data-extractor.test.js    # Parser loader/validation tests
│   ├── loader.mjs                # ESM loader mapping root-relative /utils/* paths for Node
│   ├── onnx-table-engine.test.js # ONNX table engine unit tests
│   ├── pdf-extractor-utils.test.js # PDF extraction grouping/export/parser helper tests
│   ├── table-utils.test.js       # Shared table-utils tests
│   ├── tabula-library.test.js    # Shared Tabula Lattice/Stream engine tests
│   ├── tabula-parsers.test.js    # SAP/Tally built-in layout preset tests
│   ├── tabula-row-bands.test.js  # Row background band detection tests (tabula-utils.js)
│   ├── tabula-utils.test.js      # Tabula template/sheet/continuation row tests
│   ├── test.json                 # Test fixtures & expected outputs
│   └── xlsx-utils.test.js        # Excel export & coercion tests (uses loader.mjs)
├── jsconfig.json                 # Strict JS type checking & path mapping config
├── run-tests.sh                  # Convenience script to run the full Node test suite
├── wrangler.jsonc                # Cloudflare Pages deployment configuration
└── README.md                     # General repository description
```

---

## 3. Core Tech Stack & Libraries

| Capability | Technology | Notes |
|---|---|---|
| **Reactive Web Components** | [Haunted](https://github.com/matthewp/haunted) | Vendored in `pages/vendor/haunted.js`. Provides `component`, `useState`, `useReducer`, `useRef`, `useMemo`, `useCallback`. |
| **HTML Templating** | [lit-html](https://lit.dev/docs/templates/overview/) | Vendored in `pages/vendor/lit-html.js`. Provides `html`, `render`, `when`, `nothing`, `classMap`, `styleMap`. |
| **Styling & Theme** | Libadwaita CSS (`libadwaita.css`) + `utils.css` | `libadwaita.css` imports `utils.css` for all utility classes. No Tailwind CDN. |
| **Type Checking** | JSDoc + `jsconfig.json` | Run type checking through TypeScript/VS Code JSDoc definitions (`checkJs: true`, `strict: true`). |
| **Icons** | Vendored Lucide SVGs | `pages/components/icons.js` (ISC license, rendered via `unsafeSVG`). Prefer these over emojis in UI. |
| **Action Components** | Consolidated split buttons, canvas viewer & toasts | `pages/components/action-components.js` (`showToast`, `copySplitButton`, `downloadSplitButton`, `loadSplitButton`, `shareSplitButton`, `canvasViewer`). |
| **Heavy Processing Libraries** | Browser CDNs (cdnjs, unpkg, jsdelivr) | e.g. PDF.js, Tesseract.js, docx, SheetJS (xlsx), etc. |

---

## 4. Design System & UI Conventions (Libadwaita / GNOME)

All tools must adhere to the **Libadwaita** design aesthetic. Refer to [`pages/libadwaita-showcase.html`](file:///data/data/com.termux/files/home/repo/minis/pages/libadwaita-showcase.html) as the interactive reference implementation.

### 4.1. Layout Shell (`<app-layout>`)
Use `<app-layout>` to wrap each application:
```html
<app-layout title="My Mini Tool">
  <!-- Main content goes here -->

  <!-- Optional secondary sidebar controls -->
  <div slot="utility">
    <!-- Utility panel content -->
  </div>
</app-layout>
```

### 4.2. Functional UI Helpers ([`pages/components/libadwaita-ui.js`](file:///data/data/com.termux/files/home/repo/minis/pages/components/libadwaita-ui.js))
Import and compose declarative UI elements rather than writing custom HTML tables or cards:
- `lwCard(content)`: Rounded, bordered card container.
- `lwGroup(title, content)`: Creates a Libadwaita section with an uppercase section header.
- `lwRow(title, subtitle, action)`: Standard preference/action row.
- `lwExpanderRow(title, subtitle, isExpanded, onToggle, content)`: Accordion-style expander row.
- `lwEntryRow(title, value, onInput, placeholder, maxWidth)`: Label with inline input field.
- `lwSegmentedControl(items, width)`: Pill-shaped segmented option switcher.
- `lwStatusPage(icon, title, description, action)`: Centered empty state or success landing page.
- `lwBanner(message, type, onClose)`: Top notification banner (`'info'`, `'success'`, `'error'`).
- `lwBadge(text, color)`: Pill badge for counters and status tags.
- `lwSpinner(size)`: Loading indicator.
- `lwToolbar({ left, right, title, subtitle, className })`: Consistent action bar row with left and right action groups for tool pages.
- `lwToolbarDivider()`: Vertical divider for toolbar groups.
- `lwHeaderBar(title, start, end)`: Top bar with title and action buttons.
- `lwDialog(open, title, content, actions, onClose)`: Modal dialog.
- `lwTabs(tabs, activeId)`: Tabbed interface with panels.
- `lwViewSwitcher(items, value)`: Pill-shaped toggle for switching views.
- `lwProgressBar(label, value, subtitle)`: Progress bar.
- `lwSwitchRow(label, checked, onChange, subtitle)`: Switch form row.
- `lwCheckboxRow(label, checked, onChange, subtitle)`: Checkbox form row.
- `lwRadioGroup(label, options, value, onChange, subtitle)`: Radio group form row.
- `lwSelectRow(label, options, value, onChange, subtitle)`: Select form row.
- `lwSliderRow(label, value, min, max, onChange, subtitle)`: Slider form row.
- `lwSpinButtonRow(label, value, min, max, onChange, subtitle)`: Spin button form row.
- `lwMenuButton(label, menuItems, ...)`: Dropdown menu button.
- `lwSplitButton(label, action, menuItems, ...)`: Split button with menu.
- `lwMenuItem(label, onClick, disabled, icon)`: Menu item.
- `lwMenuSeparator()`: Menu separator.
- `lwWrapBox(children)`: Flow layout container for chip-like items.
- `lwWrapBoxItem(icon, label, onClick, selected)`: Chip item inside a wrap box.

### 4.2.1. Consolidated Action Components ([`pages/components/action-components.js`](file:///data/data/com.termux/files/home/repo/minis/pages/components/action-components.js))
Reusable "form & function" controls built on `lwSplitButton` and `lwMenuItem`:
- `showToast(message, type, duration)`: Shared floating toast manager rendered into a dedicated `.lw-toast-container[data-action-toasts]` host on `document.body`, with 1-second duplicate-message suppression and identical-toast replacement. Do not create per-page `showToast()` helpers.
- `copySplitButton(data, options)`: Primary copy action + format menu (`plain`, `csv`, `tsv`, `json`).
- `downloadSplitButton(data, options)`: Primary download action + format menu (`csv`, `tsv`, `json`, `txt`, `xlsx`).
- `loadSplitButton(options)`: Clipboard paste, file upload, and optional sample data loader.
- `shareSplitButton(options)`: Print/Save PDF, Web Share (with clipboard fallback), copy link, and copy text.
- `canvasViewer(options)`: Composite canvas/image viewer combining a scrollable stage, zoom controls, optional page navigation, metadata, and extra toolbar actions. Supports uncontrolled (`defaultZoom`) or controlled (`zoom` + `onZoomChange`) modes and accepts static content or a `(viewState) => TemplateResult` render callback.
- Data helpers: `toRows(data)`, `dataToCopyFormat(data, format)`, `downloadDataInFormat(data, format, options)`, `COPY_FORMAT_META`, `DOWNLOAD_FORMAT_META`.

### 4.2.2. Icons ([`pages/components/icons.js`](file:///data/data/com.termux/files/home/repo/minis/pages/components/icons.js))
Use vendored Lucide SVG icons instead of emojis across tools, menus, buttons, and showcase pages:
- `renderIcon(name, size = 16, className = "")` or named helpers such as `iconCopy(15)`, `iconDownload(15)`, `iconUpload(15)`, `iconPrinter(15)`, `iconShare2(15)`, `iconRotateCcw(15)`, `iconZoomIn(14)`, `iconZoomOut(14)`, etc.
- Rendered with `unsafeSVG` from `/vendor/lit-html.js` so SVG elements stay in the SVG namespace.

### 4.3. Standard Element Classes
- **Buttons**:
  - `btn btn-primary`: Primary call to action.
  - `btn btn-secondary`: Standard action.
  - `btn btn-destructive`: Dangerous/delete action.
  - `btn btn-flat`: Borderless text/icon action.
  - `btn-pill`: Rounded pill modifier.
- **Toggles**: Use `<input type="checkbox" class="nd-switch">`.

---

## 5. Architectural & Code Patterns

### 5.1. Creating a New Tool
When adding a new tool to the suite:
1. **HTML Entry File** (`pages/my-tool.html`):
   ```html
   <!DOCTYPE html>
   <html lang="en">
   <head>
     <meta charset="UTF-8">
     <meta name="viewport" content="width=device-width, initial-scale=1.0">
     <title>My Mini Tool</title>
     <link rel="stylesheet" href="/libadwaita.css">
     <link rel="stylesheet" href="/vendor/nd-switch.css">
     <script type="module" src="/components/app-layout.js"></script>
   </head>
   <body>
     <my-tool-app></my-tool-app>
     <script type="module" src="./my-tool.js"></script>
   </body>
   </html>
   ```
2. **Component Logic** (`pages/my-tool.js`):
   ```javascript
   import { html } from "/vendor/lit-html.js";
   import { component, useState } from "/vendor/haunted.js";
   import { lwCard, lwGroup, lwRow } from "/components/libadwaita-ui.js";

   function MyToolApp() {
     const [status, setStatus] = useState("Ready");

     return html`
       <app-layout title="My Mini Tool">
         <div class="max-w-4xl mx-auto p-6 space-y-6">
           ${lwGroup("Configuration", lwCard(html`
             ${lwRow("Current Status", status)}
           `))}
         </div>
       </app-layout>
     `;
   }

   customElements.define("my-tool-app", component(MyToolApp, { useShadowDOM: false }));
   ```
3. **Register in Dashboard**: Add a navigation entry into [`pages/index.html`](file:///data/data/com.termux/files/home/repo/minis/pages/index.html).

### 5.2. State Management Rules
- Use `useState` for simple local state.
- Use `useReducer` for complex multi-field state (e.g., parser configs, batch job lists).
- Use `useRef` for values that should not trigger re-renders, or for holding class processor instances.
- Sync user preferences to `localStorage` inside `useEffect`, always wrapped in `try / catch` blocks to prevent browser security exceptions.

### 5.3. Performance & Heavy Processing
- **Avoid Unbounded `Promise.all`**: Running multiple PDF decodes, OCR tasks, or image manipulations simultaneously crashes mobile/low-memory browser tabs. Process jobs sequentially or use a worker queue.
- **Batch Processing**: Use [`pages/components/batch-processor.js`](file:///data/data/com.termux/files/home/repo/minis/pages/components/batch-processor.js) for multi-file operations to provide consistent progress feedback (`PENDING` -> `PROCESSING` -> `COMPLETED` / `ERROR`).
- **Decouple Processing from UI**: Isolate parsing logic and regex engines in vanilla JS modules (e.g., [`pages/data-extractor.js`](file:///data/data/com.termux/files/home/repo/minis/pages/data-extractor.js)) to allow unit testing outside the browser.

### 5.4. Haunted Components

#### 5.4.1. Custom Elements (registered components)

Haunted turns plain JavaScript functions into reactive Web Components. The `component()` wrapper from [`pages/vendor/haunted.js`](file:///data/data/com.termux/files/home/repo/minis/pages/vendor/haunted.js) creates a custom element class that re-renders whenever hook state (`useState`, `useReducer`, etc.) changes.

**Key rules:**

- **Always use `{ useShadowDOM: false }`**: This repo never uses shadow DOM. Styles from `libadwaita.css` and `utils.css` must penetrate the component, which only works with light DOM.
  ```javascript
  customElements.define("my-tool-app", component(MyToolApp, { useShadowDOM: false }));
  ```

- **Register the custom element**: Every haunted component must be registered with `customElements.define()`. The HTML entry file references it by tag name (e.g. `<my-tool-app></my-tool-app>`).

- **State changes auto-trigger re-renders**: Unlike manual `render()` calls, Haunted re-renders the component function automatically when `useState`/`useReducer` state changes. Do not call `render()` manually inside the component body.

- **Use `useEffect` for side effects and cleanup**: DOM subscriptions, `autoUpdate` (Floating UI), Blob URL revocation, event listeners — all go in `useEffect` with a cleanup return:
  ```javascript
  useEffect(() => {
    const subscription = someAPI.subscribe(() => { ... });
    return () => subscription.unsubscribe();
  }, [dependency]);
  ```

- **Use `useRef` for non-reactive values**: Values that should persist across renders but not trigger re-renders (DOM refs, class instances, `autoUpdate` cleanup functions) go in `useRef`.

- **Prefer `useReducer` over scattered `useState`**: Tools with multiple related state fields (parsed data, template file, output mode, generation status) should use a single `useReducer` with a state object, matching the pattern in `merge-excel.js`, `ocr-pdf.js`, `pdf-data-extractor.js`, and `docx-templater.html`.

- **No module-scoped Haunted hooks**: Hooks (`useState`, `useReducer`, `useEffect`, `useRef`) only work inside the component function passed to `component()`. Never call them at module scope.

#### 5.4.2. Virtual Components (unregistered, composable)

Haunted also supports **virtual components** — component functions wrapped with `component()` that are **not** registered via `customElements.define()`. Instead, they are called directly as functions inside other components' templates to produce lit-html output.

Use virtual components when you need stateful, reusable UI pieces that don't warrant their own custom element tag:

```javascript
import { component, useState } from "/vendor/haunted.js";
import { html } from "/vendor/lit-html.js";

function SearchFilter() {
  const [query, setQuery] = useState("");

  return html`
    <div class="lw-row">
      <label>Search</label>
      <input type="text" .value="${query}" @input="${(e) => setQuery(e.target.value)}">
    </div>
  `;
}

const SearchFilterVirtual = component(SearchFilter, { useShadowDOM: false });

function MyToolApp() {
  return html`
    <app-layout title="My Tool">
      <!-- Call the virtual component directly — no custom element tag -->
      ${SearchFilterVirtual()}
    </app-layout>
  `;
}

customElements.define("my-tool-app", component(MyToolApp, { useShadowDOM: false }));
```

**Key differences from custom elements:**

| Custom Element | Virtual Component |
|---|---|
| `customElements.define("tag", component(fn))` | `const Virtual = component(fn)` — no registration |
| Used as `<tag></tag>` in HTML | Used as `Virtual()` inside another component's template |
| Has its own DOM element boundary | Renders inline inside the parent's lit-html tree |
| Good for top-level app shells | Good for reusable stateful UI fragments |

- **Virtual components support all hooks** (`useState`, `useReducer`, `useEffect`, `useRef`) just like custom elements.
- **Each instance maintains its own state** — calling `SearchFilterVirtual()` twice creates two independent state copies.
- **Never call a virtual component at module scope** — call it inside a component function's returned template so Haunted can track it for re-renders.
- **Use `{ useShadowDOM: false }`** even for virtual components for consistency with the repo's light-DOM-only styling model.

---

## 6. Known Anti-Patterns

The following patterns are explicitly forbidden in this repo. They cause crashes, inconsistent UI, or maintenance debt:

- **Unbounded `Promise.all` on heavy tasks**: Do not run multiple PDF decodes, OCR jobs, or image manipulations in parallel with `Promise.all`. This crashes mobile and low-memory browser tabs. Process jobs sequentially or use `batch-processor.js`.
- **Custom HTML tables / ad-hoc cards**: Do not write raw `<table>` markup or hand-rolled card containers. Use `simple-table.js`, `lwCard`, `lwGroup`, and `lwRow` from `pages/components/libadwaita-ui.js`.
- **Tailwind CDN in HTML entry files**: Do not add `<script src="https://cdn.tailwindcss.com"></script>`. `libadwaita.css` imports `utils.css`, which provides all Tailwind-like utility classes (`.flex`, `.p-4`, `.text-blue-600`, etc.).
- **Module-scoped heavy library imports**: Do not load PDF.js, Tesseract.js, SheetJS, or similar CDN scripts at module scope if the user may never use that feature. Lazy-load them inside event handlers to improve initial paint time.
- **Inline ad-hoc styles**: Never write custom CSS that duplicates Libadwaita tokens. Use CSS variables from `libadwaita.css` (e.g. `var(--adw-card-bg)`, `var(--adw-accent-bg)`) instead of hardcoded hex colors.
- **Legacy CSS classes**: Use `.lw-segmented-control` / `.lw-segmented-button` (not removed `.segmented-control` / `.segmented-button`).
- **Emojis in UI**: Avoid emojis in components, toolbars, buttons, and showcase pages. Use vendored Lucide SVG icons from `/components/icons.js`.
- **Per-page `showToast()` implementations**: Always import `showToast` from `/components/action-components.js` instead of re-implementing toast queues per tool.
- **Skipping dashboard registration**: Every new `.html` tool added under `pages/` must be linked from `pages/index.html`.
- **Relative vendor paths**: Imports must use root-relative paths like `/vendor/lit-html.js`, never `./vendor/` or `../../vendor/`, because Cloudflare Pages serves from the root.

---

## 7. Testing & Type Safety

### 7.1. Running Unit Tests
Tests use the built-in Node.js test runner.

**Recommended — use the test runner script:**
```bash
bash run-tests.sh              # Run all tests (portable across Termux/Linux)
bash run-tests.sh data-extractor
bash run-tests.sh xlsx-utils
```

**Manual — run Node directly:**
```bash
# Standard tests (no special loader needed)
node --test tests/

# xlsx-utils tests require --experimental-loader because they import
# root-relative modules (/utils/table-utils.js) that resolve only in the browser:
node --experimental-loader tests/loader.mjs --test tests/xlsx-utils.test.js
```

**Test files:**
| File | What it tests | Notes |
|------|--------------|-------|
| `tests/bank-screener.test.js` | `pages/bank-screener-engine.js` | Amount/date parsing, column detection, screening rules |
| `tests/data-extractor.test.js` | `pages/data-extractor.js` | `loadBuiltInParsers` validation & error handling |
| `tests/ledger-screener.test.js` | `pages/ledger-screener-engine.js`, `pages/transaction-screener-engine.js` | Tally/SAP parsing, column detection, mapping profiles, duplicate rules |
| `tests/onnx-table-engine.test.js` | `pages/onnx-table-engine.js` | Escaping, number parsing, reading order, CER, table building |
| `tests/pdf-extractor-utils.test.js` | `pages/pdf-extractor-utils.js` | Grouping, export matrices, metadata display, view prefs, parser config, one-shot parsing |
| `tests/table-utils.test.js` | `pages/utils/table-utils.js` | Extension stripping, sheet names, CSV/TSV, `runSequential` |
| `tests/tabula-library.test.js` | `pages/tabula-library.js` | Shared Lattice/Stream extraction, row bands, area detection, column pruning |
| `tests/tabula-parsers.test.js` | `pages/tabula-parsers.js` | SAP/Tally built-in layout presets and cleanup |
| `tests/tabula-row-bands.test.js` | `pages/tabula-utils.js` | PDF fill color normalization & row background band detection |
| `tests/tabula-utils.test.js` | `pages/tabula-utils.js` | Sheet names, template JSON build/parse, continuation rows |
| `tests/xlsx-utils.test.js` | `pages/utils/xlsx-utils.js` | Excel export & cell coercion (requires `--experimental-loader tests/loader.mjs`) |

When updating document extraction rules or regexes in `pages/data-extractor.js`, verify existing fixtures and add new test cases in [`tests/test.json`](file:///data/data/com.termux/files/home/repo/minis/tests/test.json).

### 7.2. Type Checking
Type checking is powered by TypeScript via JSDoc and [`jsconfig.json`](file:///data/data/com.termux/files/home/repo/minis/jsconfig.json).
- Document data contracts with `@typedef`.
- Annotate function parameters (`@param`) and return types (`@returns`).
- Avoid `@ts-ignore` unless interfacing with dynamic third-party CDN scripts.

---

## 8. Rules for AI Agents

1. **Do Not Introduce Node Build Steps**: Do not add Vite, Webpack, esbuild, Babel, or npm dependencies to the runtime. All code in `pages/` must run directly in modern browsers via native ES module imports.
2. **Respect the Libadwaita Design Language**: Never create discordant ad-hoc styles. Re-use components from `pages/components/libadwaita-ui.js` and CSS variables from `pages/libadwaita.css`.
3. **Keep `pages/index.html` Synchronized**: Any new `.html` tool added under `pages/` must be cataloged in the dashboard.
4. **Preserve Absolute Vendor Paths**: Imports must use root-relative paths like `/vendor/lit-html.js` and `/vendor/haunted.js` because pages are served from the root of Cloudflare Pages.
5. **Always Keep Documented Tests Passing**: Verify test regressions in `tests/` whenever changing parsing logic.
6. **Do Not Commit Unless Explicitly Asked**: Never create git commits automatically. Leave changes uncommitted until the user explicitly asks you to commit.
