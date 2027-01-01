import { html, render } from "/vendor/lit-html.js";
import { virtual, useState, useEffect } from "/vendor/haunted.js";
import {
  lwCard,
  lwGroup,
  lwRow,
  lwSegmentedControl,
  lwStatusPage,
  lwMenuButton,
  lwMenuItem,
  lwMenuRadioItem,
  lwMenuSection,
  lwMenuSeparator,
  lwToolbar,
  lwToolbarDivider,
} from "/components/libadwaita-ui.js";
import {
  copySplitButton,
  downloadSplitButton,
  canvasViewer,
  showToast,
} from "/components/action-components.js";
import {
  iconFolderOpen,
  iconTable,
  iconFlaskConical,
  iconSlidersHorizontal,
  iconInfo,
  iconCrop,
  iconScissors,
  iconScanText,
  iconX,
  iconRotateCcw,
  iconLayers,
  iconFileDown,
  iconFileUp,
  iconFileSpreadsheet,
  iconSave,
} from "/components/icons.js";
import { createViewportController } from "./tabula-viewport-controller.js";
import {
  extractFilledRectsFromOpList,
  detectRowBackgroundBands,
  groupTextNodesWithRowBands,
} from "./tabula-row-bands.js";
import {
  buildTabulaTemplateConfig,
  parseTabulaTemplateConfig,
  mergeContinuationRows,
} from "./tabula-utils.js";
import {
  TABULA_PARSERS,
  TABULA_PARSER_OPTIONS,
  detectBuiltinParserLayout,
  cleanupMatrixForParser,
} from "./tabula-parsers.js";
import {
  stripExtension,
  matrixToCsv,
  matrixToTsv,
} from "/utils/table-utils.js";
import {
  downloadBlob,
  copyToClipboard,
  readStorageJson,
  writeStorageJson,
  setupWindowFileDrop,
} from "/utils/browser-utils.js";
import { exportSheetsToXlsx } from "/utils/xlsx-utils.js";

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// --- State Management: Reducer Pattern ---

// Default Advanced Extraction Parameters
const DEFAULT_ADVANCED = {
  minLineLength: 14,      // pt: Minimum length for lines to count as table borders (Lattice)
  minColWidth: 14,        // pt: Minimum width between vertical lines / merge threshold (Lattice)
  minRowHeight: 8,        // pt: Minimum height between horizontal lines / merge threshold (Lattice)
  maxBorderThickness: 8,  // pt: Maximum thickness for filled bars to count as single ruling lines (Lattice)
  yTolerance: 6,          // pt: Vertical text clustering tolerance (Stream)
  minGutterWidth: 4,      // pt: Minimum whitespace gap between columns (Stream)
  detectRowBands: true,   // Detect alternating row background colors to group multi-line rows (Stream)
  mergeWrappedRows: true, // Merge multi-line continuation rows lacking anchor pattern (Stream)
  rowAnchorPattern: '',   // Regex for logical row start (empty = auto Date or Dr/Cr)
  rowAnchorCol: 'auto',   // 'auto' or 0-based column index
  narrationCol: 'auto',   // 'auto' or 0-based column index
  pruneEmptyCols: true,   // Automatically prune columns containing only whitespace
  pruneEmptyRows: true,   // Automatically prune rows containing only whitespace

  // Header Recognition Settings
  detectHeader: true,              // Auto-detect header row
  headerMatchPattern: '',          // Regex to match header row text (empty = auto)
  headerRowIndex: 'auto',          // 'auto' or 0-based row index
  ignorePageHeading: true,         // Ignore centered page title/heading rows
  headingMinCols: 1,               // Min columns for a row to be considered data
  headingMaxCols: 2,               // Max columns for a row to be considered a page heading

  // OCR Advanced Settings
  ocrPreprocess: 'otsu',          // 'otsu' | 'adaptive' | 'contrast' | 'none'
  ocrUpscale: 2,                  // 1 | 2 | 3
  ocrPsm: '6',                    // '6' (uniform block) | '3' (auto) | '11' (sparse) | '4' (single col)
  ocrLang: 'eng',                 // language code
  ocrWhitelistMode: 'all',        // 'all' | 'numeric' | 'alphanumeric' | 'custom'
  ocrCustomWhitelist: '',         // custom string
  ocrMinConfidence: 30,           // 0 - 90
  ocrScope: 'auto',               // 'auto' | 'crop' | 'page'
  ocrShowBoxes: true,             // draw detected boxes on canvas
  ocrDenoise: true,               // 3x3 median filter
  ocrInvert: false                // invert pixels
};

const savedAdvanced = readStorageJson('tabula_advanced_settings', null);
const initialAdvanced = savedAdvanced ? { ...DEFAULT_ADVANCED, ...savedAdvanced } : { ...DEFAULT_ADVANCED };

const initialState = {
  // Document
  pdfLoaded: false,
  fileName: 'Demo_Warehouse_Summary.pdf',
  numPages: 1,
  currentPage: 1,
  scale: 1.15,
  fitMode: true,
  loadingText: null,

  // Extraction Modes & Settings
  mode: 'lattice', // 'lattice' | 'stream'
  scope: 'page', // 'page' | 'file'
  builtinParser: null, // null | 'sap' | 'tally'
  autoMode: true,
  pruneEmptyCols: initialAdvanced.pruneEmptyCols,
  detectRowBands: initialAdvanced.detectRowBands ?? true,
  mergeWrappedRows: initialAdvanced.mergeWrappedRows ?? true,
  showBounds: true,
  yTolerance: initialAdvanced.yTolerance,
  advanced: initialAdvanced,

  // Extraction Data
  tableData: [],
  colTypes: [],
  visibleRowsLimit: 50,
  isEditCutsMode: false,
  ocrActive: false,
  ocrProgress: null,
  ocrResultMeta: null,
  ocrWordBoxes: [],

  // Modals & UI
  modal: null, // null | 'info' | 'manualBounds' | 'advanced' | 'demos'
  theme: localStorage.getItem('theme') || 'dark',
  toast: null,
  isDraggingOver: false,

  // Multi-Document Batch Queue
  batchFiles: [],
  activeBatchId: null
};

function appReducer(state, action) {
  switch (action.type) {
    case 'SET_PDF_META':
      return {
        ...state,
        pdfLoaded: true,
        fileName: action.payload.name || state.fileName,
        numPages: action.payload.numPages || 1,
        currentPage: 1
      };

    case 'SET_PAGE':
      return { ...state, currentPage: action.payload, ocrActive: false, ocrResultMeta: null, ocrWordBoxes: [] };

    case 'SET_SCALE':
      return {
        ...state,
        scale: action.payload,
        fitMode: action.fitMode ?? false
      };

    case 'SET_MODE':
      return { ...state, mode: action.payload, autoMode: action.user ? false : state.autoMode };

    case 'SET_SCOPE':
      return { ...state, scope: action.payload };

    case 'SET_BUILTIN_PARSER':
      return { ...state, builtinParser: action.payload || null };

    case 'SET_AUTO_MODE':
      return { ...state, autoMode: action.payload };

    case 'SET_PRUNE_COLS':
      return {
        ...state,
        pruneEmptyCols: action.payload,
        advanced: { ...state.advanced, pruneEmptyCols: action.payload }
      };

    case 'SET_DETECT_ROW_BANDS':
      return {
        ...state,
        detectRowBands: action.payload,
        advanced: { ...state.advanced, detectRowBands: action.payload }
      };

    case 'SET_MERGE_WRAPPED_ROWS':
      return {
        ...state,
        mergeWrappedRows: action.payload,
        advanced: { ...state.advanced, mergeWrappedRows: action.payload }
      };

    case 'SET_SHOW_BOUNDS':
      return { ...state, showBounds: action.payload };

    case 'SET_Y_TOLERANCE':
      return {
        ...state,
        yTolerance: action.payload,
        advanced: { ...state.advanced, yTolerance: action.payload }
      };

    case 'SET_ADVANCED_SETTINGS': {
      const nextAdv = { ...state.advanced, ...action.payload };
      writeStorageJson('tabula_advanced_settings', nextAdv);
      return {
        ...state,
        advanced: nextAdv,
        yTolerance: nextAdv.yTolerance ?? state.yTolerance,
        pruneEmptyCols: nextAdv.pruneEmptyCols ?? state.pruneEmptyCols,
        detectRowBands: nextAdv.detectRowBands ?? state.detectRowBands,
        mergeWrappedRows: nextAdv.mergeWrappedRows ?? state.mergeWrappedRows
      };
    }

    case 'SET_TABLE_DATA':
      return { ...state, tableData: action.payload.matrix || action.payload, colTypes: action.payload.colTypes || [], visibleRowsLimit: 50 };

    case 'SET_VISIBLE_ROWS':
      return { ...state, visibleRowsLimit: action.payload };

    case 'SET_EDIT_CUTS':
      return { ...state, isEditCutsMode: action.payload };

    case 'SET_OCR_ACTIVE':
      return { ...state, ocrActive: action.payload };

    case 'SET_OCR_PROGRESS':
      return { ...state, ocrProgress: action.payload };

    case 'SET_OCR_RESULT':
      return {
        ...state,
        ocrActive: true,
        ocrResultMeta: action.payload.meta,
        ocrWordBoxes: action.payload.wordBoxes || []
      };

    case 'CLEAR_OCR':
      return {
        ...state,
        ocrActive: false,
        ocrResultMeta: null,
        ocrWordBoxes: []
      };

    case 'SET_LOADING':
      return { ...state, loadingText: action.payload };

    case 'OPEN_MODAL':
      return { ...state, modal: action.payload };

    case 'CLOSE_MODAL':
      return { ...state, modal: null };

    case 'SET_THEME':
      return { ...state, theme: action.payload };

    case 'SET_DRAG_OVER':
      return { ...state, isDraggingOver: action.payload };

    case 'SET_BATCH_FILES':
      return {
        ...state,
        batchFiles: action.payload.files || [],
        activeBatchId: action.payload.activeId ?? state.activeBatchId
      };

    case 'SET_ACTIVE_BATCH_ID':
      return { ...state, activeBatchId: action.payload };

    case 'UPDATE_BATCH_FILE':
      return {
        ...state,
        batchFiles: state.batchFiles.map(item =>
          item.id === action.payload.id ? { ...item, ...action.payload.patch } : item
        )
      };

    case 'CLEAR_BATCH_FILES':
      return { ...state, batchFiles: [], activeBatchId: null };

    default:
      return state;
  }
}

class Store {
  constructor(reducer, initState) {
    this.reducer = reducer;
    this.state = initState;
    this.listeners = new Set();
  }
  getState() { return this.state; }
  dispatch(action) {
    this.state = this.reducer(this.state, action);
    this.notify();
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  notify() {
    this.listeners.forEach(l => l(this.state));
  }
}

const store = new Store(appReducer, initialState);

// --- Tabula Core Engine Variables ---
let currentPdfDoc = null;
let currentRenderedViewport = null;
let rawPageTextItems = [];
let streamColumnDividers = [];
let streamRowBands = [];
let latticeResult = null;
let pageDataCache = new Map(); // { pageNum -> { textItems, opList, rowBands, rowBandsKey } }
let extractionSeq = 0;

function clearPageDataCache(pageNum = null) {
  if (pageNum === null) {
    pageDataCache.clear();
  } else {
    pageDataCache.delete(pageNum);
  }
}

async function getCachedPageOpList(page, pageNum = null) {
  if (pageNum !== null && pageDataCache.has(pageNum)) {
    const entry = pageDataCache.get(pageNum);
    if (entry.opList) return entry.opList;
  }
  const opList = await page.getOperatorList();
  if (pageNum !== null) {
    const entry = pageDataCache.get(pageNum) || {};
    entry.opList = opList;
    pageDataCache.set(pageNum, entry);
  }
  return opList;
}

async function detectPageRowBands(page, area = null, pageNum = null) {
  const s = store.getState();
  const adv = s.advanced || DEFAULT_ADVANCED;
  if (s.detectRowBands === false || adv.detectRowBands === false) return [];
  const minBandHeight = Math.max(4, adv.maxBorderThickness ?? 8);
  const minRowHeight = Math.max(2, adv.minRowHeight ?? 8);
  const areaKey = area ? `${Math.round(area.y1)}:${Math.round(area.y2)}` : 'full';
  const cacheKey = `${minBandHeight}:${minRowHeight}:${areaKey}`;

  if (pageNum !== null && pageDataCache.has(pageNum)) {
    const entry = pageDataCache.get(pageNum);
    if (entry.rowBandsKey === cacheKey && Array.isArray(entry.rowBands)) {
      return entry.rowBands;
    }
  }

  try {
    const opList = await getCachedPageOpList(page, pageNum);
    const filledRects = extractFilledRectsFromOpList(opList, pdfjsLib.OPS, {
      minBandHeight,
      minBandWidth: 40,
      pageObjs: page.objs,
    });
    const bands = detectRowBackgroundBands(filledRects, area, {
      minRowHeight,
      minBandWidth: 40,
    });
    if (pageNum !== null) {
      const entry = pageDataCache.get(pageNum) || {};
      entry.rowBands = bands;
      entry.rowBandsKey = cacheKey;
      pageDataCache.set(pageNum, entry);
    }
    return bands;
  } catch (err) {
    console.warn('Row background band detection skipped:', err);
    return [];
  }
}
let pageCropAreas = {};           // per-page overrides  { pageNum: {x1,x2,y1,y2} }
let customColumnDividers = {};    // per-page overrides  { pageNum: [x, ...] }
let globalCropArea = null;        // global default crop applied to all pages
let globalColumnDividers = null;  // global default cuts applied to all pages  [x, ...]
let pageOverrideFlags = {};       // { pageNum: true } – pages the user explicitly customized

// Helper: resolve effective crop for a page (page-override > global > null)
function getEffectiveCrop(pageNum) {
  if (pageOverrideFlags[pageNum] && pageCropAreas[pageNum]) return pageCropAreas[pageNum];
  if (pageCropAreas[pageNum]) return pageCropAreas[pageNum];
  return globalCropArea;
}

// Helper: resolve effective cuts for a page (page-override > global > null)
function getEffectiveCuts(pageNum) {
  if (pageOverrideFlags[pageNum] && customColumnDividers[pageNum]) return customColumnDividers[pageNum];
  if (customColumnDividers[pageNum]) return customColumnDividers[pageNum];
  return globalColumnDividers;
}

function getCurrentPageSize() {
  const vp = currentRenderedViewport;
  if (vp && Array.isArray(vp.viewBox) && vp.viewBox.length === 4) {
    return {
      width: Math.abs(vp.viewBox[2] - vp.viewBox[0]),
      height: Math.abs(vp.viewBox[3] - vp.viewBox[1]),
    };
  }
  return {};
}

function getParserLabel(parserId) {
  return parserId && TABULA_PARSERS[parserId] ? TABULA_PARSERS[parserId].label : "Generic";
}

function clearBuiltinParserForManualEdit() {
  if (store.getState().builtinParser) {
    store.dispatch({ type: 'SET_BUILTIN_PARSER', payload: null });
  }
}

/**
 * Apply a built-in parser preset: switch to Stream mode, apply parser-tuned
 * advanced settings, derive crop/column cuts for the current page, and extract.
 * @param {string|null} parserId
 */
function applyBuiltinParser(parserId) {
  const id = parserId || null;
  const s = store.getState();
  if (!id) {
    store.dispatch({ type: 'SET_BUILTIN_PARSER', payload: null });
    showToast('Built-in parser disabled — using generic extraction.');
    runExtraction();
    return;
  }

  const meta = TABULA_PARSERS[id];
  if (!meta) return;

  store.dispatch({ type: 'SET_BUILTIN_PARSER', payload: id });

  if (!currentPdfDoc || !rawPageTextItems || rawPageTextItems.length === 0) {
    showToast(`${meta.label} parser selected. Load a matching PDF to apply it.`);
    return;
  }

  const pageNum = s.currentPage;
  const layout = detectBuiltinParserLayout(id, rawPageTextItems, getCurrentPageSize());
  if (!layout) {
    showToast(`Could not detect ${meta.label} layout on Page ${pageNum}.`, 'error');
    runExtraction();
    return;
  }

  store.dispatch({ type: 'SET_MODE', payload: 'stream', user: true });
  const mergedAdvanced = { ...store.getState().advanced, ...layout.advanced };
  store.dispatch({ type: 'SET_ADVANCED_SETTINGS', payload: mergedAdvanced });

  pageCropAreas[pageNum] = { ...layout.cropArea };
  customColumnDividers[pageNum] = [...layout.columnDividers];
  if (globalCropArea || globalColumnDividers) markPageOverride(pageNum);

  updateCropBoxVisual();
  drawDebugOverlay();
  runExtraction();
  showToast(`${meta.label} parser applied: ${layout.columns.length} columns detected.`);
}

// Apply current page's crop+cuts as the global template for all pages
function applyCurrentAsGlobal() {
  clearBuiltinParserForManualEdit();
  const pageNum = store.getState().currentPage;
  const crop = getEffectiveCrop(pageNum);
  const cuts = getEffectiveCuts(pageNum) || (streamColumnDividers.length > 0 ? streamColumnDividers : null);
  globalCropArea = crop ? { ...crop } : null;
  globalColumnDividers = cuts ? [...cuts] : null;
  pageOverrideFlags = {};
  pageCropAreas = {};
  customColumnDividers = {};
  if (globalCropArea) pageCropAreas[pageNum] = { ...globalCropArea };
  if (globalColumnDividers) customColumnDividers[pageNum] = [...globalColumnDividers];
  updateCropBoxVisual();
  drawDebugOverlay();
  runExtraction();
  showToast(`Applied Page ${pageNum} cuts & crop to all ${store.getState().numPages} pages!`);
}

// Revert current page back to global template
function resetCurrentPageToGlobal() {
  clearBuiltinParserForManualEdit();
  const pageNum = store.getState().currentPage;
  delete pageOverrideFlags[pageNum];
  if (globalCropArea) pageCropAreas[pageNum] = { ...globalCropArea };
  else delete pageCropAreas[pageNum];
  if (globalColumnDividers) customColumnDividers[pageNum] = [...globalColumnDividers];
  else delete customColumnDividers[pageNum];
  updateCropBoxVisual();
  drawDebugOverlay();
  runExtraction();
  showToast(`Page ${pageNum} reset to all-pages template.`);
}

// Mark current page as having a per-page override (diverges from global)
function markPageOverride(pageNum) {
  pageOverrideFlags[pageNum] = true;
}

// --- Tabula Extraction Algorithms ---

function preprocessMultiSpaceTextNodes(items) {
  const result = [];
  for (const item of items) {
    const rawStr = item.str || '';
    if (!rawStr.trim()) continue;

    const baseStartX = item.transform[4];
    const baseStartY = item.transform[5];
    const fontWidth = item.width || 10;
    const fontHeight = item.height || 10;

    if (/\s{2,}|\t/.test(rawStr)) {
      const parts = rawStr.split(/(\s{2,}|\t)/);
      let currentOffsetChars = 0;
      const totalChars = Math.max(1, rawStr.length);

      for (const part of parts) {
        if (!part) continue;
        const partLen = part.length;
        if (/^\s+$/.test(part) || part === '\t') {
          currentOffsetChars += partLen;
          continue;
        }
        const charRatio = currentOffsetChars / totalChars;
        const nodeX = baseStartX + fontWidth * charRatio;
        const nodeWidth = Math.max(12, fontWidth * (partLen / totalChars));

        result.push({
          str: part.trim(),
          transform: [item.transform[0], item.transform[1], item.transform[2], item.transform[3], nodeX, baseStartY],
          width: nodeWidth,
          height: fontHeight
        });
        currentOffsetChars += partLen;
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

/**
 * Detect header row in a matrix and promote it to be the first row (header).
 * Also removes page heading rows (centered titles) if configured.
 * @param {string[][]} matrix
 * @param {Object} adv - Advanced settings
 * @returns {string[][]}
 */
function detectAndPromoteHeader(matrix, adv) {
  if (!matrix || matrix.length === 0) return matrix;

  const numCols = matrix[0] ? matrix[0].length : 0;
  if (numCols === 0) return matrix;

  // First, remove page heading rows if enabled
  let workingMatrix = matrix;
  if (adv.ignorePageHeading !== false) {
    workingMatrix = removePageHeadings(workingMatrix, adv);
  }

  // Then detect and promote header row
  const headerInfo = findHeaderRow(workingMatrix, adv);
  if (headerInfo && headerInfo.index > 0) {
    // Move header row to top
    const headerRow = workingMatrix[headerInfo.index];
    const newMatrix = [headerRow];
    for (let i = 0; i < workingMatrix.length; i++) {
      if (i !== headerInfo.index) newMatrix.push(workingMatrix[i]);
    }
    return newMatrix;
  }

  return workingMatrix;
}

/**
 * Remove page heading rows (centered titles, single/dual column rows that span the width).
 * @param {string[][]} matrix
 * @param {Object} adv
 * @returns {string[][]}
 */
function removePageHeadings(matrix, adv) {
  if (!matrix || matrix.length <= 1) return matrix;

  const numCols = matrix[0] ? matrix[0].length : 0;
  const minCols = Math.max(1, adv.headingMinCols ?? 1);
  const maxCols = Math.max(minCols, adv.headingMaxCols ?? 2);

  // Check first few rows for page heading characteristics
  const checkRows = Math.min(5, matrix.length);
  const filtered = [];

  for (let i = 0; i < matrix.length; i++) {
    const row = matrix[i];
    const nonEmptyCells = row.filter(cell => (cell || '').trim().length > 0);
    const nonEmptyCount = nonEmptyCells.length;

    // If this is one of the first rows and has very few non-empty cells,
    // it might be a page heading
    if (i < checkRows && nonEmptyCount >= minCols && nonEmptyCount <= maxCols) {
      // Check if text looks like a title (longer text, mixed case, no numbers-dominated)
      const fullText = nonEmptyCells.join(' ').trim();
      if (fullText.length > 10 && fullText.length < 200) {
        const hasNumbers = /\d/.test(fullText);
        const hasLower = /[a-z]/.test(fullText);
        const hasUpper = /[A-Z]/.test(fullText);
        const wordCount = fullText.split(/\s+/).length;
        
        // Likely a heading: multiple words, mixed case, not mostly numbers
        if (wordCount >= 2 && wordCount <= 15 && hasLower && hasUpper && !hasNumbers) {
          console.log('[Tabula] Removed page heading row:', fullText.slice(0, 80));
          continue; // Skip this row
        }
      }
    }
    filtered.push(row);
  }

  return filtered;
}

/**
 * Find the header row index in the matrix.
 * @param {string[][]} matrix
 * @param {Object} adv
 * @returns {{index: number, confidence: number} | null}
 */
function findHeaderRow(matrix, adv) {
  if (!matrix || matrix.length === 0) return null;

  const numCols = matrix[0] ? matrix[0].length : 0;
  if (numCols === 0) return null;

  // If user specified explicit header row index
  if (typeof adv.headerRowIndex === 'number' && Number.isInteger(adv.headerRowIndex)) {
    if (adv.headerRowIndex >= 0 && adv.headerRowIndex < matrix.length) {
      return { index: adv.headerRowIndex, confidence: 100 };
    }
  }

  // If user provided a regex pattern to match header
  let customHeaderRx = null;
  if (adv.headerMatchPattern && typeof adv.headerMatchPattern === 'string' && adv.headerMatchPattern.trim().length > 0) {
    try {
      customHeaderRx = new RegExp(adv.headerMatchPattern.trim(), 'i');
    } catch (e) {
      console.warn('[Tabula] Invalid headerMatchPattern regex:', adv.headerMatchPattern);
    }
  }

  // Score each row for header-likeness
  let bestIndex = 0;
  let bestScore = -1;

  for (let i = 0; i < Math.min(matrix.length, 10); i++) { // Check first 10 rows
    const row = matrix[i];
    if (!row) continue;
    
    const cells = row.map(cell => (cell || '').trim());
    const nonEmptyCells = cells.filter(c => c.length > 0);
    const nonEmptyCount = nonEmptyCells.length;
    
    // Skip rows with too few non-empty cells (likely not headers)
    if (nonEmptyCount < Math.max(2, Math.floor(numCols * 0.3))) continue;
    
    let score = 0;
    
    // 1. Custom regex match (highest priority)
    if (customHeaderRx) {
      const matches = nonEmptyCells.filter(c => customHeaderRx.test(c)).length;
      if (matches > 0) {
        score += matches * 50;
      }
    }
    
    // 2. Header-like keywords (common column header words)
    const headerKeywords = [
      'id', 'name', 'date', 'amount', 'total', 'qty', 'quantity', 'rate', 'price',
      'description', 'particulars', 'account', 'debit', 'credit', 'balance',
      'invoice', 'bill', 'receipt', 'transaction', 'reference', 'ref', 'no',
      'code', 'item', 'product', 'service', 'unit', 'tax', 'gst', 'tds',
      'challan', 'cin', 'pan', 'tan', 'gstin', 'hsn', 'sac'
    ];
    const keywordMatches = nonEmptyCells.filter(c => 
      headerKeywords.some(kw => c.toLowerCase().includes(kw))
    ).length;
    score += keywordMatches * 15;
    
    // 3. Row has good column coverage (most columns filled)
    const coverage = nonEmptyCount / numCols;
    score += coverage * 20;
    
    // 4. Cells are relatively short (typical for headers)
    const avgCellLen = nonEmptyCells.reduce((sum, c) => sum + c.length, 0) / nonEmptyCount;
    if (avgCellLen > 0 && avgCellLen < 25) score += 10;
    
    // 5. Prefer earlier rows
    score += (10 - i) * 2;
    
    // 6. Penalize rows that look like data (numbers, dates, monetary values)
    const monetaryRx = /^\s*[-+₹$€£]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2,4})?\s*(?:Dr\.?|Cr\.?)?\s*$/;
    const dateRx = /^\s*\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\s*$/;
    const dataLikeCells = nonEmptyCells.filter(c => 
      monetaryRx.test(c) || dateRx.test(c)
    ).length;
    score -= dataLikeCells * 25;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  // Only return if we have reasonable confidence
  if (bestScore > 10) {
    return { index: bestIndex, confidence: Math.min(100, bestScore) };
  }

  return null;
}

function parseTabulaStream(items, yTolerance = 6, area = null, userDividers = null, rowBands = null) {
  if (!items || items.length === 0) return { matrix: [], dividers: [], rowBands: [] };

  const processedItems = preprocessMultiSpaceTextNodes(items);
  let textNodes = processedItems.map(item => ({
    text: (item.str || '').trim(),
    x: item.transform[4],
    y: item.transform[5],
    width: item.width,
    height: item.height || 10
  })).filter(n => n.text.length > 0);

  if (area) {
    textNodes = textNodes.filter(n => {
      const midX = n.x + n.width / 2;
      const midY = n.y + n.height / 2;
      return midX >= area.x1 && midX <= area.x2 && midY >= area.y1 && midY <= area.y2;
    });
  }

  if (textNodes.length === 0) return { matrix: [], dividers: [], rowBands: rowBands || [] };

  textNodes.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows = groupTextNodesWithRowBands(textNodes, rowBands, yTolerance);

  let minX = Infinity;
  let maxX = -Infinity;
  textNodes.forEach(n => {
    if (n.x < minX) minX = n.x;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
  });

  const spanWidth = Math.ceil(maxX - minX);
  if (spanWidth <= 0) return { matrix: [], dividers: [] };

  const multiItemRows = rows.filter(r => (r.length >= 2 || (r.length === 1 && r[0].width <= spanWidth * 0.35)));
  const rowsForDetection = multiItemRows.length >= 2 ? multiItemRows : rows;

  const occupancy = new Float32Array(spanWidth + 1);
  rowsForDetection.forEach(r => {
    r.forEach(n => {
      const start = Math.max(0, Math.floor(n.x - minX));
      const end = Math.min(spanWidth, Math.ceil((n.x + n.width) - minX));
      for (let i = start; i <= end; i++) {
        occupancy[i] += 1;
      }
    });
  });

  const adv = store.getState().advanced || DEFAULT_ADVANCED;
  const minGutterWidth = adv.minGutterWidth || 4;
  const gutters = [];
  let inGutter = false;
  let gutterStart = 0;

  for (let i = 0; i <= spanWidth; i++) {
    if (occupancy[i] <= 0) {
      if (!inGutter) { inGutter = true; gutterStart = i; }
    } else {
      if (inGutter) {
        inGutter = false;
        const gutterWidth = i - gutterStart;
        if (gutterWidth >= minGutterWidth && gutterStart > 3 && i < spanWidth - 3) {
          gutters.push({ xCut: minX + (gutterStart + i) / 2, width: gutterWidth });
        }
      }
    }
  }

  let dividers = [];
  if (userDividers && Array.isArray(userDividers) && userDividers.length > 0) {
    dividers = [...userDividers].sort((a, b) => a - b);
  } else {
    dividers = gutters.map(g => g.xCut);
    if (dividers.length < 2) {
      const xStarts = [];
      textNodes.forEach(n => {
        const matched = xStarts.find(x => Math.abs(x - n.x) < 12);
        if (!matched) xStarts.push(n.x);
      });
      xStarts.sort((a, b) => a - b);
      if (xStarts.length > 1) {
        const fallbackDividers = [];
        for (let i = 0; i < xStarts.length - 1; i++) {
          fallbackDividers.push((xStarts[i] + xStarts[i + 1]) / 2);
        }
        dividers = fallbackDividers;
      }
    }
  }

  const colBounds = [minX - 10, ...dividers, maxX + 10];
  const numCols = colBounds.length - 1;

  const matrix = rows.map(row => {
    const tableRow = new Array(numCols).fill('');
    for (const node of row) {
      const midX = node.x + node.width / 2;
      let assignedCol = -1;
      for (let c = 0; c < numCols; c++) {
        if (midX >= colBounds[c] && midX < colBounds[c + 1]) {
          assignedCol = c;
          break;
        }
      }
      if (assignedCol === -1) {
        assignedCol = midX < colBounds[0] ? 0 : numCols - 1;
      }
      tableRow[assignedCol] = tableRow[assignedCol] ? `${tableRow[assignedCol]} ${node.text}` : node.text;
    }
    return tableRow;
  });

  let finalMatrix = matrix;
  if (adv.pruneEmptyRows) {
    finalMatrix = finalMatrix.filter(row => row.some(cell => (cell || '').trim().length > 0));
  }
  if (adv.mergeWrappedRows !== false) {
    finalMatrix = mergeContinuationRows(finalMatrix, {
      anchorPattern: adv.rowAnchorPattern,
      anchorCol: adv.rowAnchorCol,
      narrationCol: adv.narrationCol,
    });
  }

  // Header recognition: detect and promote header row
  if (adv.detectHeader !== false && finalMatrix.length > 0) {
    finalMatrix = detectAndPromoteHeader(finalMatrix, adv);
  }

  return { matrix: finalMatrix, dividers, colBounds, rowBands: rowBands || [] };
}

async function parseTabulaLattice(page, textItems, area = null, pageNum = null) {
  const adv = store.getState().advanced || DEFAULT_ADVANCED;
  const minLineLen = Math.max(2, adv.minLineLength ?? 14);
  const maxThickness = Math.max(1, adv.maxBorderThickness ?? 8);
  const minColW = Math.max(2, adv.minColWidth ?? 14);
  const minRowH = Math.max(2, adv.minRowHeight ?? 8);

  const opList = await getCachedPageOpList(page, pageNum);
  const OPS = pdfjsLib.OPS;
  const lines = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const ctmStack = [];
  let currentPt = [0, 0];

  function multiplyMatrix(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }

  function transformPoint(p, m) {
    return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  }

  function addSegment(p1, p2) {
    const dx = Math.abs(p1[0] - p2[0]);
    const dy = Math.abs(p1[1] - p2[1]);
    if (dy <= 3.0 && dx >= minLineLen) {
      lines.push({ x1: Math.min(p1[0], p2[0]), x2: Math.max(p1[0], p2[0]), y1: (p1[1] + p2[1]) / 2, y2: (p1[1] + p2[1]) / 2, dir: 'h' });
    } else if (dx <= 3.0 && dy >= minLineLen) {
      lines.push({ x1: (p1[0] + p2[0]) / 2, x2: (p1[0] + p2[0]) / 2, y1: Math.min(p1[1], p2[1]), y2: Math.max(p1[1], p2[1]), dir: 'v' });
    }
  }

  function addRect(x, y, w, h) {
    const p1 = transformPoint([x, y], ctm);
    const p2 = transformPoint([x + w, y], ctm);
    const p3 = transformPoint([x + w, y + h], ctm);
    const p4 = transformPoint([x, y + h], ctm);
    const realW = Math.abs(w * ctm[0]);
    const realH = Math.abs(h * ctm[3]);

    // Thin vertical bar / filled ruling line
    if (realW <= maxThickness && realH >= minLineLen) {
      lines.push({ x1: (p1[0] + p2[0]) / 2, x2: (p1[0] + p2[0]) / 2, y1: Math.min(p1[1], p4[1]), y2: Math.max(p1[1], p4[1]), dir: 'v' });
      return;
    }
    // Thin horizontal bar / filled ruling line
    if (realH <= maxThickness && realW >= minLineLen) {
      lines.push({ x1: Math.min(p1[0], p2[0]), x2: Math.max(p1[0], p2[0]), y1: (p1[1] + p4[1]) / 2, y2: (p1[1] + p4[1]) / 2, dir: 'h' });
      return;
    }
    addSegment(p1, p2); addSegment(p2, p3); addSegment(p3, p4); addSegment(p4, p1);
  }

  function parseOps(fnArray, argsArray) {
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) ctmStack.push([...ctm]);
      else if (fn === OPS.restore && ctmStack.length) ctm = ctmStack.pop();
      else if (fn === OPS.transform) ctm = multiplyMatrix(ctm, args);
      else if (fn === OPS.rectangle) addRect(args[0], args[1], args[2], args[3]);
      else if (fn === OPS.moveTo) currentPt = transformPoint([args[0], args[1]], ctm);
      else if (fn === OPS.lineTo) {
        const nextPt = transformPoint([args[0], args[1]], ctm);
        addSegment(currentPt, nextPt);
        currentPt = nextPt;
      } else if (fn === OPS.constructPath) {
        const subOps = args[0];
        const coords = args[1];
        let cIdx = 0;
        for (const subOp of subOps) {
          if (subOp === OPS.moveTo) {
            currentPt = transformPoint([coords[cIdx], coords[cIdx + 1]], ctm);
            cIdx += 2;
          } else if (subOp === OPS.lineTo) {
            const nextPt = transformPoint([coords[cIdx], coords[cIdx + 1]], ctm);
            addSegment(currentPt, nextPt);
            currentPt = nextPt;
            cIdx += 2;
          } else if (subOp === OPS.rectangle) {
            addRect(coords[cIdx], coords[cIdx + 1], coords[cIdx + 2], coords[cIdx + 3]);
            cIdx += 4;
          }
        }
      } else if (fn === OPS.paintFormXObject && page.objs) {
        try {
          const xobj = page.objs.get(args[0]);
          if (xobj && xobj.opList) parseOps(xobj.opList.fnArray, xobj.opList.argsArray);
        } catch (e) {}
      }
    }
  }

  parseOps(opList.fnArray, opList.argsArray);

  let filteredLines = lines;
  if (area) {
    filteredLines = lines.filter(l => (
      Math.max(l.x1, l.x2) >= area.x1 && Math.min(l.x1, l.x2) <= area.x2 &&
      Math.max(l.y1, l.y2) >= area.y1 && Math.min(l.y1, l.y2) <= area.y2
    ));
  }

  const hLines = filteredLines.filter(l => l.dir === 'h');
  const vLines = filteredLines.filter(l => l.dir === 'v');

  if (hLines.length < 2 || vLines.length < 2) {
    return { matrix: [], lines: filteredLines, error: 'Insufficient ruling lines detected for Lattice mode.' };
  }

  hLines.sort((a, b) => b.y1 - a.y1);
  const yClusters = [];
  for (const line of hLines) {
    let matched = false;
    for (const cluster of yClusters) {
      if (Math.abs(cluster.baseY - line.y1) <= minRowH) {
        cluster.lines.push(line);
        matched = true;
        break;
      }
    }
    if (!matched) yClusters.push({ baseY: line.y1, lines: [line] });
  }
  const finalY = yClusters.map(c => c.lines.reduce((acc, l) => acc + l.y1, 0) / c.lines.length);

  vLines.sort((a, b) => a.x1 - b.x1);
  const xClusters = [];
  for (const line of vLines) {
    let matched = false;
    for (const cluster of xClusters) {
      if (Math.abs(cluster.baseX - line.x1) <= minColW) {
        cluster.lines.push(line);
        matched = true;
        break;
      }
    }
    if (!matched) xClusters.push({ baseX: line.x1, lines: [line] });
  }
  const finalX = xClusters.map(c => c.lines.reduce((acc, l) => acc + l.x1, 0) / c.lines.length);

  finalY.sort((a, b) => b - a);
  finalX.sort((a, b) => a - b);

  // Merge close X clusters (< minColW apart) to prevent splitting columns and empty phantom cells
  const mergedX = [];
  for (const x of finalX) {
    if (mergedX.length === 0) {
      mergedX.push(x);
    } else {
      const lastIdx = mergedX.length - 1;
      if (x - mergedX[lastIdx] < minColW) {
        mergedX[lastIdx] = (mergedX[lastIdx] + x) / 2;
      } else {
        mergedX.push(x);
      }
    }
  }

  // Merge close Y clusters (< minRowH apart) to prevent splitting rows
  const mergedY = [];
  for (const y of finalY) {
    if (mergedY.length === 0) {
      mergedY.push(y);
    } else {
      const lastIdx = mergedY.length - 1;
      if (Math.abs(mergedY[lastIdx] - y) < minRowH) {
        mergedY[lastIdx] = (mergedY[lastIdx] + y) / 2;
      } else {
        mergedY.push(y);
      }
    }
  }

  if (mergedY.length < 2 || mergedX.length < 2) {
    return { matrix: [], lines: filteredLines, error: 'Insufficient distinct ruling lines for Lattice mode.' };
  }

  const numRows = mergedY.length - 1;
  const numCols = mergedX.length - 1;
  let matrix = Array.from({ length: numRows }, () => new Array(numCols).fill(''));

  const nodes = textItems.map(item => ({
    text: (item.str || '').trim(),
    x: item.transform[4],
    y: item.transform[5],
    width: item.width,
    height: item.height || 10
  })).filter(n => n.text.length > 0);

  for (const node of nodes) {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    let rIdx = -1;
    for (let r = 0; r < numRows; r++) {
      if (cy <= mergedY[r] + 3 && cy >= mergedY[r + 1] - 3) { rIdx = r; break; }
    }
    let cIdx = -1;
    for (let c = 0; c < numCols; c++) {
      if (cx >= mergedX[c] - 3 && cx <= mergedX[c + 1] + 3) { cIdx = c; break; }
    }
    if (rIdx !== -1 && cIdx !== -1) {
      matrix[rIdx][cIdx] = matrix[rIdx][cIdx] ? `${matrix[rIdx][cIdx]} ${node.text}` : node.text;
    }
  }

  // Automatically prune completely empty rows and completely empty columns if enabled
  if (adv.pruneEmptyRows) {
    matrix = matrix.filter(row => row.some(cell => (cell || '').trim().length > 0));
  }

  if (adv.pruneEmptyCols && matrix.length > 0) {
    const activeCols = [];
    const nCols = matrix[0].length;
    for (let c = 0; c < nCols; c++) {
      let hasVal = false;
      for (let r = 0; r < matrix.length; r++) {
        if ((matrix[r][c] || '').trim().length > 0) { hasVal = true; break; }
      }
      if (hasVal) activeCols.push(c);
    }
    if (activeCols.length > 0 && activeCols.length < nCols) {
      matrix = matrix.map(row => activeCols.map(cIdx => row[cIdx]));
    }
  }

  return { matrix, lines: filteredLines, yClusters: mergedY, xClusters: mergedX, error: null };
}

function pruneEmptyColumns(matrix) {
  if (!store.getState().pruneEmptyCols || !matrix || matrix.length === 0) return matrix;
  const numCols = matrix[0] ? matrix[0].length : 0;
  if (numCols <= 1) return matrix;

  const activeCols = [];
  for (let c = 0; c < numCols; c++) {
    let hasVal = false;
    for (let r = 0; r < matrix.length; r++) {
      if ((matrix[r][c] || '').trim().length > 0) { hasVal = true; break; }
    }
    if (hasVal) activeCols.push(c);
  }
  if (activeCols.length > 0 && activeCols.length < numCols) {
    return matrix.map(row => activeCols.map(cIdx => row[cIdx]));
  }
  return matrix;
}

function autoDetectTableArea(items) {
  if (!items || items.length === 0) return null;
  const nodes = items.map(item => ({
    x: item.transform[4],
    y: item.transform[5],
    width: item.width,
    height: item.height || 10,
    text: (item.str || '').trim()
  })).filter(n => n.text.length > 0);

  nodes.sort((a, b) => b.y - a.y);
  const rows = [];
  let cur = [];
  let curY = null;
  for (const n of nodes) {
    if (curY === null || Math.abs(curY - n.y) <= 6) {
      cur.push(n);
      curY = n.y;
    } else {
      rows.push(cur);
      cur = [n];
      curY = n.y;
    }
  }
  if (cur.length) rows.push(cur);

  const tableRows = rows.filter(r => r.length >= 2);
  if (tableRows.length < 2) return null;

  let minY = Infinity, maxY = -Infinity;
  let minX = Infinity, maxX = -Infinity;
  tableRows.forEach(row => {
    row.forEach(n => {
      if (n.y < minY) minY = n.y;
      if (n.y + n.height > maxY) maxY = n.y + n.height;
      if (n.x < minX) minX = n.x;
      if (n.x + n.width > maxX) maxX = n.x + n.width;
    });
  });

  return {
    x1: Math.max(0, minX - 10),
    x2: maxX + 10,
    y1: Math.max(0, minY - 10),
    y2: maxY + 10
  };
}

async function autoSelectMode() {
  if (!currentPdfDoc || !store.getState().autoMode) return;
  try {
    const pageNum = store.getState().currentPage;
    const page = await currentPdfDoc.getPage(pageNum);
    const opList = await getCachedPageOpList(page, pageNum);
    const OPS = pdfjsLib.OPS;

    let lineOpCount = 0;
    let strokeLineCount = 0;
    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      if (fn === OPS.rectangle || fn === OPS.lineTo || fn === OPS.constructPath) {
        lineOpCount++;
      }
      if (fn === OPS.lineTo) {
        strokeLineCount++;
      }
    }

    let detectedMode = lineOpCount > 15 ? 'lattice' : 'stream';
    if (detectedMode === 'lattice' && strokeLineCount < 4) {
      const filledRects = extractFilledRectsFromOpList(opList, OPS, {
        minBandHeight: 8,
        minBandWidth: 40,
        pageObjs: page.objs,
      });
      const bands = detectRowBackgroundBands(filledRects);
      if (bands.length >= 2) {
        detectedMode = 'stream';
      }
    }
    store.dispatch({ type: 'SET_MODE', payload: detectedMode });
  } catch (err) {
    console.error('Auto mode detection error:', err);
  }
}

// --- PDF Rendering & Workflow ---

async function loadPDF(source, name = 'document.pdf', options = {}) {
  const { preserveTemplates = false } = options;
  store.dispatch({ type: 'SET_LOADING', payload: 'Loading PDF document...' });
  pageCropAreas = {};
  customColumnDividers = {};
  pageOverrideFlags = {};
  clearPageDataCache();
  if (!preserveTemplates) {
    globalCropArea = null;
    globalColumnDividers = null;
  }

  try {
    if (!window.pdfjsLib) throw new Error('PDF.js library not loaded.');
    const loadingTask = pdfjsLib.getDocument(source);
    currentPdfDoc = await loadingTask.promise;

    store.dispatch({
      type: 'SET_PDF_META',
      payload: { name, numPages: currentPdfDoc.numPages }
    });

    await renderPage(1, { applyParserDefaults: true });
  } catch (err) {
    console.error('PDF Load Error:', err);
    showToast('Error loading PDF: ' + err.message, 'error');
  } finally {
    store.dispatch({ type: 'SET_LOADING', payload: null });
  }
}

function computePageFitScale(page) {
  const viewportWrap = document.getElementById('viewportWrap');
  if (!viewportWrap) return null;
  const unscaled = page.getViewport({ scale: 1.0 });
  const wrapWidth = viewportWrap.clientWidth > 0 ? viewportWrap.clientWidth : 800;
  const wrapHeight = viewportWrap.clientHeight > 0 ? viewportWrap.clientHeight : 480;
  const availWidth = Math.max(100, wrapWidth - 32);
  const availHeight = Math.max(100, wrapHeight - 32);
  const fit = Math.min(availWidth / unscaled.width, availHeight / unscaled.height);
  return Math.min(Math.max(fit, 0.25), 3);
}

async function renderPage(pageNum, options = {}) {
  if (!currentPdfDoc) return;
  store.dispatch({ type: 'SET_LOADING', payload: `Rendering Page ${pageNum}...` });

  try {
    const page = await currentPdfDoc.getPage(pageNum);
    let scale = store.getState().scale;
    if (store.getState().fitMode) {
      const fitScale = computePageFitScale(page);
      if (fitScale !== null) {
        scale = fitScale;
        if (Math.abs(fitScale - store.getState().scale) > 0.001) {
          store.dispatch({ type: 'SET_SCALE', payload: fitScale, fitMode: true });
        }
      }
    }
    const viewport = page.getViewport({ scale });
    currentRenderedViewport = viewport;

    const pdfCanvas = document.getElementById('pdfCanvas');
    const overlayCanvas = document.getElementById('overlayCanvas');
    const canvasWrapper = document.getElementById('canvasWrapper');

    if (pdfCanvas && overlayCanvas && canvasWrapper) {
      pdfCanvas.height = viewport.height;
      pdfCanvas.width = viewport.width;
      overlayCanvas.height = viewport.height;
      overlayCanvas.width = viewport.width;

      canvasWrapper.style.width = `${viewport.width}px`;
      canvasWrapper.style.height = `${viewport.height}px`;

      const ctx = pdfCanvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
    }

    if (!store.getState().ocrActive) {
      const cached = pageDataCache.get(pageNum);
      if (cached && cached.textItems) {
        rawPageTextItems = cached.textItems;
      } else {
        const tc = await page.getTextContent();
        rawPageTextItems = tc.items;
        const entry = cached || {};
        entry.textItems = tc.items;
        pageDataCache.set(pageNum, entry);
      }
    }

    const activeParser = store.getState().builtinParser;

    let parserLayoutApplied = false;
    if (activeParser && rawPageTextItems && rawPageTextItems.length > 0) {
      const layout = detectBuiltinParserLayout(activeParser, rawPageTextItems, getCurrentPageSize());
      if (layout) {
        pageCropAreas[pageNum] = { ...layout.cropArea };
        customColumnDividers[pageNum] = [...layout.columnDividers];
        parserLayoutApplied = true;

        if (options.applyParserDefaults) {
          if (store.getState().mode !== 'stream') {
            store.dispatch({ type: 'SET_MODE', payload: 'stream', user: true });
          }
          const mergedAdvanced = { ...store.getState().advanced, ...layout.advanced };
          store.dispatch({ type: 'SET_ADVANCED_SETTINGS', payload: mergedAdvanced });
        }
      }
    }

    if (store.getState().autoMode && !parserLayoutApplied) {
      await autoSelectMode();
    }

    if (!parserLayoutApplied && !pageCropAreas[pageNum]) {
      if (globalCropArea) {
        // Inherit global crop template
        pageCropAreas[pageNum] = { ...globalCropArea };
      } else {
        pageCropAreas[pageNum] = autoDetectTableArea(rawPageTextItems);
      }
    }
    // Inherit global cuts if none set for this page
    if (!parserLayoutApplied && !customColumnDividers[pageNum] && globalColumnDividers) {
      customColumnDividers[pageNum] = [...globalColumnDividers];
    }

    updateCropBoxVisual();
    await runExtraction();
  } catch (err) {
    console.error('Render error:', err);
    showToast('Error rendering page: ' + err.message, 'error');
  } finally {
    store.dispatch({ type: 'SET_LOADING', payload: null });
  }
}

/**
 * Infer column types from a matrix for better Excel formatting.
 * @param {string[][]} matrix
 * @returns {string[]} Array of type strings: 'date', 'currency', 'number', 'integer', 'text'
 */
function inferColumnTypes(matrix) {
  if (!matrix || matrix.length === 0) return [];
  const numCols = matrix[0] ? matrix[0].length : 0;
  if (numCols === 0) return [];

  const types = [];
  const sampleRows = matrix.slice(1, Math.min(20, matrix.length)); // Skip header, sample up to 20 rows
  
  for (let c = 0; c < numCols; c++) {
    const values = sampleRows.map(r => (r[c] || '').trim()).filter(v => v.length > 0);
    if (values.length === 0) { types.push('text'); continue; }

    let dateCount = 0, currencyCount = 0, intCount = 0, floatCount = 0;
    
    for (const v of values) {
      // Date patterns
      if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(v) ||
          /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(v) ||
          /^\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4}$/.test(v)) {
        dateCount++;
      }
      // Currency patterns
      else if (/^[-+₹$€£]?\s*\d{1,3}(?:,\d{3})*(?:\.\d{2,4})?\s*(?:Dr\.?|Cr\.?)?$/.test(v) ||
               /^[₹$€£]\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,4})?$/.test(v)) {
        currencyCount++;
      }
      // Integer
      else if (/^[-+]?\d+$/.test(v.replace(/,/g, ''))) {
        intCount++;
      }
      // Float
      else if (/^[-+]?\d*\.\d+$/.test(v.replace(/,/g, ''))) {
        floatCount++;
      }
    }
    
    const total = values.length;
    if (dateCount / total > 0.6) types.push('date');
    else if (currencyCount / total > 0.6) types.push('currency');
    else if ((intCount + floatCount) / total > 0.6) {
      types.push(floatCount > intCount ? 'number' : 'integer');
    }
    else types.push('text');
  }
  return types;
}

/**
 * Fuzzy match two header rows for cross-page consistency.
 * @param {string[]} header1
 * @param {string[]} header2
 * @returns {boolean}
 */
function headersMatch(header1, header2) {
  if (!header1 || !header2) return false;
  if (header1.length !== header2.length) return false;

  let matches = 0;
  for (let i = 0; i < header1.length; i++) {
    const h1 = (header1[i] || '').trim().toLowerCase();
    const h2 = (header2[i] || '').trim().toLowerCase();
    if (h1 === h2 && h1.length > 0) matches++;
    // Allow minor variations (extra spaces, punctuation)
    else if (h1.replace(/[^a-z0-9]/g, '') === h2.replace(/[^a-z0-9]/g, '') && h1.length > 0) matches++;
  }
  return matches >= Math.max(2, Math.floor(header1.length * 0.6));
}

/**
 * Detect merged cells in Lattice mode by analyzing ruling line gaps.
 * @param {Object} latticeResult - Result from parseTabulaLattice
 * @param {number[][]} matrix - The extracted matrix
 * @returns {Object} { colSpans: Map<row,col->span>, rowSpans: Map<row,col->span> }
 */
function detectMergedCells(latticeResult, matrix) {
  if (!latticeResult || !latticeResult.xClusters || !latticeResult.yClusters) {
    return { colSpans: new Map(), rowSpans: new Map() };
  }

  const colSpans = new Map(); // key: "r,c" -> span count
  const rowSpans = new Map();
  const xClusters = latticeResult.xClusters;
  const yClusters = latticeResult.yClusters;
  const numRows = matrix.length;
  const numCols = matrix[0] ? matrix[0].length : 0;

  // Check for horizontal merges (colspan) - empty cells between vertical lines
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols - 1; c++) {
      const cell = (matrix[r][c] || '').trim();
      const nextCell = (matrix[r][c + 1] || '').trim();
      
      // If current cell has content and next is empty, might be merged
      if (cell.length > 0 && nextCell.length === 0) {
        // Check if there's actually a vertical line between them
        const xMid = (xClusters[c] + xClusters[c + 1]) / 2;
        const hasVLine = latticeResult.lines?.some(l =>
          l.dir === 'v' && Math.abs(l.x1 - xMid) < 5
        );
        if (!hasVLine) {
          // Look ahead to find span
          let span = 1;
          for (let cc = c + 1; cc < numCols; cc++) {
            if ((matrix[r][cc] || '').trim().length === 0) span++;
            else break;
          }
          if (span > 1) colSpans.set(`${r},${c}`, span);
        }
      }
    }
  }

  // Check for vertical merges (rowspan) - empty cells between horizontal lines
  for (let c = 0; c < numCols; c++) {
    for (let r = 0; r < numRows - 1; r++) {
      const cell = (matrix[r][c] || '').trim();
      const nextCell = (matrix[r + 1][c] || '').trim();
      if (cell.length > 0 && nextCell.length === 0) {
        const yMid = (yClusters[r] + yClusters[r + 1]) / 2;
        const hasHLine = latticeResult.lines?.some(l =>
          l.dir === 'h' && Math.abs(l.y1 - yMid) < 5
        );
        if (!hasHLine) {
          let span = 1;
          for (let rr = r + 1; rr < numRows; rr++) {
            if ((matrix[rr][c] || '').trim().length === 0) span++;
            else break;
          }
          if (span > 1) rowSpans.set(`${r},${c}`, span);
        }
      }
    }
  }

  return { colSpans, rowSpans };
}

/**
 * Shared extraction engine for both interactive single-doc viewport and sequential batch runs.
 */
async function extractTableFromPdfDoc(pdfDoc, opts) {
  const {
    mode,
    scope,
    currentPage = 1,
    yTolerance = 6,
    pruneEmptyCols = true,
    detectRowBands = true,
    getCropForPage,
    getCutsForPage,
    cachedPageItems = null,
    ocrActive = false,
    builtinParser = null,
    onProgress = null,
  } = opts;

  let combinedMatrix = [];
  let streamFallbackCount = 0;
  let lastStreamDividers = [];
  let lastStreamRowBands = [];
  let lastLatticeResult = null;
  let combinedColTypes = [];
  let colTypesInferred = false;
  let parserAppliedCount = 0;

  const pageIndices = scope === 'file'
    ? Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1)
    : [Math.min(Math.max(1, currentPage), pdfDoc.numPages)];

  for (const p of pageIndices) {
    if (onProgress) onProgress(p, pdfDoc.numPages);
    if (scope === 'file') {
      await new Promise(r => setTimeout(r, 0));
    }

    const page = await pdfDoc.getPage(p);
    let items;
    if (p === currentPage && cachedPageItems && cachedPageItems.length > 0) {
      items = cachedPageItems;
    } else if (pdfDoc === currentPdfDoc && pageDataCache.get(p)?.textItems) {
      items = pageDataCache.get(p).textItems;
    } else {
      const tc = await page.getTextContent();
      items = tc.items;
      if (pdfDoc === currentPdfDoc) {
        const entry = pageDataCache.get(p) || {};
        entry.textItems = items;
        pageDataCache.set(p, entry);
      }
    }

    const cachePageNum = pdfDoc === currentPdfDoc ? p : null;

    let parserLayout = null;
    if (builtinParser) {
      const pageView = page.view || [0, 0, 612, 792];
      const parserLayoutPageSize = {
        width: Math.abs(pageView[2] - pageView[0]),
        height: Math.abs(pageView[3] - pageView[1]),
      };
      parserLayout = detectBuiltinParserLayout(builtinParser, items, parserLayoutPageSize);
      if (parserLayout) parserAppliedCount += 1;
    }

    const pageCrop = parserLayout
      ? parserLayout.cropArea
      : (getCropForPage ? getCropForPage(p, items) : autoDetectTableArea(items));
    const userCuts = parserLayout
      ? parserLayout.columnDividers
      : (getCutsForPage ? getCutsForPage(p) : null);
    const effectiveMode = parserLayout ? 'stream' : mode;
    let pMatrix = [];

    if (effectiveMode === 'lattice') {
      lastStreamRowBands = [];
      const res = await parseTabulaLattice(page, items, pageCrop, cachePageNum);
      lastLatticeResult = res;
      if (res.error || !res.matrix || res.matrix.length === 0) {
        // Lattice failed - try Stream mode as fallback
        const rowBands = detectRowBands ? await detectPageRowBands(page, pageCrop, cachePageNum) : [];
        lastStreamRowBands = rowBands;
        const streamRes = parseTabulaStream(items, yTolerance, pageCrop, userCuts, rowBands);
        pMatrix = streamRes.matrix || [];
        if (pMatrix.length > 0) {
          streamFallbackCount++;
          lastStreamDividers = streamRes.dividers || [];
        }
      } else {
        pMatrix = res.matrix || [];
      }
    } else {
      const rowBands = (ocrActive || !detectRowBands) ? [] : await detectPageRowBands(page, pageCrop, cachePageNum);
      lastStreamRowBands = rowBands;
      const res = parseTabulaStream(items, yTolerance, pageCrop, userCuts, rowBands);
      lastStreamDividers = res.dividers || [];
      pMatrix = res.matrix || [];
    }

    if (pMatrix.length) {
      if (pruneEmptyCols) pMatrix = pruneEmptyColumns(pMatrix);

      // Infer column types for this page
      const pageColTypes = inferColumnTypes(pMatrix);
      if (!colTypesInferred && pageColTypes.length > 0) {
        colTypesInferred = true;
        combinedColTypes = pageColTypes;
      }

      if (combinedMatrix.length > 0 && pMatrix.length > 1) {
        // Cross-page header consistency: fuzzy match headers
        if (headersMatch(combinedMatrix[0], pMatrix[0])) {
          pMatrix = pMatrix.slice(1);
        }
      }
      combinedMatrix.push(...pMatrix);
    }
  }

  if (builtinParser && parserAppliedCount > 0 && combinedMatrix.length > 0) {
    combinedMatrix = cleanupMatrixForParser(builtinParser, combinedMatrix);
    combinedColTypes = inferColumnTypes(combinedMatrix);
  }

  return {
    matrix: combinedMatrix,
    streamFallbackCount,
    lastStreamDividers,
    lastStreamRowBands,
    lastLatticeResult,
    colTypes: combinedColTypes,
    parserAppliedCount,
    parserPageCount: pageIndices.length,
  };
}

async function runExtraction({ silentFast = false } = {}) {
  if (!currentPdfDoc) return;
  const s = store.getState();
  const seq = ++extractionSeq;
  let showedLoading = false;
  let loadingTimer = null;

  const showLoading = (msg) => {
    showedLoading = true;
    store.dispatch({ type: 'SET_LOADING', payload: msg });
  };

  try {
    const currentPageNum = s.currentPage;
    if (!silentFast && s.scope === 'file') {
      showLoading(`Extracting Page 1 of ${currentPdfDoc.numPages}...`);
    } else if (!silentFast) {
      // Avoid triggering a full App re-render for instant cached single-page edits
      loadingTimer = setTimeout(() => {
        if (seq === extractionSeq) showLoading('Extracting page table...');
      }, 150);
    }

    const result = await extractTableFromPdfDoc(currentPdfDoc, {
      mode: s.mode,
      scope: s.scope,
      currentPage: currentPageNum,
      yTolerance: s.yTolerance,
      pruneEmptyCols: s.pruneEmptyCols,
      detectRowBands: s.detectRowBands,
      cachedPageItems: rawPageTextItems,
      ocrActive: s.ocrActive,
      builtinParser: s.builtinParser,
      getCropForPage: (p) => getEffectiveCrop(p),
      getCutsForPage: (p) => getEffectiveCuts(p),
      onProgress: (p, total) => {
        if (s.scope === 'file' && seq === extractionSeq) {
          showLoading(`Extracting Page ${p} of ${total}...`);
        }
      }
    });

    if (loadingTimer) {
      clearTimeout(loadingTimer);
      loadingTimer = null;
    }

        // Discard stale extraction results superseded by a newer gesture/commit
    if (seq !== extractionSeq) return;

    if (s.builtinParser && !silentFast && result.parserPageCount > 0 && result.parserAppliedCount === 0) {
      showToast(`No ${getParserLabel(s.builtinParser)} layout detected — using generic extraction.`, 'info');
    }

    // Auto-switch to Stream mode if Lattice failed and Stream fallback succeeded
    const latticeFailed = result.lastLatticeResult?.error || !result.lastLatticeResult?.matrix || result.lastLatticeResult?.matrix.length === 0;
    const streamSucceeded = result.streamFallbackCount > 0 && result.matrix && result.matrix.length > 0;

    if (latticeFailed && streamSucceeded && s.mode === 'lattice') {
      // Auto-switch mode to Stream since it worked better
      store.dispatch({ type: 'SET_MODE', payload: 'stream' });
      if (s.autoMode) {
        showToast('No grid lines detected — automatically switched to Stream mode (whitespace extraction).', 'info');
      } else {
        showToast('Lattice mode found no table — fell back to Stream mode. ' + result.streamFallbackCount + ' page(s) extracted.', 'info');
      }
      // Update stream dividers from fallback result
      streamColumnDividers = result.lastStreamDividers || [];
      streamRowBands = result.lastStreamRowBands || [];
    } else if (s.scope === 'file' && result.streamFallbackCount > 0 && s.mode === 'lattice') {
      showToast(result.streamFallbackCount + ' page(s) lacked ruling lines and automatically fell back to Stream extraction.', 'info');
    }

    if (s.scope === 'page') {
      latticeResult = result.lastLatticeResult;
      streamRowBands = result.lastStreamRowBands;
      if (s.mode === 'stream') {
        streamColumnDividers = result.lastStreamDividers;
      } else if (result.lastLatticeResult?.error && !streamSucceeded) {
        showToast(result.lastLatticeResult.error + ' Switch to Stream mode for whitespace-based extraction.', 'error');
      }
    }

    store.dispatch({ type: 'SET_TABLE_DATA', payload: { matrix: result.matrix, colTypes: result.colTypes } });
    if (s.activeBatchId) {
      store.dispatch({
        type: 'UPDATE_BATCH_FILE',
        payload: {
          id: s.activeBatchId,
          patch: {
            status: result.matrix.length ? 'extracted' : 'ready',
            tableData: result.matrix,
            rowCount: result.matrix.length,
            colCount: result.matrix[0] ? result.matrix[0].length : 0,
            numPages: currentPdfDoc.numPages,
          }
        }
      });
    }
    drawDebugOverlay();
  } catch (err) {
    console.error('Extraction error:', err);
    showToast('Extraction failed: ' + err.message, 'error');
  } finally {
    if (loadingTimer) clearTimeout(loadingTimer);
    if (showedLoading && seq === extractionSeq) {
      store.dispatch({ type: 'SET_LOADING', payload: null });
    }
  }
}

// --- Interactive Viewport Overlay & Crop Handlers ---

function updateCropBoxVisual(cropOverride = null) {
  const cropBox = document.getElementById('cropBox');
  if (!cropBox) return;

  const pageNum = store.getState().currentPage;
  const cropArea = cropOverride || getEffectiveCrop(pageNum);
  if (!cropArea || !currentRenderedViewport) {
    cropBox.style.display = 'none';
    return;
  }
  const vp = currentRenderedViewport;
  const [vX1, vY1] = vp.convertToViewportPoint(cropArea.x1, cropArea.y2);
  const [vX2, vY2] = vp.convertToViewportPoint(cropArea.x2, cropArea.y1);

  cropBox.style.left = `${Math.min(vX1, vX2)}px`;
  cropBox.style.top = `${Math.min(vY1, vY2)}px`;
  cropBox.style.width = `${Math.abs(vX2 - vX1)}px`;
  cropBox.style.height = `${Math.abs(vY2 - vY1)}px`;
  cropBox.style.display = 'block';
}

function drawDebugOverlay(cutsOverride = null, cropOverride = null, hoverOverride = null) {
  const overlayCanvas = document.getElementById('overlayCanvas');
  if (!overlayCanvas || !currentRenderedViewport) return;

  const oCtx = overlayCanvas.getContext('2d');
  oCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  if (!store.getState().showBounds) return;

  const vp = currentRenderedViewport;
  const s = store.getState();
  const pageNum = s.currentPage;
  const cropArea = cropOverride || getEffectiveCrop(pageNum);
  const activeHoverIdx = hoverOverride !== null
    ? hoverOverride
    : (viewportController ? viewportController.getHoveredCutIdx() : -1);

  if (s.mode === 'stream' && streamRowBands.length > 0 && s.detectRowBands) {
    oCtx.save();
    streamRowBands.forEach(band => {
      const [px1, py1] = vp.convertToViewportPoint(band.x1, band.y2);
      const [px2, py2] = vp.convertToViewportPoint(band.x2, band.y1);
      const bx = Math.min(px1, px2);
      const by = Math.min(py1, py2);
      const bw = Math.abs(px2 - px1);
      const bh = Math.abs(py2 - py1);

      oCtx.fillStyle = band.isInferred ? 'rgba(59, 130, 246, 0.08)' : 'rgba(16, 185, 129, 0.12)';
      oCtx.strokeStyle = band.isInferred ? 'rgba(59, 130, 246, 0.45)' : 'rgba(16, 185, 129, 0.55)';
      oCtx.lineWidth = 1;
      oCtx.setLineDash(band.isInferred ? [3, 3] : []);
      oCtx.fillRect(bx, by, bw, bh);
      oCtx.strokeRect(bx, by, bw, bh);
    });
    oCtx.restore();
  }

  if (s.mode === 'lattice' && latticeResult && latticeResult.lines) {
    oCtx.lineWidth = 1.5;
    oCtx.strokeStyle = 'rgba(59, 130, 246, 0.75)';
    latticeResult.lines.forEach(l => {
      const [p1x, p1y] = vp.convertToViewportPoint(l.x1, l.y1);
      const [p2x, p2y] = vp.convertToViewportPoint(l.x2, l.y2);
      oCtx.beginPath();
      oCtx.moveTo(p1x, p1y);
      oCtx.lineTo(p2x, p2y);
      oCtx.stroke();
    });
  }

  // Always draw cuts when present in Stream mode, or when user explicitly added cuts
  const activeCuts = cutsOverride !== null
    ? cutsOverride
    : (s.mode === 'stream' ? streamColumnDividers : (getEffectiveCuts(pageNum) || []));

  if (activeCuts && activeCuts.length > 0 && (s.mode === 'stream' || cutsOverride !== null || s.isEditCutsMode)) {
    const yTop = cropArea ? cropArea.y2 : vp.viewBox[3];
    const yBottom = cropArea ? cropArea.y1 : 0;

    activeCuts.forEach((x, idx) => {
      const [px1, py1] = vp.convertToViewportPoint(x, yTop);
      const [px2, py2] = vp.convertToViewportPoint(x, yBottom);

      const isHovered = idx === activeHoverIdx;
      oCtx.lineWidth = isHovered ? 3 : 1.5;
      oCtx.strokeStyle = isHovered ? '#f59e0b' : 'rgba(239, 68, 68, 0.85)';
      oCtx.setLineDash(isHovered ? [] : [4, 4]);

      oCtx.beginPath();
      oCtx.moveTo(px1, py1);
      oCtx.lineTo(px2, py2);
      oCtx.stroke();

      if (s.isEditCutsMode || isHovered) {
        oCtx.fillStyle = isHovered ? '#f59e0b' : '#ef4444';
        oCtx.beginPath(); oCtx.arc(px1, py1, 4, 0, Math.PI * 2); oCtx.fill();
        oCtx.beginPath(); oCtx.arc(px2, py2, 4, 0, Math.PI * 2); oCtx.fill();
      }
    });
    oCtx.setLineDash([]);
  }

  // Draw OCR Word Bounding Boxes when active
  if (s.ocrActive && (s.advanced?.ocrShowBoxes ?? true) && s.ocrWordBoxes && s.ocrWordBoxes.length > 0) {
    oCtx.save();
    s.ocrWordBoxes.forEach(wb => {
      if (!wb.pdfRect) return;
      const [px1, py1] = vp.convertToViewportPoint(wb.pdfRect.x1, wb.pdfRect.y2);
      const [px2, py2] = vp.convertToViewportPoint(wb.pdfRect.x2, wb.pdfRect.y1);
      const bx = Math.min(px1, px2);
      const by = Math.min(py1, py2);
      const bw = Math.max(2, Math.abs(px2 - px1));
      const bh = Math.max(2, Math.abs(py2 - py1));

      let strokeColor = 'rgba(34, 197, 94, 0.75)'; // green >= 80%
      let fillColor = 'rgba(34, 197, 94, 0.12)';
      if (wb.confidence < 50) {
        strokeColor = 'rgba(239, 68, 68, 0.75)'; // red < 50%
        fillColor = 'rgba(239, 68, 68, 0.12)';
      } else if (wb.confidence < 80) {
        strokeColor = 'rgba(245, 158, 11, 0.75)'; // amber 50-80%
        fillColor = 'rgba(245, 158, 11, 0.12)';
      }

      oCtx.strokeStyle = strokeColor;
      oCtx.fillStyle = fillColor;
      oCtx.lineWidth = 1;
      oCtx.fillRect(bx, by, bw, bh);
      oCtx.strokeRect(bx, by, bw, bh);
    });
    oCtx.restore();
  }
}

// Standalone viewport gesture controller (zero reducer dispatches during drag/tap)
const viewportController = createViewportController({
  getViewport: () => currentRenderedViewport,
  getModeState: () => {
    const s = store.getState();
    return {
      pageNum: s.currentPage,
      mode: s.mode,
      isEditCutsMode: s.isEditCutsMode,
    };
  },
  getCrop: (pageNum) => getEffectiveCrop(pageNum),
  getCuts: (pageNum) => {
    const effective = getEffectiveCuts(pageNum);
    if (effective && effective.length > 0) return effective;
    return store.getState().mode === 'stream' ? streamColumnDividers : [];
  },
  onPreview: (draftCrop, draftCuts, hoverIdx) => {
    if (draftCrop) updateCropBoxVisual(draftCrop);
    drawDebugOverlay(draftCuts, draftCrop, hoverIdx);
  },
  onCommitCrop: (pageNum, crop) => {
    clearBuiltinParserForManualEdit();
    pageCropAreas[pageNum] = { ...crop };
    if (globalCropArea) markPageOverride(pageNum);
    updateCropBoxVisual();
    drawDebugOverlay();
    runExtraction({ silentFast: true });
  },
  onCommitCuts: (pageNum, cuts, action) => {
    clearBuiltinParserForManualEdit();
    customColumnDividers[pageNum] = [...cuts];
    streamColumnDividers = [...cuts];
    if (globalColumnDividers) markPageOverride(pageNum);
    if (action === 'remove') showToast('Cut line removed.');
    if (store.getState().mode === 'lattice' && action === 'add') {
      showToast('Cut saved. Switch to Stream mode to apply custom column cuts.');
    }
    drawDebugOverlay();
    runExtraction({ silentFast: true });
  },
});

function setupDragListeners() {
  const canvasWrapper = document.getElementById('canvasWrapper');
  const cropBox = document.getElementById('cropBox');
  if (!canvasWrapper || !cropBox) return;
  viewportController.bind(canvasWrapper, cropBox);
}

// --- OCR Preprocessing Pipeline ---
function preprocessImage(canvas, options = {}) {
  const {
    mode = 'otsu',      // 'otsu' | 'adaptive' | 'contrast' | 'none'
    invert = false,
    denoise = true
  } = options;

  if (mode === 'none' && !invert && !denoise) return canvas;

  const ctx = canvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  const w = canvas.width;
  const h = canvas.height;
  const totalPixels = w * h;

  const gray = new Uint8ClampedArray(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    let lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    if (mode === 'contrast') {
      lum = (lum - 128) * 1.35 + 128 + 5;
    }
    lum = Math.max(0, Math.min(255, lum));
    if (invert) lum = 255 - lum;
    gray[i] = lum;
  }

  let processedGray = gray;
  if (denoise && w > 4 && h > 4) {
    processedGray = new Uint8ClampedArray(totalPixels);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const c = y * w + x;
        const v = [
          gray[c - w - 1], gray[c - w], gray[c - w + 1],
          gray[c - 1],     gray[c],     gray[c + 1],
          gray[c + w - 1], gray[c + w], gray[c + w + 1]
        ];
        v.sort((a, b) => a - b);
        processedGray[c] = v[4];
      }
    }
    for (let x = 0; x < w; x++) {
      processedGray[x] = gray[x];
      processedGray[(h - 1) * w + x] = gray[(h - 1) * w + x];
    }
    for (let y = 0; y < h; y++) {
      processedGray[y * w] = gray[y * w];
      processedGray[y * w + w - 1] = gray[y * w + w - 1];
    }
  }

  if (mode === 'otsu') {
    const hist = new Int32Array(256);
    for (let i = 0; i < totalPixels; i++) hist[processedGray[i]]++;

    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];

    let sumB = 0;
    let wB = 0;
    let maxVar = 0;
    let threshold = 128;

    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = totalPixels - wB;
      if (wF === 0) break;

      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const variance = wB * wF * (mB - mF) * (mB - mF);
      if (variance > maxVar) {
        maxVar = variance;
        threshold = t;
      }
    }

    for (let i = 0; i < totalPixels; i++) {
      const val = processedGray[i] < threshold ? 0 : 255;
      const idx = i * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  } else if (mode === 'adaptive') {
    const blockSize = Math.max(15, Math.floor(Math.min(w, h) / 30) | 1);
    const halfBlock = Math.floor(blockSize / 2);
    const C = 7;

    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += processedGray[y * w + x];
        integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
      }
    }

    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - halfBlock);
      const y2 = Math.min(h, y + halfBlock + 1);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - halfBlock);
        const x2 = Math.min(w, x + halfBlock + 1);
        const count = (x2 - x1) * (y2 - y1);
        const sum = integral[y2 * (w + 1) + x2] - integral[y1 * (w + 1) + x2] - integral[y2 * (w + 1) + x1] + integral[y1 * (w + 1) + x1];
        const mean = sum / count;
        const val = processedGray[y * w + x] < (mean - C) ? 0 : 255;
        const idx = (y * w + x) * 4;
        data[idx] = val;
        data[idx + 1] = val;
        data[idx + 2] = val;
        data[idx + 3] = 255;
      }
    }
  } else if (mode === 'contrast') {
    for (let i = 0; i < totalPixels; i++) {
      const val = processedGray[i];
      const idx = i * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

// --- Upgraded High-Accuracy OCR Engine ---
async function runOcrEngine() {
  if (!currentPdfDoc || !currentRenderedViewport) {
    showToast('Please upload or load a PDF first.', 'error');
    return;
  }

  const s = store.getState();
  const adv = s.advanced || DEFAULT_ADVANCED;
  const pageNum = s.currentPage;
  const vp = currentRenderedViewport;
  const pdfCanvas = document.getElementById('pdfCanvas');
  if (!pdfCanvas || !vp) return;

  const cropArea = getEffectiveCrop(pageNum);
  const useCrop = (adv.ocrScope === 'crop' || (adv.ocrScope === 'auto' && cropArea)) && cropArea;

  let srcX = 0, srcY = 0, srcW = pdfCanvas.width, srcH = pdfCanvas.height;
  if (useCrop) {
    const [px1, py1] = vp.convertToViewportPoint(cropArea.x1, cropArea.y2);
    const [px2, py2] = vp.convertToViewportPoint(cropArea.x2, cropArea.y1);
    srcX = Math.max(0, Math.min(px1, px2));
    srcY = Math.max(0, Math.min(py1, py2));
    srcW = Math.max(10, Math.min(pdfCanvas.width - srcX, Math.abs(px2 - px1)));
    srcH = Math.max(10, Math.min(pdfCanvas.height - srcY, Math.abs(py2 - py1)));
  }

  const upscale = adv.ocrUpscale || 2;
  const ocrCanvas = document.createElement('canvas');
  ocrCanvas.width = Math.round(srcW * upscale);
  ocrCanvas.height = Math.round(srcH * upscale);
  const ocrCtx = ocrCanvas.getContext('2d');
  ocrCtx.imageSmoothingEnabled = true;
  ocrCtx.imageSmoothingQuality = 'high';
  ocrCtx.drawImage(pdfCanvas, srcX, srcY, srcW, srcH, 0, 0, ocrCanvas.width, ocrCanvas.height);

  preprocessImage(ocrCanvas, {
    mode: adv.ocrPreprocess || 'otsu',
    invert: adv.ocrInvert || false,
    denoise: adv.ocrDenoise !== false
  });

  const lang = adv.ocrLang || 'eng';
  store.dispatch({
    type: 'SET_OCR_PROGRESS',
    payload: { pct: 0, text: `Initializing Tesseract OCR (${lang})...` }
  });

  const startTime = Date.now();
  let worker = null;

  try {
    if (typeof Tesseract === 'undefined') throw new Error('Tesseract.js library not available.');

    worker = await Tesseract.createWorker(lang, 1, {
      logger: m => {
        if (m.status === 'recognizing text') {
          const pct = Math.round((m.progress || 0) * 100);
          store.dispatch({
            type: 'SET_OCR_PROGRESS',
            payload: { pct, text: `Recognizing text (${lang})... ${pct}%` }
          });
        } else if (m.status) {
          store.dispatch({
            type: 'SET_OCR_PROGRESS',
            payload: { pct: 0, text: `${m.status}...` }
          });
        }
      }
    });

    const psm = adv.ocrPsm || '6';
    const params = {
      tessedit_pageseg_mode: psm,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300'
    };

    if (adv.ocrWhitelistMode === 'numeric') {
      params.tessedit_char_whitelist = '0123456789.,$-+/%()[]*#';
    } else if (adv.ocrWhitelistMode === 'alphanumeric') {
      params.tessedit_char_whitelist = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.,$-+/%()[]:;# ';
    } else if (adv.ocrWhitelistMode === 'custom' && adv.ocrCustomWhitelist) {
      params.tessedit_char_whitelist = adv.ocrCustomWhitelist;
    }

    await worker.setParameters(params);

    const result = await worker.recognize(ocrCanvas);
    await worker.terminate();
    worker = null;

    const minConf = adv.ocrMinConfidence ?? 30;
    const ocrItems = [];
    const wordBoxes = [];
    let totalConf = 0;
    let acceptedWords = 0;

    result.data.words.forEach(w => {
      const text = (w.text || '').trim();
      if (!text) return;
      const conf = typeof w.confidence === 'number' ? w.confidence : 100;
      if (conf < minConf) return;

      totalConf += conf;
      acceptedWords++;

      const origCanvasX0 = srcX + (w.bbox.x0 / upscale);
      const origCanvasY0 = srcY + (w.bbox.y0 / upscale);
      const origCanvasX1 = srcX + (w.bbox.x1 / upscale);
      const origCanvasY1 = srcY + (w.bbox.y1 / upscale);

      const [pdfX1, pdfY1] = vp.convertToPdfPoint(origCanvasX0, origCanvasY1);
      const [pdfX2, pdfY2] = vp.convertToPdfPoint(origCanvasX1, origCanvasY0);

      const itemX = Math.min(pdfX1, pdfX2);
      const itemY = Math.min(pdfY1, pdfY2);
      const itemW = Math.abs(pdfX2 - pdfX1);
      const itemH = Math.abs(pdfY2 - pdfY1);

      ocrItems.push({
        str: text,
        transform: [1, 0, 0, 1, itemX, itemY],
        width: itemW,
        height: itemH
      });

      wordBoxes.push({
        text,
        confidence: conf,
        pdfRect: { x1: itemX, y1: itemY, x2: itemX + itemW, y2: itemY + itemH }
      });
    });

    const elapsed = Math.round((Date.now() - startTime) / 100) / 10;
    const avgConfidence = acceptedWords > 0 ? Math.round(totalConf / acceptedWords) : 0;

    rawPageTextItems = ocrItems;
    store.dispatch({
      type: 'SET_OCR_RESULT',
      payload: {
        meta: {
          wordCount: acceptedWords,
          avgConfidence,
          elapsed,
          scope: useCrop ? 'Crop Area' : 'Full Page',
          preprocess: adv.ocrPreprocess || 'otsu'
        },
        wordBoxes
      }
    });

    showToast(`OCR Complete: ${acceptedWords} words (${avgConfidence}% avg conf) in ${elapsed}s`);
    drawDebugOverlay();
    runExtraction();
  } catch (err) {
    console.error('OCR Error:', err);
    if (worker) {
      try { await worker.terminate(); } catch (e) {}
    }
    showToast('OCR failed: ' + err.message, 'error');
  } finally {
    store.dispatch({ type: 'SET_OCR_PROGRESS', payload: null });
  }
}

// --- Export Utilities ---
async function copyText(text, format) {
  await copyToClipboard(text);
  showToast(`Copied data as ${format}!`);
}

function exportJson(data) {
  copyText(JSON.stringify(data, null, 2), 'JSON');
}

function exportTsv(data) {
  copyText(matrixToTsv(data), 'TSV (Ready for Excel/Sheets paste)');
}

function exportCsv(data, download = false, filename = 'table.csv') {
  const csv = matrixToCsv(data);
  if (download) {
    downloadBlob(csv, filename, 'text/csv;charset=utf-8;');
    showToast('Downloaded CSV file.');
  } else {
    copyText(csv, 'CSV');
  }
}

function exportXlsx(data, filename = 'table.xlsx') {
  if (typeof XLSX === 'undefined') {
    showToast('SheetJS Excel library unavailable.', 'error');
    return;
  }

  const s = store.getState();
  const colTypes = s.colTypes || [];

  // Build worksheet from data
  const ws = XLSX.utils.aoa_to_sheet(data || []);

  // Apply Excel number formats based on detected column types
  // Column letters: A, B, C, ...
  const colLetters = [];
  for (let c = 0; c < (data[0] ? data[0].length : 0); c++) {
    colLetters.push(XLSX.utils.encode_col(c));
  }

  for (let c = 0; c < colTypes.length; c++) {
    const colLetter = colLetters[c];
    const type = colTypes[c] || 'text';
    const format = type === 'currency' ? '#,##0.00' : type === 'number' ? '#,##0.##' : type === 'integer' ? '#,##0' : type === 'date' ? 'dd-mm-yyyy' : 'General';

    // Apply format to all data rows (skip header row 1)
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    for (let r = range.s.r + 1; r <= range.e.r; r++) {
      const cellRef = colLetter + (r + 1);
      const cell = ws[cellRef];
      if (cell && cell.t !== 's' && cell.t !== 'z') {
        cell.z = format;
      }
    }
  }

  // @ts-ignore
  const wb = XLSX.utils.book_new();
  // @ts-ignore
  XLSX.utils.book_append_sheet(wb, ws, 'Extracted Table');
  // @ts-ignore
  XLSX.writeFile(wb, filename);
  showToast('Downloaded Excel (.xlsx) workbook with column formatting.');
}

// --- Canvas to PDF Helper (for images and raster documents) ---
async function canvasToPdfBuffer(canvas, width = 612, height = 792) {
  return new Promise((resolve) => {
    canvas.toBlob(blob => {
      const reader = new FileReader();
      reader.onload = () => {
        const jpegBytes = new Uint8Array(reader.result);
        const header = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >> endobj
4 0 obj << /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>
stream\n`;

        const footer = `\nendstream
endobj
5 0 obj << /Length ${(`q ${width} 0 0 ${height} 0 0 cm /Im1 Do Q`).length} >>
stream
q ${width} 0 0 ${height} 0 0 cm /Im1 Do Q
endstream
endobj
xref
0 6
0000000000 65535 f
trailer << /Size 6 /Root 1 0 R >>
startxref
500
%%EOF`;

        const enc = new TextEncoder();
        const hBytes = enc.encode(header);
        const fBytes = enc.encode(footer);

        const total = new Uint8Array(hBytes.length + jpegBytes.length + fBytes.length);
        total.set(hBytes, 0);
        total.set(jpegBytes, hBytes.length);
        total.set(fBytes, hBytes.length + jpegBytes.length);
        resolve(total);
      };
      reader.readAsArrayBuffer(blob);
    }, 'image/jpeg', 0.92);
  });
}

// --- File Type Helpers & Multi-File / Batch / Template Support ---
function isPdfFile(file) {
  return file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));
}

function isImageFile(file) {
  if (!file) return false;
  const lower = file.name.toLowerCase();
  return file.type.startsWith('image/') ||
    lower.endsWith('.png') || lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') || lower.endsWith('.webp');
}

function isJsonFile(file) {
  return file && (file.type === 'application/json' || file.name.toLowerCase().endsWith('.json'));
}

async function fileToPdfSource(file) {
  if (isPdfFile(file)) {
    const buf = await file.arrayBuffer();
    return { data: new Uint8Array(buf), isImage: false };
  }
  if (isImageFile(file)) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to decode image ${file.name}`));
      el.src = dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 612;
    canvas.height = Math.round(612 * (img.height / img.width));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pdfBuffer = await canvasToPdfBuffer(canvas, canvas.width, canvas.height);
    return { data: pdfBuffer, isImage: true };
  }
  throw new Error(`Unsupported file type: ${file.name}`);
}

async function loadBatchItemIntoViewport(item, options = {}) {
  if (!item || !item.file) return;
  try {
    store.dispatch({ type: 'SET_ACTIVE_BATCH_ID', payload: item.id });
    if (isImageFile(item.file)) {
      store.dispatch({ type: 'SET_LOADING', payload: `Loading ${item.name}...` });
    }
    const { data, isImage } = await fileToPdfSource(item.file);
    await loadPDF(data, item.name, { preserveTemplates: !!options.preserveTemplates });
    if (isImage) {
      showToast(`Image "${item.name}" loaded. Click OCR to recognize table data.`);
    }
  } catch (err) {
    console.error('Batch item load error:', err);
    showToast(`Failed to load ${item.name}: ${err.message}`, 'error');
    store.dispatch({
      type: 'UPDATE_BATCH_FILE',
      payload: { id: item.id, patch: { status: 'error', error: err.message } }
    });
  }
}

async function handleUploadedFiles(fileList, { append = false } = {}) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0) return;

  const jsonFiles = files.filter(isJsonFile);
  const docFiles = files.filter(f => isPdfFile(f) || isImageFile(f));
  const unsupported = files.filter(f => !isJsonFile(f) && !isPdfFile(f) && !isImageFile(f));

  if (unsupported.length > 0) {
    showToast(`Skipped ${unsupported.length} unsupported file(s). Use PDF, PNG/JPG/WEBP, or JSON templates.`, 'error');
  }

  for (const jf of jsonFiles) {
    await importTemplateFile(jf);
  }

  if (docFiles.length === 0) return;

  const existing = store.getState().batchFiles || [];
  const shouldAppend = append || (docFiles.length === 1 && existing.length > 1);

  const newItems = docFiles.map((file, idx) => ({
    id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
    file,
    name: file.name,
    kind: isImageFile(file) ? 'image' : 'pdf',
    status: 'pending',
    numPages: null,
    tableData: null,
    rowCount: 0,
    colCount: 0,
    error: null,
  }));

  if (docFiles.length === 1 && !shouldAppend) {
    // Single file upload: also track it as 1-item queue so templates & batch actions stay consistent
    store.dispatch({
      type: 'SET_BATCH_FILES',
      payload: { files: newItems, activeId: newItems[0].id }
    });
    await loadBatchItemIntoViewport(newItems[0], { preserveTemplates: false });
    return;
  }

  const combined = shouldAppend ? [...existing, ...newItems] : newItems;
  const firstToView = shouldAppend ? newItems[0] : combined[0];
  store.dispatch({
    type: 'SET_BATCH_FILES',
    payload: { files: combined, activeId: firstToView.id }
  });

  showToast(`Queued ${combined.length} document(s). Previewing "${firstToView.name}".`);
  await loadBatchItemIntoViewport(firstToView, { preserveTemplates: shouldAppend });
}

async function batchExtractAll() {
  const s = store.getState();
  const items = s.batchFiles || [];
  if (items.length === 0) {
    showToast('Queue is empty. Drop or select multiple PDFs first.', 'error');
    return;
  }

  if (!window.pdfjsLib) {
    showToast('PDF.js library not loaded.', 'error');
    return;
  }

  // Promote current page crop/cuts as fallback template for batch if no global template is set
  const activeCrop = globalCropArea || getEffectiveCrop(s.currentPage);
  const activeCuts = globalColumnDividers || getEffectiveCuts(s.currentPage);

  let successCount = 0;
  let errorCount = 0;

  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      store.dispatch({
        type: 'UPDATE_BATCH_FILE',
        payload: { id: item.id, patch: { status: 'processing', error: null } }
      });
      store.dispatch({
        type: 'SET_LOADING',
        payload: `Batch Extracting (${i + 1}/${items.length}): ${item.name}...`
      });
      await new Promise(r => setTimeout(r, 0));

      let tempPdf = null;
      try {
        const { data } = await fileToPdfSource(item.file);
        tempPdf = await pdfjsLib.getDocument(data).promise;

        const res = await extractTableFromPdfDoc(tempPdf, {
          mode: s.mode,
          scope: s.scope,
          currentPage: 1,
          yTolerance: s.yTolerance,
          pruneEmptyCols: s.pruneEmptyCols,
          detectRowBands: s.detectRowBands,
          builtinParser: s.builtinParser,
          getCropForPage: (p, pageItems) => {
            if (pageOverrideFlags[p] && pageCropAreas[p]) return pageCropAreas[p];
            if (globalCropArea) return globalCropArea;
            if (activeCrop) return activeCrop;
            return autoDetectTableArea(pageItems);
          },
          getCutsForPage: (p) => {
            if (pageOverrideFlags[p] && customColumnDividers[p]) return customColumnDividers[p];
            if (globalColumnDividers) return globalColumnDividers;
            return activeCuts || null;
          },
        });

        const matrix = res.matrix || [];
        store.dispatch({
          type: 'UPDATE_BATCH_FILE',
          payload: {
            id: item.id,
            patch: {
              status: 'extracted',
              numPages: tempPdf.numPages,
              tableData: matrix,
              rowCount: matrix.length,
              colCount: matrix[0] ? matrix[0].length : 0,
            }
          }
        });

        if (s.activeBatchId === item.id) {
          store.dispatch({ type: 'SET_TABLE_DATA', payload: matrix });
        }
        successCount++;
      } catch (err) {
        console.error(`Batch extract failed for ${item.name}:`, err);
        errorCount++;
        store.dispatch({
          type: 'UPDATE_BATCH_FILE',
          payload: { id: item.id, patch: { status: 'error', error: err.message } }
        });
      } finally {
        if (tempPdf && typeof tempPdf.destroy === 'function') {
          try { await tempPdf.destroy(); } catch {}
        }
      }
    }

    showToast(
      `Batch complete: ${successCount} extracted${errorCount ? `, ${errorCount} failed` : ''}. Ready to Export Excel!`,
      errorCount > 0 && successCount === 0 ? 'error' : 'info'
    );
  } finally {
    store.dispatch({ type: 'SET_LOADING', payload: null });
  }
}

function exportBatchXlsx() {
  if (typeof XLSX === 'undefined') {
    showToast('SheetJS Excel library unavailable.', 'error');
    return;
  }

  const items = store.getState().batchFiles || [];
  const extracted = items.filter(item => Array.isArray(item.tableData) && item.tableData.length > 0);
  if (extracted.length === 0) {
    showToast('No extracted batch tables yet. Click "Extract All" first.', 'error');
    return;
  }

  const outName = `tabula_batch_${extracted.length}_sheets.xlsx`;
  const sheets = extracted.map(item => ({ name: item.name, rows: item.tableData }));
  exportSheetsToXlsx(sheets, outName);
  showToast(`Exported ${extracted.length} sheet(s) to ${outName}.`);
}

function exportTemplateJson() {
  const s = store.getState();
  const config = buildTabulaTemplateConfig({
    mode: s.mode,
    scope: s.scope,
    yTolerance: s.yTolerance,
    detectRowBands: s.detectRowBands,
    pruneEmptyCols: s.pruneEmptyCols,
    globalCropArea,
    globalColumnDividers,
    pageCropAreas,
    customColumnDividers,
    pageOverrideFlags,
    currentPage: s.currentPage,
  });

  if (!config.globalCropArea && !config.globalColumnDividers &&
      Object.keys(config.pageCropAreas).length === 0 &&
      Object.keys(config.customColumnDividers).length === 0) {
    showToast('No crop box or column cuts to export yet.', 'error');
    return;
  }

  const baseName = stripExtension(s.fileName || 'tabula');
  downloadBlob(JSON.stringify(config, null, 2), `${baseName}_tabula_template.json`, 'application/json');
  showToast(`Exported crop & cut template (${baseName}_tabula_template.json).`);
}

async function importTemplateFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const cfg = parseTabulaTemplateConfig(text);

    globalCropArea = cfg.globalCropArea ? { ...cfg.globalCropArea } : null;
    globalColumnDividers = cfg.globalColumnDividers ? [...cfg.globalColumnDividers] : null;

    pageCropAreas = {};
    for (const [k, v] of Object.entries(cfg.pageCropAreas || {})) {
      pageCropAreas[Number(k)] = { ...v };
    }

    customColumnDividers = {};
    for (const [k, v] of Object.entries(cfg.customColumnDividers || {})) {
      customColumnDividers[Number(k)] = [...v];
    }

    pageOverrideFlags = {};
    for (const [k, v] of Object.entries(cfg.pageOverrideFlags || {})) {
      if (v) pageOverrideFlags[Number(k)] = true;
    }

    const s = store.getState();
    if (!pageCropAreas[s.currentPage] && globalCropArea) {
      pageCropAreas[s.currentPage] = { ...globalCropArea };
    }
    if (!customColumnDividers[s.currentPage] && globalColumnDividers) {
      customColumnDividers[s.currentPage] = [...globalColumnDividers];
    }

    if (store.getState().builtinParser) {
      store.dispatch({ type: 'SET_BUILTIN_PARSER', payload: null });
    }
    if (cfg.mode) store.dispatch({ type: 'SET_MODE', payload: cfg.mode, user: true });
    if (cfg.scope) store.dispatch({ type: 'SET_SCOPE', payload: cfg.scope });
    if (cfg.yTolerance != null) store.dispatch({ type: 'SET_Y_TOLERANCE', payload: cfg.yTolerance });
    if (typeof cfg.detectRowBands === 'boolean') {
      store.dispatch({ type: 'SET_DETECT_ROW_BANDS', payload: cfg.detectRowBands });
    }
    if (typeof cfg.pruneEmptyCols === 'boolean') {
      store.dispatch({ type: 'SET_PRUNE_COLS', payload: cfg.pruneEmptyCols });
    }

    updateCropBoxVisual();
    drawDebugOverlay();
    await runExtraction();
    showToast(`Imported template from "${file.name}".`);
  } catch (err) {
    console.error('Template import error:', err);
    showToast(`Template import failed: ${err.message}`, 'error');
  }
}

let dropListenersInitialized = false;
function setupGlobalDropListeners() {
  if (dropListenersInitialized) return;
  dropListenersInitialized = true;

  setupWindowFileDrop({
    onDragStateChange: (isDragging) => {
      if (store.getState().isDraggingOver !== isDragging) {
        store.dispatch({ type: 'SET_DRAG_OVER', payload: isDragging });
      }
    },
    onFiles: (files) => handleUploadedFiles(files),
  });
}

// --- Demo Documents Suite (Actually Useful Business Scenarios!) ---

// Demo 1: 📊 Lattice Mode - Generic Warehouse Inventory Summary with full grid borders
function createLatticeDemoPdf() {
  const stream = `
    BT
    /F1 12 Tf
    1 0 0 1 40 750 Tm (SAMPLE TRADING COMPANY) Tj
    /F1 9 Tf
    1 0 0 1 40 735 Tm (FY 2025-26 - Warehouse Inventory & Valuation Summary) Tj
    ET
    q
    0.92 0.94 0.97 rg
    40 695 522 25 re f
    0.3 0.35 0.4 RG
    0.5 w
    40 420 522 300 re S
    40 695 m 562 695 l S
    40 670 m 562 670 l S
    40 645 m 562 645 l S
    40 620 m 562 620 l S
    40 595 m 562 595 l S
    40 570 m 562 570 l S
    40 545 m 562 545 l S
    40 520 m 562 520 l S
    40 495 m 562 495 l S
    40 470 m 562 470 l S
    40 445 m 562 445 l S
    240 420 m 240 720 l S
    350 420 m 350 720 l S
    440 420 m 440 720 l S
    Q
    BT
    /F1 10 Tf
    1 0 0 1 48 703 Tm (Particulars / Grade) Tj
    1 0 0 1 248 703 Tm (Quantity) Tj
    1 0 0 1 358 703 Tm (Rate USD) Tj
    1 0 0 1 448 703 Tm (Total Value USD) Tj
    /F1 9 Tf
    1 0 0 1 48 678 Tm (Premium Basmati Rice) Tj
    1 0 0 1 248 678 Tm (33,650.00 KGS) Tj
    1 0 0 1 358 678 Tm (39.37) Tj
    1 0 0 1 448 678 Tm (1,324,853.08) Tj
    1 0 0 1 48 653 Tm (Whole Wheat Flour) Tj
    1 0 0 1 248 653 Tm (230,640.00 KGS) Tj
    1 0 0 1 358 653 Tm (42.41) Tj
    1 0 0 1 448 653 Tm (9,780,783.58) Tj
    1 0 0 1 48 628 Tm (Granulated Sugar) Tj
    1 0 0 1 248 628 Tm (22,094.00 KGS) Tj
    1 0 0 1 358 628 Tm (70.74) Tj
    1 0 0 1 448 628 Tm (1,562,913.00) Tj
    1 0 0 1 48 603 Tm (Refined Sunflower Oil) Tj
    1 0 0 1 248 603 Tm (116,650.00 KGS) Tj
    1 0 0 1 358 603 Tm (46.20) Tj
    1 0 0 1 448 603 Tm (5,389,230.00) Tj
    1 0 0 1 48 578 Tm (Black Tea Leaves) Tj
    1 0 0 1 248 578 Tm (58,400.00 KGS) Tj
    1 0 0 1 358 578 Tm (35.50) Tj
    1 0 0 1 448 578 Tm (2,073,200.00) Tj
    1 0 0 1 48 553 Tm (Yellow Lentils) Tj
    1 0 0 1 248 553 Tm (1,250.00 KGS) Tj
    1 0 0 1 358 553 Tm (85.00) Tj
    1 0 0 1 448 553 Tm (106,250.00) Tj
    1 0 0 1 48 528 Tm (Red Chilli Powder) Tj
    1 0 0 1 248 528 Tm (511,652.00 KGS) Tj
    1 0 0 1 358 528 Tm (38.92) Tj
    1 0 0 1 448 528 Tm (19,913,101.60) Tj
    1 0 0 1 48 503 Tm (Rock Salt) Tj
    1 0 0 1 248 503 Tm (14,506.00 KGS) Tj
    1 0 0 1 358 503 Tm (47.38) Tj
    1 0 0 1 448 503 Tm (687,358.13) Tj
    1 0 0 1 48 478 Tm (Subtotal Warehouse Holdings) Tj
    1 0 0 1 248 478 Tm (988,792.00 KGS) Tj
    1 0 0 1 358 478 Tm (-) Tj
    1 0 0 1 448 478 Tm (40,837,689.39) Tj
    1 0 0 1 48 451 Tm (Grand Total Valuation) Tj
    1 0 0 1 248 451 Tm (988,792.00 KGS) Tj
    1 0 0 1 358 451 Tm (-) Tj
    1 0 0 1 448 451 Tm (40,837,689.39) Tj
    ET
  `;
  const clean = stream.trim();
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj
4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
5 0 obj << /Length ${clean.length} >>
stream
${clean}
endstream
endobj
xref
0 6
0000000000 65535 f 
trailer << /Size 6 /Root 1 0 R >>
startxref
500
%%EOF`;
  return new TextEncoder().encode(pdf);
}

// Demo 2: 🌊 Stream Mode - Borderless Quarterly Financial Statement with whitespace gutters
function createStreamDemoPdf() {
  const stream = `
    BT
    /F1 12 Tf
    1 0 0 1 45 745 Tm (APEX DIGITAL SYSTEMS INC.) Tj
    /F1 9 Tf
    1 0 0 1 45 730 Tm (Consolidated Statement of Operations - FY 2025 (in Thousands USD)) Tj
    ET
    q
    0.4 0.45 0.5 RG
    0.75 w
    45 715 m 565 715 l S
    45 690 m 565 690 l S
    45 422 m 565 422 l S
    45 419 m 565 419 l S
    Q
    BT
    /F1 9 Tf
    1 0 0 1 45 700 Tm (Financial Line Item) Tj
    1 0 0 1 240 700 Tm (Q1-2025) Tj
    1 0 0 1 305 700 Tm (Q2-2025) Tj
    1 0 0 1 370 700 Tm (Q3-2025) Tj
    1 0 0 1 435 700 Tm (Q4-2025) Tj
    1 0 0 1 505 700 Tm (FY-2025) Tj
    /F1 8.5 Tf
    1 0 0 1 45 672 Tm (Cloud Software Subscriptions) Tj
    1 0 0 1 240 672 Tm (42,510) Tj
    1 0 0 1 305 672 Tm (46,280) Tj
    1 0 0 1 370 672 Tm (51,120) Tj
    1 0 0 1 435 672 Tm (58,440) Tj
    1 0 0 1 505 672 Tm (198,350) Tj
    1 0 0 1 45 647 Tm (Enterprise Licenses) Tj
    1 0 0 1 240 647 Tm (18,340) Tj
    1 0 0 1 305 647 Tm (17,900) Tj
    1 0 0 1 370 647 Tm (19,450) Tj
    1 0 0 1 435 647 Tm (22,100) Tj
    1 0 0 1 505 647 Tm (77,790) Tj
    1 0 0 1 45 622 Tm (Professional Consulting) Tj
    1 0 0 1 240 622 Tm (6,850) Tj
    1 0 0 1 305 622 Tm (7,120) Tj
    1 0 0 1 370 622 Tm (7,400) Tj
    1 0 0 1 435 622 Tm (8,250) Tj
    1 0 0 1 505 622 Tm (29,620) Tj
    1 0 0 1 45 597 Tm (Total Net Revenues) Tj
    1 0 0 1 240 597 Tm (67,700) Tj
    1 0 0 1 305 597 Tm (71,300) Tj
    1 0 0 1 370 597 Tm (77,970) Tj
    1 0 0 1 435 597 Tm (88,790) Tj
    1 0 0 1 505 597 Tm (305,760) Tj
    1 0 0 1 45 572 Tm (Cost of Revenues) Tj
    1 0 0 1 240 572 Tm (-18,400) Tj
    1 0 0 1 305 572 Tm (-19,150) Tj
    1 0 0 1 370 572 Tm (-20,500) Tj
    1 0 0 1 435 572 Tm (-22,800) Tj
    1 0 0 1 505 572 Tm (-80,850) Tj
    1 0 0 1 45 547 Tm (Gross Margin Profit) Tj
    1 0 0 1 240 547 Tm (49,300) Tj
    1 0 0 1 305 547 Tm (52,150) Tj
    1 0 0 1 370 547 Tm (57,470) Tj
    1 0 0 1 435 547 Tm (65,990) Tj
    1 0 0 1 505 547 Tm (224,910) Tj
    1 0 0 1 45 522 Tm (Research & Development) Tj
    1 0 0 1 240 522 Tm (-14,200) Tj
    1 0 0 1 305 522 Tm (-14,900) Tj
    1 0 0 1 370 522 Tm (-15,600) Tj
    1 0 0 1 435 522 Tm (-16,800) Tj
    1 0 0 1 505 522 Tm (-61,500) Tj
    1 0 0 1 45 497 Tm (Sales & Marketing) Tj
    1 0 0 1 240 497 Tm (-19,500) Tj
    1 0 0 1 305 497 Tm (-20,400) Tj
    1 0 0 1 370 497 Tm (-21,800) Tj
    1 0 0 1 435 497 Tm (-23,900) Tj
    1 0 0 1 505 497 Tm (-85,600) Tj
    1 0 0 1 45 472 Tm (Operating Income EBIT) Tj
    1 0 0 1 240 472 Tm (9,500) Tj
    1 0 0 1 305 472 Tm (10,550) Tj
    1 0 0 1 370 472 Tm (13,520) Tj
    1 0 0 1 435 472 Tm (18,190) Tj
    1 0 0 1 505 472 Tm (51,760) Tj
    1 0 0 1 45 447 Tm (Consolidated Net Income) Tj
    1 0 0 1 240 447 Tm (7,410) Tj
    1 0 0 1 305 447 Tm (8,230) Tj
    1 0 0 1 370 447 Tm (10,550) Tj
    1 0 0 1 435 447 Tm (14,190) Tj
    1 0 0 1 505 447 Tm (40,380) Tj
    ET
  `;
  const clean = stream.trim();
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj
4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
5 0 obj << /Length ${clean.length} >>
stream
${clean}
endstream
endobj
xref
0 6
0000000000 65535 f 
trailer << /Size 6 /Root 1 0 R >>
startxref
500
%%EOF`;
  return new TextEncoder().encode(pdf);
}

// Demo 3: 📑 Multi-Page Logistics Manifest (2 Pages - perfect for testing cuts & multi-page extraction!)
function createMultiPageDemoPdf() {
  const p1Stream = `
    BT
    /F1 12 Tf
    1 0 0 1 45 745 Tm (GLOBAL CARGO EXPRESS - OCEAN MANIFEST) Tj
    /F1 9 Tf
    1 0 0 1 45 730 Tm (Voyage Ref: GC-2026-04 | Page 1 of 2 (Items 1 - 8)) Tj
    ET
    q
    0.92 0.94 0.97 rg
    45 695 520 22 re f
    0.4 0.45 0.5 RG
    0.5 w
    45 450 520 267 re S
    45 695 m 565 695 l S
    45 665 m 565 665 l S
    45 635 m 565 635 l S
    45 605 m 565 605 l S
    45 575 m 565 575 l S
    45 545 m 565 545 l S
    45 515 m 565 515 l S
    45 485 m 565 485 l S
    155 450 m 155 717 l S
    260 450 m 260 717 l S
    390 450 m 390 717 l S
    470 450 m 470 717 l S
    Q
    BT
    /F1 9.5 Tf
    1 0 0 1 52 702 Tm (Container ID) Tj
    1 0 0 1 162 702 Tm (Bill of Lading) Tj
    1 0 0 1 268 702 Tm (Commodity Description) Tj
    1 0 0 1 398 702 Tm (Weight MT) Tj
    1 0 0 1 478 702 Tm (Destination) Tj
    /F1 8.5 Tf
    1 0 0 1 52 672 Tm (MSCU-740192) Tj 1 0 0 1 162 672 Tm (BL-80121) Tj 1 0 0 1 268 672 Tm (Auto Engine Parts) Tj 1 0 0 1 398 672 Tm (24.50) Tj 1 0 0 1 478 672 Tm (Rotterdam) Tj
    1 0 0 1 52 642 Tm (CMAU-209418) Tj 1 0 0 1 162 642 Tm (BL-80122) Tj 1 0 0 1 268 642 Tm (Precision Ball Bearings) Tj 1 0 0 1 398 642 Tm (18.20) Tj 1 0 0 1 478 642 Tm (Hamburg) Tj
    1 0 0 1 52 612 Tm (HLCU-938201) Tj 1 0 0 1 162 612 Tm (BL-80123) Tj 1 0 0 1 268 612 Tm (Solar PV Modules) Tj 1 0 0 1 398 612 Tm (26.80) Tj 1 0 0 1 478 612 Tm (Antwerp) Tj
    1 0 0 1 52 582 Tm (EGLV-410924) Tj 1 0 0 1 162 582 Tm (BL-80124) Tj 1 0 0 1 268 582 Tm (Industrial Valves) Tj 1 0 0 1 398 582 Tm (15.40) Tj 1 0 0 1 478 582 Tm (Le Havre) Tj
    1 0 0 1 52 552 Tm (ONEU-849102) Tj 1 0 0 1 162 552 Tm (BL-80125) Tj 1 0 0 1 268 552 Tm (Copper Cathodes) Tj 1 0 0 1 398 552 Tm (28.10) Tj 1 0 0 1 478 552 Tm (Genoa) Tj
    1 0 0 1 52 522 Tm (COSU-628419) Tj 1 0 0 1 162 522 Tm (BL-80126) Tj 1 0 0 1 268 522 Tm (Polymer Resins) Tj 1 0 0 1 398 522 Tm (22.00) Tj 1 0 0 1 478 522 Tm (Valencia) Tj
    1 0 0 1 52 492 Tm (SUDU-518290) Tj 1 0 0 1 162 492 Tm (BL-80127) Tj 1 0 0 1 268 492 Tm (Alloy Steel Bars) Tj 1 0 0 1 398 492 Tm (29.50) Tj 1 0 0 1 478 492 Tm (Felixstowe) Tj
    1 0 0 1 52 462 Tm (YMLU-394012) Tj 1 0 0 1 162 462 Tm (BL-80128) Tj 1 0 0 1 268 462 Tm (Electric Motors) Tj 1 0 0 1 398 462 Tm (17.30) Tj 1 0 0 1 478 462 Tm (Bremen) Tj
    1 0 0 1 45 425 Tm ([Continued on Page 2...]) Tj
    ET
  `.trim();

  const p2Stream = `
    BT
    /F1 12 Tf
    1 0 0 1 45 745 Tm (GLOBAL CARGO EXPRESS - OCEAN MANIFEST) Tj
    /F1 9 Tf
    1 0 0 1 45 730 Tm (Voyage Ref: GC-2026-04 | Page 2 of 2 (Items 9 - 16 & Totals)) Tj
    ET
    q
    0.92 0.94 0.97 rg
    45 695 520 22 re f
    0.4 0.45 0.5 RG
    0.5 w
    45 390 520 327 re S
    45 695 m 565 695 l S
    45 665 m 565 665 l S
    45 635 m 565 635 l S
    45 605 m 565 605 l S
    45 575 m 565 575 l S
    45 545 m 565 545 l S
    45 515 m 565 515 l S
    45 485 m 565 485 l S
    45 455 m 565 455 l S
    45 425 m 565 425 l S
    155 390 m 155 717 l S
    260 390 m 260 717 l S
    390 390 m 390 717 l S
    470 390 m 470 717 l S
    Q
    BT
    /F1 9.5 Tf
    1 0 0 1 52 702 Tm (Container ID) Tj
    1 0 0 1 162 702 Tm (Bill of Lading) Tj
    1 0 0 1 268 702 Tm (Commodity Description) Tj
    1 0 0 1 398 702 Tm (Weight MT) Tj
    1 0 0 1 478 702 Tm (Destination) Tj
    /F1 8.5 Tf
    1 0 0 1 52 672 Tm (MSCU-819203) Tj 1 0 0 1 162 672 Tm (BL-80129) Tj 1 0 0 1 268 672 Tm (Hydraulic Cylinders) Tj 1 0 0 1 398 672 Tm (21.40) Tj 1 0 0 1 478 672 Tm (Rotterdam) Tj
    1 0 0 1 52 642 Tm (CMAU-310928) Tj 1 0 0 1 162 642 Tm (BL-80130) Tj 1 0 0 1 268 642 Tm (Industrial Pumps) Tj 1 0 0 1 398 642 Tm (16.90) Tj 1 0 0 1 478 642 Tm (Hamburg) Tj
    1 0 0 1 52 612 Tm (HLCU-429105) Tj 1 0 0 1 162 612 Tm (BL-80131) Tj 1 0 0 1 268 612 Tm (Ceramic Insulators) Tj 1 0 0 1 398 612 Tm (23.80) Tj 1 0 0 1 478 612 Tm (Antwerp) Tj
    1 0 0 1 52 582 Tm (EGLV-908124) Tj 1 0 0 1 162 582 Tm (BL-80132) Tj 1 0 0 1 268 582 Tm (Textile Machinery) Tj 1 0 0 1 398 582 Tm (19.20) Tj 1 0 0 1 478 582 Tm (Le Havre) Tj
    1 0 0 1 52 552 Tm (ONEU-230918) Tj 1 0 0 1 162 552 Tm (BL-80133) Tj 1 0 0 1 268 552 Tm (Chemical Additives) Tj 1 0 0 1 398 552 Tm (25.10) Tj 1 0 0 1 478 552 Tm (Genoa) Tj
    1 0 0 1 52 522 Tm (COSU-748192) Tj 1 0 0 1 162 522 Tm (BL-80134) Tj 1 0 0 1 268 522 Tm (Rubber Compounds) Tj 1 0 0 1 398 522 Tm (20.50) Tj 1 0 0 1 478 522 Tm (Valencia) Tj
    1 0 0 1 52 492 Tm (SUDU-629104) Tj 1 0 0 1 162 492 Tm (BL-80135) Tj 1 0 0 1 268 492 Tm (Granite Slabs) Tj 1 0 0 1 398 492 Tm (31.20) Tj 1 0 0 1 478 492 Tm (Felixstowe) Tj
    1 0 0 1 52 462 Tm (YMLU-581903) Tj 1 0 0 1 162 462 Tm (BL-80136) Tj 1 0 0 1 268 462 Tm (Transformer Cores) Tj 1 0 0 1 398 462 Tm (18.70) Tj 1 0 0 1 478 462 Tm (Bremen) Tj
    1 0 0 1 52 432 Tm (Subtotal Page 2) Tj 1 0 0 1 162 432 Tm (-) Tj 1 0 0 1 268 432 Tm (8 Containers) Tj 1 0 0 1 398 432 Tm (176.80) Tj 1 0 0 1 478 432 Tm (European Ports) Tj
    1 0 0 1 52 402 Tm (Grand Total Manifest) Tj 1 0 0 1 162 402 Tm (-) Tj 1 0 0 1 268 402 Tm (16 Containers) Tj 1 0 0 1 398 402 Tm (358.50) Tj 1 0 0 1 478 402 Tm (All Destinations) Tj
    ET
  `.trim();

  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >> endobj
4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >> endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
6 0 obj << /Length ${p1Stream.length} >>
stream
${p1Stream}
endstream
endobj
7 0 obj << /Length ${p2Stream.length} >>
stream
${p2Stream}
endstream
endobj
xref
0 8
0000000000 65535 f
trailer << /Size 8 /Root 1 0 R >>
startxref
500
%%EOF`;
  return new TextEncoder().encode(pdf);
}

// Demo 4: 📷 Scanned Store Receipt (Pure Image Bitmap with NO text layer - perfect for testing OCR!)
async function createScannedOcrDemoPdf() {
  const c = document.createElement('canvas');
  c.width = 612;
  c.height = 792;
  const ctx = c.getContext('2d');

  const bgGrad = ctx.createLinearGradient(0, 0, 612, 792);
  bgGrad.addColorStop(0, '#f9f7f1');
  bgGrad.addColorStop(0.5, '#f5f1e8');
  bgGrad.addColorStop(1, '#f2ece0');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 612, 792);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.03)';
  ctx.fillRect(0, 0, 15, 792);
  ctx.fillRect(597, 0, 15, 792);
  ctx.fillRect(0, 0, 612, 12);
  ctx.fillRect(0, 780, 612, 12);

  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 15px -apple-system, sans-serif';
  ctx.fillText('METRO INDUSTRIAL SUPPLY & HARDWARE', 45, 60);

  ctx.font = '11px -apple-system, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('COMMERCIAL TAX INVOICE / DELIVERY RECEIPT', 45, 80);
  ctx.fillText('Invoice #: INV-2026-9041   |   Date: 19-Nov-2026   |   Terms: Net 30 Days', 45, 100);
  ctx.fillText('Billed To: Titan Heavy Infrastructure Ltd, Plant Unit 4', 45, 118);

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(45, 140, 522, 28);
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(45, 140, 522, 240);

  const colX = [45, 135, 335, 395, 475, 567];
  for (let i = 1; i < colX.length - 1; i++) {
    ctx.beginPath();
    ctx.moveTo(colX[i], 140);
    ctx.lineTo(colX[i], 380);
    ctx.stroke();
  }

  ctx.font = 'bold 10px -apple-system, sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('ITEM CODE', 52, 158);
  ctx.fillText('DESCRIPTION', 142, 158);
  ctx.fillText('QTY', 348, 158);
  ctx.fillText('RATE USD', 405, 158);
  ctx.fillText('AMOUNT USD', 485, 158);

  const items = [
    ['ITM-401', 'High-Tensile Steel Hex Bolts M12', '15', '24.50', '367.50'],
    ['ITM-512', 'Hydraulic Hose Assembly 1/2in 10m', '4', '85.00', '340.00'],
    ['ITM-620', 'Industrial Safety Goggles UV400', '50', '6.20', '310.00'],
    ['ITM-735', 'Pneumatic Impact Wrench 1/2in', '2', '145.00', '290.00'],
    ['ITM-844', 'Heavy-Duty Grease Cartridge 400g', '30', '7.80', '234.00'],
    ['ITM-956', 'Synthetic Air Compressor Oil 5L', '6', '38.00', '228.00'],
    ['ITM-990', 'Polyurethane Gasket Sheet 3mm', '8', '21.50', '172.00']
  ];

  ctx.font = '10px monospace';
  ctx.fillStyle = '#1e293b';
  let rowY = 168;

  items.forEach((row) => {
    rowY += 28;
    ctx.beginPath();
    ctx.moveTo(45, rowY - 14);
    ctx.lineTo(567, rowY - 14);
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();

    ctx.fillText(row[0], 52, rowY);
    ctx.fillText(row[1], 142, rowY);
    ctx.fillText(row[2], 350, rowY);
    ctx.fillText(row[3], 410, rowY);
    ctx.fillText(row[4], 488, rowY);
  });

  ctx.font = 'bold 11px -apple-system, sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('Subtotal:', 395, 410);
  ctx.fillText('$1,941.50', 485, 410);

  ctx.font = '10px -apple-system, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Sales Tax (7.5%):', 395, 428);
  ctx.fillText('$145.61', 485, 428);

  ctx.font = 'bold 12px -apple-system, sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('TOTAL DUE:', 395, 452);
  ctx.fillText('$2,087.11', 485, 452);

  const imgData = ctx.getImageData(0, 0, 612, 792);
  const px = imgData.data;
  for (let i = 0; i < px.length; i += 40) {
    const noise = (Math.random() - 0.5) * 8;
    px[i] += noise;
    px[i + 1] += noise;
    px[i + 2] += noise;
  }
  ctx.putImageData(imgData, 0, 0);

  return await canvasToPdfBuffer(c, 612, 792);
}

// Demo 5: 🦓 Zebra-Striped Multi-Line Table (Alternating Row Background Colors)
function createZebraDemoPdf() {
  const stream = `
    BT
    /F1 12 Tf
    1 0 0 1 45 745 Tm (METRO LOGISTICS & FREIGHT CO.) Tj
    /F1 9 Tf
    1 0 0 1 45 730 Tm (Dispatch Register - Alternating Row Shading with Multi-Line Descriptions) Tj
    ET
    q
    0.15 0.23 0.35 rg
    45 688 522 22 re f
    Q
    BT
    /F1 9 Tf
    1 1 1 rg
    1 0 0 1 52 695 Tm (Shipment ID) Tj
    1 0 0 1 135 695 Tm (Consignee & Delivery Notes) Tj
    1 0 0 1 395 695 Tm (Status) Tj
    1 0 0 1 490 695 Tm (Amount) Tj
    ET
    q
    0.93 0.95 0.98 rg
    45 648 522 36 re f
    45 574 522 36 re f
    45 500 522 36 re f
    Q
    BT
    /F1 8.5 Tf
    0 0 0 rg
    1 0 0 1 52 670 Tm (SHP-1001) Tj
    1 0 0 1 135 670 Tm (Apex Retail Hub - North Dock) Tj
    1 0 0 1 135 658 Tm (24 Pallets / Fragile Electronics) Tj
    1 0 0 1 395 670 Tm (Delivered) Tj
    1 0 0 1 490 670 Tm ($4,250.00) Tj

    1 0 0 1 52 632 Tm (SHP-1002) Tj
    1 0 0 1 135 632 Tm (Beacon Pharma Warehouse B2) Tj
    1 0 0 1 135 620 Tm (Cold Chain 2-8C / Priority) Tj
    1 0 0 1 395 632 Tm (In Transit) Tj
    1 0 0 1 490 632 Tm ($6,820.00) Tj

    1 0 0 1 52 596 Tm (SHP-1003) Tj
    1 0 0 1 135 596 Tm (Crestline Hardware Supply) Tj
    1 0 0 1 135 584 Tm (12 Crates / Forklift Required) Tj
    1 0 0 1 395 596 Tm (Delivered) Tj
    1 0 0 1 490 596 Tm ($2,190.00) Tj

    1 0 0 1 52 558 Tm (SHP-1004) Tj
    1 0 0 1 135 558 Tm (Delta Foods Regional Depot) Tj
    1 0 0 1 135 546 Tm (Dry Goods / Gate 4 Appointment) Tj
    1 0 0 1 395 558 Tm (Pending) Tj
    1 0 0 1 490 558 Tm ($3,410.00) Tj

    1 0 0 1 52 522 Tm (SHP-1005) Tj
    1 0 0 1 135 522 Tm (Evergreen Solar Components) Tj
    1 0 0 1 135 510 Tm (18 Inverter Units / Insured) Tj
    1 0 0 1 395 522 Tm (Delivered) Tj
    1 0 0 1 490 522 Tm ($9,540.00) Tj
    ET
  `;
  const clean = stream.trim();
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj
4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
5 0 obj << /Length ${clean.length} >>
stream
${clean}
endstream
endobj
xref
0 6
0000000000 65535 f 
trailer << /Size 6 /Root 1 0 R >>
startxref
500
%%EOF`;
  return new TextEncoder().encode(pdf);
}

// Unified Demo Loader
async function loadDemo(type = 'lattice') {
  try {
    if (store.getState().builtinParser) {
      store.dispatch({ type: 'SET_BUILTIN_PARSER', payload: null });
    }
    if (type === 'lattice') {
      await loadPDF(createLatticeDemoPdf(), 'Demo_Warehouse_Lattice.pdf');
      store.dispatch({ type: 'SET_MODE', payload: 'lattice' });
      showToast('Loaded Sample 1: Bordered Grid Table (Lattice Mode)');
    } else if (type === 'stream') {
      await loadPDF(createStreamDemoPdf(), 'Demo_Operating_Statement_Stream.pdf');
      store.dispatch({ type: 'SET_MODE', payload: 'stream' });
      showToast('Loaded Sample 2: Borderless Financial Report (Stream Mode)');
    } else if (type === 'multipage') {
      await loadPDF(createMultiPageDemoPdf(), 'Demo_Ocean_Manifest_2Pages.pdf');
      store.dispatch({ type: 'SET_MODE', payload: 'stream' });
      showToast('Loaded Sample 3: Multi-Page Manifest (2 Pages - Test Cuts & Merge!)');
    } else if (type === 'ocr') {
      const pdfBuffer = await createScannedOcrDemoPdf();
      await loadPDF(pdfBuffer, 'Demo_Scanned_Receipt_OCR.pdf');
      store.dispatch({ type: 'SET_MODE', payload: 'stream' });
      showToast('📷 Scanned image loaded (no digital text). Click 🔍 OCR to recognize table!');
    } else if (type === 'zebra') {
      await loadPDF(createZebraDemoPdf(), 'Demo_Zebra_Striped_MultiLine.pdf');
      store.dispatch({ type: 'SET_MODE', payload: 'stream' });
      showToast('Loaded Sample 5: Zebra-Striped Multi-Line Table (Alt Row Color Detection)');
    }
  } catch (err) {
    console.error('Demo loading error:', err);
    showToast('Error loading demo: ' + err.message, 'error');
  }
}

// --- Lit-HTML Components ---

// --- Libadwaita Lit-HTML Components ---

function renderBuiltinParserMenu(state) {
  const selected = state.builtinParser || "";
  const label = selected && TABULA_PARSERS[selected]
    ? `Parser: ${TABULA_PARSERS[selected].label}`
    : "Parser: None";
  const items = html`
    ${lwMenuSection("Built-in Parser", html`
      ${TABULA_PARSER_OPTIONS.map((opt) =>
        lwMenuRadioItem(
          opt.label,
          selected === opt.value,
          () => applyBuiltinParser(opt.value || null)
        )
      )}
    `)}
  `;
  return lwMenuButton(label, items, {
    placement: "bottom-end",
    buttonClass: "btn btn-secondary btn-sm",
    icon: iconFileSpreadsheet(15),
  });
}

const Toolbar = (state, dispatch) => html`
  ${lwCard(lwToolbar({
    left: html`
      <label class="btn btn-primary btn-sm cursor-pointer inline-flex items-center gap-1.5" title="Open one or multiple PDF/Image files, or drop files anywhere">
        ${iconFolderOpen(15)}
        <span>Open PDF / Image</span>
        <input
          type="file"
          multiple
          accept="application/pdf,image/png,image/jpeg,image/webp,.json,application/json"
          style="display: none;"
          @change=${(e) => {
            if (e.target.files && e.target.files.length > 0) {
              handleUploadedFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />
      </label>
      <span class="file-pill" title="${state.fileName}">${state.fileName}</span>
      ${lwToolbarDivider()}
      ${lwSegmentedControl([
        {
          label: "Lattice",
          active: state.mode === "lattice",
          onClick: () => {
            clearBuiltinParserForManualEdit();
            dispatch({ type: "SET_MODE", payload: "lattice", user: true });
            runExtraction();
          },
        },
        {
          label: "Stream",
          active: state.mode === "stream",
          onClick: () => {
            dispatch({ type: "SET_MODE", payload: "stream", user: true });
            runExtraction();
          },
        },
      ], "176px")}
      ${lwSegmentedControl([
        {
          label: `Page ${state.currentPage}`,
          active: state.scope === "page",
          onClick: () => {
            dispatch({ type: "SET_SCOPE", payload: "page" });
            runExtraction();
          },
        },
        {
          label: `All (${state.numPages})`,
          active: state.scope === "file",
          onClick: () => {
            dispatch({ type: "SET_SCOPE", payload: "file" });
            runExtraction();
          },
        },
      ], "168px")}
    `,
    right: html`
      ${renderBuiltinParserMenu(state)}
      ${lwMenuButton(
        "More",
        html`
          ${lwMenuItem("Sample Documents", () => dispatch({ type: "OPEN_MODAL", payload: "demos" }), false, iconFlaskConical(15))}
          ${lwMenuItem("Advanced Settings", () => dispatch({ type: "OPEN_MODAL", payload: "advanced" }), false, iconSlidersHorizontal(15))}
          ${lwMenuSeparator()}
          ${lwMenuItem("Help & Shortcuts", () => dispatch({ type: "OPEN_MODAL", payload: "info" }), false, iconInfo(15))}
        `,
        { placement: "bottom-end", buttonClass: "btn btn-secondary btn-sm" }
      )}
      <button
        class="btn btn-success btn-sm inline-flex items-center gap-1.5"
        @click=${() => runExtraction()}
      >
        ${iconTable(15)}
        <span>Extract Table</span>
      </button>
    `,
  }))}
`;

const UtilityPane = (state, dispatch) => html`
  <div class="space-y-4">
    ${lwGroup("Extraction Options", lwCard(html`
      ${lwRow(
        "Built-in Parser",
        state.builtinParser && TABULA_PARSERS[state.builtinParser]
          ? TABULA_PARSERS[state.builtinParser].description
          : "Auto-layout for SAP FBL1N or Tally ledger PDFs",
        renderBuiltinParserMenu(state)
      )}
      ${lwRow(
        "Prune Empty Cols",
        "Remove blank columns",
        html`
          <input
            type="checkbox"
            class="nd-switch"
            .checked=${state.pruneEmptyCols}
            @change=${(e) => {
              dispatch({ type: "SET_PRUNE_COLS", payload: e.target.checked });
              runExtraction();
            }}
          />
        `
      )}
      ${lwRow(
        "Debug Bounds",
        "Show boxes & cut lines",
        html`
          <input
            type="checkbox"
            class="nd-switch"
            .checked=${state.showBounds}
            @change=${(e) => {
              dispatch({ type: "SET_SHOW_BOUNDS", payload: e.target.checked });
              drawDebugOverlay();
            }}
          />
        `
      )}
      ${state.mode === "stream" ? lwRow(
        "Alt Row Colors",
        "Group multi-line zebra rows",
        html`
          <input
            type="checkbox"
            class="nd-switch"
            .checked=${state.detectRowBands}
            @change=${(e) => {
              dispatch({ type: "SET_DETECT_ROW_BANDS", payload: e.target.checked });
              runExtraction();
            }}
          />
        `
      ) : ""}
      ${state.mode === "stream" ? lwRow(
        "Merge Wrapped Rows",
        "Join continuation lines into narration",
        html`
          <input
            type="checkbox"
            class="nd-switch"
            .checked=${state.mergeWrappedRows}
            @change=${(e) => {
              dispatch({ type: "SET_MERGE_WRAPPED_ROWS", payload: e.target.checked });
              runExtraction();
            }}
          />
        `
      ) : ""}
      ${state.mode === "stream" ? lwRow(
        "Y-Gap Tolerance",
        "Row clustering (pt)",
        html`
          <input
            type="number"
            min="1"
            max="15"
            .value=${state.yTolerance}
            style="width: 64px; text-align: center; padding: 4px 6px;"
            @change=${(e) => {
              dispatch({ type: "SET_Y_TOLERANCE", payload: parseFloat(e.target.value) || 6 });
              runExtraction();
            }}
          />
        `
      ) : ""}
    `))}

    ${lwGroup("Crop & Cut Templates (JSON)", lwCard(html`
      ${lwRow(
        "Global Template",
        (globalCropArea || globalColumnDividers) ? "Active across pages & batch" : "Not applied globally yet",
        html`
          <button class="btn btn-secondary btn-sm inline-flex items-center gap-1.5" @click=${applyCurrentAsGlobal}>
            ${iconSave(14)}
            <span>Apply All</span>
          </button>
        `
      )}
      ${lwRow(
        "Export Template",
        "Save crop box & column cuts as JSON",
        html`
          <button class="btn btn-secondary btn-sm inline-flex items-center gap-1.5" @click=${exportTemplateJson}>
            ${iconFileDown(14)}
            <span>Export</span>
          </button>
        `
      )}
      ${lwRow(
        "Import Template",
        "Load saved JSON crop & cut config",
        html`
          <label class="btn btn-secondary btn-sm cursor-pointer inline-flex items-center gap-1.5">
            ${iconFileUp(14)}
            <span>Import</span>
            <input
              type="file"
              accept=".json,application/json"
              style="display: none;"
              @change=${(e) => {
                const f = e.target.files && e.target.files[0];
                if (f) importTemplateFile(f);
                e.target.value = "";
              }}
            />
          </label>
        `
      )}
    `))}

    ${lwGroup("Tuning & Samples", lwCard(html`
      ${lwRow(
        "Advanced Settings",
        "Lattice, Stream & OCR",
        html`
          <button
            class="btn btn-secondary btn-sm"
            @click=${() => dispatch({ type: "OPEN_MODAL", payload: "advanced" })}
          >
            Configure
          </button>
        `
      )}
      ${lwRow(
        "Manual ROI Bounds",
        `Page ${state.currentPage} coordinates`,
        html`
          <button
            class="btn btn-secondary btn-sm"
            @click=${() => dispatch({ type: "OPEN_MODAL", payload: "manualBounds" })}
          >
            Edit
          </button>
        `
      )}
      ${lwRow(
        "Sample Documents",
        "Test Lattice, Stream & OCR",
        html`
          <button
            class="btn btn-secondary btn-sm"
            @click=${() => dispatch({ type: "OPEN_MODAL", payload: "demos" })}
          >
            Browse
          </button>
        `
      )}
      ${lwRow(
        "About Tabula",
        "Features & shortcuts",
        html`
          <button
            class="btn btn-flat btn-sm"
            @click=${() => dispatch({ type: "OPEN_MODAL", payload: "info" })}
          >
            Info
          </button>
        `
      )}
    `))}
  </div>
`;

const OcrBanner = (progress) => {
  if (!progress) return "";
  return html`
    <div class="ocr-banner">
      <div class="flex justify-between font-semibold">
        <span>${progress.text}</span>
        <span>${progress.pct}%</span>
      </div>
      <div class="ocr-bar-bg">
        <div class="ocr-bar-fill" style="width: ${progress.pct}%;"></div>
      </div>
    </div>
  `;
};

const DocumentViewport = (state, dispatch) => {
  const isPageOverridden = !!pageOverrideFlags[state.currentPage];
  const hasGlobalTemplate = !!(globalColumnDividers || globalCropArea);

  const canvasToolsMenu = html`
    ${lwMenuSection("Text Recognition", html`
      ${lwMenuItem(state.ocrActive ? "Re-run OCR" : "Run OCR (Scanned Page)", () => runOcrEngine(), false, iconScanText(15))}
      ${state.ocrActive ? lwMenuItem("Clear OCR Data", () => {
        rawPageTextItems = null;
        dispatch({ type: "CLEAR_OCR" });
        showToast("Reverted to native PDF text layer.");
        renderPage(state.currentPage);
      }, false, iconX(15)) : ""}
    `)}
    ${lwMenuSeparator()}
    ${lwMenuSection("Region & Cuts", html`
      ${lwMenuItem("Manual Bounds…", () => dispatch({ type: "OPEN_MODAL", payload: "manualBounds" }), false, iconCrop(15))}
      ${lwMenuItem("Reset Crop Area", () => {
        clearBuiltinParserForManualEdit();
        delete pageCropAreas[state.currentPage];
        updateCropBoxVisual();
        runExtraction();
      }, false, iconRotateCcw(15))}
    `)}
    ${lwMenuSeparator()}
    ${lwMenuSection("Template", html`
      ${lwMenuItem("Apply to All Pages", applyCurrentAsGlobal, false, iconLayers(15))}
      ${isPageOverridden ? lwMenuItem("Revert Page to Template", resetCurrentPageToGlobal, false, iconRotateCcw(15)) : ""}
    `)}
  `;

  return lwCard(html`
    <div class="panel-card">
      <div class="card-panel-header">
        <div class="panel-title">
          <span>Document Viewport</span>
          ${state.ocrActive ? html`<span class="value-badge value-badge-warn">OCR</span>` : ""}
          ${isPageOverridden ? html`
            <span class="value-badge value-badge-warn" title="This page has customized column cuts or crop box differing from template">Page Override</span>
          ` : (hasGlobalTemplate ? html`
            <span class="value-badge value-badge-success" title="Using template applied to all pages">All-Pages Template</span>
          ` : "")}
        </div>

        <div class="flex items-center gap-1.5 flex-wrap">
          <button
            class="btn btn-secondary btn-sm inline-flex items-center gap-1.5"
            title="Auto-detect table bounding box on this page"
            @click=${() => {
              clearBuiltinParserForManualEdit();
              pageCropAreas[state.currentPage] = autoDetectTableArea(rawPageTextItems);
              updateCropBoxVisual();
              runExtraction();
            }}
          >
            ${iconCrop(14)}
            <span>Auto Crop</span>
          </button>
          <button
            class="btn btn-sm inline-flex items-center gap-1.5 ${state.isEditCutsMode ? "btn-warning" : "btn-secondary"}"
            title="Click on table to add a vertical divider, drag to move, right-click/double-click to delete"
            @click=${() => {
              const next = !state.isEditCutsMode;
              dispatch({ type: "SET_EDIT_CUTS", payload: next });
              if (next) showToast("Edit Cuts ON: Click anywhere on table to add a vertical line divider.");
              drawDebugOverlay();
            }}
          >
            ${iconScissors(14)}
            <span>${state.isEditCutsMode ? "Cuts: ON" : "Cuts"}</span>
          </button>

          ${lwMenuButton("Tools", canvasToolsMenu, {
            placement: "bottom-end",
            buttonClass: "btn btn-secondary btn-sm",
          })}
        </div>
      </div>

      ${state.ocrResultMeta ? html`
        <div class="px-3 py-1.5 bg-emerald-50 border-b border-[var(--adw-card-border)] text-xs flex items-center justify-between gap-2">
          <span class="ocr-active-pill">
            <span>●</span> OCR Active: ${state.ocrResultMeta.wordCount} words (${state.ocrResultMeta.avgConfidence}% avg conf) · ${state.ocrResultMeta.elapsed}s · ${state.ocrResultMeta.preprocess}
          </span>
          <span style="color: var(--text-muted);">Scope: ${state.ocrResultMeta.scope}</span>
        </div>
      ` : ""}

      ${canvasViewer({
        content: html`
          <canvas id="pdfCanvas"></canvas>
          <canvas id="overlayCanvas"></canvas>
          <div id="cropBox" style="display: none;">
            <div class="crop-handle crop-handle-nw" data-handle="nw"></div>
            <div class="crop-handle crop-handle-n" data-handle="n"></div>
            <div class="crop-handle crop-handle-ne" data-handle="ne"></div>
            <div class="crop-handle crop-handle-w" data-handle="w"></div>
            <div class="crop-handle crop-handle-e" data-handle="e"></div>
            <div class="crop-handle crop-handle-sw" data-handle="sw"></div>
            <div class="crop-handle crop-handle-s" data-handle="s"></div>
            <div class="crop-handle crop-handle-se" data-handle="se"></div>
          </div>
        `,
        zoom: state.scale,
        defaultZoom: 1,
        minZoom: 0.25,
        maxZoom: 3,
        step: 0.1,
        page: state.currentPage,
        pageCount: state.numPages,
        onPageChange: (p) => {
          dispatch({ type: "SET_PAGE", payload: p });
          renderPage(p);
        },
        onZoomChange: (nextZoom) => {
          if (nextZoom === "fit") {
            dispatch({ type: "SET_SCALE", payload: store.getState().scale, fitMode: true });
            renderPage(store.getState().currentPage);
            return;
          }
          const scale = typeof nextZoom === "number" ? nextZoom : 1;
          dispatch({ type: "SET_SCALE", payload: scale, fitMode: false });
          renderPage(store.getState().currentPage);
        },
        showFit: true,
        showReset: false,
        scaleContent: false,
        stageId: "viewportWrap",
        frameId: "canvasWrapper",
        stageClass: "viewport-container",
        frameStyle: "overflow:visible;border:none;",
        ariaLabel: "PDF document page preview",
      })}
    </div>
  `);
};

const ExtractedTablePanel = (state, dispatch) => {
  const data = state.tableData || [];
  const hasData = data.length > 0;
  const totalRows = data.length;
  const numCols = hasData && data[0] ? data[0].length : 0;
  const visibleData = data.slice(0, state.visibleRowsLimit);
  const baseName = (state.fileName || "table").replace(/\.[^/.]+$/, "");
  const scopeSuffix = state.scope === "page" ? `page${state.currentPage}` : "full_document";
  const downloadBaseName = `${baseName}_${scopeSuffix}`;
  const downloadLabel = state.scope === "page" ? `Download (P${state.currentPage})` : "Download (All)";

  return lwCard(html`
    <div class="panel-card">
      <div class="card-panel-header">
        <div class="panel-title flex-wrap">
          <span>Extracted Data</span>
          ${hasData ? html`
            <span class="value-badge">
              ${totalRows} Rows × ${numCols} Cols
            </span>
          ` : ""}
          ${hasData && state.colTypes && state.colTypes.length > 0 ? html`
            <div class="flex gap-1">
              ${state.colTypes.map((type, idx) => html`
                <span class="value-badge" style="font-size: 0.65rem; padding: 1px 6px;" title="Column ${idx + 1}: ${type}">
                  ${type === 'currency' ? '$' : type === 'date' ? 'Date' : type === 'integer' ? '#' : type === 'number' ? '1.5' : 'A'}
                </span>
              `)}
            </div>
          ` : ""}
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          ${copySplitButton(data, {
            label: "Copy",
            defaultFormat: "tsv",
            formats: ["tsv", "csv", "json"],
            variant: "secondary",
            disabled: !hasData,
          })}
          ${downloadSplitButton(data, {
            label: downloadLabel,
            filename: downloadBaseName,
            sheetName: scopeSuffix,
            defaultFormat: "xlsx",
            formats: ["xlsx", "csv", "tsv", "json"],
            variant: "primary",
            disabled: !hasData,
          })}
        </div>
      </div>

      <div class="table-viewport">
        ${!hasData ? lwStatusPage(
          "",
          "No Table Extracted Yet",
          "Click Extract Table, drag a selection box on the PDF, or switch between Lattice & Stream modes.",
          html`
            <button class="btn btn-primary btn-pill" @click=${() => runExtraction()}>
              Extract Table
            </button>
          `
        ) : html`
          <table class="extracted-table">
            <thead>
              <tr>
                ${data[0].map((header, idx) => html`<th>${header || `Col ${idx + 1}`}</th>`)}
              </tr>
            </thead>
            <tbody>
              ${visibleData.slice(1).map(row => html`
                <tr>
                  ${row.map(cell => {
                    const isNum = /^[\d,.\s%-]+$/.test((cell || "").trim()) && (cell || "").trim().length > 0;
                    return html`<td class="${isNum ? "num" : ""}">${cell || "-"}</td>`;
                  })}
                </tr>
              `)}
            </tbody>
          </table>

          ${totalRows > state.visibleRowsLimit ? html`
            <div class="flex justify-between items-center p-3 border-t border-[var(--adw-card-border)] mt-2">
              <span class="text-xs" style="color: var(--text-muted);">
                Showing ${state.visibleRowsLimit} of ${totalRows} rows
              </span>
              <div class="flex gap-2">
                <button
                  class="btn btn-secondary btn-sm"
                  @click=${() => dispatch({ type: "SET_VISIBLE_ROWS", payload: state.visibleRowsLimit + 50 })}
                >
                  Show More (+50)
                </button>
                <button
                  class="btn btn-primary btn-sm"
                  @click=${() => dispatch({ type: "SET_VISIBLE_ROWS", payload: totalRows })}
                >
                  Show All
                </button>
              </div>
            </div>
          ` : ""}
        `}
      </div>
    </div>
  `);
};

const InfoModal = (dispatch) => html`
  <div class="modal-backdrop" @click=${(e) => { if (e.target.classList.contains("modal-backdrop")) dispatch({ type: "CLOSE_MODAL" }); }}>
    <div class="adw-modal" style="max-width: 700px;">
      <div class="modal-header">
        <h3>About Tabula Table Extractor</h3>
        <button class="btn btn-flat btn-sm" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>✕</button>
      </div>
      <div class="modal-body" style="font-size: 0.85rem;">
        <p class="text-sm" style="color: var(--text-muted);">
          Client-side PDF table extraction engine for converting bordered, borderless, and scanned tables into Excel or CSV.
        </p>

        ${lwGroup("Capabilities", lwCard(html`
          ${lwRow("Lattice Extraction", "Detects physical vector lines and ruling borders inside the PDF to form an exact grid matrix.")}
          ${lwRow("Stream Extraction", "Uses whitespace gutter detection to split multi-column text streams without ruling lines.")}
          ${lwRow("Multi-Page Recognition", "Extract tables across all pages with automatic column alignment and header deduplication.")}
          ${lwRow("Built-in Tesseract OCR", "Extracts data from scanned or rasterized image PDFs with image preprocessing.")}
          ${lwRow("Interactive ROI & Cuts", "Drag to select a region of interest. In Stream mode, use Cuts to add, move, or delete column dividers.")}
          ${lwRow("Direct Excel & CSV Export", "Export instantly to .xlsx via SheetJS, copy as JSON/TSV/CSV, or download raw files.")}
        `))}

        ${lwGroup("Keyboard Shortcuts (PC)", lwCard(html`
          <div class="p-4 grid grid-cols-2 gap-3">
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Cuts Mode</strong>
              <span class="block text-xs">Click ✂️ Cuts button to enter cut-editing mode</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Alt + Click</strong>
              <span class="block text-xs">Add a column cut without entering cuts mode</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Alt + Drag on cut</strong>
              <span class="block text-xs">Move an existing column divider</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Alt + Double-click</strong>
              <span class="block text-xs">Remove a column cut</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Alt + Right-click</strong>
              <span class="block text-xs">Remove a column cut (context menu)</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Shift / Ctrl</strong>
              <span class="block text-xs">Also work as Alt for cut shortcuts</span>
            </div>
          </div>
        `))}

        ${lwGroup("👆 Touchscreen Gestures", lwCard(html`
          <div class="p-4 grid grid-cols-2 gap-3">
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Long press on table</strong>
              <span class="block text-xs">Add a column cut at that position (~600ms hold)</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Double-tap on cut</strong>
              <span class="block text-xs">Remove an existing column cut</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">Drag on cut divider</strong>
              <span class="block text-xs">Move the column divider left/right</span>
            </div>
            <div>
              <strong class="block text-xs mb-1" style="color: var(--text-muted);">✂️ Cuts button</strong>
              <span class="block text-xs">Enter/exit cut-editing mode for precise control</span>
            </div>
          </div>
          <p class="text-xs mt-2" style="color: var(--text-muted);">
            On touchscreens, hold your finger on the table area to add a cut, or double-tap an existing cut divider to remove it.
          </p>
        `))}
      </div>
      <div class="modal-footer">
        <button class="btn btn-primary" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>Got it</button>
      </div>
    </div>
  </div>
`;

const ManualBoundsModal = (state, dispatch) => {
  const pageNum = state.currentPage;
  const crop = pageCropAreas[pageNum] || { x1: 0, x2: 612, y1: 0, y2: 792 };

  const apply = () => {
    const x1 = parseFloat(document.getElementById("mbX1").value) || 0;
    const x2 = parseFloat(document.getElementById("mbX2").value) || 612;
    const y1 = parseFloat(document.getElementById("mbY1").value) || 0;
    const y2 = parseFloat(document.getElementById("mbY2").value) || 792;
    clearBuiltinParserForManualEdit();
    pageCropAreas[pageNum] = { x1: Math.min(x1, x2), x2: Math.max(x1, x2), y1: Math.min(y1, y2), y2: Math.max(y1, y2) };
    dispatch({ type: "CLOSE_MODAL" });
    updateCropBoxVisual();
    runExtraction();
    showToast(`Applied manual ROI bounds to Page ${pageNum}!`);
  };

  return html`
    <div class="modal-backdrop" @click=${(e) => { if (e.target.classList.contains("modal-backdrop")) dispatch({ type: "CLOSE_MODAL" }); }}>
      <div class="adw-modal" style="max-width: 420px;">
        <div class="modal-header">
          <h3>⚙️ Manual Bounds (Page ${pageNum})</h3>
          <button class="btn btn-flat btn-sm" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>✕</button>
        </div>
        <div class="modal-body">
          <p class="text-xs" style="color: var(--text-muted);">
            Set explicit PDF point coordinates (72 points per inch) for Page ${pageNum}.
          </p>
          ${lwCard(html`
            <div class="p-4 grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">X1 (Left)</label>
                <input id="mbX1" type="number" .value=${Math.round(crop.x1)} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">X2 (Right)</label>
                <input id="mbX2" type="number" .value=${Math.round(crop.x2)} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Y1 (Bottom)</label>
                <input id="mbY1" type="number" .value=${Math.round(crop.y1)} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Y2 (Top)</label>
                <input id="mbY2" type="number" .value=${Math.round(crop.y2)} class="w-full" />
              </div>
            </div>
          `)}
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-sm" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>Cancel</button>
          <button class="btn btn-primary btn-sm" @click=${apply}>Apply Bounds</button>
        </div>
      </div>
    </div>
  `;
};

const DemoSelectorModal = (state, dispatch) => {
  const select = (type) => {
    dispatch({ type: "CLOSE_MODAL" });
    loadDemo(type);
  };

  return html`
    <div class="modal-backdrop" @click=${(e) => { if (e.target.classList.contains("modal-backdrop")) dispatch({ type: "CLOSE_MODAL" }); }}>
      <div class="adw-modal" style="max-width: 640px;">
        <div class="modal-header">
          <h3>⚡ Choose a Sample Document</h3>
          <button class="btn btn-flat btn-sm" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>✕</button>
        </div>
        <div class="modal-body">
          <p class="text-xs" style="color: var(--text-muted);">
            Select a sample business document to test Lattice, Stream, multi-page cuts, and OCR:
          </p>

          <div class="demo-grid">
            <div class="demo-card" @click=${() => select("lattice")}>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-sm">📊 1. Grid Inventory</span>
                <span class="value-badge">Lattice</span>
              </div>
              <p class="text-xs leading-relaxed" style="color: var(--text-muted);">
                Generic Warehouse Inventory Summary with full grid borders, 4 columns, rates, quantities, and totals.
              </p>
              <button class="btn btn-primary btn-sm mt-auto">Load Lattice Demo</button>
            </div>

            <div class="demo-card" @click=${() => select("stream")}>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-sm">🌊 2. Financial Report</span>
                <span class="value-badge value-badge-success">Stream</span>
              </div>
              <p class="text-xs leading-relaxed" style="color: var(--text-muted);">
                Consolidated Quarterly Statement with 6 columns separated by whitespace gutters without ruling lines.
              </p>
              <button class="btn btn-secondary btn-sm mt-auto">Load Stream Demo</button>
            </div>

            <div class="demo-card" @click=${() => select("multipage")}>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-sm">📑 3. Multi-Page Manifest</span>
                <span class="value-badge">2 Pages</span>
              </div>
              <p class="text-xs leading-relaxed" style="color: var(--text-muted);">
                Ocean Cargo Logistics Manifest across 2 pages. Ideal for testing Apply All and page overrides.
              </p>
              <button class="btn btn-secondary btn-sm mt-auto">Load Multi-Page</button>
            </div>

            <div class="demo-card" @click=${() => select("ocr")}>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-sm">📷 4. Scanned Receipt</span>
                <span class="value-badge value-badge-warn">OCR</span>
              </div>
              <p class="text-xs leading-relaxed" style="color: var(--text-muted);">
                High-resolution scanned receipt image with no digital text layer. Tests Otsu preprocessing and Tesseract OCR.
              </p>
              <button class="btn btn-warning btn-sm mt-auto">Load OCR Demo</button>
            </div>

            <div class="demo-card" @click=${() => select("zebra")}>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-sm">🦓 5. Zebra-Striped Table</span>
                <span class="value-badge value-badge-success">Alt Rows</span>
              </div>
              <p class="text-xs leading-relaxed" style="color: var(--text-muted);">
                Multi-line dispatch table with alternating row background colors and no grid lines. Tests row band detection.
              </p>
              <button class="btn btn-secondary btn-sm mt-auto">Load Zebra Demo</button>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-sm" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>Close</button>
        </div>
      </div>
    </div>
  `;
};

const AdvancedSettingsModal = (state, dispatch) => {
  const adv = state.advanced || DEFAULT_ADVANCED;

  const resetDefaults = () => {
    dispatch({
      type: "SET_ADVANCED_SETTINGS",
      payload: { ...DEFAULT_ADVANCED },
    });
    showToast("Reset extraction and OCR settings to defaults.");
  };

  const apply = () => {
    const minLineLength = Math.max(2, parseFloat(document.getElementById("advMinLineLength").value) || 14);
    const minColWidth = Math.max(2, parseFloat(document.getElementById("advMinColWidth").value) || 14);
    const minRowHeight = Math.max(2, parseFloat(document.getElementById("advMinRowHeight").value) || 8);
    const maxBorderThickness = Math.max(1, parseFloat(document.getElementById("advMaxBorderThickness").value) || 8);
    const yTolerance = Math.max(1, parseFloat(document.getElementById("advYTolerance").value) || 6);
    const minGutterWidth = Math.max(1, parseFloat(document.getElementById("advMinGutterWidth").value) || 4);
    const detectRowBands = document.getElementById("advDetectRowBands").checked;
    const mergeWrappedRows = document.getElementById("advMergeWrappedRows").checked;
    const rowAnchorPattern = (document.getElementById("advRowAnchorPattern").value || "").trim();
    const rowAnchorCol = (document.getElementById("advRowAnchorCol").value || "auto").trim() || "auto";
    const narrationCol = (document.getElementById("advNarrationCol").value || "auto").trim() || "auto";
    const pruneEmptyCols = document.getElementById("advPruneEmptyCols").checked;
    const pruneEmptyRows = document.getElementById("advPruneEmptyRows").checked;

    const detectHeader = document.getElementById("advDetectHeader").checked;
    const ignorePageHeading = document.getElementById("advIgnorePageHeading").checked;
    const headerMatchPattern = (document.getElementById("advHeaderMatchPattern").value || "").trim();
    const headerRowIndexRaw = (document.getElementById("advHeaderRowIndex").value || "auto").trim();
    const headerRowIndex = headerRowIndexRaw === "auto" ? "auto" : (parseInt(headerRowIndexRaw, 10) || 0);
    const headingMinCols = parseInt(document.getElementById("advHeadingMinCols").value, 10) || 1;
    const headingMaxCols = parseInt(document.getElementById("advHeadingMaxCols").value, 10) || 2;

    const ocrPreprocess = document.getElementById("advOcrPreprocess").value;
    const ocrUpscale = parseInt(document.getElementById("advOcrUpscale").value, 10) || 2;
    const ocrPsm = document.getElementById("advOcrPsm").value;
    const ocrLang = document.getElementById("advOcrLang").value.trim() || "eng";
    const ocrWhitelistMode = document.getElementById("advOcrWhitelistMode").value;
    const ocrCustomWhitelist = (document.getElementById("advOcrCustomWhitelist") ? document.getElementById("advOcrCustomWhitelist").value : "").trim();
    const ocrMinConfidence = Math.max(0, Math.min(95, parseInt(document.getElementById("advOcrMinConfidence").value, 10) || 30));
    const ocrScope = document.getElementById("advOcrScope").value;
    const ocrShowBoxes = document.getElementById("advOcrShowBoxes").checked;
    const ocrDenoise = document.getElementById("advOcrDenoise").checked;
    const ocrInvert = document.getElementById("advOcrInvert").checked;

    dispatch({
      type: "SET_ADVANCED_SETTINGS",
      payload: {
        minLineLength,
        minColWidth,
        minRowHeight,
        maxBorderThickness,
        yTolerance,
        minGutterWidth,
        detectRowBands,
        mergeWrappedRows,
        rowAnchorPattern,
        rowAnchorCol,
        narrationCol,
        pruneEmptyCols,
        pruneEmptyRows,
        ocrPreprocess,
        ocrUpscale,
        ocrPsm,
        ocrLang,
        ocrWhitelistMode,
        ocrCustomWhitelist,
        ocrMinConfidence,
        ocrScope,
        ocrShowBoxes,
        ocrDenoise,
        ocrInvert,

        detectHeader,
        ignorePageHeading,
        headerMatchPattern,
        headerRowIndex,
        headingMinCols,
        headingMaxCols,      },
    });
    dispatch({ type: "CLOSE_MODAL" });
    showToast("Applied advanced settings! Re-extracting table...");
    drawDebugOverlay();
    runExtraction();
  };

  return html`
    <div class="modal-backdrop" @click=${(e) => { if (e.target.classList.contains("modal-backdrop")) dispatch({ type: "CLOSE_MODAL" }); }}>
      <div class="adw-modal" style="max-width: 600px;">
        <div class="modal-header">
          <h3>⚙️ Advanced Extraction & OCR Settings</h3>
          <button class="btn btn-flat btn-sm" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>✕</button>
        </div>
        <div class="modal-body">
          ${lwGroup("📐 Lattice Mode (Grid Lines)", lwCard(html`
            <div class="p-4 grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Min Line Length (pt)</label>
                <input id="advMinLineLength" type="number" min="2" max="60" .value=${adv.minLineLength} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Min Col Width (pt)</label>
                <input id="advMinColWidth" type="number" min="2" max="60" .value=${adv.minColWidth} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Min Row Height (pt)</label>
                <input id="advMinRowHeight" type="number" min="2" max="40" .value=${adv.minRowHeight} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Max Bar Thickness (pt)</label>
                <input id="advMaxBorderThickness" type="number" min="1" max="25" .value=${adv.maxBorderThickness} class="w-full" />
              </div>
            </div>
          `))}

          ${lwGroup("🌊 Stream Mode (Whitespace)", lwCard(html`
            <div class="p-4 grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Y-Gap Tolerance (pt)</label>
                <input id="advYTolerance" type="number" min="1" max="25" .value=${adv.yTolerance} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Min Gutter Width (pt)</label>
                <input id="advMinGutterWidth" type="number" min="1" max="30" .value=${adv.minGutterWidth} class="w-full" />
              </div>
              <div class="col-span-2 flex items-center justify-between pt-1">
                <label class="text-xs" style="color: var(--text-muted);">Detect Alternate Row Background Colors (for multi-line rows)</label>
                <input id="advDetectRowBands" type="checkbox" class="nd-switch" .checked=${adv.detectRowBands ?? true} />
              </div>
              <div class="col-span-2 flex items-center justify-between pt-1">
                <label class="text-xs" style="color: var(--text-muted);">Merge Continuation Rows (join wrapped narration lines)</label>
                <input id="advMergeWrappedRows" type="checkbox" class="nd-switch" .checked=${adv.mergeWrappedRows ?? true} />
              </div>
              <div class="col-span-2">
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Row Anchor Regex (empty = auto Date / Dr|Cr)</label>
                <input id="advRowAnchorPattern" type="text" .value=${adv.rowAnchorPattern || ""} placeholder="e.g. ^\\d{2}[-/]\\d{2}[-/]\\d{2,4} or ^(Dr|Cr)$" class="w-full font-mono text-xs" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Anchor Col Index (0-based or auto)</label>
                <input id="advRowAnchorCol" type="text" .value=${adv.rowAnchorCol ?? "auto"} placeholder="auto" class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Narration Col Index (0-based or auto)</label>
                <input id="advNarrationCol" type="text" .value=${adv.narrationCol ?? "auto"} placeholder="auto" class="w-full" />
              </div>
            </div>
          `))}

          ${lwGroup("📋 Header Recognition", lwCard(html`
            <div class="p-4 grid grid-cols-2 gap-3">
              <div class="col-span-2 flex items-center justify-between pt-1">
                <label class="text-xs" style="color: var(--text-muted);">Auto-Detect Header Row</label>
                <input id="advDetectHeader" type="checkbox" class="nd-switch" .checked=${adv.detectHeader !== false} />
              </div>
              <div class="col-span-2 flex items-center justify-between pt-1">
                <label class="text-xs" style="color: var(--text-muted);">Ignore Page Heading/Title Rows</label>
                <input id="advIgnorePageHeading" type="checkbox" class="nd-switch" .checked=${adv.ignorePageHeading !== false} />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Header Match Regex (optional)</label>
                <input id="advHeaderMatchPattern" type="text" .value=${adv.headerMatchPattern || ""} placeholder="e.g. (Particulars|Date|Amount|Description)" class="w-full font-mono text-xs" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Header Row Index (0-based or auto)</label>
                <input id="advHeaderRowIndex" type="text" .value=${adv.headerRowIndex ?? "auto"} placeholder="auto" class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Min Cols for Heading Row</label>
                <input id="advHeadingMinCols" type="number" min="1" max="5" .value=${adv.headingMinCols ?? 1} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Max Cols for Heading Row</label>
                <input id="advHeadingMaxCols" type="number" min="1" max="5" .value=${adv.headingMaxCols ?? 2} class="w-full" />
              </div>
            </div>
          `))}

          ${lwGroup("🔍 OCR Engine & Preprocessing", lwCard(html`
            <div class="p-4 grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Image Preprocessing</label>
                <select id="advOcrPreprocess" class="w-full">
                  <option value="otsu" ?selected=${adv.ocrPreprocess === "otsu"}>Otsu Binarization (Optimal)</option>
                  <option value="adaptive" ?selected=${adv.ocrPreprocess === "adaptive"}>Adaptive Local Threshold</option>
                  <option value="contrast" ?selected=${adv.ocrPreprocess === "contrast"}>Grayscale + Contrast Boost</option>
                  <option value="none" ?selected=${adv.ocrPreprocess === "none"}>None (Raw Pixels)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">OCR Upscale (DPI Boost)</label>
                <select id="advOcrUpscale" class="w-full">
                  <option value="2" ?selected=${adv.ocrUpscale === 2}>2x Scale (~300 DPI)</option>
                  <option value="3" ?selected=${adv.ocrUpscale === 3}>3x Scale (Ultra High)</option>
                  <option value="1" ?selected=${adv.ocrUpscale === 1}>1x Scale (Native)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Page Segmentation (PSM)</label>
                <select id="advOcrPsm" class="w-full">
                  <option value="6" ?selected=${adv.ocrPsm === "6"}>PSM 6: Uniform Block</option>
                  <option value="3" ?selected=${adv.ocrPsm === "3"}>PSM 3: Auto Segmentation</option>
                  <option value="11" ?selected=${adv.ocrPsm === "11"}>PSM 11: Sparse Text</option>
                  <option value="4" ?selected=${adv.ocrPsm === "4"}>PSM 4: Single Column</option>
                </select>
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">OCR Language Code</label>
                <input id="advOcrLang" type="text" .value=${adv.ocrLang || "eng"} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Character Whitelist</label>
                <select id="advOcrWhitelistMode" class="w-full">
                  <option value="all" ?selected=${adv.ocrWhitelistMode === "all"}>All Characters</option>
                  <option value="numeric" ?selected=${adv.ocrWhitelistMode === "numeric"}>Strict Numeric</option>
                  <option value="alphanumeric" ?selected=${adv.ocrWhitelistMode === "alphanumeric"}>Alphanumeric</option>
                  <option value="custom" ?selected=${adv.ocrWhitelistMode === "custom"}>Custom String</option>
                </select>
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Min Confidence (%)</label>
                <input id="advOcrMinConfidence" type="number" min="0" max="95" .value=${adv.ocrMinConfidence ?? 30} class="w-full" />
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">OCR Target Scope</label>
                <select id="advOcrScope" class="w-full">
                  <option value="auto" ?selected=${adv.ocrScope === "auto"}>Auto (Crop if set)</option>
                  <option value="crop" ?selected=${adv.ocrScope === "crop"}>Crop Area Only</option>
                  <option value="page" ?selected=${adv.ocrScope === "page"}>Full Page Always</option>
                </select>
              </div>
              <div>
                <label class="block text-xs mb-1" style="color: var(--text-muted);">Custom Whitelist</label>
                <input id="advOcrCustomWhitelist" type="text" .value=${adv.ocrCustomWhitelist || ""} placeholder="e.g. 0123456789.,$€-" class="w-full" />
              </div>
            </div>
            ${lwRow("Show OCR Word Boxes", "Draw detected word boxes on canvas", html`
              <input id="advOcrShowBoxes" type="checkbox" class="nd-switch" ?checked=${adv.ocrShowBoxes !== false} />
            `)}
            ${lwRow("3x3 Median Denoise", "Reduce salt-and-pepper noise", html`
              <input id="advOcrDenoise" type="checkbox" class="nd-switch" ?checked=${adv.ocrDenoise !== false} />
            `)}
            ${lwRow("Invert Document Colors", "For white-on-dark scans", html`
              <input id="advOcrInvert" type="checkbox" class="nd-switch" ?checked=${adv.ocrInvert} />
            `)}
          `))}

          ${lwGroup("🧹 Matrix Cleanup", lwCard(html`
            ${lwRow("Prune Empty Columns", "Remove columns with only whitespace", html`
              <input id="advPruneEmptyCols" type="checkbox" class="nd-switch" ?checked=${adv.pruneEmptyCols} />
            `)}
            ${lwRow("Prune Empty Rows", "Remove rows with only whitespace", html`
              <input id="advPruneEmptyRows" type="checkbox" class="nd-switch" ?checked=${adv.pruneEmptyRows} />
            `)}
          `))}
        </div>
        <div class="modal-footer justify-between">
          <button class="btn btn-secondary btn-sm" @click=${resetDefaults}>Reset Defaults</button>
          <div class="flex gap-2">
            <button class="btn btn-secondary btn-sm" @click=${() => dispatch({ type: "CLOSE_MODAL" })}>Cancel</button>
            <button class="btn btn-primary btn-sm" @click=${apply}>Apply & Re-extract</button>
          </div>
        </div>
      </div>
    </div>
  `;
};

const BatchQueueBar = (state, dispatch) => {
  const files = state.batchFiles || [];
  if (files.length <= 1) return "";
  const extractedCount = files.filter(f => f.status === "extracted" && f.rowCount > 0).length;

  return lwCard(html`
    <div class="batch-queue-bar">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="panel-title">📚 Batch Queue (${files.length} files)</span>
          <span class="value-badge">${extractedCount} / ${files.length} extracted</span>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap">
          <label class="btn btn-secondary btn-sm cursor-pointer" title="Add more PDF or image files to queue">
            <span>➕ Add</span>
            <input
              type="file"
              multiple
              accept="application/pdf,image/png,image/jpeg,image/webp"
              style="display: none;"
              @change=${(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleUploadedFiles(e.target.files, { append: true });
                  e.target.value = "";
                }
              }}
            />
          </label>
          <button
            class="btn btn-primary btn-sm"
            title="Parse all queued documents using current mode, scope & template"
            @click=${batchExtractAll}
          >
            ▶ Extract All
          </button>
          <button
            class="btn btn-success btn-sm"
            ?disabled=${extractedCount === 0}
            title="Download a single Excel (.xlsx) workbook with each file on its own sheet"
            @click=${exportBatchXlsx}
          >
            📊 Export Batch Excel (${extractedCount})
          </button>
          <button
            class="btn btn-flat btn-sm"
            title="Clear batch queue"
            @click=${() => dispatch({ type: "CLEAR_BATCH_FILES" })}
          >
            ✖ Clear
          </button>
        </div>
      </div>

      <div class="batch-chip-list">
        ${files.map(item => {
          const isActive = item.id === state.activeBatchId;
          const statusIcon =
            item.status === "extracted" ? "✅" :
            item.status === "processing" ? "⏳" :
            item.status === "error" ? "⚠️" : "📄";
          return html`
            <button
              class="batch-file-chip ${isActive ? "active" : ""}"
              title="${item.error ? item.error : `${item.name}${item.rowCount ? ` (${item.rowCount} rows)` : ""}`}"
              @click=${() => loadBatchItemIntoViewport(item, { preserveTemplates: true })}
            >
              <span>${statusIcon}</span>
              <span class="batch-file-chip-name">${item.name}</span>
              ${item.rowCount ? html`<span class="value-badge">${item.rowCount}r</span>` : ""}
            </button>
          `;
        })}
      </div>
    </div>
  `);
};

const App = (state, dispatch) => html`
  <app-layout title="Tabula Table Extractor" full-width>
    ${state.isDraggingOver ? html`
      <div class="tabula-drop-overlay">
        <div class="tabula-drop-card">
          <div style="font-size: 2rem; margin-bottom: 0.5rem;">📂</div>
          <div style="font-size: 1rem; font-weight: 700;">Drop PDF, Image, or JSON Template</div>
          <div style="font-size: 0.82rem; color: var(--text-muted); margin-top: 0.25rem;">
            Drop 1 file to inspect, or multiple PDFs to batch extract into multi-sheet Excel
          </div>
        </div>
      </div>
    ` : ""}

    <div class="tabula-main">
      ${Toolbar(state, dispatch)}
      ${BatchQueueBar(state, dispatch)}
      ${OcrBanner(state.ocrProgress)}

      <div class="workspace-grid">
        ${DocumentViewport(state, dispatch)}
        ${ExtractedTablePanel(state, dispatch)}
      </div>
    </div>

    <div slot="utility">
      ${UtilityPane(state, dispatch)}
    </div>

    ${state.modal === "info" ? InfoModal(dispatch) : ""}
    ${state.modal === "manualBounds" ? ManualBoundsModal(state, dispatch) : ""}
    ${state.modal === "advanced" ? AdvancedSettingsModal(state, dispatch) : ""}
    ${state.modal === "demos" ? DemoSelectorModal(state, dispatch) : ""}
  </app-layout>
`;

const appRoot = document.getElementById("app");

function updateUI() {
  render(App(store.getState(), store.dispatch.bind(store)), appRoot);
  setupDragListeners();
  setupGlobalDropListeners();
}

updateUI();
store.subscribe(updateUI);

window.addEventListener("load", () => {
  setTimeout(() => {
    loadDemo("lattice");
  }, 150);
});
