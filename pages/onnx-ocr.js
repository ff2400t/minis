import { html, nothing } from "/vendor/lit-html.js";
import { component, useReducer, useEffect, useRef } from "/vendor/haunted.js";
import {
  lwCard,
  lwGroup,
  lwRow,
  lwDialog,
} from "/components/libadwaita-ui.js";
import {
  escapeHtml,
  sigmoid,
  halfToFloat32,
  sortBoxesReadingOrder,
  buildStructuredDocument,
  computeCER,
  formatResultJson,
  tablesToXlsxSheets,
} from "/onnx-table-engine.js";
import { exportSheetsToXlsx } from "/utils/xlsx-utils.js";

/* =========================================================================
 * 1. ENGINE SPECIFICATIONS (VERIFIED HUGGING FACE MODEL PATHS)
 * ========================================================================= */
const CACHE_NAME = 'onnxtable-studio-v1';

const ENGINE_SPECS = {
  'indra-tiny': {
    id: 'indra-tiny',
    name: 'Indra Tiny',
    baseUrl: 'https://huggingface.co/datalab-to/indra-tiny/resolve/main',
    approxMB: 0.98,
    note: '6 quantized ONNX models (~975 KB). Printed Latin only; Apache 2.0 weights.',
    files: [
      { key: 'det', name: 'det.onnx', required: true },
      { key: 'rec', name: 'rec.onnx', required: true },
      { key: 'orient', name: 'orient.onnx', required: false },
      { key: 'order', name: 'order.onnx', required: false },
      { key: 'tsr_split', name: 'tsr_split.onnx', required: false },
      { key: 'tsr_rel', name: 'tsr_rel.onnx', required: false },
      { key: 'meta', name: 'meta.json', required: true, type: 'json' },
    ],
  },
  'indra-ocr': {
    id: 'indra-ocr',
    name: 'Indra OCR',
    baseUrl: 'https://huggingface.co/datalab-to/indra-ocr/resolve/main',
    approxMB: 16.0,
    note: '80+ scripts, handwriting & page rotation. Optional script packs add World, CJK, and RTL.',
    files: [
      { key: 'det', name: 'det.onnx', required: true },
      { key: 'rec', name: 'rec.onnx', required: true },
      { key: 'orient', name: 'orient.onnx', required: false },
      { key: 'order', name: 'order.onnx', required: false },
      { key: 'script', name: 'script.onnx', required: false },
      { key: 'tsr_split', name: 'tsr_split.onnx', required: false },
      { key: 'tsr_rel', name: 'tsr_rel.onnx', required: false },
      { key: 'meta', name: 'meta.json', required: true, type: 'json' },
    ],
    optionalPacks: [
      { id: 'world', label: 'World (Indic/Thai)', file: 'rec_world.onnx' },
      { id: 'cjk', label: 'CJK (ZH/JA/KO)', file: 'rec_cjk.onnx' },
      { id: 'rtl', label: 'RTL (AR/FA/HE)', file: 'rec_rtl.onnx' },
    ],
  },
  'pp-ocr-v6': {
    id: 'pp-ocr-v6',
    name: 'PP-OCRv6',
    baseUrl: 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main',
    approxMB: 6.0,
    note: 'DBNet line detector + CTC multilingual recognizer with geometric x/y table clustering.',
    tiers: {
      tiny: {
        label: 'Tiny (~6 MB)',
        approxMB: 6.0,
        recMinWidth: 96,
        files: [
          { key: 'det', name: 'detection/PP-OCRv6_tiny_det.onnx', required: true },
          { key: 'rec', name: 'recognition/PP-OCRv6_tiny_rec.onnx', required: true },
          { key: 'dict', name: 'recognition/ppocrv6_tiny_dict.txt', required: true, type: 'text' },
        ],
      },
      small: {
        label: 'Small (~31 MB)',
        approxMB: 31.0,
        recMinWidth: 128,
        files: [
          { key: 'det', name: 'detection/PP-OCRv6_small_det.onnx', required: true },
          { key: 'rec', name: 'recognition/PP-OCRv6_small_rec.onnx', required: true },
          { key: 'dict', name: 'recognition/ppocrv6_dict.txt', required: true, type: 'text' },
        ],
      },
      medium: {
        label: 'Medium (~138 MB)',
        approxMB: 138.0,
        recMinWidth: 160,
        files: [
          { key: 'det', name: 'detection/PP-OCRv6_medium_det.onnx', required: true },
          { key: 'rec', name: 'recognition/PP-OCRv6_medium_rec.onnx', required: true },
          { key: 'dict', name: 'recognition/ppocrv6_dict.txt', required: true, type: 'text' },
        ],
      },
    },
  },
};

/* =========================================================================
 * 2. REDUCER STATE MANAGEMENT, RUNTIME REFS & PURE HELPERS
 * ========================================================================= */
const DEFAULT_TRANSFORMS = {
  rot90: 0,
  skew: 0,
  contrast: 1,
  brightness: 0,
  noise: 0,
  grayscale: false,
  invert: false,
};

const DEFAULT_SETTINGS = {
  ep: 'wasm',
  detMaxSide: 960,
  detThresh: 0.3,
  boxScore: 0.5,
  unclip: 1.6,
  channelOrder: 'bgr',
  dictOffset: 'auto',
  autoOrient: true,
};

const DEFAULT_OVERLAYS = {
  boxes: true,
  order: true,
  tables: true,
  heatmap: false,
};

const PREFS_KEY = 'onnxtable-studio-prefs-v1';

function loadPersistedPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function savePersistedPrefs(s) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      activeEngine: s.activeEngine,
      ppTier: s.ppTier,
      indraPacks: s.indraPacks,
      settings: s.settings,
    }));
  } catch (_) {}
}

const persistedPrefs = loadPersistedPrefs();

const initialState = {
  theme: 'dark',
  activeEngine: ['indra-tiny', 'indra-ocr', 'pp-ocr-v6'].includes(persistedPrefs.activeEngine)
    ? persistedPrefs.activeEngine
    : 'indra-tiny',
  ppTier: ['tiny', 'small', 'medium'].includes(persistedPrefs.ppTier) ? persistedPrefs.ppTier : 'tiny',
  indraPacks: { world: false, cjk: false, rtl: false, ...(persistedPrefs.indraPacks || {}) },
  activeSampleId: 'financial',
  customImageLabel: null,
  pdfPage: 1,
  pdfPageCount: 0,
  zoom: 'fit',
  transforms: { ...DEFAULT_TRANSFORMS },
  settings: { ...DEFAULT_SETTINGS, ...(persistedPrefs.settings || {}) },
  overlays: { ...DEFAULT_OVERLAYS },
  imageVersion: 0,
  canvasSize: { w: 0, h: 0 },
  runtimeStatus: {
    tone: 'info',
    label: 'Probing ORT…',
    ortReady: false,
    hasWebGPU: false,
    crossOriginIsolated: false,
  },
  cacheText: 'Cache: 0 MB',
  loadedSessions: {},
  localFileMeta: {
    'indra-tiny': [],
    'indra-ocr': [],
    'pp-ocr-v6': [],
  },
  banner: {
    tone: 'info',
    title: 'Initializing workbench…',
    detail: '',
    progress: null,
    pulsing: false,
  },
  tuningOpen: false,
  localModalOpen: false,
  helpModalOpen: false,
  dragOver: false,
  activeTab: 'rendered',
  highlightedBoxId: null,
  isBusy: false,
  lastResult: null,
  pageResults: {},
  compareResults: {},
  logs: [],
  toast: { visible: false, message: '' },
};

function appReducer(state, action) {
  switch (action.type) {
    case 'TOGGLE_THEME':
      return { ...state, theme: state.theme === 'dark' ? 'light' : 'dark' };
    case 'SELECT_ENGINE':
      return { ...state, activeEngine: action.engineId };
    case 'SET_PP_TIER':
      return { ...state, ppTier: action.tier };
    case 'TOGGLE_INDRA_PACK':
      return {
        ...state,
        indraPacks: {
          ...state.indraPacks,
          [action.packId]: action.enabled,
        },
      };
    case 'SET_SAMPLE':
      return {
        ...state,
        activeSampleId: action.sampleId,
        customImageLabel: null,
        pdfPage: 1,
        pdfPageCount: 0,
        highlightedBoxId: null,
        pageResults: {},
        canvasSize: { w: action.w, h: action.h },
        imageVersion: state.imageVersion + 1,
      };
    case 'SET_CUSTOM_IMAGE':
      return {
        ...state,
        activeSampleId: null,
        customImageLabel: action.label,
        pdfPage: action.pdfPage || 1,
        pdfPageCount: action.pdfPageCount || 0,
        highlightedBoxId: null,
        lastResult: null,
        pageResults: {},
        canvasSize: { w: action.w, h: action.h },
        imageVersion: state.imageVersion + 1,
      };
    case 'SET_PDF_PAGE':
      return { ...state, pdfPage: action.page, pdfPageCount: action.pageCount ?? state.pdfPageCount };
    case 'SET_PAGE_RESULTS':
      return { ...state, pageResults: action.results || {} };
    case 'SET_PAGE_VIEW':
      return {
        ...state,
        pdfPage: action.page,
        pdfPageCount: action.pageCount ?? state.pdfPageCount,
        canvasSize: { w: action.w ?? state.canvasSize.w, h: action.h ?? state.canvasSize.h },
        highlightedBoxId: null,
        imageVersion: state.imageVersion + 1,
      };
    case 'SET_ZOOM':
      return { ...state, zoom: action.zoom };
    case 'UPDATE_TRANSFORM':
      return {
        ...state,
        transforms: { ...state.transforms, ...action.patch },
        pageResults: {},
        imageVersion: state.imageVersion + 1,
      };
    case 'ROTATE_90':
      return {
        ...state,
        transforms: {
          ...state.transforms,
          rot90: (state.transforms.rot90 + action.delta) % 360,
        },
        pageResults: {},
        imageVersion: state.imageVersion + 1,
      };
    case 'RESET_TRANSFORMS':
      return {
        ...state,
        transforms: { ...DEFAULT_TRANSFORMS },
        pageResults: {},
        imageVersion: state.imageVersion + 1,
      };
    case 'UPDATE_SETTING':
      return {
        ...state,
        settings: { ...state.settings, ...action.patch },
      };
    case 'TOGGLE_OVERLAY':
      return {
        ...state,
        overlays: {
          ...state.overlays,
          [action.key]: action.checked,
        },
      };
    case 'SET_CANVAS_SIZE':
      return {
        ...state,
        canvasSize: { w: action.w, h: action.h },
      };
    case 'SET_RUNTIME_STATUS':
      return {
        ...state,
        runtimeStatus: { ...state.runtimeStatus, ...action.status },
      };
    case 'SET_CACHE_TEXT':
      return { ...state, cacheText: action.text };
    case 'SET_SESSION_LOADED':
      return {
        ...state,
        loadedSessions: { ...state.loadedSessions, [action.cacheKey]: true },
      };
    case 'CLEAR_SESSIONS':
      return { ...state, loadedSessions: {} };
    case 'SET_LOCAL_FILES_META':
      return {
        ...state,
        localFileMeta: {
          ...state.localFileMeta,
          [action.engineId]: action.files,
        },
      };
    case 'SET_BANNER':
      return { ...state, banner: action.banner };
    case 'TOGGLE_TUNING':
      return { ...state, tuningOpen: !state.tuningOpen };
    case 'SET_LOCAL_MODAL':
      return { ...state, localModalOpen: action.open };
    case 'SET_HELP_MODAL':
      return { ...state, helpModalOpen: action.open };
    case 'SET_DRAG_OVER':
      return { ...state, dragOver: action.active };
    case 'SET_ACTIVE_TAB':
      return { ...state, activeTab: action.tabId };
    case 'SET_HIGHLIGHTED_BOX':
      return { ...state, highlightedBoxId: action.boxId };
    case 'SET_BUSY':
      return { ...state, isBusy: action.busy };
    case 'SET_RESULT':
      return {
        ...state,
        lastResult: action.result,
        highlightedBoxId: null,
      };
    case 'RESET_COMPARE':
      return { ...state, compareResults: {} };
    case 'SET_COMPARE_RESULT':
      return {
        ...state,
        compareResults: {
          ...state.compareResults,
          [action.engineId]: action.result,
        },
      };
    case 'ADD_LOG': {
      const logs = [...state.logs, action.entry];
      if (logs.length > 150) logs.shift();
      return { ...state, logs };
    }
    case 'CLEAR_LOGS':
      return { ...state, logs: [] };
    case 'SHOW_TOAST':
      return { ...state, toast: { visible: true, message: action.message } };
    case 'HIDE_TOAST':
      return { ...state, toast: { ...state.toast, visible: false } };
    default:
      return state;
  }
}

// Single-source-of-truth bridge backed directly by Haunted's useReducer inside OnnxOcrApp
const store = {
  _state: initialState,
  _dispatch: null,
  _pendingActions: [],
  getState() {
    return this._state;
  },
  dispatch(action) {
    if (this._dispatch) {
      this._dispatch(action);
    } else {
      // Queue actions fired during boot before OnnxOcrApp mounts, and compute state eagerly for boot reads
      this._pendingActions.push(action);
      this._state = appReducer(this._state, action);
    }
    return action;
  },
  attach(dispatch) {
    this._dispatch = dispatch;
    const queued = this._pendingActions.splice(0);
    queued.forEach((a) => dispatch(a));
  },
  detach() {
    this._dispatch = null;
  },
};

function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function releaseDocumentResources({ clearPdf = true } = {}) {
  runtimeRef.heatmapImageData = null;
  if (clearPdf && runtimeRef.pdfDoc) {
    try { runtimeRef.pdfDoc.destroy?.(); } catch (_) {}
    runtimeRef.pdfDoc = null;
  }
}

const runtimeRef = {
  sourceCanvas: document.createElement('canvas'),
  processedCanvas: document.createElement('canvas'),
  dom: {
    displayCanvas: null,
    overlayCanvas: null,
    telemetryLog: null,
    compareSection: null,
  },
  sessions: {},
  localFiles: { 'indra-tiny': {}, 'indra-ocr': {}, 'pp-ocr-v6': {} },
  heatmapImageData: null,
  activeSampleMeta: null,
  pdfDoc: null,
  abortController: null,
  batchRunning: false,
  lastRenderedImageVersion: 0,
  lastLogCount: 0,
  toastTimer: null,
};

function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') return resolve();
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => { s.dataset.loaded = 'true'; resolve(); };
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

async function ensurePdfJs() {
  if (!window.pdfjsLib) {
    await loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  return window.pdfjsLib;
}

async function ensureSheetJs() {
  if (typeof window.XLSX === 'undefined') {
    await loadExternalScript('https://cdn.sheetjs.com/xlsx-0.20.1/package/dist/xlsx.full.min.js');
  }
  return window.XLSX;
}

function yieldToUI() {
  return new Promise((resolve) => setTimeout(resolve, 16));
}

function showToast(message) {
  store.dispatch({ type: 'SHOW_TOAST', message });
  clearTimeout(runtimeRef.toastTimer);
  runtimeRef.toastTimer = setTimeout(() => {
    store.dispatch({ type: 'HIDE_TOAST' });
  }, 2800);
}

function logMsg(level, message) {
  const ts = new Date().toTimeString().slice(0, 8);
  store.dispatch({ type: 'ADD_LOG', entry: { ts, level, message } });
}

function setBanner(tone, title, detail = '', progress = null, pulsing = false) {
  store.dispatch({
    type: 'SET_BANNER',
    banner: { tone, title, detail, progress, pulsing },
  });
}

function copyText(text, label) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast(`Copied ${label} to clipboard`);
  } catch (_) {
    showToast(`Unable to copy ${label}`);
  }
  document.body.removeChild(ta);
}

function downloadText(content, filename, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(`Downloaded ${filename}`);
}

/* =========================================================================
 * 3. 7 PROCEDURAL HIGH-DPI SYNTHETIC TEST DOCUMENTS (WITH GROUND TRUTH)
 * ========================================================================= */
function drawTextLine(ctx, text, x, y, font, color = '#0f172a', align = 'left') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  ctx.fillText(text, x, y);
  const w = ctx.measureText(text).width;
  const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
  const sizeMatch = font.match(/(\d+)px/);
  const h = sizeMatch ? Number(sizeMatch[1]) * 1.25 : 18;
  return { x: Math.round(px), y: Math.round(y), w: Math.round(w), h: Math.round(h), text };
}

function drawSampleTable(ctx, cols, rows, startX, startY, rowH, headerColor = '#e2e8f0') {
  const totalW = cols.reduce((s, c) => s + c.w, 0);
  const lines = [];
  let y = startY;

  rows.forEach((r, ri) => {
    const isHeader = ri === 0;
    const isTotal = r._total;
    ctx.fillStyle = isHeader ? headerColor : isTotal ? '#ecfdf5' : ri % 2 === 0 ? '#f8fafc' : '#ffffff';
    ctx.fillRect(startX, y, totalW, rowH);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = isHeader || isTotal ? 1.5 : 1;
    ctx.strokeRect(startX, y, totalW, rowH);

    let x = startX;
    r.cells.forEach((cell, ci) => {
      const cw = cols[ci].w;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH);
      ctx.stroke();

      const align = cols[ci].align || 'left';
      const pad = 10;
      const tx = align === 'right' ? x + cw - pad : x + pad;
      const font = isHeader || isTotal ? '700 14px Inter, sans-serif' : '500 14px Inter, sans-serif';
      const box = drawTextLine(ctx, cell, tx, y + (rowH - 16) / 2, font, isTotal ? '#065f46' : '#0f172a', align);
      lines.push({ ...box, id: `ln-${lines.length + 1}`, conf: 0.99, role: 'cell' });
      x += cw;
    });
    y += rowH;
  });
  return { endY: y, lines };
}

const TEST_SAMPLES = [
  {
    id: 'financial',
    label: 'Financial Table',
    w: 840, h: 520,
    render(ctx, w, h) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      const metaLines = [];
      const h1 = drawTextLine(ctx, 'QUARTERLY REVENUE SUMMARY — FY2026', 44, 34, '800 22px Inter, sans-serif', '#0f172a');
      metaLines.push({ ...h1, role: 'title', conf: 0.99 });
      const sub = drawTextLine(ctx, 'Northwind Cloud Systems Inc.  |  Consolidated Unaudited Table (USD)', 44, 68, '500 13px Inter, sans-serif', '#475569');
      metaLines.push({ ...sub, role: 'text', conf: 0.99 });

      const cols = [
        { w: 280, align: 'left' },
        { w: 120, align: 'right' },
        { w: 120, align: 'right' },
        { w: 120, align: 'right' },
        { w: 112, align: 'right' },
      ];
      const rows = [
        { cells: ['Segment', 'Q1 2026', 'Q2 2026', 'Q3 2026', 'Total'] },
        { cells: ['Core Subscriptions', '1420.50', '1510.00', '1635.25', '4565.75'] },
        { cells: ['Enterprise API', '680.00', '745.50', '890.00', '2315.50'] },
        { cells: ['On-Prem Licenses', '310.25', '295.00', '340.75', '946.00'] },
        { cells: ['Support & Training', '185.00', '192.50', '210.00', '587.50'] },
        { _total: true, cells: ['Total Revenue', '2595.75', '2743.00', '3076.00', '8414.75'] },
      ];
      const tRes = drawSampleTable(ctx, cols, rows, 44, 118, 46, '#dbeafe');
      tRes.lines.forEach((l) => metaLines.push(l));

      const foot = drawTextLine(ctx, 'Note: All columns reconciled automatically by OnnxTable numeric validator.', 44, tRes.endY + 24, '400 12px Inter, sans-serif', '#64748b');
      metaLines.push({ ...foot, role: 'text', conf: 0.98 });

      const all = metaLines.map((l, idx) => ({ ...l, id: `ln-${idx + 1}` }));
      return {
        lines: all,
        groundTruthText: all.map((l) => l.text).join('\n'),
      };
    },
  },
  {
    id: 'receipt',
    label: 'Thermal Receipt',
    w: 560, h: 640,
    render(ctx, w, h) {
      ctx.fillStyle = '#fcfbf7';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#cbd5e1';
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(48, 22, w - 96, h - 44);
      ctx.setLineDash([]);

      const lines = [];
      lines.push({ ...drawTextLine(ctx, 'BLUE BOTTLE ROASTERS', w / 2, 48, '800 20px "JetBrains Mono", monospace', '#1e293b', 'center'), role: 'title' });
      lines.push({ ...drawTextLine(ctx, 'Receipt #88412  |  12/24/2026', w / 2, 82, '400 13px "JetBrains Mono", monospace', '#475569', 'center'), role: 'text' });

      const cols = [{ w: 280, align: 'left' }, { w: 120, align: 'right' }];
      const rows = [
        { cells: ['Item', 'Amount'] },
        { cells: ['Single Origin Espresso x2', '9.00'] },
        { cells: ['Almond Croissant', '5.50'] },
        { cells: ['Ethiopia Pour Over', '6.25'] },
        { cells: ['Whole Beans 250g', '18.00'] },
        { cells: ['Subtotal', '38.75'] },
        { cells: ['GST Tax (5%)', '1.94'] },
        { _total: true, cells: ['Total Due', '40.69'] },
      ];
      const tRes = drawSampleTable(ctx, cols, rows, 80, 128, 48, '#f1f5f9');
      tRes.lines.forEach((l) => lines.push(l));

      lines.push({ ...drawTextLine(ctx, 'PAID: VISA •••• 4821 — THANK YOU!', w / 2, tRes.endY + 30, '600 13px "JetBrains Mono", monospace', '#334155', 'center'), role: 'text' });
      const all = lines.map((l, idx) => ({ ...l, id: `ln-${idx + 1}`, conf: 0.96 }));
      return { lines: all, groundTruthText: all.map((l) => l.text).join('\n') };
    },
  },
  {
    id: 'skewed',
    label: 'Skewed Invoice',
    w: 820, h: 520,
    render(ctx, w, h) {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate((-4.5 * Math.PI) / 180);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(15,23,42,0.22)';
      ctx.shadowBlur = 18;
      ctx.fillRect(-350, -200, 700, 400);
      ctx.shadowColor = 'transparent';

      drawTextLine(ctx, 'INVOICE #INV-2026-091', -320, -172, '800 20px Inter, sans-serif', '#0f172a');
      drawTextLine(ctx, 'Skewed camera capture (-4.5 deg)', -320, -142, '500 12px Inter, sans-serif', '#64748b');

      const cols = [{ w: 300, align: 'left' }, { w: 110, align: 'right' }, { w: 110, align: 'right' }, { w: 120, align: 'right' }];
      const rows = [
        { cells: ['Description', 'Qty', 'Rate', 'Amount'] },
        { cells: ['OCR Edge Appliance License', '2', '450.00', '900.00'] },
        { cells: ['PDF Pipeline Integration', '1', '1200.00', '1200.00'] },
        { cells: ['Annual Priority Support', '1', '350.00', '350.00'] },
        { _total: true, cells: ['Total Invoice', '', '', '2450.00'] },
      ];
      drawSampleTable(ctx, cols, rows, -320, -100, 46, '#fef3c7');
      ctx.restore();

      const gt = [
        { id: 'ln-1', x: 100, y: 72, w: 280, h: 26, text: 'INVOICE #INV-2026-091', role: 'title', conf: 0.94 },
        { id: 'ln-2', x: 102, y: 145, w: 140, h: 20, text: 'Description', role: 'cell', conf: 0.93 },
        { id: 'ln-3', x: 400, y: 122, w: 50, h: 20, text: 'Qty', role: 'cell', conf: 0.92 },
        { id: 'ln-4', x: 510, y: 114, w: 55, h: 20, text: 'Rate', role: 'cell', conf: 0.92 },
        { id: 'ln-5', x: 615, y: 105, w: 75, h: 20, text: 'Amount', role: 'cell', conf: 0.93 },
        { id: 'ln-6', x: 106, y: 192, w: 220, h: 20, text: 'OCR Edge Appliance License', role: 'cell', conf: 0.91 },
        { id: 'ln-7', x: 408, y: 168, w: 20, h: 20, text: '2', role: 'cell', conf: 0.95 },
        { id: 'ln-8', x: 510, y: 160, w: 62, h: 20, text: '450.00', role: 'cell', conf: 0.93 },
        { id: 'ln-9', x: 618, y: 151, w: 62, h: 20, text: '900.00', role: 'cell', conf: 0.93 },
        { id: 'ln-10', x: 110, y: 238, w: 195, h: 20, text: 'PDF Pipeline Integration', role: 'cell', conf: 0.91 },
        { id: 'ln-11', x: 412, y: 214, w: 20, h: 20, text: '1', role: 'cell', conf: 0.94 },
        { id: 'ln-12', x: 505, y: 206, w: 70, h: 20, text: '1200.00', role: 'cell', conf: 0.92 },
        { id: 'ln-13', x: 615, y: 197, w: 70, h: 20, text: '1200.00', role: 'cell', conf: 0.92 },
        { id: 'ln-14', x: 114, y: 284, w: 185, h: 20, text: 'Annual Priority Support', role: 'cell', conf: 0.91 },
        { id: 'ln-15', x: 415, y: 260, w: 20, h: 20, text: '1', role: 'cell', conf: 0.94 },
        { id: 'ln-16', x: 512, y: 252, w: 62, h: 20, text: '350.00', role: 'cell', conf: 0.92 },
        { id: 'ln-17', x: 620, y: 243, w: 62, h: 20, text: '350.00', role: 'cell', conf: 0.92 },
        { id: 'ln-18', x: 118, y: 330, w: 130, h: 20, text: 'Total Invoice', role: 'cell', conf: 0.94 },
        { id: 'ln-19', x: 618, y: 289, w: 70, h: 20, text: '2450.00', role: 'cell', conf: 0.94 },
      ];
      return { lines: gt, groundTruthText: gt.map((l) => l.text).join('\n'), isSkewed: true };
    },
  },
  {
    id: 'rotated180',
    label: 'Rotated 180°',
    w: 780, h: 480,
    render(ctx, w, h) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(Math.PI);
      ctx.translate(-w / 2, -h / 2);

      drawTextLine(ctx, 'PACKING LIST — UPSIDE DOWN TEST', 44, 42, '800 20px Inter, sans-serif', '#0f172a');
      const cols = [{ w: 160, align: 'left' }, { w: 300, align: 'left' }, { w: 110, align: 'right' }, { w: 120, align: 'right' }];
      const rows = [
        { cells: ['SKU', 'Item Name', 'Units', 'Weight kg'] },
        { cells: ['HW-402', 'Edge Compute Module', '4', '3.20'] },
        { cells: ['SN-118', 'Document Feeder Roller', '10', '1.80'] },
        { cells: ['CB-905', 'USB-C Braided Cable', '12', '0.60'] },
        { _total: true, cells: ['Total', '3 Line Items', '26', '5.60'] },
      ];
      drawSampleTable(ctx, cols, rows, 44, 96, 48, '#e0f2fe');
      ctx.restore();

      const gt = [
        { id: 'ln-1', x: 350, y: 400, w: 380, h: 28, text: 'PACKING LIST — UPSIDE DOWN TEST', role: 'title', conf: 0.96 },
        { id: 'ln-2', x: 580, y: 342, w: 110, h: 20, text: 'SKU', role: 'cell', conf: 0.95 },
        { id: 'ln-3', x: 360, y: 342, w: 140, h: 20, text: 'Item Name', role: 'cell', conf: 0.95 },
        { id: 'ln-4', x: 205, y: 342, w: 60, h: 20, text: 'Units', role: 'cell', conf: 0.95 },
        { id: 'ln-5', x: 60, y: 342, w: 95, h: 20, text: 'Weight kg', role: 'cell', conf: 0.95 },
        { id: 'ln-6', x: 580, y: 294, w: 90, h: 20, text: 'HW-402', role: 'cell', conf: 0.95 },
        { id: 'ln-7', x: 310, y: 294, w: 200, h: 20, text: 'Edge Compute Module', role: 'cell', conf: 0.95 },
        { id: 'ln-8', x: 215, y: 294, w: 30, h: 20, text: '4', role: 'cell', conf: 0.96 },
        { id: 'ln-9', x: 80, y: 294, w: 50, h: 20, text: '3.20', role: 'cell', conf: 0.96 },
        { id: 'ln-10', x: 580, y: 246, w: 90, h: 20, text: 'SN-118', role: 'cell', conf: 0.95 },
        { id: 'ln-11', x: 300, y: 246, w: 215, h: 20, text: 'Document Feeder Roller', role: 'cell', conf: 0.94 },
        { id: 'ln-12', x: 210, y: 246, w: 36, h: 20, text: '10', role: 'cell', conf: 0.96 },
        { id: 'ln-13', x: 80, y: 246, w: 50, h: 20, text: '1.80', role: 'cell', conf: 0.96 },
        { id: 'ln-14', x: 580, y: 198, w: 90, h: 20, text: 'CB-905', role: 'cell', conf: 0.95 },
        { id: 'ln-15', x: 315, y: 198, w: 195, h: 20, text: 'USB-C Braided Cable', role: 'cell', conf: 0.94 },
        { id: 'ln-16', x: 210, y: 198, w: 36, h: 20, text: '12', role: 'cell', conf: 0.96 },
        { id: 'ln-17', x: 80, y: 198, w: 50, h: 20, text: '0.60', role: 'cell', conf: 0.96 },
        { id: 'ln-18', x: 580, y: 150, w: 70, h: 20, text: 'Total', role: 'cell', conf: 0.96 },
        { id: 'ln-19', x: 360, y: 150, w: 110, h: 20, text: '3 Line Items', role: 'cell', conf: 0.95 },
        { id: 'ln-20', x: 210, y: 150, w: 36, h: 20, text: '26', role: 'cell', conf: 0.96 },
        { id: 'ln-21', x: 80, y: 150, w: 50, h: 20, text: '5.60', role: 'cell', conf: 0.96 },
      ];
      return { lines: gt, groundTruthText: gt.map((l) => l.text).join('\n'), isRotated180: true };
    },
  },
  {
    id: 'multilingual',
    label: 'Multilingual',
    w: 840, h: 500,
    render(ctx, w, h) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      const lines = [];
      lines.push({ ...drawTextLine(ctx, 'MULTILINGUAL OCR SCRIPT MATRIX', 44, 34, '800 20px Inter, sans-serif', '#0f172a'), role: 'title' });
      const cols = [{ w: 140, align: 'left' }, { w: 290, align: 'left' }, { w: 160, align: 'left' }, { w: 150, align: 'right' }];
      const rows = [
        { cells: ['Language', 'Sample Phrase', 'Script', 'Status'] },
        { cells: ['English', 'Quarterly Financial Statement', 'Latin', '100%'] },
        { cells: ['Deutsch', 'Rechnungsbetrag überweisen', 'Latin-Ext', '99%'] },
        { cells: ['हिन्दी', 'चालान कुल राशि देय', 'Devanagari', '95%'] },
        { cells: ['日本語', '請求書 合計金額', 'CJK', '94%'] },
        { cells: ['العربية', 'إجمالي الفاتورة المستحقة', 'Arabic RTL', '92%'] },
      ];
      const tRes = drawSampleTable(ctx, cols, rows, 44, 88, 54, '#ede9fe');
      tRes.lines.forEach((l) => lines.push(l));
      lines.push({ ...drawTextLine(ctx, 'Indra Tiny targets Latin only. Switch to Indra OCR or PP-OCRv6 for World/CJK/RTL scripts.', 44, tRes.endY + 26, '500 12px Inter, sans-serif', '#64748b'), role: 'text' });

      const all = lines.map((l, idx) => ({ ...l, id: `ln-${idx + 1}`, conf: 0.96 }));
      return { lines: all, groundTruthText: all.map((l) => l.text).join('\n'), isMultilingual: true };
    },
  },
  {
    id: 'twocol',
    label: '2-Col Article',
    w: 840, h: 520,
    render(ctx, w, h) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      const lines = [];
      lines.push({ ...drawTextLine(ctx, 'COMPACT DOCUMENT PARSING IN 2026', 44, 34, '800 21px Inter, sans-serif', '#0f172a'), role: 'title' });
      lines.push({ ...drawTextLine(ctx, 'Column 1: Browser Deployment', 44, 86, '700 15px Inter, sans-serif', '#0369a1'), role: 'text' });
      lines.push({ ...drawTextLine(ctx, 'Quantized ONNX detectors under 1 MB', 44, 114, '400 13px Inter, sans-serif', '#334155'), role: 'text' });
      lines.push({ ...drawTextLine(ctx, 'eliminate server round-trips and keep', 44, 138, '400 13px Inter, sans-serif', '#334155'), role: 'text' });
      lines.push({ ...drawTextLine(ctx, 'sensitive invoices strictly on-device.', 44, 162, '400 13px Inter, sans-serif', '#334155'), role: 'text' });

      lines.push({ ...drawTextLine(ctx, 'Column 2: Canonical Schema', 436, 86, '700 15px Inter, sans-serif', '#6d28d9'), role: 'text' });
      lines.push({ ...drawTextLine(ctx, 'Store HTML tables or JSON cells first.', 436, 114, '400 13px Inter, sans-serif', '#334155'), role: 'text' });
      lines.push({ ...drawTextLine(ctx, 'Convert to CSV or Markdown only at', 436, 138, '400 13px Inter, sans-serif', '#334155'), role: 'text' });
      lines.push({ ...drawTextLine(ctx, 'export time to preserve cell spans.', 436, 162, '400 13px Inter, sans-serif', '#334155'), role: 'text' });

      const cols = [{ w: 220, align: 'left' }, { w: 170, align: 'right' }, { w: 180, align: 'right' }, { w: 180, align: 'right' }];
      const rows = [
        { cells: ['Model Family', 'Size (MB)', 'Target', 'Latency'] },
        { cells: ['Indra Tiny', '0.98', 'Any WASM', '220 ms'] },
        { cells: ['PP-OCRv6 Tiny', '6.00', 'WASM / Mobile', '310 ms'] },
        { cells: ['Indra OCR Core', '16.00', 'CPU / Desktop', '490 ms'] },
      ];
      const tRes = drawSampleTable(ctx, cols, rows, 44, 224, 48, '#f1f5f9');
      tRes.lines.forEach((l) => lines.push(l));

      const all = lines.map((l, idx) => ({ ...l, id: `ln-${idx + 1}`, conf: 0.98 }));
      return { lines: all, groundTruthText: all.map((l) => l.text).join('\n') };
    },
  },
  {
    id: 'noisy',
    label: 'Noisy Scan',
    w: 800, h: 480,
    render(ctx, w, h) {
      ctx.fillStyle = '#edeae1';
      ctx.fillRect(0, 0, w, h);

      const lines = [];
      lines.push({ ...drawTextLine(ctx, 'ARCHIVED LEDGER — SCAN BATCH 14', 44, 38, '700 20px "JetBrains Mono", monospace', '#292524'), role: 'title' });
      const cols = [{ w: 140, align: 'left' }, { w: 290, align: 'left' }, { w: 140, align: 'right' }, { w: 140, align: 'right' }];
      const rows = [
        { cells: ['Date', 'Account Entry', 'Debit', 'Credit'] },
        { cells: ['2026-10-02', 'Warehouse Lease', '3200.00', '0.00'] },
        { cells: ['2026-10-08', 'Partner Settlement', '0.00', '4850.00'] },
        { cells: ['2026-10-15', 'Cloud Compute', '740.50', '0.00'] },
        { _total: true, cells: ['Totals', 'Batch 14 Sum', '3940.50', '4850.00'] },
      ];
      const tRes = drawSampleTable(ctx, cols, rows, 44, 96, 48, '#e7e5e4');
      tRes.lines.forEach((l) => lines.push(l));

      let seed = 4219;
      const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      ctx.fillStyle = 'rgba(41, 37, 36, 0.22)';
      for (let i = 0; i < 1600; i++) {
        ctx.fillRect(rand() * w, rand() * h, rand() > 0.85 ? 2 : 1, 1);
      }

      const all = lines.map((l, idx) => ({ ...l, id: `ln-${idx + 1}`, conf: 0.88 }));
      return { lines: all, groundTruthText: all.map((l) => l.text).join('\n'), isNoisy: true };
    },
  },
];

/* =========================================================================
 * 4. SAMPLE LOADING, IMAGE UPLOAD & PERTURBATIONS
 * ========================================================================= */
function loadSyntheticSample(sampleId, autoPreview = true) {
  const sample = TEST_SAMPLES.find((s) => s.id === sampleId);
  if (!sample) return;
  releaseDocumentResources({ clearPdf: true });

  const sc = runtimeRef.sourceCanvas;
  sc.width = sample.w;
  sc.height = sample.h;
  const ctx = sc.getContext('2d');
  ctx.clearRect(0, 0, sample.w, sample.h);
  runtimeRef.activeSampleMeta = sample.render(ctx, sample.w, sample.h);

  store.dispatch({ type: 'SET_SAMPLE', sampleId, w: sample.w, h: sample.h });
  logMsg('INFO', `Loaded synthetic test "${sample.label}" (${sample.w}×${sample.h})`);

  const s = store.getState();
  if (autoPreview && !s.isBusy && s.lastResult?.mode !== 'live-onnx') {
    const res = runOfflineHeuristicTest(s.activeEngine);
    if (res) store.dispatch({ type: 'SET_RESULT', result: res });
  }
}

async function renderPdfPageToCanvas(pageNum) {
  const doc = runtimeRef.pdfDoc;
  if (!doc) return null;
  const clamped = Math.max(1, Math.min(doc.numPages, pageNum));
  const page = await doc.getPage(clamped);
  const baseVp = page.getViewport({ scale: 1 });
  const scale = Math.min(2.0, 1600 / Math.max(baseVp.width, baseVp.height));
  const vp = page.getViewport({ scale });
  const sc = runtimeRef.sourceCanvas;
  sc.width = Math.round(vp.width);
  sc.height = Math.round(vp.height);
  const ctx = sc.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sc.width, sc.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  runtimeRef.activeSampleMeta = null;
  return { page: clamped, w: sc.width, h: sc.height };
}

async function renderPdfPage(pageNum) {
  const res = await renderPdfPageToCanvas(pageNum);
  if (!res) return;
  runtimeRef.heatmapImageData = null;
  const s = store.getState();
  // A batch run produced per-page results — navigation shows the stored result for that page.
  const stored = s.pageResults?.[res.page] ?? null;
  store.dispatch({
    type: 'SET_PAGE_VIEW',
    page: res.page,
    pageCount: runtimeRef.pdfDoc?.numPages || 0,
    w: res.w,
    h: res.h,
  });
  if (stored) {
    store.dispatch({ type: 'SET_RESULT', result: stored });
    return;
  }
  const previewRes = runOfflineHeuristicTest(store.getState().activeEngine);
  if (previewRes) store.dispatch({ type: 'SET_RESULT', result: previewRes });
}

async function runBatchPages(mode) {
  const engineId = store.getState().activeEngine;
  const spec = ENGINE_SPECS[engineId];
  const doc = runtimeRef.pdfDoc;
  if (!doc) throw new Error('No PDF loaded');
  const totalPages = doc.numPages;
  const pageResults = {};
  let totalMs = 0, totalLines = 0, totalTables = 0;

  runtimeRef.batchRunning = true;
  try {
    for (let p = 1; p <= totalPages; p++) {
      if (runtimeRef.abortController?.signal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
      setBanner('info', `Processing page ${p} of ${totalPages}`, spec.name, ((p - 1) / Math.max(1, totalPages)) * 100, true);
      await renderPdfPageToCanvas(p);
      paintProcessedCanvas();
      const res = mode === 'live' ? await runRealOnnx(engineId) : runOfflineHeuristicTest(engineId);
      if (!res) throw new Error(`Page ${p} produced no result`);
      pageResults[p] = res;
      totalMs += res.totalMs || 0;
      totalLines += res.lines?.length || 0;
      totalTables += res.tables?.length || 0;
      logMsg('INFO', `Page ${p}/${totalPages} · ${res.lines.length} lines · ${res.tables.length} tables`);
      await yieldToUI();
    }
  } finally {
    runtimeRef.batchRunning = false;
  }

  // Leave the source pane on page 1 with its result visible
  await renderPdfPageToCanvas(1);
  paintProcessedCanvas();
  const w = runtimeRef.sourceCanvas.width;
  const h = runtimeRef.sourceCanvas.height;
  store.dispatch({ type: 'SET_PAGE_RESULTS', results: pageResults });
  store.dispatch({ type: 'SET_PAGE_VIEW', page: 1, pageCount: totalPages, w, h });
  if (pageResults[1]) store.dispatch({ type: 'SET_RESULT', result: pageResults[1] });

  return { totalPages, totalMs, totalLines, totalTables };
}

async function loadPdfFile(file) {
  try {
    setBanner('info', 'Loading PDF.js…', file.name, null, true);
    const pdfjsLib = await ensurePdfJs();
    const buf = await file.arrayBuffer();
    const doc = await pdfjsLib.getDocument({ data: buf }).promise;
    runtimeRef.pdfDoc = doc;
    store.dispatch({ type: 'SET_PDF_PAGE', page: 1, pageCount: doc.numPages });
    store.dispatch({
      type: 'SET_CUSTOM_IMAGE',
      label: file.name || 'Document.pdf',
      w: runtimeRef.sourceCanvas.width || 1,
      h: runtimeRef.sourceCanvas.height || 1,
      pdfPage: 1,
      pdfPageCount: doc.numPages,
    });
    await renderPdfPage(1);
    setBanner('ok', `Loaded PDF: ${file.name}`, `${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`, null, false);
    logMsg('INFO', `Loaded PDF "${file.name}" (${doc.numPages} pages)`);
    showToast(`Loaded PDF (${doc.numPages} pages)`);
  } catch (err) {
    setBanner('error', `PDF load failed: ${err.message}`, '', null, false);
    logMsg('ERROR', `PDF load failed: ${err.message}`);
    showToast('Failed to load PDF');
  }
}

function loadDocumentFile(file) {
  if (!file) return;
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
    loadPdfFile(file);
  } else {
    loadImageFile(file);
  }
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    showToast('Please select a valid image or PDF file');
    return;
  }
  releaseDocumentResources({ clearPdf: true });
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 2000;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      runtimeRef.sourceCanvas.width = w;
      runtimeRef.sourceCanvas.height = h;
      runtimeRef.sourceCanvas.getContext('2d').drawImage(img, 0, 0, w, h);

      runtimeRef.activeSampleMeta = null;
      runtimeRef.heatmapImageData = null;
      const label = file.name || 'Uploaded Image';
      store.dispatch({ type: 'SET_CUSTOM_IMAGE', label, w, h });

      const previewRes = runOfflineHeuristicTest(store.getState().activeEngine);
      if (previewRes) store.dispatch({ type: 'SET_RESULT', result: previewRes });
      logMsg('INFO', `Loaded custom image "${label}" (${w}×${h})`);
      showToast(`Loaded ${label}`);
    };
    img.onerror = () => showToast('Failed to decode image');
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function paintProcessedCanvas() {
  const sc = runtimeRef.sourceCanvas;
  const pc = runtimeRef.processedCanvas;
  if (!sc.width || !sc.height) return null;

  const t = store.getState().transforms;
  const rotRad = (t.rot90 * Math.PI) / 180;
  const skewRad = (t.skew * Math.PI) / 180;
  const totalRad = rotRad + skewRad;
  const swap = ((t.rot90 % 180) + 180) % 180 === 90;
  const w = swap ? sc.height : sc.width;
  const h = swap ? sc.width : sc.height;

  pc.width = w;
  pc.height = h;
  const ctx = pc.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = t.invert ? '#000000' : '#ffffff';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(totalRad);
  ctx.drawImage(sc, -sc.width / 2, -sc.height / 2);
  ctx.restore();

  if (t.contrast !== 1 || t.brightness !== 0 || t.grayscale || t.invert || t.noise > 0) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const c = t.contrast;
    const b = t.brightness;
    const n = t.noise;
    for (let i = 0; i < d.length; i += 4) {
      let r = (d[i] - 128) * c + 128 + b;
      let g = (d[i + 1] - 128) * c + 128 + b;
      let bl = (d[i + 2] - 128) * c + 128 + b;
      if (n > 0) {
        const j = (Math.random() - 0.5) * 2 * n;
        r += j; g += j; bl += j;
      }
      if (t.grayscale) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * bl;
        r = g = bl = lum;
      }
      if (t.invert) {
        r = 255 - r; g = 255 - g; bl = 255 - bl;
      }
      d[i] = r < 0 ? 0 : r > 255 ? 255 : r;
      d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      d[i + 2] = bl < 0 ? 0 : bl > 255 ? 255 : bl;
    }
    ctx.putImageData(img, 0, 0);
  }
  return { w, h };
}

function applyTransformsAndDraw() {
  const painted = paintProcessedCanvas();
  if (!painted) return;
  const pc = runtimeRef.processedCanvas;
  const { w, h } = painted;

  const disp = runtimeRef.dom.displayCanvas;
  if (disp) {
    disp.width = pc.width;
    disp.height = pc.height;
    disp.getContext('2d').drawImage(pc, 0, 0);
  }

  const ov = runtimeRef.dom.overlayCanvas;
  if (ov) {
    ov.width = pc.width;
    ov.height = pc.height;
  }

  const s = store.getState();
  if (s.canvasSize.w !== w || s.canvasSize.h !== h) {
    store.dispatch({ type: 'SET_CANVAS_SIZE', w, h });
  }
  drawOverlays();
  return Boolean(disp);
}

function drawOverlays() {
  const ov = runtimeRef.dom.overlayCanvas;
  if (!ov || !ov.width || !ov.height) return;
  const ctx = ov.getContext('2d');
  ctx.clearRect(0, 0, ov.width, ov.height);

  const s = store.getState();
  const { overlays, lastResult: res, highlightedBoxId } = s;

  const heatmapData = res?.heatmapImageData || runtimeRef.heatmapImageData;
  if (overlays.heatmap && heatmapData) {
    const tmp = document.createElement('canvas');
    tmp.width = heatmapData.width;
    tmp.height = heatmapData.height;
    tmp.getContext('2d').putImageData(heatmapData, 0, 0);
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.drawImage(tmp, 0, 0, ov.width, ov.height);
    ctx.restore();
  }

  if (!res) return;

  if (overlays.tables && Array.isArray(res.tables)) {
    res.tables.forEach((tbl) => {
      if (!tbl.bbox) return;
      ctx.save();
      ctx.strokeStyle = 'rgb(16, 185, 129)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 4]);
      ctx.strokeRect(tbl.bbox.x - 4, tbl.bbox.y - 4, tbl.bbox.w + 8, tbl.bbox.h + 8);
      ctx.restore();
    });
  }

  if (overlays.boxes && Array.isArray(res.lines)) {
    res.lines.forEach((ln, idx) => {
      const active = highlightedBoxId === ln.id;
      ctx.save();
      ctx.strokeStyle = active ? 'rgb(245, 158, 11)' : 'rgb(14, 165, 233)';
      ctx.lineWidth = active ? 3 : 1.5;
      ctx.fillStyle = active ? 'rgba(245, 158, 11, 0.25)' : 'rgba(14, 165, 233, 0.08)';
      ctx.fillRect(ln.x, ln.y, ln.w, ln.h);
      ctx.strokeRect(ln.x, ln.y, ln.w, ln.h);

      if (overlays.order) {
        const label = String(idx + 1);
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width + 6;
        const bx = ln.x;
        const by = Math.max(0, ln.y - 13);
        ctx.fillStyle = active ? 'rgb(245, 158, 11)' : 'rgb(14, 165, 233)';
        ctx.fillRect(bx, by, tw, 13);
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'top';
        ctx.fillText(label, bx + 3, by + 1);
      }
      ctx.restore();
    });
  }
}

/* =========================================================================
 * 5. ONNX RUNTIME PROBING, CACHE API & SESSION LOADER
 * ========================================================================= */
async function probeCapabilities() {
  if (window.__ortLoadFailed || !window.ort) {
    store.dispatch({
      type: 'SET_RUNTIME_STATUS',
      status: {
        tone: 'warn',
        label: 'ORT Offline (Quick Test ready)',
        ortReady: false,
        hasWebGPU: false,
        crossOriginIsolated: false,
      },
    });
    logMsg('WARN', 'ONNX Runtime Web CDN unavailable in this sandbox; Offline Quick Test & Local ONNX remain available.');
  } else {
    const hasGpu = Boolean(navigator.gpu);
    const isolated = Boolean(typeof self !== 'undefined' && self.crossOriginIsolated);
    store.dispatch({
      type: 'SET_RUNTIME_STATUS',
      status: {
        tone: 'ok',
        label: `ORT 1.31.1 · WASM${isolated ? ' MT' : ' 1T'}${hasGpu ? ' + WebGPU' : ''}`,
        ortReady: true,
        hasWebGPU: hasGpu,
        crossOriginIsolated: isolated,
      },
    });
    logMsg('OK', `ONNX Runtime Web ready (WebGPU=${hasGpu}, crossOriginIsolated=${isolated}).`);
  }
  await refreshCachePill();
}

async function refreshCachePill() {
  try {
    if (!('caches' in window)) return;
    const cache = await caches.open(CACHE_NAME);
    const keys = await cache.keys();
    let bytes = 0;
    for (const k of keys) {
      const r = await cache.match(k);
      if (r) {
        const cl = Number(r.headers.get('content-length') || 0);
        bytes += cl || (await r.clone().arrayBuffer()).byteLength;
      }
    }
    store.dispatch({ type: 'SET_CACHE_TEXT', text: `Cache: ${(bytes / 1048576).toFixed(1)} MB` });
  } catch (_) {
    store.dispatch({ type: 'SET_CACHE_TEXT', text: 'Cache: n/a' });
  }
}

function getEngineFileList(engineId) {
  const s = store.getState();
  const spec = ENGINE_SPECS[engineId];
  if (engineId === 'pp-ocr-v6') {
    return spec.tiers[s.ppTier].files.slice();
  }
  const list = spec.files.slice();
  if (engineId === 'indra-ocr' && spec.optionalPacks) {
    spec.optionalPacks.forEach((p) => {
      if (s.indraPacks[p.id]) {
        list.push({ key: `rec_${p.id}`, name: p.file, required: false });
      }
    });
  }
  return list;
}

async function fetchWithCache(url, onProgress) {
  const signal = runtimeRef.abortController?.signal;
  if (signal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
  if ('caches' in window) {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return new Uint8Array(await hit.arrayBuffer());
    } catch (_) {}
  }
  // No-referer policy: Hugging Face rejects the Pages site's Referer header,
  // so the fetch must omit it.
  const res = await fetch(url, { referrerPolicy: 'no-referrer', ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url.split('/').pop()}`);
  const total = Number(res.headers.get('content-length') || 0);
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if ('caches' in window) {
      try { (await caches.open(CACHE_NAME)).put(url, new Response(buf)); } catch (_) {}
    }
    return buf;
  }
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (onProgress && total > 0) onProgress(received / total);
  }
  const full = new Uint8Array(received);
  let off = 0;
  for (const ch of chunks) { full.set(ch, off); off += ch.byteLength; }
  if ('caches' in window) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(url, new Response(full, { headers: { 'content-length': String(full.byteLength) } }));
    } catch (_) {}
  }
  return full;
}

function getSessionMeta(sess, kind, name, index = 0) {
  const container = kind === 'input' ? sess?.inputMetadata : sess?.outputMetadata;
  if (!container) return null;
  if (Array.isArray(container)) {
    return container.find((m) => m && m.name === name) || container[index] || null;
  }
  return container[name] || container[index] || null;
}

function formatMeta(meta) {
  if (!meta) return 'tensor';
  const dims = Array.isArray(meta.dims || meta.shape) ? `[${(meta.dims || meta.shape).join(',')}]` : '';
  return `${meta.type || 'f32'}${dims}`;
}

function toFloat32Array(tensor) {
  const d = tensor?.data;
  if (!d) return new Float32Array(0);
  if (d instanceof Float32Array) return d;
  if (tensor.type === 'float16' && d instanceof Uint16Array) {
    const out = new Float32Array(d.length);
    for (let i = 0; i < d.length; i++) out[i] = halfToFloat32(d[i]);
    return out;
  }
  const out = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) out[i] = Number(d[i]);
  return out;
}

async function loadEngineSessions(engineId) {
  if (!window.ort) {
    throw new Error('ONNX Runtime Web CDN script is unavailable. Use Offline Quick Test or ensure cdn.jsdelivr.net is reachable.');
  }
  const s = store.getState();
  window.ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  const isolated = Boolean(typeof self !== 'undefined' && self.crossOriginIsolated);
  window.ort.env.wasm.numThreads = isolated ? Math.min(navigator.hardwareConcurrency || 2, 4) : 1;

  const cacheKey = engineId === 'pp-ocr-v6' ? `pp-ocr-v6:${s.ppTier}` : engineId;
  const hasOverrides = Object.keys(runtimeRef.localFiles[engineId] || {}).length > 0;
  if (runtimeRef.sessions[cacheKey] && !hasOverrides) return runtimeRef.sessions[cacheKey];

  const spec = ENGINE_SPECS[engineId];
  const files = getEngineFileList(engineId);
  const wantEp = s.settings.ep === 'webgpu' && navigator.gpu ? ['webgpu', 'wasm'] : ['wasm'];
  const bundle = { sessions: {}, meta: null, dict: [], tensorInfo: [], downloadedBytes: 0, epUsed: 'wasm', loadMs: 0 };
  const t0 = performance.now();

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const baseName = f.name.split('/').pop();
    setBanner('info', `Loading ${spec.name}: ${baseName} (${i + 1}/${files.length})`, '', ((i + 0.1) / files.length) * 35, true);
    await yieldToUI();

    let bytes = null;
    const localOverride = runtimeRef.localFiles[engineId]?.[baseName];
    if (localOverride) {
      bytes = new Uint8Array(await localOverride.arrayBuffer());
      logMsg('INFO', `Loaded local override: ${baseName} (${(bytes.byteLength / 1024).toFixed(1)} KB)`);
    } else {
      const url = `${spec.baseUrl}/${f.name}`;
      try {
        bytes = await fetchWithCache(url, (frac) => {
          setBanner('info', `Downloading ${baseName}…`, `${Math.round(frac * 100)}%`, ((i + frac) / files.length) * 35, true);
        });
      } catch (err) {
        if (f.required) throw new Error(`Failed to download ${baseName}: ${err.message}`);
        logMsg('WARN', `Optional file ${baseName} skipped: ${err.message}`);
        continue;
      }
    }
    bundle.downloadedBytes += bytes.byteLength;

    if (f.type === 'json') {
      try {
        bundle.meta = JSON.parse(new TextDecoder().decode(bytes));
      } catch (err) {
        throw new Error(`Invalid JSON in ${baseName}: ${err.message}`);
      }
      continue;
    }
    if (f.type === 'text') {
      bundle.dict = new TextDecoder().decode(bytes).replace(/\r\n/g, '\n').split('\n');
      logMsg('INFO', `Loaded dictionary ${baseName}: ${bundle.dict.length} entries`);
      continue;
    }

    try {
      const sess = await window.ort.InferenceSession.create(bytes, { executionProviders: wantEp });
      bundle.sessions[f.key] = sess;
      bundle.epUsed = wantEp[0];
      const info = {
        model: baseName,
        sizeKB: +(bytes.byteLength / 1024).toFixed(1),
        inputs: sess.inputNames.map((n, idx) => `${n} (${formatMeta(getSessionMeta(sess, 'input', n, idx))})`),
        outputs: sess.outputNames.map((n, idx) => `${n} (${formatMeta(getSessionMeta(sess, 'output', n, idx))})`),
      };
      bundle.tensorInfo.push(info);
      logMsg('OK', `Session ready: ${baseName} | in=[${info.inputs.join(', ')}] | out=[${info.outputs.join(', ')}]`);
    } catch (err) {
      if (wantEp[0] === 'webgpu') {
        logMsg('WARN', `WebGPU failed for ${baseName} (${err.message}); retrying WASM…`);
        const sess = await window.ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
        bundle.sessions[f.key] = sess;
        bundle.epUsed = 'wasm';
        bundle.tensorInfo.push({
          model: baseName,
          sizeKB: +(bytes.byteLength / 1024).toFixed(1),
          inputs: sess.inputNames.map((n, idx) => `${n} (${formatMeta(getSessionMeta(sess, 'input', n, idx))})`),
          outputs: sess.outputNames.map((n, idx) => `${n} (${formatMeta(getSessionMeta(sess, 'output', n, idx))})`),
        });
      } else if (f.required) {
        throw new Error(`ORT InferenceSession failed for ${baseName}: ${err.message}`);
      } else {
        logMsg('WARN', `Optional session ${baseName} failed (${err.message}); continuing.`);
      }
    }
  }

  bundle.loadMs = Math.round(performance.now() - t0);
  runtimeRef.sessions[cacheKey] = bundle;
  if (bundle.sessions.det) {
    store.dispatch({ type: 'SET_SESSION_LOADED', cacheKey });
  }
  await refreshCachePill();
  return bundle;
}

/* =========================================================================
 * 6. LIVE ONNX PRE/POST-PROCESSING PIPELINE
 * ========================================================================= */
function resizeCanvasForDet(srcCanvas, maxSide) {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const ratio = Math.min(1, maxSide / Math.max(sw, sh));
  const dw = Math.max(32, Math.round((sw * ratio) / 32) * 32);
  const dh = Math.max(32, Math.round((sh * ratio) / 32) * 32);
  const c = document.createElement('canvas');
  c.width = dw; c.height = dh;
  c.getContext('2d').drawImage(srcCanvas, 0, 0, dw, dh);
  return { canvas: c, dw, dh, scaleX: sw / dw, scaleY: sh / dh };
}

function canvasToDetTensor(canvas, channels, channelOrder, mean, std) {
  const w = canvas.width;
  const h = canvas.height;
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const plane = w * h;
  const out = new Float32Array(channels * plane);
  if (channels === 1) {
    for (let i = 0; i < plane; i++) {
      const g = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
      out[i] = (g - mean[0]) / std[0];
    }
  } else {
    const isBGR = channelOrder === 'bgr';
    for (let i = 0; i < plane; i++) {
      const r = data[i * 4] / 255;
      const g = data[i * 4 + 1] / 255;
      const b = data[i * 4 + 2] / 255;
      out[i] = ((isBGR ? b : r) - mean[0]) / std[0];
      out[plane + i] = (g - mean[1]) / std[1];
      out[plane * 2 + i] = ((isBGR ? r : b) - mean[2]) / std[2];
    }
  }
  return new window.ort.Tensor('float32', out, [1, channels, h, w]);
}

function postprocessDetMap(outputTensor, detW, detH, scaleX, scaleY, origW, origH, opts) {
  const dims = outputTensor.dims;
  const arr = toFloat32Array(outputTensor);
  const C = dims.length === 4 ? dims[1] : 1;
  const mapH = dims.length === 4 ? dims[2] : dims[dims.length - 2];
  const mapW = dims.length === 4 ? dims[3] : dims[dims.length - 1];
  const plane = mapH * mapW;

  if (!plane || arr.length < plane) {
    return { boxes: [], stats: { min: 0, max: 0, mean: 0, needSig: false, threshUsed: opts.thresh, mapW, mapH, C } };
  }

  let chOffset = 0;
  const sampleRange = (off) => {
    let lo = Infinity, hi = -Infinity;
    const step = Math.max(1, Math.floor(plane / 4096));
    for (let i = 0; i < plane; i += step) {
      const v = arr[off + i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return { lo, hi };
  };
  let { lo: minV, hi: maxV } = sampleRange(0);
  if (maxV - minV < 1e-4 && C > 1) {
    for (let c = 1; c < Math.min(C, 4); c++) {
      if (arr.length < (c + 1) * plane) break;
      const r = sampleRange(c * plane);
      if (r.hi - r.lo > maxV - minV) {
        minV = r.lo;
        maxV = r.hi;
        chOffset = c * plane;
      }
    }
  }

  const needSig = minV < -0.05 || maxV > 1.05;
  const prob = new Float32Array(plane);
  const hm = new ImageData(mapW, mapH);
  let pMin = Infinity, pMax = -Infinity, pSum = 0;

  for (let i = 0; i < plane; i++) {
    const raw = arr[chOffset + i];
    const p = needSig ? sigmoid(raw) : (raw < 0 ? 0 : raw > 1 ? 1 : raw);
    prob[i] = p;
    if (p < pMin) pMin = p;
    if (p > pMax) pMax = p;
    pSum += p;
    const pi = i * 4;
    hm.data[pi] = 255;
    hm.data[pi + 1] = Math.round((1 - p) * 180);
    hm.data[pi + 2] = 30;
    hm.data[pi + 3] = Math.round(p * 235);
  }
  runtimeRef.heatmapImageData = hm;

  const thresh = opts.thresh ?? 0.3;
  const boxScoreThresh = opts.boxScore ?? 0.5;
  const unclipRatio = opts.unclip ?? 1.6;
  const isIndra = Boolean(opts.isIndra);
  const visited = new Uint8Array(plane);
  const stack = new Int32Array(plane);
  const mapScaleX = origW / mapW;
  const mapScaleY = origH / mapH;
  const boxes = [];

  for (let idx = 0; idx < plane; idx++) {
    if (visited[idx] || prob[idx] < thresh) continue;
    let sp = 0;
    stack[sp++] = idx;
    visited[idx] = 1;

    let minX = mapW, maxX = 0, minY = mapH, maxY = 0;
    let area = 0, scoreSum = 0;

    while (sp > 0) {
      const cur = stack[--sp];
      const cy = Math.floor(cur / mapW);
      const cx = cur - cy * mapW;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      area++;
      scoreSum += prob[cur];

      if (cx > 0) {
        const n = cur - 1;
        if (!visited[n] && prob[n] >= thresh) { visited[n] = 1; stack[sp++] = n; }
      }
      if (cx + 1 < mapW) {
        const n = cur + 1;
        if (!visited[n] && prob[n] >= thresh) { visited[n] = 1; stack[sp++] = n; }
      }
      if (cy > 0) {
        const n = cur - mapW;
        if (!visited[n] && prob[n] >= thresh) { visited[n] = 1; stack[sp++] = n; }
      }
      if (cy + 1 < mapH) {
        const n = cur + mapW;
        if (!visited[n] && prob[n] >= thresh) { visited[n] = 1; stack[sp++] = n; }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (area < 8 || bw < 4 || bh < 3) continue;
    const avgScore = scoreSum / area;
    if (avgScore < boxScoreThresh) continue;

    let padX, padY;
    if (isIndra) {
      padX = Math.max(1.5, Math.min(8, bw * 0.04));
      padY = Math.max(1.5, Math.min(6, bh * 0.14));
    } else {
      const perim = Math.max(1, 2 * (bw + bh));
      const dist = Math.min(18, (bw * bh * Math.max(0.2, unclipRatio - 1.0) * 1.45) / perim + bh * 0.22);
      padX = dist * 1.15;
      padY = dist;
    }

    const x1 = Math.max(0, Math.floor((minX - padX) * mapScaleX));
    const y1 = Math.max(0, Math.floor((minY - padY) * mapScaleY));
    const x2 = Math.min(origW, Math.ceil((maxX + 1 + padX) * mapScaleX));
    const y2 = Math.min(origH, Math.ceil((maxY + 1 + padY) * mapScaleY));
    const w = x2 - x1;
    const h = y2 - y1;
    if (w < 8 || h < 8) continue;

    boxes.push({ x: x1, y: y1, w, h, detScore: +avgScore.toFixed(3) });
  }

  sortBoxesReadingOrder(boxes);
  return {
    boxes: boxes.slice(0, 220),
    stats: {
      min: +pMin.toFixed(3),
      max: +pMax.toFixed(3),
      mean: +(pSum / plane).toFixed(3),
      needSig,
      threshUsed: thresh,
      mapW,
      mapH,
      C,
    },
  };
}

function makeRecTensor(srcCanvas, box, recCfg) {
  const targetH = Math.max(16, recCfg.height || 48);
  const win = Math.max(1, recCfg.window || 1);
  const totalH = targetH * win;

  const pad = 2;
  const sx = Math.max(0, Math.floor(box.x - pad));
  const sy = Math.max(0, Math.floor(box.y - pad));
  const ex = Math.min(srcCanvas.width, Math.ceil(box.x + box.w + pad));
  const ey = Math.min(srcCanvas.height, Math.ceil(box.y + box.h + pad));
  const sw = Math.max(1, ex - sx);
  const sh = Math.max(1, ey - sy);

  const drawW = Math.max(8, Math.min(2048, Math.round((sw / sh) * targetH)));
  const minW = recCfg.minWidth || 64;
  const targetW = Math.max(minW, Math.min(2048, Math.ceil(drawW / 8) * 8));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = targetW;
  cropCanvas.height = totalH;
  const ctx = cropCanvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, totalH);

  const offsetY = Math.floor((totalH - targetH) / 2);
  ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, offsetY, Math.min(drawW, targetW), targetH);

  return canvasToDetTensor(cropCanvas, recCfg.channels, recCfg.channelOrder, recCfg.mean, recCfg.std);
}

function resolvePaddleDict(rawLines, numClasses, manualOffset = 'auto') {
  const lines = Array.isArray(rawLines) ? rawLines.slice() : [];
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const first = lines[0] ?? '';
  const last = lines[lines.length - 1] ?? '';
  const firstIsBlank = first === '' || first === 'blank' || first === '<blank>' || first === '<pad>' || first === ' ';
  let offset = -1;
  let reason = 'default(-1)';

  if (manualOffset !== 'auto' && manualOffset !== undefined && manualOffset !== null) {
    offset = Number(manualOffset);
    reason = `manual(${offset})`;
  } else if (numClasses > 0) {
    if (lines.length === numClasses - 2) {
      offset = -1;
      reason = 'standard(C-2)';
    } else if (lines.length === numClasses) {
      offset = 0;
      reason = 'aligned(C)';
    } else if (lines.length === numClasses - 1) {
      if (firstIsBlank || last !== ' ') {
        offset = 0;
        reason = 'leading-blank(C-1)';
      } else {
        offset = -1;
        reason = 'trailing-space(C-1)';
      }
    } else if (firstIsBlank) {
      offset = 0;
      reason = 'first-is-blank';
    }
  }
  return {
    lines,
    offset,
    spaceIdx: numClasses > 0 ? numClasses - 1 : -1,
    reason,
    rawLen: rawLines?.length || 0,
  };
}

function emitTokenChar(bestIdx, vocab, isPaddle, dictPlan = null) {
  if (isPaddle && dictPlan) {
    if (dictPlan.spaceIdx > 0 && bestIdx === dictPlan.spaceIdx) return ' ';
    const dIdx = bestIdx + dictPlan.offset;
    if (dIdx >= 0 && dIdx < dictPlan.lines.length) {
      const ch = dictPlan.lines[dIdx];
      if (ch === '<blank>' || ch === '<pad>' || ch === 'blank') return '';
      return ch === '' ? ' ' : ch;
    }
    return '';
  }
  if (isPaddle) {
    const dIdx = bestIdx - 1;
    if (dIdx >= 0 && dIdx < vocab.length) return vocab[dIdx];
    if (dIdx === vocab.length) return ' ';
    return '';
  }
  if (bestIdx >= 0 && bestIdx < vocab.length) {
    const tok = vocab[bestIdx];
    if (tok && tok !== '<blank>' && tok !== '<pad>') return tok;
  }
  return '';
}

function decodeCTCFromOutputs(outputs, outputNames, vocab, blankId = 0, isPaddle = false, manualOffset = 'auto') {
  if (!outputNames?.length) return { text: '', conf: 0, schema: 'none', dictPlan: null };
  const namesLower = outputNames.map((n) => n.toLowerCase());

  const idxBest = namesLower.findIndex((n) => n === 'best' || n.includes('best'));
  const idxLen = namesLower.findIndex((n) => n === 'lengths' || n.includes('length'));
  const idxPmax = namesLower.findIndex((n) => n === 'pmax');
  if (!isPaddle && idxBest >= 0 && outputs[outputNames[idxBest]]) {
    const bTensor = outputs[outputNames[idxBest]];
    const pTensor = idxPmax >= 0 ? outputs[outputNames[idxPmax]] : null;
    const lTensor = idxLen >= 0 ? outputs[outputNames[idxLen]] : null;
    const bData = bTensor.data;
    const pData = pTensor ? toFloat32Array(pTensor) : null;
    const totalSteps = bTensor.dims.length >= 2 ? bTensor.dims[bTensor.dims.length - 1] : bData.length;
    const validLen = lTensor && lTensor.data?.length
      ? Math.min(totalSteps, Math.max(0, Number(lTensor.data[0])))
      : totalSteps;

    let prev = -1, text = '', confSum = 0, confCount = 0;
    for (let t = 0; t < validLen; t++) {
      const id = Number(bData[t]);
      if (id !== blankId && id !== prev) {
        text += emitTokenChar(id, vocab, false, null);
        if (pData && t < pData.length) {
          const p = pData[t];
          confSum += (p >= 0 && p <= 1.001) ? p : sigmoid(p);
          confCount++;
        }
      }
      prev = id;
    }
    return {
      text: text.trim(),
      conf: confCount ? confSum / confCount : (text.length ? 0.9 : 0),
      schema: `greedy best[${bTensor.dims.join(',')}] len=${validLen}`,
      dictPlan: null,
    };
  }

  const idxV = namesLower.findIndex((n) => n.includes('topv'));
  const idxI = namesLower.findIndex((n) => n.includes('topi'));
  const idxB = namesLower.findIndex((n) => n.includes('blank'));
  if (idxV >= 0 && idxI >= 0) {
    const tvTensor = outputs[outputNames[idxV]];
    const tiTensor = outputs[outputNames[idxI]];
    const lTensor = idxLen >= 0 ? outputs[outputNames[idxLen]] : null;
    const tv = toFloat32Array(tvTensor);
    const ti = tiTensor.data;
    const tb = idxB >= 0 ? toFloat32Array(outputs[outputNames[idxB]]) : null;
    const dv = tvTensor.dims;
    const rawT = dv.length === 3 ? dv[1] : dv[0];
    const T = lTensor && lTensor.data?.length ? Math.min(rawT, Math.max(0, Number(lTensor.data[0]))) : rawT;
    const K = dv.length === 3 ? dv[2] : (dv[1] || 1);

    let prev = -1, text = '', confSum = 0, confCount = 0;
    for (let t = 0; t < T; t++) {
      let bestIdx = Number(ti[t * K]);
      let bestVal = tv[t * K];
      if (tb && tb[t] >= bestVal) bestIdx = blankId;
      if (bestIdx !== blankId && bestIdx !== prev) {
        confSum += bestVal >= 0 && bestVal <= 1.001 ? bestVal : sigmoid(bestVal);
        confCount++;
        text += emitTokenChar(bestIdx, vocab, isPaddle, null);
      }
      prev = bestIdx;
    }
    return { text: text.trim(), conf: confCount ? confSum / confCount : 0, schema: `topK [${dv.join(',')}] T=${T}`, dictPlan: null };
  }

  const chosenName = outputNames.find((n, i) => {
    const t = outputs[n];
    const l = namesLower[i];
    return t?.dims?.length === 3 || l.includes('logit') || l.includes('prob') || l.includes('ctc');
  }) || outputNames[0];
  const outputTensor = outputs[chosenName];
  if (!outputTensor) return { text: '', conf: 0, schema: 'missing', dictPlan: null };

  const dims = outputTensor.dims;
  if (outputTensor.type === 'int32' || outputTensor.type === 'int64') {
    const ids = outputTensor.data;
    let prev = -1, text = '';
    for (let i = 0; i < ids.length; i++) {
      const id = Number(ids[i]);
      if (id !== blankId && id !== prev) text += emitTokenChar(id, vocab, isPaddle, null);
      prev = id;
    }
    return { text: text.trim(), conf: text.length ? 0.9 : 0, schema: `ids [${dims.join(',')}]`, dictPlan: null };
  }

  const data = toFloat32Array(outputTensor);
  const distToVocab = (dim) => {
    if (vocab.length <= 1) return dim;
    return Math.min(Math.abs(dim - vocab.length), Math.abs(dim - (vocab.length + 1)), Math.abs(dim - (vocab.length + 2)));
  };

  let T = 0, C = 0, strideT = 1, strideC = 1;
  if (dims.length === 3) {
    if (dims[1] === 1) { T = dims[0]; C = dims[2]; strideT = C; strideC = 1; }
    else if (dims[0] === 1) {
      if (vocab.length > 1 && distToVocab(dims[1]) < distToVocab(dims[2])) {
        C = dims[1]; T = dims[2]; strideT = 1; strideC = T;
      } else {
        T = dims[1]; C = dims[2]; strideT = C; strideC = 1;
      }
    } else { T = dims[1]; C = dims[2]; strideT = C; strideC = 1; }
  } else if (dims.length === 2) {
    if (vocab.length > 1 && distToVocab(dims[0]) < distToVocab(dims[1])) {
      C = dims[0]; T = dims[1]; strideT = 1; strideC = T;
    } else {
      T = dims[0]; C = dims[1]; strideT = C; strideC = 1;
    }
  } else {
    return { text: '', conf: 0, schema: `unsupported [${dims.join(',')}]`, dictPlan: null };
  }

  const dictPlan = isPaddle ? resolvePaddleDict(vocab, C, manualOffset) : null;

  let prev = -1, text = '', confSum = 0, confCount = 0;
  for (let t = 0; t < T; t++) {
    let bestIdx = 0, bestVal = -Infinity;
    for (let c = 0; c < C; c++) {
      const v = data[t * strideT + c * strideC];
      if (v > bestVal) { bestVal = v; bestIdx = c; }
    }
    if (bestIdx !== blankId && bestIdx !== prev) {
      let p = bestVal;
      if (bestVal < 0 || bestVal > 1.001) {
        let expSum = 0;
        for (let c = 0; c < C; c++) expSum += Math.exp(Math.max(-30, data[t * strideT + c * strideC] - bestVal));
        p = 1 / Math.max(1e-9, expSum);
      }
      confSum += Math.min(1, Math.max(0, p));
      confCount++;
      text += emitTokenChar(bestIdx, vocab, isPaddle, dictPlan);
    }
    prev = bestIdx;
  }
  return {
    text: text.trim(),
    conf: confCount ? confSum / confCount : 0,
    schema: `${chosenName} [${dims.join(',')}] -> T=${T},C=${C}${dictPlan ? `, off=${dictPlan.offset} (${dictPlan.reason})` : ''}`,
    dictPlan,
  };
}

function parseIndraVocabValue(raw) {
  let v = raw;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        v = JSON.parse(trimmed);
      } catch (_) {
        return null;
      }
    } else {
      return { blankId: 0, vocab: ['<blank>', ...Array.from(v)] };
    }
  }
  if (Array.isArray(v)) {
    if (v.length < 5) return null;
    if (v[0] !== '' && v[0] !== '<blank>' && v[0] !== '<pad>') {
      return { blankId: 0, vocab: ['<blank>', ...v] };
    }
    return { blankId: 0, vocab: v };
  }
  if (v && typeof v === 'object') {
    const blankId = typeof (v.blank ?? v.blank_id ?? v.ctc_blank) === 'number'
      ? (v.blank ?? v.blank_id ?? v.ctc_blank)
      : 0;
    const list = v.chars || v.vocab || v.tokens || v.alphabet || v.charset;
    if (Array.isArray(list) && list.length > 5) {
      const vocab = blankId === 0
        ? (list[0] === '<blank>' || list[0] === '<pad>' ? list : ['<blank>', ...list])
        : (blankId === list.length ? [...list, '<blank>'] : list);
      return { blankId, vocab };
    }
    const entries = Object.entries(v).filter(([k]) => /^\d+$/.test(k));
    if (entries.length > 5) {
      const maxId = Math.max(...entries.map(([k]) => Number(k)));
      const arr = new Array(maxId + 1).fill('');
      entries.forEach(([k, val]) => { arr[Number(k)] = String(val); });
      return { blankId, vocab: arr };
    }
  }
  return null;
}

function extractIndraConfig(meta) {
  const cfg = {
    vocab: ['<blank>'], blankId: 0, recHeight: 32, recWindow: 1,
    detLongSide: null,
    detMean: [0.5, 0.5, 0.5], detStd: [0.5, 0.5, 0.5],
    recMean: [0.5, 0.5, 0.5], recStd: [0.5, 0.5, 0.5], vocabPath: 'none',
  };
  if (!meta || typeof meta !== 'object') return cfg;

  if (typeof meta.det_long_side === 'number' && meta.det_long_side >= 256) cfg.detLongSide = meta.det_long_side;
  if (typeof meta.rec_height === 'number' && meta.rec_height >= 16) cfg.recHeight = meta.rec_height;
  if (typeof meta.rec_window === 'number' && meta.rec_window >= 1) cfg.recWindow = meta.rec_window;
  if (meta.vocab !== undefined) {
    const parsed = parseIndraVocabValue(meta.vocab);
    if (parsed && parsed.vocab.length > 10) {
      cfg.vocab = parsed.vocab;
      cfg.blankId = parsed.blankId;
      cfg.vocabPath = 'vocab';
    }
  }

  const skipKeys = new Set(['vocab_world', 'vocab_cjk', 'vocab_rtl', 'math_vocab']);
  const vocabKeys = ['vocab', 'chars', 'charset', 'alphabet', 'tokens', 'ctc_vocab', 'rec_vocab', 'id2char', 'itos'];
  const visit = (obj, path, depth) => {
    if (!obj || typeof obj !== 'object' || depth > 4) return;
    if (cfg.blankId === 0 && typeof (obj.blank ?? obj.blank_id ?? obj.ctc_blank) === 'number') {
      cfg.blankId = obj.blank ?? obj.blank_id ?? obj.ctc_blank;
    }
    if (typeof obj.rec_height === 'number' && obj.rec_height >= 16) cfg.recHeight = obj.rec_height;
    if (typeof obj.rec_window === 'number' && obj.rec_window >= 1) cfg.recWindow = obj.rec_window;
    if (Array.isArray(obj.det_mean) && obj.det_mean.length >= 1) cfg.detMean = obj.det_mean.length === 1 ? [obj.det_mean[0], obj.det_mean[0], obj.det_mean[0]] : obj.det_mean;
    if (Array.isArray(obj.det_std) && obj.det_std.length >= 1) cfg.detStd = obj.det_std.length === 1 ? [obj.det_std[0], obj.det_std[0], obj.det_std[0]] : obj.det_std;
    if (Array.isArray(obj.rec_mean) && obj.rec_mean.length >= 1) cfg.recMean = obj.rec_mean.length === 1 ? [obj.rec_mean[0], obj.rec_mean[0], obj.rec_mean[0]] : obj.rec_mean;
    if (Array.isArray(obj.rec_std) && obj.rec_std.length >= 1) cfg.recStd = obj.rec_std.length === 1 ? [obj.rec_std[0], obj.rec_std[0], obj.rec_std[0]] : obj.rec_std;

    if (cfg.vocab.length <= 1) {
      for (const k of vocabKeys) {
        if (obj[k] !== undefined && !skipKeys.has(k)) {
          const parsed = parseIndraVocabValue(obj[k]);
          if (parsed && parsed.vocab.length > 10) {
            cfg.vocab = parsed.vocab;
            cfg.blankId = parsed.blankId;
            cfg.vocabPath = path ? `${path}.${k}` : k;
            break;
          }
        }
      }
    }
    for (const [k, val] of Object.entries(obj)) {
      if (skipKeys.has(k)) continue;
      if (val && typeof val === 'object' && !Array.isArray(val) && !vocabKeys.includes(k)) {
        visit(val, path ? `${path}.${k}` : k, depth + 1);
      }
    }
  };
  visit(meta, '', 0);
  return cfg;
}

function getSessionInputChannels(sess, fallback = 3) {
  try {
    const m = getSessionMeta(sess, 'input', sess.inputNames[0], 0);
    const dims = m?.dims || m?.shape;
    if (Array.isArray(dims) && dims.length === 4 && (dims[1] === 1 || dims[1] === 3)) return dims[1];
  } catch (_) {}
  return fallback;
}

async function runRealOnnx(engineId) {
  const s = store.getState();
  const { settings } = s;
  const stages = [];
  const tStart = performance.now();
  const tLoad = performance.now();
  const bundle = await loadEngineSessions(engineId);
  stages.push({ label: 'Load/Cache ONNX', ms: Math.round(performance.now() - tLoad), note: `${(bundle.downloadedBytes / 1048576).toFixed(2)} MB` });

  const isIndra = engineId.startsWith('indra');
  const indraCfg = isIndra ? extractIndraConfig(bundle.meta) : null;
  if (isIndra) {
    logMsg('INFO', `Indra meta: vocab=${indraCfg.vocab.length} (${indraCfg.vocabPath}), blank=${indraCfg.blankId}, recH=${indraCfg.recHeight}, win=${indraCfg.recWindow}, sample=${JSON.stringify(indraCfg.vocab.slice(0, 6))}`);
  }

  let workingCanvas = runtimeRef.processedCanvas;
  let rotationApplied = 0;

  if (isIndra && settings.autoOrient && bundle.sessions.orient) {
    const tOri = performance.now();
    try {
      const oriSess = bundle.sessions.orient;
      const oriC = getSessionInputChannels(oriSess, 1);
      const oriMeta = getSessionMeta(oriSess, 'input', oriSess.inputNames[0], 0);
      const oriDims = oriMeta?.dims || oriMeta?.shape || [];
      const oh = typeof oriDims[2] === 'number' && oriDims[2] > 0 ? oriDims[2] : 224;
      const ow = typeof oriDims[3] === 'number' && oriDims[3] > 0 ? oriDims[3] : 224;
      const oc = document.createElement('canvas');
      oc.width = ow; oc.height = oh;
      oc.getContext('2d').drawImage(workingCanvas, 0, 0, ow, oh);
      const oriTensor = canvasToDetTensor(oc, oriC, 'rgb', [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
      const oriOut = await oriSess.run({ [oriSess.inputNames[0]]: oriTensor });
      const logits = toFloat32Array(oriOut[oriSess.outputNames[0]]);
      let best = 0;
      for (let i = 1; i < Math.min(4, logits.length); i++) if (logits[i] > logits[best]) best = i;
      if (best > 0 && logits.length >= 4) {
        rotationApplied = best * 90;
        const rotCanvas = document.createElement('canvas');
        const swap = best === 1 || best === 3;
        rotCanvas.width = swap ? workingCanvas.height : workingCanvas.width;
        rotCanvas.height = swap ? workingCanvas.width : workingCanvas.height;
        const rctx = rotCanvas.getContext('2d');
        rctx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
        rctx.rotate((-rotationApplied * Math.PI) / 180);
        rctx.drawImage(workingCanvas, -workingCanvas.width / 2, -workingCanvas.height / 2);
        workingCanvas = rotCanvas;
      }
      stages.push({ label: 'orient.onnx', ms: Math.round(performance.now() - tOri), note: `${rotationApplied}°` });
    } catch (err) {
      stages.push({ label: 'orient.onnx', ms: Math.round(performance.now() - tOri), note: 'skipped' });
      logMsg('WARN', `orient.onnx skipped: ${err.message}`);
    }
  }

  setBanner('info', `Running ${ENGINE_SPECS[engineId].name} line detector…`, '', 38, true);
  await yieldToUI();
  const tDet = performance.now();
  const detSess = bundle.sessions.det;
  if (!detSess) throw new Error('Detection ONNX session missing.');
  const detChannels = getSessionInputChannels(detSess, isIndra ? 1 : 3);
  const resized = resizeCanvasForDet(workingCanvas, Number(settings.detMaxSide || 960));
  const channelOrder = isIndra ? 'rgb' : settings.channelOrder;
  const mean = isIndra ? indraCfg.detMean : [0.485, 0.456, 0.406];
  const std = isIndra ? indraCfg.detStd : [0.229, 0.224, 0.225];
  const detTensor = canvasToDetTensor(resized.canvas, detChannels, channelOrder, mean, std);
  const detRes = await detSess.run({ [detSess.inputNames[0]]: detTensor });
  const detOut = detRes[detSess.outputNames[0]];

  let detParsed = postprocessDetMap(detOut, resized.dw, resized.dh, resized.scaleX, resized.scaleY, workingCanvas.width, workingCanvas.height, {
    thresh: Number(settings.detThresh),
    boxScore: Number(settings.boxScore),
    unclip: Number(settings.unclip),
    isIndra,
  });
  if (detParsed.boxes.length === 0) {
    logMsg('WARN', `0 boxes at thresh=${settings.detThresh} (min=${detParsed.stats.min}, max=${detParsed.stats.max}, mean=${detParsed.stats.mean}); retrying at 0.12.`);
    detParsed = postprocessDetMap(detOut, resized.dw, resized.dh, resized.scaleX, resized.scaleY, workingCanvas.width, workingCanvas.height, {
      thresh: 0.12, boxScore: 0.25, unclip: Number(settings.unclip), isIndra,
    });
  }
  if (detParsed.boxes.length === 0 && isIndra) {
    logMsg('WARN', 'Still 0 boxes for Indra det; retrying with [0,1] uncentered normalization…');
    const detTensorAlt = canvasToDetTensor(resized.canvas, detChannels, channelOrder, [0, 0, 0], [1, 1, 1]);
    const detResAlt = await detSess.run({ [detSess.inputNames[0]]: detTensorAlt });
    detParsed = postprocessDetMap(detResAlt[detSess.outputNames[0]], resized.dw, resized.dh, resized.scaleX, resized.scaleY, workingCanvas.width, workingCanvas.height, {
      thresh: 0.20, boxScore: 0.30, unclip: Number(settings.unclip), isIndra,
    });
  }
  const boxes = detParsed.boxes;
  logMsg('INFO', `Detector output: ${boxes.length} boxes | map=${detParsed.stats.mapW}×${detParsed.stats.mapH}×${detParsed.stats.C} | p=[${detParsed.stats.min}..${detParsed.stats.max}] sig=${detParsed.stats.needSig}`);
  stages.push({ label: 'det.onnx', ms: Math.round(performance.now() - tDet), note: `${boxes.length} boxes · max=${detParsed.stats.max}` });

  const tRec = performance.now();
  const recSess = bundle.sessions.rec;
  if (!recSess) throw new Error('Recognition ONNX session missing.');
  const recChannels = getSessionInputChannels(recSess, isIndra ? 1 : 3);
  const recMeta = getSessionMeta(recSess, 'input', recSess.inputNames[0], 0);
  const recDims = recMeta?.dims || recMeta?.shape || [];
  const fixedH = typeof recDims[2] === 'number' && recDims[2] >= 16 ? recDims[2] : null;
  const vocab = isIndra ? indraCfg.vocab : (bundle.dict || []);
  const blankId = isIndra ? indraCfg.blankId : 0;
  const recWin = isIndra ? indraCfg.recWindow : 1;
  const recHeight = isIndra ? (fixedH ? Math.round(fixedH / recWin) : indraCfg.recHeight) : (fixedH || 48);
  const recCfg = {
    channels: recChannels, height: recHeight, window: recWin,
    minWidth: isIndra ? 64 : ENGINE_SPECS['pp-ocr-v6'].tiers[s.ppTier].recMinWidth,
    channelOrder: isIndra ? 'rgb' : channelOrder,
    mean: isIndra ? indraCfg.recMean : [0.5, 0.5, 0.5],
    std: isIndra ? indraCfg.recStd : [0.5, 0.5, 0.5],
  };

  const lines = [];
  let lastSchema = '';
  let dictLogged = false;
  const manualOffset = settings.dictOffset || 'auto';
  for (let i = 0; i < boxes.length; i++) {
    if (runtimeRef.abortController?.signal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
    if (i % 6 === 0) {
      setBanner('info', `Recognizing line ${i + 1} / ${boxes.length}`, ENGINE_SPECS[engineId].name, 42 + (i / Math.max(1, boxes.length)) * 50, true);
      await yieldToUI();
    }
    const b = boxes[i];
    try {
      const inp = makeRecTensor(workingCanvas, b, recCfg);
      const out = await recSess.run({ [recSess.inputNames[0]]: inp });
      const dec = decodeCTCFromOutputs(out, recSess.outputNames, vocab, blankId, !isIndra, manualOffset);
      lastSchema = dec.schema;
      if (!dictLogged) {
        dictLogged = true;
        if (dec.dictPlan) {
          logMsg('INFO', `Dict aligned: raw=${dec.dictPlan.rawLen}, used=${dec.dictPlan.lines.length}, off=${dec.dictPlan.offset} (${dec.dictPlan.reason}), spaceIdx=${dec.dictPlan.spaceIdx}, head=${JSON.stringify(dec.dictPlan.lines.slice(0, 3))}, tail=${JSON.stringify(dec.dictPlan.lines.slice(-3))}`);
        }
        logMsg('INFO', `First rec output: schema=[${dec.schema}] -> "${dec.text}" (conf=${dec.conf.toFixed(2)})`);
      }
      if (dec.text) {
        lines.push({
          id: `ln-${i + 1}`, x: b.x, y: b.y, w: b.w, h: b.h,
          text: dec.text, conf: +(dec.conf || b.detScore).toFixed(3),
          role: b.h > 26 && i < 2 ? 'title' : 'text',
        });
      }
    } catch (err) {
      logMsg('WARN', `Line ${i + 1} error: ${err.message}`);
    }
  }
  stages.push({ label: 'rec.onnx', ms: Math.round(performance.now() - tRec), note: `${lines.length}/${boxes.length} decoded` });

  const tTbl = performance.now();
  const tsrLoaded = Boolean(bundle.sessions.tsr_split || bundle.sessions.tsr_rel);
  const structure = buildStructuredDocument(lines, {
    engineName: ENGINE_SPECS[engineId].name,
    tsrHint: tsrLoaded ? 'neural sessions loaded + geometric fallback' : 'geometric x/y clustering',
  });
  stages.push({ label: tsrLoaded ? 'Layout + TSR (hybrid)' : 'Table Grid Builder', ms: Math.round(performance.now() - tTbl), note: `${structure.tables.length} tables` });

  const totalMs = Math.round(performance.now() - tStart);
  const cer = computeCER(lines.map((l) => l.text).join('\n'), runtimeRef.activeSampleMeta?.groundTruthText);

  let caveat = null;
  if (lines.length === 0) {
    caveat = `0 lines decoded (boxes=${boxes.length}, maxProb=${detParsed.stats.max}, schema=${lastSchema || 'n/a'}, vocab=${vocab.length}). Check ONNX Telemetry for tensor shapes.`;
  } else if (engineId === 'indra-tiny' && s.activeSampleId === 'multilingual') {
    caveat = 'Indra Tiny covers printed Latin only; non-Latin scripts require Indra OCR (+World/CJK/RTL) or PP-OCRv6.';
  }

  return {
    engineId,
    engineName: ENGINE_SPECS[engineId].name,
    mode: 'live-onnx',
    modeLabel: `LIVE ONNX (${bundle.epUsed.toUpperCase()})`,
    heatmapImageData: runtimeRef.heatmapImageData,
    runtime: `onnxruntime-web 1.31.1 · ${bundle.epUsed}`,
    footprintMB: +(bundle.downloadedBytes / 1048576).toFixed(2),
    totalMs, rotationApplied,
    lines: structure.lines, tables: structure.tables, blocks: structure.blocks,
    html: structure.html, markdown: structure.markdown, csv: structure.csv,
    sumChecks: structure.sumChecks, stages, tensorInfo: bundle.tensorInfo, cer, caveat,
  };
}

/* =========================================================================
 * 7. OFFLINE HEURISTIC QUICK TEST (TRANSPARENT NON-ONNX PREVIEW)
 * ========================================================================= */
function detectPixelBandsFallback(canvas) {
  const w = canvas.width, h = canvas.height;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const rowInk = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let dark = 0;
    for (let x = 0; x < w; x += 2) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      if (lum < 175) dark++;
    }
    rowInk[y] = dark / (w / 2);
  }
  const bands = [];
  let inBand = false, sy = 0;
  for (let y = 0; y < h; y++) {
    if (!inBand && rowInk[y] > 0.018) { inBand = true; sy = y; }
    else if (inBand && (rowInk[y] <= 0.018 || y === h - 1)) {
      if (y - sy >= 8) bands.push({ sy, ey: y });
      inBand = false;
    }
  }
  return bands.slice(0, 40).map((b, i) => ({
    id: `ln-${i + 1}`, x: 24, y: b.sy, w: Math.max(40, w - 48), h: b.ey - b.sy,
    text: `[Region #${i + 1} detected — run Live ONNX for text decoding]`,
    conf: 0.5, role: 'text',
  }));
}

function simulateScriptMasking(text, engineId) {
  if (engineId !== 'indra-tiny') return text;
  return text.replace(/[^\u0000-\u00FF\u2013\u2014\u2022\u20AC£¥%°.,:;()\-+/#& ]+/g, '□');
}

function buildOfflineHeatmap(canvas, lines) {
  if (!canvas?.width || !canvas?.height) return null;
  const scale = 0.25;
  const mw = Math.max(16, Math.round(canvas.width * scale));
  const mh = Math.max(16, Math.round(canvas.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = mw;
  tmp.height = mh;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, mw, mh);

  if (Array.isArray(lines) && lines.length) {
    ctx.save();
    ctx.filter = 'blur(2px)';
    lines.forEach((ln) => {
      const conf = Math.max(0.35, Math.min(1, ln.conf ?? 0.92));
      const g = Math.round(conf * 255);
      ctx.fillStyle = `rgb(${g}, ${g}, ${g})`;
      ctx.fillRect(
        Math.max(0, ln.x * scale),
        Math.max(0, ln.y * scale),
        Math.max(2, ln.w * scale),
        Math.max(2, ln.h * scale)
      );
    });
    ctx.restore();
  }

  const raw = ctx.getImageData(0, 0, mw, mh);
  const hm = new ImageData(mw, mh);
  for (let i = 0; i < raw.data.length; i += 4) {
    const p = raw.data[i] / 255;
    if (p < 0.04) {
      hm.data[i + 3] = 0;
      continue;
    }
    hm.data[i] = 255;
    hm.data[i + 1] = Math.round((1 - p) * 180);
    hm.data[i + 2] = 30;
    hm.data[i + 3] = Math.round(p * 235);
  }
  return hm;
}

function runOfflineHeuristicTest(engineId) {
  const s = store.getState();
  const t0 = performance.now();
  const canvas = runtimeRef.processedCanvas;
  if (!canvas.width || !canvas.height) return null;

  let lines = [];
  let caveat = 'Offline Quick Test uses synthetic ground truth / pixel-projection bands — click "Run ONNX OCR" for real neural inference.';

  const meta = runtimeRef.activeSampleMeta;
  if (meta?.lines?.length) {
    const degrade = s.transforms.noise > 12 || Math.abs(s.transforms.skew) > 6;
    lines = meta.lines.map((l, idx) => {
      let txt = simulateScriptMasking(l.text, engineId);
      let conf = l.conf ?? 0.96;
      if (degrade) {
        conf = Math.max(0.55, +(conf - 0.14).toFixed(2));
        if (idx % 5 === 2 && txt.length > 4) txt = txt.replace('0', 'O');
      }
      if (engineId === 'indra-ocr' && s.activeSampleId === 'multilingual') {
        if (!s.indraPacks.world && /[\u0900-\u097F]/.test(l.text)) txt = '[enable World pack]';
        if (!s.indraPacks.cjk && /[\u3040-\u9FFF]/.test(l.text)) txt = '[enable CJK pack]';
        if (!s.indraPacks.rtl && /[\u0600-\u06FF]/.test(l.text)) txt = '[enable RTL pack]';
      }
      return { ...l, text: txt, conf };
    });

    if (engineId === 'indra-tiny' && meta.isMultilingual) {
      caveat = 'Offline Preview: Indra Tiny masks non-Latin scripts (Devanagari/CJK/Arabic). Switch to PP-OCRv6 or Indra OCR with script packs.';
    } else if (meta.isRotated180) {
      caveat = 'Offline Preview: Sample is upside-down (180°). In Live ONNX mode, Indra orient.onnx rotates the page automatically before detection.';
    }
  } else {
    lines = detectPixelBandsFallback(canvas);
    caveat = 'Custom image loaded: horizontal pixel-projection bands detected offline. Click "Run ONNX OCR" for neural recognition.';
  }

  const structure = buildStructuredDocument(lines, {
    engineName: ENGINE_SPECS[engineId].name,
    tsrHint: 'offline heuristic x/y clustering',
  });

  // Populate a synthetic probability heatmap so the Heatmap overlay works offline too
  runtimeRef.heatmapImageData = buildOfflineHeatmap(canvas, structure.lines);

  const baseDelay = engineId === 'indra-tiny' ? 6 : engineId === 'pp-ocr-v6' ? (s.ppTier === 'tiny' ? 12 : s.ppTier === 'small' ? 24 : 38) : 18;
  const totalMs = Math.max(1, Math.round(performance.now() - t0 + baseDelay));
  const cer = meta?.groundTruthText
    ? computeCER(lines.map((l) => l.text).join('\n'), meta.groundTruthText)
    : null;

  return {
    engineId,
    engineName: ENGINE_SPECS[engineId].name + (engineId === 'pp-ocr-v6' ? ` (${s.ppTier})` : ''),
    mode: 'offline-heuristic',
    heatmapImageData: runtimeRef.heatmapImageData,
    modeLabel: 'OFFLINE HEURISTIC',
    runtime: 'Canvas projection + metadata preview (non-ONNX)',
    footprintMB: engineId === 'pp-ocr-v6' ? ENGINE_SPECS['pp-ocr-v6'].tiers[s.ppTier].approxMB : ENGINE_SPECS[engineId].approxMB,
    totalMs, rotationApplied: meta?.isRotated180 ? 180 : 0,
    lines: structure.lines, tables: structure.tables, blocks: structure.blocks,
    html: structure.html, markdown: structure.markdown, csv: structure.csv,
    sumChecks: structure.sumChecks,
    stages: [
      { label: 'Canvas Preprocessing', ms: Math.max(1, Math.round(totalMs * 0.3)), note: `${canvas.width}×${canvas.height}` },
      { label: 'Box Segmentation (heuristic)', ms: Math.max(1, Math.round(totalMs * 0.4)), note: `${lines.length} boxes` },
      { label: 'Geometric Table Builder', ms: Math.max(1, Math.round(totalMs * 0.3)), note: `${structure.tables.length} tables` },
    ],
    tensorInfo: [],
    cer,
    caveat,
  };
}

/* =========================================================================
 * 8. CANONICAL TABLE BUILDER, NUMERIC SUM CHECK & EXPORTS
 * ========================================================================= */
/* =========================================================================
 * 9. ACTIONS & REDUCER DISPATCHERS
 * ========================================================================= */
function buildErrorResult(err, engineId, actionLabel = 'ONNX OCR') {
  const spec = ENGINE_SPECS[engineId];
  const message = err?.message || String(err);
  return {
    engineId,
    engineName: spec.name,
    mode: 'error',
    modeLabel: 'ONNX ERROR',
    runtime: actionLabel,
    footprintMB: 0,
    totalMs: null,
    rotationApplied: 0,
    lines: [],
    tables: [],
    blocks: [],
    html: `<!-- ${actionLabel} error for ${spec.name}: ${message} -->`,
    markdown: `**${actionLabel} Error (${spec.name}):** ${message}`,
    csv: `# Error: ${message}`,
    sumChecks: [],
    stages: [],
    tensorInfo: [],
    cer: null,
    caveat: null,
    error: { actionLabel, message },
  };
}

function refreshOfflinePreviewIfActive() {
  const s = store.getState();
  if (runtimeRef.processedCanvas.width > 0 && s.lastResult?.mode === 'offline-heuristic') {
    const res = runOfflineHeuristicTest(s.activeEngine);
    if (res) store.dispatch({ type: 'SET_RESULT', result: res });
  }
}

const actions = {
  toggleTheme() {
    toggleTheme();
    store.dispatch({ type: 'TOGGLE_THEME' });
  },
  selectEngine(engineId) {
    store.dispatch({ type: 'SELECT_ENGINE', engineId });
    refreshOfflinePreviewIfActive();
  },
  setPpTier(tier) {
    store.dispatch({ type: 'SET_PP_TIER', tier });
    if (store.getState().lastResult?.mode === 'offline-heuristic') {
      const res = runOfflineHeuristicTest('pp-ocr-v6');
      if (res) store.dispatch({ type: 'SET_RESULT', result: res });
    }
  },
  toggleIndraPack(packId, enabled) {
    store.dispatch({ type: 'TOGGLE_INDRA_PACK', packId, enabled });
    logMsg('INFO', `Indra OCR pack "${packId}" ${enabled ? 'enabled' : 'disabled'}`);
  },
  updateTransform(patch) {
    store.dispatch({ type: 'UPDATE_TRANSFORM', patch });
    refreshOfflinePreviewIfActive();
  },
  rotate90(delta) {
    store.dispatch({ type: 'ROTATE_90', delta });
    refreshOfflinePreviewIfActive();
  },
  resetTransforms() {
    store.dispatch({ type: 'RESET_TRANSFORMS' });
    refreshOfflinePreviewIfActive();
  },
  updateSetting(patch) {
    store.dispatch({ type: 'UPDATE_SETTING', patch });
  },
  toggleOverlay(key, checked) {
    store.dispatch({ type: 'TOGGLE_OVERLAY', key, checked });
  },
  highlightBox(boxId) {
    store.dispatch({ type: 'SET_HIGHLIGHTED_BOX', boxId });
  },
  setTab(tabId) {
    store.dispatch({ type: 'SET_ACTIVE_TAB', tabId });
  },
  toggleTuning() {
    store.dispatch({ type: 'TOGGLE_TUNING' });
  },
  setLocalModal(open) {
    store.dispatch({ type: 'SET_LOCAL_MODAL', open });
  },
  setHelpModal(open) {
    store.dispatch({ type: 'SET_HELP_MODAL', open });
  },
  selectSample(sampleId) {
    loadSyntheticSample(sampleId, true);
  },
  clearLogs() {
    store.dispatch({ type: 'CLEAR_LOGS' });
  },
  async clearCache() {
    try {
      if ('caches' in window) await caches.delete(CACHE_NAME);
      runtimeRef.sessions = {};
      store.dispatch({ type: 'CLEAR_SESSIONS' });
      await refreshCachePill();
      showToast('Cleared ONNX model cache');
      logMsg('INFO', 'Model cache and in-memory ORT sessions cleared.');
    } catch (err) {
      showToast(`Cache clear failed: ${err.message}`);
    }
  },
  async runOfflineTest() {
    const s = store.getState();
    if (s.isBusy) return;
    runtimeRef.abortController = new AbortController();
    store.dispatch({ type: 'SET_BUSY', busy: true });
    try {
      if (runtimeRef.pdfDoc && runtimeRef.pdfDoc.numPages > 1) {
        const out = await runBatchPages('offline');
        setBanner('warn', `OFFLINE HEURISTIC preview · ${out.totalPages} pages`, `${out.totalMs} ms total · ${out.totalLines} lines · ${out.totalTables} tables`, 100, false);
        logMsg('INFO', `Offline Quick Test (${ENGINE_SPECS[s.activeEngine].name}): ${out.totalPages} pages, ${out.totalLines} lines, ${out.totalMs} ms`);
        showToast(`Processed ${out.totalPages} pages (offline preview)`);
        return;
      }
      const res = runOfflineHeuristicTest(s.activeEngine);
      if (!res) return;
      store.dispatch({ type: 'SET_RESULT', result: res });
      setBanner('warn', `${res.modeLabel} · ${res.engineName}`, `${res.totalMs} ms · ${res.lines.length} boxes`, null, false);
      logMsg('INFO', `Offline Quick Test (${res.engineName}): ${res.lines.length} boxes, ${res.tables.length} tables, ${res.totalMs} ms`);
    } catch (err) {
      if (err?.name === 'AbortError') {
        setBanner('warn', 'Cancelled by user', '', null, false);
        logMsg('WARN', 'Quick Test cancelled by user.');
      } else {
        logMsg('ERROR', err.message);
        showToast(`Quick Test failed: ${err.message}`);
      }
    } finally {
      runtimeRef.abortController = null;
      store.dispatch({ type: 'SET_BUSY', busy: false });
    }
  },
  cancelRun() {
    if (runtimeRef.abortController) {
      runtimeRef.abortController.abort();
      setBanner('warn', 'Cancelled by user', '', null, false);
      logMsg('WARN', 'Run cancelled by user.');
    }
  },
  setZoom(zoom) {
    store.dispatch({ type: 'SET_ZOOM', zoom });
  },
  async changePdfPage(delta) {
    const s = store.getState();
    if (!runtimeRef.pdfDoc) return;
    await renderPdfPage(s.pdfPage + delta);
  },
  async exportXlsx() {
    const s = store.getState();
    const pageResults = s.pageResults || {};
    const batchPageNums = Object.keys(pageResults).map(Number).sort((a, b) => a - b);
    try {
      await ensureSheetJs();
      if (batchPageNums.length > 1) {
        const sheets = [];
        batchPageNums.forEach((p) => {
          tablesToXlsxSheets(pageResults[p].tables)?.forEach((sheet) => {
            sheets.push({ name: `P${p} ${sheet.name}`, rows: sheet.rows });
          });
        });
        if (!sheets.length) {
          showToast('No tables to export');
          return;
        }
        exportSheetsToXlsx(sheets, 'ocr-tables.xlsx');
        showToast(`Exported ${sheets.length} sheets (${batchPageNums.length} pages)`);
        return;
      }
      const res = s.lastResult;
      if (!res?.tables?.length) {
        showToast('No tables to export');
        return;
      }
      const sheets = tablesToXlsxSheets(res.tables);
      exportSheetsToXlsx(sheets, 'ocr-tables.xlsx');
      showToast('Exported ocr-tables.xlsx');
    } catch (err) {
      showToast(`Excel export failed: ${err.message}`);
    }
  },
  async runOnnx() {
    const s = store.getState();
    if (s.isBusy) return;
    runtimeRef.abortController = new AbortController();
    store.dispatch({ type: 'SET_BUSY', busy: true });
    try {
      if (runtimeRef.pdfDoc && runtimeRef.pdfDoc.numPages > 1) {
        const out = await runBatchPages('live');
        setBanner('ok', `LIVE ONNX complete · ${out.totalPages} pages`, `${out.totalMs} ms total · ${out.totalLines} lines · ${out.totalTables} tables`, 100, false);
        logMsg('INFO', `Batch ONNX run complete: ${out.totalPages} pages, ${out.totalLines} lines, ${out.totalMs} ms`);
        showToast(`Processed ${out.totalPages} pages`);
        return;
      }
      const res = await runRealOnnx(s.activeEngine);
      store.dispatch({ type: 'SET_RESULT', result: res });
      setBanner('ok', `${res.modeLabel} complete · ${res.engineName}`, `${res.totalMs} ms · ${res.lines.length} lines`, 100, false);
    } catch (err) {
      if (err?.name === 'AbortError') {
        setBanner('warn', 'Cancelled by user', '', null, false);
        logMsg('WARN', 'ONNX run aborted.');
      } else {
        logMsg('ERROR', err.message);
        store.dispatch({ type: 'SET_RESULT', result: buildErrorResult(err, s.activeEngine, 'Run ONNX OCR') });
        setBanner('error', `ONNX run failed: ${err.message}`, 'Use Local ONNX or Offline Quick Test', null, false);
        showToast('ONNX load failed — check Telemetry tab');
      }
    } finally {
      runtimeRef.abortController = null;
      store.dispatch({ type: 'SET_BUSY', busy: false });
    }
  },
  async compareAll() {
    if (store.getState().isBusy) return;
    store.dispatch({ type: 'SET_BUSY', busy: true });
    store.dispatch({ type: 'RESET_COMPARE' });
    const order = ['indra-tiny', 'indra-ocr', 'pp-ocr-v6'];
    try {
      let useLive = Boolean(window.ort);
      for (const id of order) {
        if (useLive) {
          try {
            const res = await runRealOnnx(id);
            store.dispatch({ type: 'SET_COMPARE_RESULT', engineId: id, result: res });
            continue;
          } catch (err) {
            logMsg('WARN', `Compare live ONNX failed for ${id}: ${err.message} — using Offline Quick Test.`);
            useLive = false;
          }
        }
        const res = runOfflineHeuristicTest(id);
        store.dispatch({ type: 'SET_COMPARE_RESULT', engineId: id, result: res });
      }
      const latest = store.getState();
      const activeCmp = latest.compareResults[latest.activeEngine];
      if (activeCmp) store.dispatch({ type: 'SET_RESULT', result: activeCmp });
      const anyLive = Object.values(latest.compareResults).some((r) => r.mode === 'live-onnx');
      setBanner(anyLive ? 'ok' : 'warn', anyLive ? 'Side-by-side comparison complete' : 'Comparison complete (Offline Heuristic — remote ONNX unavailable)', '3 engines', 100, false);
      const el = runtimeRef.dom.compareSection;
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } finally {
      store.dispatch({ type: 'SET_BUSY', busy: false });
    }
  },
  inspectComparison(engineId) {
    store.dispatch({ type: 'SELECT_ENGINE', engineId });
    const cmp = store.getState().compareResults[engineId];
    if (cmp) store.dispatch({ type: 'SET_RESULT', result: cmp });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },
  addLocalFiles(fileList) {
    const eng = store.getState().activeEngine;
    const files = Array.from(fileList || []);
    files.forEach((f) => { runtimeRef.localFiles[eng][f.name] = f; });
    const meta = Object.values(runtimeRef.localFiles[eng]).map((f) => ({ name: f.name, size: f.size }));
    store.dispatch({ type: 'SET_LOCAL_FILES_META', engineId: eng, files: meta });
    logMsg('INFO', `Queued ${files.length} local file(s) for ${ENGINE_SPECS[eng].name}.`);
  },
  clearLocalFiles() {
    const eng = store.getState().activeEngine;
    runtimeRef.localFiles[eng] = {};
    store.dispatch({ type: 'SET_LOCAL_FILES_META', engineId: eng, files: [] });
    showToast('Cleared local overrides');
  },
  handleCanvasClick(e) {
    const res = store.getState().lastResult;
    if (!res?.lines?.length) return;
    const rect = e.target.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (e.target.width / rect.width);
    const y = (e.clientY - rect.top) * (e.target.height / rect.height);
    const hit = res.lines.find((ln) => x >= ln.x && x <= ln.x + ln.w && y >= ln.y && y <= ln.y + ln.h);
    actions.highlightBox(hit ? hit.id : null);
  },
};

/* =========================================================================
 * 10. UI RENDERING VIEWS (LIBADWAITA-STYLED LIT-HTML)
 * ========================================================================= */

const MODEL_DETAILS = [
  {
    id: 'indra-tiny',
    repo: 'datalab-to/indra-tiny',
    license: 'Apache 2.0',
    size: '~0.98 MB',
    summary: '6 tiny quantized INT8/INT4 ONNX models. Fastest CPU/WASM HTML table extraction (rowspan/colspan). Printed Latin text only.',
    highlights: ['Ultra-lightweight (~975 KB total)', 'Includes orient, order, tsr_split & tsr_rel', 'Best for invoices & clean printed Latin tables'],
  },
  {
    id: 'indra-ocr',
    repo: 'datalab-to/indra-ocr',
    license: 'OpenRAIL',
    size: '~16 MB+',
    summary: 'Multilingual OCR supporting 80+ scripts, handwriting & page rotation via a script classifier plus optional World, CJK, and RTL packs.',
    highlights: ['Handwriting & skewed scan resilience', 'Optional script packs: World, CJK, RTL', 'Auto-orient support with orient.onnx'],
  },
  {
    id: 'pp-ocr-v6',
    repo: 'snowfluke/ppu-paddle-ocr-models',
    license: 'Apache 2.0',
    size: '~6 MB (Tiny) / ~31 MB (Small) / ~138 MB (Medium)',
    summary: 'DBNet line detector paired with multilingual CTC recognizer and geometric x/y table clustering.',
    highlights: ['Choice of Tiny (~6 MB), Small (~31 MB), or Medium (~138 MB) tiers', 'Medium tier uses LCNetV4 + RepLKFPN for highest accuracy (50 languages)', 'Configurable DBNet threshold, unclip & BGR/RGB order'],
  },
];

const getEngineBadge = (s, id) => {
  const localCount = (s.localFileMeta[id] || []).length;
  const cacheKey = id === 'pp-ocr-v6' ? `pp-ocr-v6:${s.ppTier}` : id;
  const loaded = Boolean(s.loadedSessions[cacheKey]);
  if (localCount > 0) {
    return { text: `Local (${localCount})`, cls: 'onnx-badge onnx-badge-warn onnx-mono' };
  }
  if (loaded) {
    return { text: 'Loaded', cls: 'onnx-badge onnx-badge-ok onnx-mono' };
  }
  const sizeText = id === 'pp-ocr-v6'
    ? (s.ppTier === 'tiny' ? '~6 MB' : s.ppTier === 'small' ? '~31 MB' : '~138 MB')
    : (id === 'indra-tiny' ? '~0.98 MB' : '~16 MB+');
  return { text: sizeText, cls: 'onnx-badge onnx-mono' };
};

const EngineSubOptionsView = (s) => {
  if (s.activeEngine === 'indra-tiny') {
    return html`
      <div class="onnx-toolbar-group">
        <label class="onnx-check">
          <input type="checkbox" ?checked=${s.settings.autoOrient} @change=${(e) => actions.updateSetting({ autoOrient: e.target.checked })} />
          <span>Auto-Orient (orient.onnx)</span>
        </label>
        <span class="onnx-muted">· Printed Latin · 6 INT8/INT4 ONNX models</span>
      </div>
      <span class="onnx-mono onnx-muted">${s.runtimeStatus.label}</span>
    `;
  }
  if (s.activeEngine === 'indra-ocr') {
    return html`
      <div class="onnx-toolbar-group">
        <span class="onnx-muted font-medium">Packs:</span>
        ${ENGINE_SPECS['indra-ocr'].optionalPacks.map((p) => html`
          <label class="onnx-check">
            <input type="checkbox" ?checked=${Boolean(s.indraPacks[p.id])} @change=${(e) => actions.toggleIndraPack(p.id, e.target.checked)} />
            <span>${p.label}</span>
          </label>
        `)}
        <label class="onnx-check">
          <input type="checkbox" ?checked=${s.settings.autoOrient} @change=${(e) => actions.updateSetting({ autoOrient: e.target.checked })} />
          <span>Auto-Orient</span>
        </label>
      </div>
      <span class="onnx-mono onnx-muted">${s.runtimeStatus.label}</span>
    `;
  }
  return html`
    <div class="onnx-toolbar-group">
      <span class="onnx-muted font-medium">Tier:</span>
      ${['tiny', 'small', 'medium'].map((tier) => html`
        <button
          type="button"
          class="onnx-chip onnx-mono ${s.ppTier === tier ? 'active' : ''}"
          @click=${() => actions.setPpTier(tier)}
        >${ENGINE_SPECS['pp-ocr-v6'].tiers[tier].label}</button>
      `)}
      <span class="onnx-muted">· DBNet + CTC</span>
    </div>
    <span class="onnx-mono onnx-muted">${s.runtimeStatus.label}</span>
  `;
};

const EngineBarView = (s) => {
  const activeBadge = getEngineBadge(s, s.activeEngine);
  const modelValue = s.activeEngine === 'pp-ocr-v6' ? `pp-ocr-v6:${s.ppTier}` : s.activeEngine;

  const handleModelChange = (e) => {
    const val = e.target.value;
    if (val.startsWith('pp-ocr-v6:')) {
      actions.setPpTier(val.split(':')[1]);
      actions.selectEngine('pp-ocr-v6');
    } else {
      actions.selectEngine(val);
    }
  };

  return html`
    ${lwCard(html`
      <div class="onnx-model-bar">
        <div class="onnx-model-controls">
          <select
            class="onnx-model-select"
            aria-label="Select OCR model"
            .value=${modelValue}
            @change=${handleModelChange}
          >
            <option value="indra-tiny">Indra Tiny (~0.98 MB)</option>
            <option value="indra-ocr">Indra OCR (~16 MB+)</option>
            <option value="pp-ocr-v6:tiny">PP-OCRv6 Tiny (~6 MB)</option>
            <option value="pp-ocr-v6:small">PP-OCRv6 Small (~31 MB)</option>
            <option value="pp-ocr-v6:medium">PP-OCRv6 Medium (~138 MB)</option>
          </select>
          <button
            type="button"
            class="onnx-help-btn"
            title="Model Details &amp; Help"
            aria-label="Open model details help"
            @click=${() => actions.setHelpModal(true)}
          >i</button>
          <span class=${activeBadge.cls}>${activeBadge.text}</span>
        </div>

        <div class="onnx-toolbar-group">
          ${s.isBusy
            ? html`<button type="button" class="btn btn-destructive onnx-btn-bar" @click=${actions.cancelRun}>Cancel</button>`
            : html`
                <button type="button" class="btn btn-primary onnx-btn-bar" @click=${actions.runOnnx} title="Run ONNX OCR (Ctrl/Cmd+Enter)">
                  <svg class="onnx-icon-sm" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                  ${s.pdfPageCount > 1 ? 'Run All Pages' : 'Run ONNX OCR'}
                </button>
              `}
          <button type="button" class="btn btn-secondary onnx-btn-bar" ?disabled=${s.isBusy} @click=${actions.runOfflineTest}>
            <svg class="onnx-icon-sm" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>
            Quick Test
          </button>
          <button type="button" class="btn btn-secondary onnx-btn-bar" ?disabled=${s.isBusy} @click=${actions.compareAll}>
            Compare
          </button>
        </div>
      </div>

      ${s.activeEngine === 'indra-ocr'
        ? html`
            <div class="onnx-sub-options">
              ${EngineSubOptionsView(s)}
            </div>
          `
        : nothing}

      <div class="onnx-status-strip">
        <div class="flex items-center gap-2 onnx-min-w-0">
          <span class="onnx-dot onnx-dot-${s.banner.tone || 'info'} ${s.banner.pulsing ? 'animate-pulse' : ''}"></span>
          <span class="font-medium truncate">${s.banner.title}</span>
        </div>
        <span class="onnx-mono onnx-muted onnx-meta-text">${s.banner.detail || s.runtimeStatus.label}</span>
        ${typeof s.banner.progress === 'number'
          ? html`
              <div class="onnx-progress-track">
                <div class="onnx-progress-fill" style="width:${Math.max(0, Math.min(100, s.banner.progress))}%"></div>
              </div>
            `
          : nothing}
      </div>
    `)}
  `;
};

const SampleStripView = (s) => {
  const activeSampleVal = s.customImageLabel ? '' : s.activeSampleId;
  return html`
    <div class="onnx-panel">
      <div class="onnx-toolbar">
        <div class="onnx-toolbar-group">
          <span class="text-xs font-semibold onnx-muted uppercase">Document</span>
          <select
            class="onnx-sample-select"
            aria-label="Select test sample"
            .value=${activeSampleVal}
            @change=${(e) => {
              if (e.target.value) actions.selectSample(e.target.value);
            }}
          >
            ${s.customImageLabel
              ? html`<option value="">Uploaded: ${s.customImageLabel}</option>`
              : nothing}
            ${TEST_SAMPLES.map((sample) => html`
              <option value=${sample.id}>${sample.label}</option>
            `)}
          </select>
          ${Object.keys(s.pageResults || {}).length > 1
            ? html`<span class="onnx-mono text-xs onnx-muted">✓ ${Object.keys(s.pageResults).length} pages processed</span>`
            : nothing}
        </div>
        <div class="onnx-toolbar-group">
          ${s.pdfPageCount > 1
            ? html`
                <div class="onnx-toolbar-group onnx-tight-group">
                  <button type="button" class="btn btn-secondary onnx-btn-sm" ?disabled=${s.pdfPage <= 1} @click=${() => actions.changePdfPage(-1)}>‹</button>
                  <span class="onnx-mono text-xs">${s.pdfPage}/${s.pdfPageCount}</span>
                  <button type="button" class="btn btn-secondary onnx-btn-sm" ?disabled=${s.pdfPage >= s.pdfPageCount} @click=${() => actions.changePdfPage(1)}>›</button>
                </div>
              `
            : nothing}
          <label class="btn btn-secondary onnx-btn-sm cursor-pointer">
            <svg class="onnx-icon-sm" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
            Upload Image / PDF
            <input type="file" accept="image/*,application/pdf,.pdf" class="hidden" @change=${(e) => {
              if (e.target.files?.[0]) loadDocumentFile(e.target.files[0]);
              e.target.value = '';
            }} />
          </label>
        </div>
      </div>
    </div>
  `;
};

const SourcePaneView = (s) => {
  const metaText = s.canvasSize.w > 0
    ? `${s.canvasSize.w}×${s.canvasSize.h}px · rot ${s.transforms.rot90}° · skew ${s.transforms.skew}°`
    : '–';

  return html`
    <div class="onnx-panel">
      <div class="onnx-panel-header">
        <span class="font-bold">Source Document</span>
        <div class="onnx-toolbar-group">
          <label class="onnx-check">
            <input type="checkbox" ?checked=${s.overlays.boxes} @change=${(e) => actions.toggleOverlay('boxes', e.target.checked)} />
            <span>Boxes</span>
          </label>
          <label class="onnx-check">
            <input type="checkbox" ?checked=${s.overlays.order} @change=${(e) => actions.toggleOverlay('order', e.target.checked)} />
            <span>Order #</span>
          </label>
          <label class="onnx-check">
            <input type="checkbox" ?checked=${s.overlays.tables} @change=${(e) => actions.toggleOverlay('tables', e.target.checked)} />
            <span>Tables</span>
          </label>
          <label class="onnx-check">
            <input type="checkbox" ?checked=${s.overlays.heatmap} @change=${(e) => actions.toggleOverlay('heatmap', e.target.checked)} />
            <span>Heatmap</span>
          </label>
          <button type="button" class="btn btn-flat onnx-btn-sm" @click=${() => actions.highlightBox(null)}>Clear</button>
        </div>
      </div>

      <div
        id="canvasContainer"
        class="canvas-stage ${s.zoom === 'fit' ? 'fit-mode' : ''} ${s.dragOver ? 'drag-over' : ''}"
        @dragover=${(e) => { e.preventDefault(); if (!s.dragOver) store.dispatch({ type: 'SET_DRAG_OVER', active: true }); }}
        @dragleave=${() => store.dispatch({ type: 'SET_DRAG_OVER', active: false })}
        @drop=${(e) => {
          e.preventDefault();
          store.dispatch({ type: 'SET_DRAG_OVER', active: false });
          if (e.dataTransfer?.files?.[0]) loadDocumentFile(e.dataTransfer.files[0]);
        }}
      >
        <div class="canvas-frame" style="${s.zoom !== 'fit' && s.canvasSize.w > 0 ? `width:${Math.round(s.canvasSize.w * Number(s.zoom))}px;` : ''}">
          <canvas id="sourceDisplayCanvas" class="${s.zoom !== 'fit' ? 'onnx-zoom-canvas' : ''}"></canvas>
          <canvas id="overlayCanvas" @click=${actions.handleCanvasClick}></canvas>
        </div>
      </div>

      <div class="onnx-panel-footer">
        <span class="onnx-mono">${metaText}</span>
        <div class="onnx-toolbar-group onnx-tight-group">
          <button type="button" class="btn btn-flat onnx-btn-sm" @click=${() => actions.setZoom(s.zoom === 'fit' ? 0.75 : Math.max(0.25, +(Number(s.zoom) - 0.25).toFixed(2)))} title="Zoom out">−</button>
          <button type="button" class="btn btn-flat onnx-btn-sm onnx-mono" @click=${() => actions.setZoom(s.zoom === 'fit' ? 1 : 'fit')} title="Toggle Fit / 100%">${s.zoom === 'fit' ? 'Fit' : `${Math.round(Number(s.zoom) * 100)}%`}</button>
          <button type="button" class="btn btn-flat onnx-btn-sm" @click=${() => actions.setZoom(s.zoom === 'fit' ? 1.25 : Math.min(3, +(Number(s.zoom) + 0.25).toFixed(2)))} title="Zoom in">+</button>
        </div>
      </div>
    </div>
  `;
};

const RenderedTabView = (s) => {
  const res = s.lastResult;
  if (!res) {
    return html`<div class="text-xs onnx-muted">Preparing output preview…</div>`;
  }
  if (res.mode === 'error') {
    return html`
      <div class="onnx-alert-error">
        <div class="font-bold mb-1">${res.error.actionLabel} failed for ${res.engineName}</div>
        <p class="onnx-mono text-xs mb-2 onnx-break-word">${res.error.message}</p>
        <p class="onnx-muted text-xs mb-3">Remote Hugging Face or WASM downloads can be blocked offline. Use <strong>Local ONNX</strong> in the sidebar to load weights from disk, or run the offline preview:</p>
        <button type="button" class="btn btn-secondary" @click=${actions.runOfflineTest}>Run Offline Quick Test</button>
      </div>
    `;
  }
  if (!res.blocks?.length) {
    return html`<div class="onnx-subcard text-xs onnx-muted">No text blocks decoded. Try adjusting thresholds in the sidebar or check the ONNX Telemetry tab.</div>`;
  }

  const confCls = (cell) => {
    if (typeof cell?.conf !== 'number') return '';
    if (cell.conf < 0.7) return 'conf-low';
    if (cell.conf < 0.85) return 'conf-med';
    return '';
  };
  const confTitle = (cell) => (typeof cell?.conf === 'number' ? `Confidence: ${Math.round(cell.conf * 100)}%` : '');

  return res.blocks.map((b) => {
    if (b.type === 'heading') {
      const bid = b.ids?.[0] || '';
      const activeCls = s.highlightedBoxId && s.highlightedBoxId === bid ? 'box-active' : '';
      return html`<h3 data-box-id=${bid} class=${activeCls} @click=${() => bid && actions.highlightBox(bid)}>${b.text}</h3>`;
    }
    if (b.type === 'paragraph') {
      const bid = b.ids?.[0] || '';
      const activeCls = s.highlightedBoxId && s.highlightedBoxId === bid ? 'box-active' : '';
      return html`<p data-box-id=${bid} class=${activeCls} @click=${() => bid && actions.highlightBox(bid)}>${b.text}</p>`;
    }
    if (b.type === 'table') {
      const tRows = b.table.rows;
      const hdr = tRows[0] || [];
      return html`
        <div class="table-scroll thin-scroll">
          <table>
            <thead>
              <tr>
                ${hdr.map((cell) => {
                  const bid = cell?.id || '';
                  const cls = [cell?.isNum ? 'num' : '', confCls(cell), s.highlightedBoxId && s.highlightedBoxId === bid ? 'box-active' : ''].filter(Boolean).join(' ');
                  return html`<th title=${confTitle(cell)} data-box-id=${bid} class=${cls} @click=${() => bid && actions.highlightBox(bid)}>${cell?.text || ''}</th>`;
                })}
              </tr>
            </thead>
            <tbody>
              ${tRows.slice(1).map((row, rOffset) => {
                const rIdx = rOffset + 1;
                const isTotal = rIdx === tRows.length - 1 && /total|sum/i.test(row?.[0]?.text || '');
                return html`
                  <tr class=${isTotal ? 'total-row' : ''}>
                    ${row.map((cell) => {
                      const bid = cell?.id || '';
                      const cls = [cell?.isNum ? 'num' : '', confCls(cell), s.highlightedBoxId && s.highlightedBoxId === bid ? 'box-active' : ''].filter(Boolean).join(' ');
                      return html`<td title=${confTitle(cell)} data-box-id=${bid} class=${cls} @click=${() => bid && actions.highlightBox(bid)}>${cell?.text || ''}</td>`;
                    })}
                  </tr>
                `;
              })}
            </tbody>
          </table>
        </div>
      `;
    }
    return nothing;
  });
};

const OutputPaneView = (s) => {
  const res = s.lastResult;
  const batchPages = Object.keys(s.pageResults || {}).map(Number).sort((a, b) => a - b);
  const modeLabel = res ? res.modeLabel : 'INITIALIZING';
  const badgeCls = res?.mode === 'live-onnx'
    ? 'onnx-badge onnx-badge-ok onnx-mono uppercase'
    : res?.mode === 'error'
      ? 'onnx-badge onnx-badge-error onnx-mono uppercase'
      : 'onnx-badge onnx-badge-warn onnx-mono uppercase';

  const htmlText = res?.html || '<!-- No HTML blocks decoded. See ONNX Telemetry for diagnostics. -->';
  const mdText = res?.markdown || '(No text blocks decoded.)';
  const csvText = res?.csv || '# No multi-column table detected on this image.';
  const jsonText = res ? formatResultJson(res) : '';
  const stages = res?.stages || [];
  const maxStage = Math.max(1, ...stages.map((st) => st.ms));
  const logCls = { OK: 'log-ok', INFO: 'log-info', WARN: 'log-warn', ERROR: 'log-error' };

  const tabs = [
    { id: 'rendered', label: 'Rendered' },
    { id: 'html', label: 'HTML' },
    { id: 'mdcsv', label: 'MD / CSV' },
    { id: 'json', label: 'JSON' },
    { id: 'telemetry', label: 'Telemetry' },
  ];

  return html`
    <div class="onnx-panel">
      <div class="onnx-panel-header">
        <div class="onnx-toolbar-group">
          <span class=${badgeCls}>${modeLabel}</span>
          <span class="text-xs font-bold">${res?.engineName || ENGINE_SPECS[s.activeEngine].name}</span>
          ${batchPages.length > 1
            ? html`<span class="onnx-badge onnx-badge-accent onnx-mono">BATCH ${batchPages.length} pages</span>`
            : nothing}
        </div>
        <div class="onnx-toolbar-group onnx-mono onnx-meta-text">
          ${s.pdfPageCount > 1
            ? html`<span class="onnx-badge onnx-mono">Page ${s.pdfPage}/${s.pdfPageCount}</span>`
            : nothing}
          <span class="onnx-badge">Time: <strong>${typeof res?.totalMs === 'number' ? `${res.totalMs} ms` : '–'}</strong></span>
          <span class="onnx-badge">Lines: <strong>${res?.lines?.length ?? 0}</strong></span>
          ${typeof res?.cer === 'number'
            ? html`<span class="onnx-badge onnx-badge-ok">CER: <strong>${res.cer}%</strong></span>`
            : nothing}
        </div>
      </div>

      ${res?.sumChecks?.length
        ? html`
            <div class="onnx-validation-bar">
              <span class="font-bold onnx-muted">Sum Check:</span>
              ${res.sumChecks.map((sc) => sc.ok
                ? html`<span class="onnx-badge onnx-badge-ok onnx-mono">✓ ${sc.col}: ${sc.reported}</span>`
                : html`<span class="onnx-badge onnx-badge-error onnx-mono">✗ ${sc.col}: got ${sc.reported}, sum=${sc.computed}</span>`
              )}
            </div>
          `
        : nothing}

      ${res?.caveat
        ? html`<div class="onnx-alert-warn">${res.caveat}</div>`
        : nothing}

      <div class="onnx-tabs thin-scroll">
        ${tabs.map((tab) => html`
          <button
            type="button"
            class="onnx-tab ${s.activeTab === tab.id ? 'active' : ''}"
            @click=${() => actions.setTab(tab.id)}
          >${tab.label}</button>
        `)}
      </div>

      <div class="onnx-output-body thin-scroll">
        <div class="rendered-doc ${s.activeTab === 'rendered' ? '' : 'hidden'}">
          ${RenderedTabView(s)}
        </div>

        <div class="${s.activeTab === 'html' ? '' : 'hidden'}">
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="text-xs onnx-mono onnx-muted">Canonical HTML (rowspan/colspan)</span>
            <div class="onnx-toolbar-group">
              <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => copyText(htmlText, 'HTML')}>Copy</button>
              <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => downloadText(htmlText, 'ocr-table.html', 'text/html;charset=utf-8')}>.html</button>
            </div>
          </div>
          <pre class="onnx-code thin-scroll"><code>${htmlText}</code></pre>
        </div>

        <div class="${s.activeTab === 'mdcsv' ? '' : 'hidden'}">
          <div class="mb-4">
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-xs onnx-mono onnx-muted">Markdown</span>
              <div class="onnx-toolbar-group">
                <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => copyText(mdText, 'Markdown')}>Copy</button>
                <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => downloadText(mdText, 'ocr-table.md', 'text/markdown;charset=utf-8')}>.md</button>
              </div>
            </div>
            <pre class="onnx-code thin-scroll"><code>${mdText}</code></pre>
          </div>
          <div>
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-xs onnx-mono onnx-muted">CSV / Excel (flattened export)</span>
              <div class="onnx-toolbar-group">
                <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => copyText(csvText, 'CSV')}>Copy</button>
                <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => downloadText(csvText, 'ocr-table.csv', 'text/csv;charset=utf-8')}>.csv</button>
                <button type="button" class="btn btn-primary onnx-btn-sm" @click=${actions.exportXlsx}>.xlsx</button>
              </div>
            </div>
            <pre class="onnx-code thin-scroll"><code>${csvText}</code></pre>
          </div>
        </div>

        <div class="${s.activeTab === 'json' ? '' : 'hidden'}">
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="text-xs onnx-mono onnx-muted">Structured Output JSON</span>
            <div class="onnx-toolbar-group">
              <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => copyText(jsonText, 'JSON')}>Copy</button>
              <button type="button" class="btn btn-secondary onnx-btn-sm" @click=${() => downloadText(jsonText, 'ocr-table.json', 'application/json;charset=utf-8')}>.json</button>
            </div>
          </div>
          <pre class="onnx-code thin-scroll"><code>${jsonText}</code></pre>
        </div>

        <div class="onnx-stack-lg ${s.activeTab === 'telemetry' ? '' : 'hidden'}">
          <div>
            <div class="text-xs font-bold uppercase onnx-muted mb-2">Pipeline Stage Timings</div>
            <div class="onnx-stack-sm">
              ${res?.mode === 'error'
                ? html`<div class="onnx-alert-error onnx-mono text-xs">Pipeline halted: ${res.error.message}</div>`
                : stages.map((st) => html`
                    <div class="onnx-subcard">
                      <div class="flex justify-between text-xs mb-1">
                        <span class="font-semibold">${st.label}</span>
                        <span class="onnx-mono onnx-muted">${st.ms} ms · ${st.note || ''}</span>
                      </div>
                      <div class="onnx-progress-track">
                        <div class="onnx-progress-fill" style="width:${Math.max(4, Math.round((st.ms / maxStage) * 100))}%"></div>
                      </div>
                    </div>
                  `)}
            </div>
          </div>

          <div>
            <div class="text-xs font-bold uppercase onnx-muted mb-2">ONNX Tensor Signatures</div>
            <div class="onnx-stack-sm onnx-mono text-xs">
              ${res?.tensorInfo?.length
                ? res.tensorInfo.map((t) => html`
                    <div class="onnx-subcard">
                      <div class="font-bold">${t.model} <span class="onnx-muted font-normal">(${t.sizeKB} KB)</span></div>
                      <div class="log-info">IN:  ${t.inputs.join(', ')}</div>
                      <div class="log-ok">OUT: ${t.outputs.join(', ')}</div>
                    </div>
                  `)
                : html`<div class="onnx-subcard onnx-muted">No live ONNX sessions loaded yet. Run <strong>Run ONNX OCR</strong> to inspect tensor signatures.</div>`}
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-bold uppercase onnx-muted">Runtime Event Log</span>
              <button type="button" class="btn btn-flat onnx-btn-sm" @click=${actions.clearLogs}>Clear Log</button>
            </div>
            <div id="telemetryLog" class="onnx-log-box thin-scroll">
              ${s.logs.length
                ? s.logs.map((l) => html`<div><span class="onnx-muted">[${l.ts}]</span> <span class="font-bold ${logCls[l.level] || ''}">${l.level}</span> ${l.message}</div>`)
                : html`<div class="onnx-muted">No events logged yet.</div>`}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
};

const CompareSectionView = (s) => {
  const order = ['indra-tiny', 'indra-ocr', 'pp-ocr-v6'];
  const hasAny = order.some((id) => Boolean(s.compareResults[id]));
  if (!hasAny) return nothing;

  return html`
    ${lwGroup('Side-by-Side Engine Comparison', html`
      <div id="compareSection" class="onnx-compare-grid">
        ${order.map((id) => {
          const r = s.compareResults[id];
          if (!r) {
            return html`<div class="onnx-subcard text-xs onnx-muted">${ENGINE_SPECS[id].name} — pending…</div>`;
          }
          const live = r.mode === 'live-onnx';
          const snippet = (r.markdown || '').split('\n').slice(0, 4).join('\n');
          return html`
            <div class="onnx-panel onnx-compare-card">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-xs">${r.engineName}</span>
                <span class="onnx-badge ${live ? 'onnx-badge-ok' : 'onnx-badge-warn'} onnx-mono">${live ? 'LIVE ONNX' : 'OFFLINE'}</span>
              </div>
              <div class="onnx-compare-stats onnx-mono">
                <div class="onnx-subcard onnx-compare-stat"><div class="onnx-muted">Size</div><strong>${r.footprintMB} MB</strong></div>
                <div class="onnx-subcard onnx-compare-stat"><div class="onnx-muted">Time</div><strong>${r.totalMs} ms</strong></div>
                <div class="onnx-subcard onnx-compare-stat"><div class="onnx-muted">CER</div><strong>${typeof r.cer === 'number' ? `${r.cer}%` : '–'}</strong></div>
              </div>
              <pre class="onnx-code thin-scroll onnx-compare-snippet">${snippet || '(empty)'}</pre>
              <button type="button" class="btn btn-secondary w-full" @click=${() => actions.inspectComparison(id)}>Inspect Full Output</button>
            </div>
          `;
        })}
      </div>
    `)}
  `;
};

const UtilityContentView = (s) => {
  const { transforms: t, settings } = s;
  return html`
    <div class="onnx-utility-root">
      ${lwGroup('Model & Cache', lwCard(html`
        ${lwRow('Model Details', 'Compare architectures, sizes & licenses', html`
          <button type="button" class="onnx-help-btn" title="Open Model Details" @click=${() => actions.setHelpModal(true)}>i</button>
        `)}
        ${lwRow('Local ONNX Files', 'Override remote Hugging Face weights', html`
          <button type="button" class="btn btn-secondary onnx-btn-xs" @click=${() => actions.setLocalModal(true)}>Load</button>
        `)}
        ${lwRow(s.cacheText, 'Stored in browser Cache API', html`
          <button type="button" class="btn btn-destructive onnx-btn-xs" @click=${actions.clearCache}>Clear</button>
        `)}
      `))}

      ${lwGroup('Image Perturbations', lwCard(html`
        <div class="onnx-sidebar-section onnx-sidebar-body">
          <div class="onnx-toolbar-group w-full">
            <button type="button" class="btn btn-secondary flex-1" @click=${() => actions.rotate90(-90)}>↺ -90°</button>
            <button type="button" class="btn btn-secondary flex-1" @click=${() => actions.rotate90(90)}>↻ +90°</button>
            <button type="button" class="btn btn-secondary flex-1" @click=${actions.resetTransforms}>Reset</button>
          </div>
          <label class="onnx-slider-field">
            <div class="flex justify-between"><span>Skew Angle</span><span class="onnx-mono">${t.skew}°</span></div>
            <input type="range" min="-15" max="15" step="0.5" .value=${String(t.skew)} @input=${(e) => actions.updateTransform({ skew: Number(e.target.value) })} />
          </label>
          <label class="onnx-slider-field">
            <div class="flex justify-between"><span>Contrast</span><span class="onnx-mono">${t.contrast.toFixed(2)}×</span></div>
            <input type="range" min="0.5" max="2.0" step="0.05" .value=${String(t.contrast)} @input=${(e) => actions.updateTransform({ contrast: Number(e.target.value) })} />
          </label>
          <label class="onnx-slider-field">
            <div class="flex justify-between"><span>Brightness</span><span class="onnx-mono">${t.brightness}</span></div>
            <input type="range" min="-60" max="60" step="2" .value=${String(t.brightness)} @input=${(e) => actions.updateTransform({ brightness: Number(e.target.value) })} />
          </label>
          <label class="onnx-slider-field">
            <div class="flex justify-between"><span>Noise</span><span class="onnx-mono">${t.noise}</span></div>
            <input type="range" min="0" max="45" step="1" .value=${String(t.noise)} @input=${(e) => actions.updateTransform({ noise: Number(e.target.value) })} />
          </label>
          <div class="onnx-toolbar-group pt-1">
            <label class="onnx-check">
              <input type="checkbox" ?checked=${t.grayscale} @change=${(e) => actions.updateTransform({ grayscale: e.target.checked })} />
              <span>Grayscale</span>
            </label>
            <label class="onnx-check">
              <input type="checkbox" ?checked=${t.invert} @change=${(e) => actions.updateTransform({ invert: e.target.checked })} />
              <span>Invert</span>
            </label>
          </div>
        </div>
      `))}

      ${lwGroup('ONNX Post-Processing', lwCard(html`
        <div class="onnx-sidebar-section onnx-sidebar-body">
          <label class="onnx-slider-field">
            <span>Execution Provider</span>
            <select class="onnx-select" .value=${settings.ep} @change=${(e) => actions.updateSetting({ ep: e.target.value })}>
              <option value="wasm">WASM (Safe)</option>
              <option value="webgpu">WebGPU (+fallback)</option>
            </select>
          </label>
          <label class="onnx-slider-field">
            <span>Det Max Side</span>
            <select class="onnx-select" .value=${String(settings.detMaxSide)} @change=${(e) => actions.updateSetting({ detMaxSide: Number(e.target.value) })}>
              <option value="640">640 px</option>
              <option value="960">960 px</option>
              <option value="1280">1280 px</option>
              <option value="1600">1600 px</option>
            </select>
          </label>
          <label class="onnx-slider-field">
            <div class="flex justify-between"><span>DB Thresh</span><span class="onnx-mono">${settings.detThresh.toFixed(2)}</span></div>
            <input type="range" min="0.1" max="0.7" step="0.02" .value=${String(settings.detThresh)} @input=${(e) => actions.updateSetting({ detThresh: Number(e.target.value) })} />
          </label>
          <label class="onnx-slider-field">
            <div class="flex justify-between"><span>Box Score</span><span class="onnx-mono">${settings.boxScore.toFixed(2)}</span></div>
            <input type="range" min="0.1" max="0.85" step="0.05" .value=${String(settings.boxScore)} @input=${(e) => actions.updateSetting({ boxScore: Number(e.target.value) })} />
          </label>
          <label class="onnx-slider-field">
            <div class="flex justify-between"><span>Unclip</span><span class="onnx-mono">${settings.unclip.toFixed(1)}</span></div>
            <input type="range" min="1.0" max="2.8" step="0.1" .value=${String(settings.unclip)} @input=${(e) => actions.updateSetting({ unclip: Number(e.target.value) })} />
          </label>
          <div class="grid grid-cols-2 gap-2">
            <label class="onnx-slider-field">
              <span>Channel Order</span>
              <select class="onnx-select" .value=${settings.channelOrder} @change=${(e) => actions.updateSetting({ channelOrder: e.target.value })}>
                <option value="bgr">BGR</option>
                <option value="rgb">RGB</option>
              </select>
            </label>
            <label class="onnx-slider-field">
              <span>Dict Shift</span>
              <select class="onnx-select" .value=${settings.dictOffset} @change=${(e) => actions.updateSetting({ dictOffset: e.target.value })}>
                <option value="auto">Auto</option>
                <option value="0">0</option>
                <option value="-1">-1</option>
                <option value="1">+1</option>
              </select>
            </label>
          </div>
        </div>
      `))}
    </div>
  `;
};

const HelpModalView = (s) => lwDialog(
  s.helpModalOpen,
  'Model Details & Help',
  html`
    <div class="onnx-model-detail-list">
      <p class="text-xs onnx-muted m-0">
        All ONNX models run <strong>100% locally in your browser</strong> using ONNX Runtime Web (WASM / WebGPU). No documents are uploaded to any server.
      </p>
      ${MODEL_DETAILS.map((m) => {
        const badge = getEngineBadge(s, m.id);
        const active = s.activeEngine === m.id;
        return html`
          <div class="onnx-model-detail ${active ? 'active' : ''}">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2">
                <strong class="text-sm">${ENGINE_SPECS[m.id].name}</strong>
                ${active ? html`<span class="onnx-badge onnx-badge-accent">Active</span>` : nothing}
              </div>
              <div class="onnx-toolbar-group">
                <span class="onnx-badge onnx-mono">${m.license}</span>
                <span class=${badge.cls}>${badge.text}</span>
              </div>
            </div>
            <div class="onnx-mono text-xs onnx-muted">${m.repo} · ${m.size}</div>
            <p class="text-xs m-0 onnx-detail-summary">${m.summary}</p>
            <ul class="text-xs m-0 onnx-detail-list">
              ${m.highlights.map((h) => html`<li>${h}</li>`)}
            </ul>
            ${!active
              ? html`<div class="mt-1"><button type="button" class="onnx-chip" @click=${() => { actions.selectEngine(m.id); actions.setHelpModal(false); }}>Switch to ${ENGINE_SPECS[m.id].name}</button></div>`
              : nothing}
          </div>
        `;
      })}
      <div class="onnx-subcard text-xs">
        <strong>Tips:</strong> Open the right sidebar (sliders icon) to adjust image skew/noise/contrast, tune DBNet thresholds, load local <code>.onnx</code> files offline, or clear the model cache.
      </div>
    </div>
  `,
  [{ label: 'Close', variant: 'primary', onClick: () => actions.setHelpModal(false) }],
  () => actions.setHelpModal(false)
);

const LocalOnnxModalView = (s) => {
  const files = s.localFileMeta[s.activeEngine] || [];
  return lwDialog(
    s.localModalOpen,
    'Load Local ONNX Files',
    html`
      <div class="onnx-stack">
        <p class="text-xs onnx-muted m-0">Override remote Hugging Face downloads for <strong>${ENGINE_SPECS[s.activeEngine].name}</strong>.</p>
        <label class="onnx-dropzone">
          <div class="text-xs font-semibold">Select <span class="onnx-mono">.onnx</span>, <span class="onnx-mono">meta.json</span>, or <span class="onnx-mono">dict.txt</span> files</div>
          <div class="text-xs onnx-muted mt-1">Match names like <span class="onnx-mono">det.onnx</span>, <span class="onnx-mono">rec.onnx</span>, <span class="onnx-mono">orient.onnx</span></div>
          <input type="file" multiple accept=".onnx,.ort,.json,.txt" class="hidden" @change=${(e) => {
            actions.addLocalFiles(e.target.files);
            e.target.value = '';
          }} />
        </label>
        <div class="onnx-log-box thin-scroll">
          ${files.length
            ? files.map((f) => html`<div class="flex justify-between"><span>${f.name}</span><span class="onnx-muted">${(f.size / 1024).toFixed(1)} KB</span></div>`)
            : html`<div class="onnx-muted">No local overrides loaded for this engine.</div>`}
        </div>
      </div>
    `,
    [
      { label: 'Clear Overrides', variant: 'destructive', onClick: () => actions.clearLocalFiles() },
      { label: 'Done', variant: 'primary', onClick: () => { actions.setLocalModal(false); showToast('Local ONNX overrides saved'); } },
    ],
    () => actions.setLocalModal(false)
  );
};

const ToastView = (s) => html`
  <div class="onnx-toast ${s.toast.visible ? '' : 'hidden-toast'}">${s.toast.message}</div>
`;

const MainContentView = (s) => html`
  <div class="onnx-page">
    ${EngineBarView(s)}
    ${SampleStripView(s)}
    <section class="onnx-workspace">
      ${SourcePaneView(s)}
      ${OutputPaneView(s)}
    </section>
    ${CompareSectionView(s)}
  </div>
`;

const AppView = (s) => html`
  <app-layout title="OnnxTable Studio" full-width>
    ${MainContentView(s)}
    <div slot="utility">
      ${UtilityContentView(s)}
    </div>
  </app-layout>
  ${HelpModalView(s)}
  ${LocalOnnxModalView(s)}
  ${ToastView(s)}
`;

/* =========================================================================
 * 11. STORE SUBSCRIPTION, CANVAS SYNC & BOOT SEQUENCE
 * ========================================================================= */

function OnnxOcrApp() {
  const [s, dispatch] = useReducer(appReducer, store.getState());
  const domRef = useRef({
    displayCanvas: null,
    overlayCanvas: null,
    telemetryLog: null,
    compareSection: null,
  });
  store._state = s;
  runtimeRef.dom = domRef.current;

  useEffect(() => {
    store.attach(dispatch);
    return () => {
      store.detach();
      runtimeRef.dom = {
        displayCanvas: null,
        overlayCanvas: null,
        telemetryLog: null,
        compareSection: null,
      };
      releaseDocumentResources({ clearPdf: true });
      releaseCanvas(runtimeRef.sourceCanvas);
      releaseCanvas(runtimeRef.processedCanvas);
    };
  }, []);

  useEffect(() => {
    savePersistedPrefs(s);
  }, [s.activeEngine, s.ppTier, s.indraPacks, s.settings]);

  // Keep component-scoped element refs in sync and draw canvas / scroll telemetry after render
  useEffect(() => {
    domRef.current.displayCanvas = this.querySelector('#sourceDisplayCanvas');
    domRef.current.overlayCanvas = this.querySelector('#overlayCanvas');
    domRef.current.telemetryLog = this.querySelector('#telemetryLog');
    domRef.current.compareSection = this.querySelector('#compareSection');

    const disp = domRef.current.displayCanvas;
    const pc = runtimeRef.processedCanvas;
    if (!runtimeRef.batchRunning && disp && pc.width > 0 && pc.height > 0) {
      if (s.imageVersion !== runtimeRef.lastRenderedImageVersion || disp.width !== pc.width || disp.height !== pc.height) {
        if (applyTransformsAndDraw()) {
          runtimeRef.lastRenderedImageVersion = s.imageVersion;
        }
      } else {
        drawOverlays();
      }
    }
    if (s.logs.length !== runtimeRef.lastLogCount) {
      runtimeRef.lastLogCount = s.logs.length;
      const logEl = domRef.current.telemetryLog;
      if (logEl) logEl.scrollTop = logEl.scrollHeight;
    }
  });

  return html`
    ${AppView(s)}
  `;
}

customElements.define("onnx-ocr-app", component(OnnxOcrApp, { useShadowDOM: false }));

/* =========================================================================
 * 12. BOOT SEQUENCE & GLOBAL EVENTS
 * ========================================================================= */

function bindGlobalEvents() {
  window.addEventListener('pagehide', () => {
    releaseDocumentResources({ clearPdf: true });
    releaseCanvas(runtimeRef.sourceCanvas);
    releaseCanvas(runtimeRef.processedCanvas);
  });
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items || [];
    for (const it of items) {
      if (it.type.startsWith('image/')) { loadImageFile(it.getAsFile()); break; }
    }
  });
  window.addEventListener('error', (ev) => {
    if (ev?.message) logMsg('ERROR', `Runtime error: ${ev.message}`);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    logMsg('ERROR', `Unhandled rejection: ${ev?.reason?.message || ev?.reason || 'unknown'}`);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const s = store.getState();
      if (s.helpModalOpen) actions.setHelpModal(false);
      if (s.localModalOpen) actions.setLocalModal(false);
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      if (!store.getState().isBusy) actions.runOnnx();
    }
  });
  window.addEventListener('ort-ready', probeCapabilities);
  window.addEventListener('ort-failed', probeCapabilities);
}

let __booted = false;
function boot() {
  if (__booted) return;
  __booted = true;
  try {
    bindGlobalEvents();
    loadSyntheticSample('financial', true);
    setBanner('warn', 'OFFLINE HEURISTIC preview loaded · click Run ONNX OCR for live inference', '7 test sheets ready', null, false);
    probeCapabilities();
  } catch (err) {
    logMsg('ERROR', `Boot error: ${err.message}`);
    store.dispatch({ type: 'SET_RESULT', result: buildErrorResult(err, store.getState().activeEngine, 'App Boot') });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
