import { html, unsafeSVG } from "/vendor/lit-html.js";

/**
 * Vendored Lucide Icons (ISC License) — https://lucide.dev
 * Zero external requests, theme-aware via stroke="currentColor".
 *
 * Generated from 37 downloaded Lucide SVGs.
 * Usage:
 *   import { iconCopy, renderIcon } from "/components/icons.js";
 *   html`${iconCopy(16)}`
 *   html`${renderIcon("download", 18, "text-blue-600")}`
 */

/** @type {Record<string, string>} */
export const ICON_PATHS = {
  "braces": `<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" /> <path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />`,
  "check": `<path d="M20 6 9 17l-5-5" />`,
  "chevron-down": `<path d="m6 9 6 6 6-6" />`,
  "chevron-left": `<path d="m15 18-6-6 6-6" />`,
  "chevron-right": `<path d="m9 18 6-6-6-6" />`,
  "clipboard-paste": `<path d="M12 14h8" /> <path d="M16 4h2a2 2 0 0 1 2 2v2.37" /> <path d="m17 17 3-3-3-3" /> <path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-.37" /> <rect x="8" y="2" width="8" height="4" rx="1" />`,
  "copy": `<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /> <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />`,
  "crop": `<path d="M6 2v14a2 2 0 0 0 2 2h14" /> <path d="M18 22V8a2 2 0 0 0-2-2H2" />`,
  "download": `<path d="M12 15V3" /> <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /> <path d="m7 10 5 5 5-5" />`,
  "ellipsis-vertical": `<circle cx="12" cy="12" r="1" /> <circle cx="12" cy="5" r="1" /> <circle cx="12" cy="19" r="1" />`,
  "file-down": `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" /> <path d="M12 18v-6" /> <path d="m9 15 3 3 3-3" />`,
  "file-spreadsheet": `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" /> <path d="M8 13h2" /> <path d="M14 13h2" /> <path d="M8 17h2" /> <path d="M14 17h2" />`,
  "file-text": `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" /> <path d="M10 9H8" /> <path d="M16 13H8" /> <path d="M16 17H8" />`,
  "file-up": `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" /> <path d="M12 12v6" /> <path d="m15 15-3-3-3 3" />`,
  "flask-conical": `<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2" /> <path d="M6.453 15h11.094" /> <path d="M8.5 2h7" />`,
  "folder-open": `<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />`,
  "info": `<circle cx="12" cy="12" r="10" /> <path d="M12 16v-4" /> <path d="M12 8h.01" />`,
  "layers": `<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" /> <path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" /> <path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />`,
  "link": `<path d="m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13" /> <path d="m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11" /> <path d="m9 15 6-6" />`,
  "moon": `<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" />`,
  "printer": `<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /> <path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6" /> <rect x="6" y="14" width="12" height="8" rx="1" />`,
  "rotate-ccw": `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /> <path d="M3 3v5h5" />`,
  "save": `<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /> <path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7" /> <path d="M7 3v4a1 1 0 0 0 1 1h7" />`,
  "scan-text": `<path d="M3 7V5a2 2 0 0 1 2-2h2" /> <path d="M17 3h2a2 2 0 0 1 2 2v2" /> <path d="M21 17v2a2 2 0 0 1-2 2h-2" /> <path d="M7 21H5a2 2 0 0 1-2-2v-2" /> <path d="M7 8h8" /> <path d="M7 12h10" /> <path d="M7 16h6" />`,
  "scissors": `<circle cx="6" cy="6" r="3" /> <path d="M8.12 8.12 12 12" /> <path d="M20 4 8.12 15.88" /> <circle cx="6" cy="18" r="3" /> <path d="M14.8 14.8 20 20" />`,
  "search": `<path d="m21 21-4.34-4.34" /> <circle cx="11" cy="11" r="8" />`,
  "settings": `<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /> <circle cx="12" cy="12" r="3" />`,
  "share-2": `<circle cx="18" cy="5" r="3" /> <circle cx="6" cy="12" r="3" /> <circle cx="18" cy="19" r="3" /> <line x1="8.59" x2="15.42" y1="13.51" y2="17.49" /> <line x1="15.41" x2="8.59" y1="6.51" y2="10.49" />`,
  "sliders-horizontal": `<path d="M10 5H3" /> <path d="M12 19H3" /> <path d="M14 3v4" /> <path d="M16 17v4" /> <path d="M21 12h-9" /> <path d="M21 19h-5" /> <path d="M21 5h-7" /> <path d="M8 10v4" /> <path d="M8 12H3" />`,
  "sun": `<circle cx="12" cy="12" r="4" /> <path d="M12 2v2" /> <path d="M12 20v2" /> <path d="m4.93 4.93 1.41 1.41" /> <path d="m17.66 17.66 1.41 1.41" /> <path d="M2 12h2" /> <path d="M20 12h2" /> <path d="m6.34 17.66-1.41 1.41" /> <path d="m19.07 4.93-1.41 1.41" />`,
  "table": `<path d="M12 3v18" /> <rect width="18" height="18" x="3" y="3" rx="2" /> <path d="M3 9h18" /> <path d="M3 15h18" />`,
  "trash": `<path d="M10 11v6" /> <path d="M14 11v6" /> <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /> <path d="M3 6h18" /> <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />`,
  "triangle-alert": `<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /> <path d="M12 9v4" /> <path d="M12 17h.01" />`,
  "upload": `<path d="M12 3v12" /> <path d="m17 8-5-5-5 5" /> <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />`,
  "x": `<path d="M18 6 6 18" /> <path d="m6 6 12 12" />`,
  "zoom-in": `<circle cx="11" cy="11" r="8" /> <line x1="21" x2="16.65" y1="21" y2="16.65" /> <line x1="11" x2="11" y1="8" y2="14" /> <line x1="8" x2="14" y1="11" y2="11" />`,
  "zoom-out": `<circle cx="11" cy="11" r="8" /> <line x1="21" x2="16.65" y1="21" y2="16.65" /> <line x1="8" x2="14" y1="11" y2="11" />`,
};

/**
 * Render a Lucide icon by kebab-case name.
 * @param {string} name
 * @param {number} [size=16]
 * @param {string} [className=""]
 */
export function renderIcon(name, size = 16, className = "") {
  const body = ICON_PATHS[name];
  if (!body) return "";
  return html`<svg
    xmlns="http://www.w3.org/2000/svg"
    width="${size}"
    height="${size}"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    class="${className}"
    aria-hidden="true"
  >${unsafeSVG(body)}</svg>`;
}

// Named helper exports
export const iconBraces = (size = 16, className = "") => renderIcon("braces", size, className);
export const iconCheck = (size = 16, className = "") => renderIcon("check", size, className);
export const iconChevronDown = (size = 16, className = "") => renderIcon("chevron-down", size, className);
export const iconChevronLeft = (size = 16, className = "") => renderIcon("chevron-left", size, className);
export const iconChevronRight = (size = 16, className = "") => renderIcon("chevron-right", size, className);
export const iconClipboardPaste = (size = 16, className = "") => renderIcon("clipboard-paste", size, className);
export const iconCopy = (size = 16, className = "") => renderIcon("copy", size, className);
export const iconCrop = (size = 16, className = "") => renderIcon("crop", size, className);
export const iconDownload = (size = 16, className = "") => renderIcon("download", size, className);
export const iconEllipsisVertical = (size = 16, className = "") => renderIcon("ellipsis-vertical", size, className);
export const iconFileDown = (size = 16, className = "") => renderIcon("file-down", size, className);
export const iconFileSpreadsheet = (size = 16, className = "") => renderIcon("file-spreadsheet", size, className);
export const iconFileText = (size = 16, className = "") => renderIcon("file-text", size, className);
export const iconFileUp = (size = 16, className = "") => renderIcon("file-up", size, className);
export const iconFlaskConical = (size = 16, className = "") => renderIcon("flask-conical", size, className);
export const iconFolderOpen = (size = 16, className = "") => renderIcon("folder-open", size, className);
export const iconInfo = (size = 16, className = "") => renderIcon("info", size, className);
export const iconLayers = (size = 16, className = "") => renderIcon("layers", size, className);
export const iconLink = (size = 16, className = "") => renderIcon("link", size, className);
export const iconMoon = (size = 16, className = "") => renderIcon("moon", size, className);
export const iconPrinter = (size = 16, className = "") => renderIcon("printer", size, className);
export const iconRotateCcw = (size = 16, className = "") => renderIcon("rotate-ccw", size, className);
export const iconSave = (size = 16, className = "") => renderIcon("save", size, className);
export const iconScanText = (size = 16, className = "") => renderIcon("scan-text", size, className);
export const iconScissors = (size = 16, className = "") => renderIcon("scissors", size, className);
export const iconSearch = (size = 16, className = "") => renderIcon("search", size, className);
export const iconSettings = (size = 16, className = "") => renderIcon("settings", size, className);
export const iconShare2 = (size = 16, className = "") => renderIcon("share-2", size, className);
export const iconSlidersHorizontal = (size = 16, className = "") => renderIcon("sliders-horizontal", size, className);
export const iconSun = (size = 16, className = "") => renderIcon("sun", size, className);
export const iconTable = (size = 16, className = "") => renderIcon("table", size, className);
export const iconTrash = (size = 16, className = "") => renderIcon("trash", size, className);
export const iconTriangleAlert = (size = 16, className = "") => renderIcon("triangle-alert", size, className);
export const iconUpload = (size = 16, className = "") => renderIcon("upload", size, className);
export const iconX = (size = 16, className = "") => renderIcon("x", size, className);
export const iconZoomIn = (size = 16, className = "") => renderIcon("zoom-in", size, className);
export const iconZoomOut = (size = 16, className = "") => renderIcon("zoom-out", size, className);
