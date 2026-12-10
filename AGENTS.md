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
│   │   ├── app-layout.js         # Shell with Libadwaita header bar and utility drawer
│   │   ├── batch-processor.js    # Multi-file batch queue, status & progress UI
│   │   ├── drop-zone.js          # Drag-and-drop file upload target
│   │   ├── simple-table.js       # Reusable data table component
│   │   ├── status-message.js     # Banner alerts (info, success, error)
│   │   └── ui.js                 # Libadwaita functional UI helpers (adwCard, adwGroup, etc.)
│   ├── vendor/                   # Vendored client libraries & TypeScript definitions
│   │   ├── haunted.js            # React-like hooks for Web Components
│   │   ├── haunted.d.ts          # Haunted type definitions
│   │   ├── lit-html.js           # lit-html templating engine
│   │   ├── lit-html.d.ts         # lit-html type definitions
│   │   └── nd-switch.css         # Toggle switch styling
│   ├── data-extractor.js         # Document parser definitions (GST, TDS, Challans)
│   ├── index.html                # Central mini-tools catalog & dashboard
│   ├── ui-showcase.html          # Living component showcase & design system reference
│   ├── unified-theme.css         # Libadwaita / GNOME CSS tokens and shared styles
│   ├── utils.css                 # Helper utilities and base CSS
│   └── *.html / *.js             # Individual standalone tools
├── tests/                        # Node.js native test suite
│   ├── data-parser.test.js       # Parser unit tests using node:test
│   └── test.json                 # Test fixtures & expected outputs
├── jsconfig.json                 # Strict JS type checking & path mapping config
├── wrangler.jsonc                # Cloudflare Pages deployment configuration
└── README.md                     # General repository description
```

---

## 3. Core Tech Stack & Libraries

| Capability | Technology | Notes |
|---|---|---|
| **Reactive Web Components** | [Haunted](https://github.com/matthewp/haunted) | Vendored in `pages/vendor/haunted.js`. Provides `component`, `useState`, `useReducer`, `useRef`, `useMemo`, `useCallback`. |
| **HTML Templating** | [lit-html](https://lit.dev/docs/templates/overview/) | Vendored in `pages/vendor/lit-html.js`. Provides `html`, `render`, `when`, `nothing`, `classMap`, `styleMap`. |
| **Styling & Theme** | Tailwind CSS CDN + Libadwaita Theme | Loaded via `<script src="https://cdn.tailwindcss.com"></script>` + `unified-theme.css`. |
| **Type Checking** | JSDoc + `jsconfig.json` | Run type checking through TypeScript/VS Code JSDoc definitions (`checkJs: true`, `strict: true`). |
| **Heavy Processing Libraries** | Browser CDNs (cdnjs, unpkg, jsdelivr) | e.g. PDF.js, Tesseract.js, docx, SheetJS (xlsx), etc. |

---

## 4. Design System & UI Conventions (Libadwaita / GNOME)

All tools must adhere to the **Libadwaita** design aesthetic. Refer to [`pages/ui-showcase.html`](file:///data/data/com.termux/files/home/repo/minis/pages/ui-showcase.html) as the interactive reference implementation.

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

### 4.2. Functional UI Helpers ([`pages/components/ui.js`](file:///data/data/com.termux/files/home/repo/minis/pages/components/ui.js))
Import and compose declarative UI elements rather than writing custom HTML tables or cards:
- `adwGroup(title, content)`: Creates a Libadwaita section with an uppercase section header.
- `adwCard(content)`: Rounded, bordered card container.
- `adwRow(title, subtitle, action)`: Standard preference/action row.
- `adwExpanderRow(title, subtitle, isExpanded, onToggle, content)`: Accordion-style expander row.
- `adwEntryRow(title, value, onInput, placeholder, maxWidth)`: Label with inline input field.
- `adwSegmentedControl(items, width)`: Pill-shaped segmented option switcher.
- `adwStatusPage(icon, title, description, action)`: Centered empty state or success landing page.
- `adwBanner(message, type, onClose)`: Top notification banner (`'info'`, `'success'`, `'error'`).
- `adwBadge(text, color)`: Pill badge for counters and status tags.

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
     <link rel="stylesheet" href="/unified-theme.css">
     <link rel="stylesheet" href="/vendor/nd-switch.css">
     <script src="https://cdn.tailwindcss.com"></script>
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
   import { adwCard, adwGroup, adwRow } from "/components/ui.js";

   function MyToolApp() {
     const [status, setStatus] = useState("Ready");

     return html`
       <app-layout title="My Mini Tool">
         <div class="max-w-4xl mx-auto p-6 space-y-6">
           ${adwGroup("Configuration", adwCard(html`
             ${adwRow("Current Status", status)}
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

---

## 6. Known Anti-Patterns

The following patterns are explicitly forbidden in this repo. They cause crashes, inconsistent UI, or maintenance debt:

- **Unbounded `Promise.all` on heavy tasks**: Do not run multiple PDF decodes, OCR jobs, or image manipulations in parallel with `Promise.all`. This crashes mobile and low-memory browser tabs. Process jobs sequentially or use `batch-processor.js`.
- **Custom HTML tables / ad-hoc cards**: Do not write raw `<table>` markup or hand-rolled card containers. Use `simple-table.js`, `adwCard`, `adwGroup`, and `adwRow` from `pages/components/ui.js`.
- **Tailwind CDN in HTML entry files**: Do not add `<script src="https://cdn.tailwindcss.com"></script>`. `unified-theme.css` already imports `utils.css`, which provides all Tailwind-like utility classes (`.flex`, `.p-4`, `.text-blue-600`, etc.).
- **Module-scoped heavy library imports**: Do not load PDF.js, Tesseract.js, SheetJS, or similar CDN scripts at module scope if the user may never use that feature. Lazy-load them inside event handlers to improve initial paint time.
- **Inline ad-hoc styles**: Never write custom CSS that duplicates Libadwaita tokens. Use CSS variables from `unified-theme.css` (e.g. `var(--adw-card-bg)`, `var(--adw-accent-bg)`) instead of hardcoded hex colors.
- **Skipping dashboard registration**: Every new `.html` tool added under `pages/` must be linked from `pages/index.html`.
- **Relative vendor paths**: Imports must use root-relative paths like `/vendor/lit-html.js`, never `./vendor/` or `../../vendor/`, because Cloudflare Pages serves from the root.

---

## 7. Testing & Type Safety

### 7.1. Running Unit Tests
Tests use the built-in Node.js test runner:
```bash
node --test tests/data-parser.test.js
```
When updating document extraction rules or regexes in `pages/data-extractor.js`, verify existing fixtures and add new test cases in [`tests/test.json`](file:///data/data/com.termux/files/home/repo/minis/tests/test.json).

### 7.2. Type Checking
Type checking is powered by TypeScript via JSDoc and [`jsconfig.json`](file:///data/data/com.termux/files/home/repo/minis/jsconfig.json).
- Document data contracts with `@typedef`.
- Annotate function parameters (`@param`) and return types (`@returns`).
- Avoid `@ts-ignore` unless interfacing with dynamic third-party CDN scripts.

---

## 8. Rules for AI Agents

1. **Do Not Introduce Node Build Steps**: Do not add Vite, Webpack, esbuild, Babel, or npm dependencies to the runtime. All code in `pages/` must run directly in modern browsers via native ES module imports.
2. **Respect the Libadwaita Design Language**: Never create discordant ad-hoc styles. Re-use components from `pages/components/ui.js` and CSS variables from `unified-theme.css`.
3. **Keep `pages/index.html` Synchronized**: Any new `.html` tool added under `pages/` must be cataloged in the dashboard.
4. **Preserve Absolute Vendor Paths**: Imports must use root-relative paths like `/vendor/lit-html.js` and `/vendor/haunted.js` because pages are served from the root of Cloudflare Pages.
5. **Always Keep Documented Tests Passing**: Verify test regressions in `tests/` whenever changing parsing logic.
