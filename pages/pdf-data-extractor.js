// Load haunted and its dependencies from CDN
import { html, nothing, when } from "/vendor/lit-html.js";
import {
  // @ts-ignore
  component,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "/vendor/haunted.js";
import "/components/drop-zone.js";
import "/components/simple-table.js";
import "/components/status-message.js";
import { generalDocumentParser, loadBuiltInParsers } from "/data-extractor.js";
import {
  lwBadge,
  lwCard,
  lwDialog,
  lwGroup,
  lwRow,
  lwSegmentedControl,
  lwToolbar,
  lwToolbarDivider,
} from "/components/libadwaita-ui.js";
import { copySplitButton, downloadSplitButton } from "/components/action-components.js";
import {
  iconBraces,
  iconCheck,
  iconChevronDown,
  iconCopy,
  iconDownload,
  iconFileText,
  iconLink,
  iconRotateCcw,
  iconSlidersHorizontal,
  iconTable,
  iconTrash,
  iconTriangleAlert,
  iconUpload,
} from "/components/icons.js";
import { stripExtension } from "/utils/table-utils.js";
import {
  downloadBlob,
  readStorageJson,
  writeStorageJson,
} from "/utils/browser-utils.js";

// --- CONSTANTS & GLOBALS ---
const LOCAL_STORAGE_KEY = "dataExtractorCustomParsers";

/** @type {ParserState} */
const initialParserState = {
  customParsers: [],
  isParserFormVisible: false,
  expandedParsers: {},
  isTemplatesModalVisible: false,
  templatesText: "",
  parsers: [],
  selectedParser: "auto",
  oneShotRegex: "",
  oneShotGlobal: false,
};

/**
 * @typedef {import("./data-extractor.js").StringMap} StringMap
 * @typedef {import('data-extractor.js').Parser} Parser
 * @typedef {{
    fileName:string,
    docType: string,
    metadata: StringMap,
    headers: string[] ,
    rows: string[][]
    text: string,
    rawText: string,
    status: string,
 }} Docs
 * @typedef {{ title: string, headers: string[] , rows: string[][] }} ConsolidatedTable
 * @typedef {{ fileName: string, docType: string, fields: StringMap}} DocMetadata
 * @typedef {{
     parsers: Array<Parser>;
     isParserFormVisible: any;
     expandedParsers: { [x: string]: any; };
     isTemplatesModalVisible: any;
     customParsers: Array<Parser>;
     templatesText: string;
     selectedParser: string;
     oneShotRegex: string,
     oneShotGlobal: boolean,
}} ParserState
 */

/* @returns {ParserState} */
const parserInit = (/** @type {ParserState} */ state) => {
  const parsers = readStorageJson(LOCAL_STORAGE_KEY, null);
  if (Array.isArray(parsers)) {
    return { ...state, customParsers: parsers };
  }
  return state;
};

/**
 * @type {import("vendor/haunted.d.ts").Reducer<ParserState, {type: string, payload: any}>}
 */
function parserReducer(state, action) {
  switch (action.type) {
    case "UPDATE_PARSERS":
      writeStorageJson(LOCAL_STORAGE_KEY, action.payload);
      return { ...state, customParsers: action.payload };
    case "SET_SELECTED_PARSER":
      return { ...state, selectedParser: action.payload };
    case "TOGGLE_FORM":
      return { ...state, isParserFormVisible: !state.isParserFormVisible };
    case "CLOSE_FORM":
      return { ...state, isParserFormVisible: false };
    case "TOGGLE_EXPAND_PARSER":
      return {
        ...state,
        expandedParsers: {
          ...state.expandedParsers,
          [action.payload]: !state.expandedParsers[action.payload],
        },
      };
    case "TOGGLE_TEMPLATES_MODAL":
      return {
        ...state,
        isTemplatesModalVisible: action.payload ??
          !state.isTemplatesModalVisible,
      };
    case "SET_TEMPLATES_TEXT":
      return { ...state, templatesText: action.payload };
    case "SET_ONE_SHOT_REGEX":
      return { ...state, oneShotRegex: action.payload };
    case "SET_ONE_SHOT_GLOBAL":
      return { ...state, oneShotGlobal: action.payload };
    default:
      return state;
  }
}

/** @typedef {object} PasswordModalState
 * @property {boolean} isOpen
 * @property {string} fileName
 * @property {string} passwordInput
 * @property {boolean} useForSubsequent
 * @property {File | null} fileToProcess
 */

/** @type{PasswordModalState} */
const INITIAL_MODAL_STATE = {
  isOpen: false,
  fileName: "",
  passwordInput: "",
  useForSubsequent: false,
  fileToProcess: null,
};

// --- Utility Functions ---

/**
 * Normalize and validate a parsed JSON custom parser config object.
 * Supports flat `{ metadata, metadataFlags, table, tableFlags }` and
 * nested `{ metadata: { pattern, flags }, table: { pattern, flags } }`.
 *
 * @param {any} raw
 */
function normalizeParserConfigObject(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Config must be a JSON object.");
  }

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) {
    throw new Error('Field "name" (non-empty string) is required.');
  }

  let matches = [];
  if (Array.isArray(raw.matches)) {
    matches = raw.matches
      .map((/** @type {any} */ s) => (typeof s === "string" ? s.trim() : ""))
      .filter((/** @type {string} */ s) => s.length > 0);
  } else if (typeof raw.matches === "string") {
    matches = raw.matches
      .split(",")
      .map((/** @type {string} */ s) => s.trim())
      .filter((/** @type {string} */ s) => s.length > 0);
  }
  if (matches.length === 0) {
    throw new Error('Field "matches" must contain at least one keyword string.');
  }

  let metadata = "";
  let metadataFlags = typeof raw.metadataFlags === "string" ? raw.metadataFlags : "s";
  if (raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)) {
    metadata = typeof raw.metadata.pattern === "string" ? raw.metadata.pattern : "";
    if (typeof raw.metadata.flags === "string") metadataFlags = raw.metadata.flags;
  } else if (typeof raw.metadata === "string") {
    metadata = raw.metadata;
  }

  let table = "";
  let tableFlags = typeof raw.tableFlags === "string" ? raw.tableFlags : "g";
  if (raw.table && typeof raw.table === "object" && !Array.isArray(raw.table)) {
    table = typeof raw.table.pattern === "string" ? raw.table.pattern : "";
    if (typeof raw.table.flags === "string") tableFlags = raw.table.flags;
  } else if (typeof raw.table === "string") {
    table = raw.table;
  }

  if (table && !tableFlags.includes("g")) {
    tableFlags = `${tableFlags}g`;
  }

  if (metadata) {
    try {
      new RegExp(metadata, metadataFlags);
    } catch (e) {
      throw new Error(`Invalid metadata regex or flags ("${metadataFlags}"): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (table) {
    try {
      new RegExp(table, tableFlags);
    } catch (e) {
      throw new Error(`Invalid table regex or flags ("${tableFlags}"): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return {
    name,
    matches,
    metadata,
    metadataFlags,
    table,
    tableFlags,
  };
}

/**
 * Parse a single JSON parser config string.
 * @param {string} jsonText
 */
function parseParserJsonConfig(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (e) {
    throw new Error(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return normalizeParserConfigObject(parsed);
}

/**
 * Compile a custom or built-in regex pattern with optional flags.
 * @param {RegExp | string | undefined} pattern
 * @param {string | undefined} flags
 * @param {string} defaultFlags
 * @param {boolean} [ensureGlobal]
 * @returns {RegExp | undefined}
 */
function compileParserRegex(pattern, flags, defaultFlags, ensureGlobal = false) {
  if (!pattern) return undefined;
  if (pattern instanceof RegExp) return pattern;
  if (typeof pattern === "string") {
    let effectiveFlags = typeof flags === "string" ? flags : defaultFlags;
    if (ensureGlobal && !effectiveFlags.includes("g")) {
      effectiveFlags = `${effectiveFlags}g`;
    }
    return new RegExp(pattern, effectiveFlags);
  }
  return undefined;
}

// TODO: find the metadataList
/**
 * @param {any[]} metadataList
 */
function generateConsolidatedTables(metadataList) {
  /** @type {Object.<string, any>} */
  const groups = {};
  metadataList.forEach((item) => {
    if (!groups[item.docType]) groups[item.docType] = [];
    groups[item.docType].push(item);
  });

  return Object.keys(groups).map((type) => {
    const items = groups[type];
    const keys = new Set();
    items.forEach((/** @type {{ fields: {}; }} */ i) =>
      Object.keys(i.fields).forEach((k) => keys.add(k))
    );
    const header = Array.from(keys);

    const rows = items.map(
      (
        /** @type {{ fileName: any; fields: { [x: string]: any; }; }} */ item,
      ) => {
        const rowData = [item.fileName];
        header.forEach((h) => {
          rowData.push(item.fields[h] || "");
        });
        return rowData;
      },
    );

    return {
      title: type,
      headers: ["Source File", ...header],
      rows: rows,
    };
  });
}

/**
 * Build a rectangular export dataset for optimized (grouped) output.
 * @param {Docs[]} documents
 * @returns {any[][]}
 */
function buildOptimizedExportData(documents) {
  const docs = Array.isArray(documents) ? documents : [];
  /** @type {string[]} */
  const tableHeaders = [];
  /** @type {string[]} */
  const metaKeys = [];
  for (const doc of docs) {
    for (const h of doc.headers || []) {
      const key = String(h);
      if (!tableHeaders.includes(key)) tableHeaders.push(key);
    }
    for (const k of Object.keys(doc.metadata || {})) {
      if (!metaKeys.includes(k)) metaKeys.push(k);
    }
  }
  const headers = ["Document Type", ...tableHeaders, ...metaKeys];
  const rows = [];
  for (const doc of docs) {
    const docRows = Array.isArray(doc.rows) ? doc.rows : [];
    if (!docRows.length) continue;
    const docHeaders = Array.isArray(doc.headers) ? doc.headers : [];
    for (const row of docRows) {
      /** @type {Record<string, any>} */
      const byHeader = {};
      docHeaders.forEach((h, i) => {
        byHeader[String(h)] = row?.[i] ?? "";
      });
      rows.push([
        doc.docType || "",
        ...tableHeaders.map((h) => byHeader[h] ?? ""),
        ...metaKeys.map((k) => doc.metadata?.[k] ?? ""),
      ]);
    }
  }
  return [headers, ...rows];
}

/**
 * Build a rectangular export dataset for detailed output.
 * @param {Docs[]} documents
 * @param {boolean} inlineMetadata
 * @param {{ includeFileName?: boolean }} [options]
 * @returns {any[][]}
 */
function buildDetailedExportData(documents, inlineMetadata, options = {}) {
  const docs = Array.isArray(documents) ? documents : [];
  const includeFileName = options.includeFileName !== false;
  /** @type {string[]} */
  const tableHeaders = [];
  /** @type {string[]} */
  const metaKeys = [];
  for (const doc of docs) {
    for (const h of doc.headers || []) {
      const key = String(h);
      if (!tableHeaders.includes(key)) tableHeaders.push(key);
    }
    if (inlineMetadata) {
      for (const k of Object.keys(doc.metadata || {})) {
        if (!metaKeys.includes(k)) metaKeys.push(k);
      }
    }
  }
  const headers = [
    "Document Type",
    ...(includeFileName ? ["Source File"] : []),
    ...tableHeaders,
    ...metaKeys,
  ];
  const rows = [];
  for (const doc of docs) {
    const docRows = Array.isArray(doc.rows) ? doc.rows : [];
    if (!docRows.length) continue;
    const docHeaders = Array.isArray(doc.headers) ? doc.headers : [];
    for (const row of docRows) {
      /** @type {Record<string, any>} */
      const byHeader = {};
      docHeaders.forEach((h, i) => {
        byHeader[String(h)] = row?.[i] ?? "";
      });
      rows.push([
        doc.docType || "",
        ...(includeFileName ? [doc.fileName || ""] : []),
        ...tableHeaders.map((h) => byHeader[h] ?? ""),
        ...metaKeys.map((k) => doc.metadata?.[k] ?? ""),
      ]);
    }
  }
  return [headers, ...rows];
}

/**
 * Build a flat metadata table for the non-inline detailed view.
 * @param {Docs[]} documents
 * @param {boolean} includeFileName
 * @returns {any[][]}
 */
function buildMetadataDisplayData(documents, includeFileName = true) {
  const docs = Array.isArray(documents) ? documents : [];
  const headers = [
    "Document Type",
    ...(includeFileName ? ["Source File"] : []),
    "Field",
    "Value",
  ];
  const rows = [];
  for (const doc of docs) {
    const entries = Object.entries(doc.metadata || {});
    for (const [field, value] of entries) {
      rows.push([
        doc.docType || "",
        ...(includeFileName ? [doc.fileName || ""] : []),
        field,
        value,
      ]);
    }
  }
  return [headers, ...rows];
}

/** @type {Promise<any> | null} */
let pdfJsLoadPromise = null;

/**
 * Lazily load PDF.js and configure its worker only when needed.
 * @returns {Promise<any>}
 */
function ensurePdfJs() {
  const win = /** @type {any} */ (window);
  if (win.pdfjsLib) return Promise.resolve(win.pdfjsLib);
  if (pdfJsLoadPromise) return pdfJsLoadPromise;

  pdfJsLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.min.js";
    script.async = true;
    script.onload = () => {
      if (!win.pdfjsLib) {
        pdfJsLoadPromise = null;
        reject(new Error("PDF.js failed to initialize."));
        return;
      }
      win.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js";
      resolve(win.pdfjsLib);
    };
    script.onerror = () => {
      pdfJsLoadPromise = null;
      reject(new Error("Failed to load PDF.js. Check your network connection."));
    };
    document.head.appendChild(script);
  });
  return pdfJsLoadPromise;
}

class PasswordRequiredError extends Error {
  /**
   * @param {string | undefined} message
   */
  constructor(message) {
    super(message);
    this.name = "PasswordException";
  }
}

/**
 * @param {Blob} file
 * @param {string} password
 */
async function extractAllPdfText(file, password = "") {
  const fileReader = new FileReader();
  return new Promise((resolve, reject) => {
    fileReader.onload = async function () {
      // @ts-ignore
      const typedarray = new Uint8Array(this.result);
      try {
        const pdfjsLib = await ensurePdfJs();
        const pdf = await pdfjsLib.getDocument({
          data: typedarray,
          password: password,
        }).promise;
        let fullText = "";
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const textContent = await page.getTextContent();
          fullText +=
            textContent.items.map((/** @type {{ str: any; }} */ item) =>
              item.str
            ).join(" ") + " ";
        }
        resolve(fullText);
      } catch (error) {
        if (
          error instanceof Error &&
          (
            error.name === "PasswordException" ||
            error.message.includes("password")
          )
        ) {
          reject(new PasswordRequiredError("Password required or incorrect."));
        } else {
          reject(error);
        }
      }
    };
    fileReader.onerror = () => reject(new Error("Error reading file."));
    fileReader.readAsArrayBuffer(file);
  });
}

// --- Templates ---
const renderConsolidatedSummary = (
  /** @type {ConsolidatedTable[]} */ consolidatedTables,
) => {
  return lwGroup("Consolidated Metadata Summary", html`
    <p class="text-xs de-muted mb-4 ml-3">
      A combined view of metadata across all processed files, grouped by document type.
    </p>
    ${consolidatedTables.map((tbl) => html`
      <div class="mb-8">
        <div class="flex flex-wrap justify-between items-center gap-2 mb-2 px-3">
          <h3 class="text-sm font-bold de-accent-text uppercase tracking-tight">${tbl.title}</h3>
          <div class="flex flex-wrap items-center gap-2">
            ${copySplitButton([tbl.headers, ...tbl.rows], {
              label: "Copy Table",
              defaultFormat: "tsv",
              formats: ["tsv", "csv", "json", "plain"],
              variant: "secondary",
            })}
            ${downloadSplitButton([tbl.headers, ...tbl.rows], {
              label: "Export",
              filename: tbl.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "consolidated-table",
              defaultFormat: "csv",
              formats: ["csv", "tsv", "json", "xlsx"],
              sheetName: tbl.title,
              variant: "secondary",
            })}
          </div>
        </div>
        <simple-table .data=${[tbl.headers, ...tbl.rows]}></simple-table>
      </div>
    `)}
  `);
};

const renderDetailedTable = (
  /** @type {Docs[]} */ documents,
  /** @type {boolean} */ inlineMetadata,
  /** @type {boolean} */ excludeRepeatHeaders = false,
  /** @type {boolean} */ excludeFileNameRow = false,
) => {
  if (!documents || documents.length === 0) return nothing;

  const metadataData = !inlineMetadata
    ? buildMetadataDisplayData(documents, !excludeFileNameRow)
    : null;
  const hasMetadata = Boolean(metadataData && metadataData.length > 1);
  const metadataBlock = hasMetadata
    ? html`
      <div class="mb-4">
        <h4 class="text-xs font-bold de-muted uppercase tracking-wide mb-2 px-1">Extracted Metadata</h4>
        <simple-table .data=${metadataData}></simple-table>
      </div>
    `
    : nothing;

  if (excludeRepeatHeaders) {
    const data = buildDetailedExportData(documents, inlineMetadata, {
      includeFileName: !excludeFileNameRow,
    });
    return html`
      <div class="mt-6">
        <h3 class="de-detail-title">Detailed Extraction</h3>
        ${metadataBlock}
        <simple-table .data=${data}></simple-table>
      </div>
    `;
  }

  return html`
    <div class="mt-6 space-y-4">
      <h3 class="de-detail-title">Detailed Extraction</h3>
      ${metadataBlock}
      ${documents.map((doc) => {
        const metaKeys = inlineMetadata ? Object.keys(doc.metadata || {}) : [];
        const headers = [...(doc.headers || []), ...metaKeys];
        const rows = (doc.rows || []).map((row) => [
          ...(row || []),
          ...metaKeys.map((key) => doc.metadata?.[key] ?? ""),
        ]);
        return html`
          <div>
            ${!excludeFileNameRow
              ? html`
                <div class="text-xs de-muted mb-1 px-1">
                  Source: <span class="font-semibold">${doc.fileName}</span> (${doc.docType})
                </div>
              `
              : nothing}
            <simple-table .data=${[headers, ...rows]}></simple-table>
          </div>
        `;
      })}
    </div>
  `;
};
// --- Haunted Component (Main Application) ---

// some useless stuff that will help withtype inference
/** @type {Docs[]} */
const documentsInitial = [];
/** @type {DocMetadata[]} */
const consolidatedMetadataInitial = [];

/** @typedef {object} AppState
 * @property {{message: string, type: string}} status
 * @property {Docs[]} documents
 * @property {DocMetadata[]} consolidatedMetadata
 * @property {boolean} isResultVisible
 * @property {boolean} isTableVisible
 * @property {boolean} isConsolidatedVisible
 * @property {boolean} inlineMetadata
 * @property {boolean} excludeRepeatHeaders
 * @property {boolean} excludeFileNameRow
 * @property {PasswordModalState} passwordModal
 * @property {string} savedPassword
 * @property {'home' | 'extractors' | 'texts'} activeTab
 * @property {'all' | 'matched' | 'unmatched'} textFilter
 * @property {string} textSearch
 * @property {Record<string, boolean>} expandedTextFiles
 * @property {string} extractorSearch
 */

/** @type {AppState} */
const initialAppState = {
  status: { message: "", type: "" },
  documents: documentsInitial,
  consolidatedMetadata: consolidatedMetadataInitial,
  isResultVisible: false,
  isTableVisible: true,
  isConsolidatedVisible: true,
  inlineMetadata: true,
  excludeRepeatHeaders: true,
  excludeFileNameRow: true,
  passwordModal: INITIAL_MODAL_STATE,
  savedPassword: "",
  activeTab: "home",
  textFilter: "all",
  textSearch: "",
  expandedTextFiles: {},
  extractorSearch: "",
};

/**
 * @type {import("vendor/haunted.d.ts").Reducer<AppState, {type: string, payload: any}>}
 */
function appReducer(state, action) {
  switch (action.type) {
    case "SET_STATUS":
      return { ...state, status: action.payload };
    case "SET_DOCUMENTS":
      return { ...state, documents: action.payload };
    case "SET_CONSOLIDATED_METADATA":
      return { ...state, consolidatedMetadata: action.payload };
    case "SET_IS_RESULT_VISIBLE":
      return { ...state, isResultVisible: action.payload };
    case "SET_IS_TABLE_VISIBLE":
      return { ...state, isTableVisible: action.payload };
    case "SET_IS_CONSOLIDATED_VISIBLE":
      return { ...state, isConsolidatedVisible: action.payload };
    case "SET_INLINE_METADATA":
      return { ...state, inlineMetadata: action.payload };
    case "SET_EXCLUDE_REPEAT_HEADERS":
      return { ...state, excludeRepeatHeaders: action.payload };
    case "SET_EXCLUDE_FILE_NAME_ROW":
      return { ...state, excludeFileNameRow: action.payload };
    case "SET_PASSWORD_MODAL": // Payload replaces the whole object
      return { ...state, passwordModal: action.payload };
    case "UPDATE_PASSWORD_MODAL": // Payload merges
      return {
        ...state,
        passwordModal: { ...state.passwordModal, ...action.payload },
      };
    case "SET_SAVED_PASSWORD":
      return { ...state, savedPassword: action.payload };
    case "SET_ACTIVE_TAB":
      return { ...state, activeTab: action.payload };
    case "SET_TEXT_FILTER":
      return { ...state, textFilter: action.payload };
    case "SET_TEXT_SEARCH":
      return { ...state, textSearch: action.payload };
    case "TOGGLE_TEXT_ACCORDION":
      return {
        ...state,
        expandedTextFiles: {
          ...state.expandedTextFiles,
          [action.payload]: !state.expandedTextFiles[action.payload],
        },
      };
    case "SET_EXTRACTOR_SEARCH":
      return { ...state, extractorSearch: action.payload };

    // Compound actions
    case "FINALIZE_PROCESSING":
      return {
        ...state,
        documents: action.payload.documents,
        consolidatedMetadata: action.payload.consolidatedMetadata,
        isResultVisible: true,
        status: action.payload.status,
      };
    case "START_FILE_PROCESSING": // Corresponds to processFiles reset
      return {
        ...state,
        isResultVisible: false,
        documents: [],
        inlineMetadata: true,
        consolidatedMetadata: [],
        savedPassword: "",
        status: { message: "", type: "" },
      };
    default:
      return state;
  }
}

// --- Pure Functional Helpers ---

const createGroupFields = (match) => {
  if (match.groups && Object.keys(match.groups).length > 0) {
    return { ...match.groups };
  }
  if (match.length > 1) {
    return Object.fromEntries(
      match.slice(1).map((val, i) => [`Group ${i + 1}`, val ? val.trim() : ""])
    );
  }
  return match[0] ? { Match: match[0].trim() } : {};
};

const buildSuccessResult = (
  fileName,
  docType,
  parsedData,
  rawText,
  extraMetadata = []
) => {
  const metadataFields = parsedData?.metadataFields || {};
  const hasMetadata = Object.keys(metadataFields).length > 0;
  const metadataEntries = hasMetadata
    ? [...extraMetadata, { fileName, docType, fields: metadataFields }]
    : extraMetadata;

  return {
    matched: true,
    metadataEntries,
    doc: {
      fileName,
      docType,
      metadata: metadataFields,
      headers: parsedData?.headers || [],
      rows: parsedData?.rows || [],
      text: "",
      rawText,
      status: "success",
    },
  };
};

const buildFailureResult = (fileName, rawText) => ({
  matched: false,
  metadataEntries: [],
  doc: {
    fileName,
    docType: "FAILED",
    metadata: {},
    headers: [],
    rows: [],
    text: "Error: Document type unknown. Data not extracted.",
    rawText,
    status: "error",
  },
});

const matchesParser = (parser, selectedParser, cleanText) =>
  selectedParser === "auto"
    ? parser.matches.every((s) => cleanText.includes(s.toLowerCase()))
    : parser.name === selectedParser;

const runParser = (parser, rawText) => {
  const { name, metadata, table, func = generalDocumentParser } = parser;
  const parserAny = /** @type {any} */ (parser);
  const effectiveMetaRx = compileParserRegex(metadata, parserAny.metadataFlags, "s", false);
  const effectiveTableRx = compileParserRegex(table, parserAny.tableFlags, "g", true);

  return {
    name,
    parsedData: func(rawText, effectiveMetaRx, effectiveTableRx, name),
  };
};

const parseOneShot = (rawText, fileName, regexStr, isGlobal) => {
  if (!regexStr || !regexStr.trim()) {
    throw new Error("One-shot Regex is empty. Please enter a valid regex.");
  }

  const docType = "One-shot Regex";
  const tableRx = isGlobal ? new RegExp(regexStr, "g") : undefined;
  const metaRx = !isGlobal ? new RegExp(regexStr, "s") : undefined;

  const initialMetadata = isGlobal
    ? Array.from(rawText.matchAll(tableRx))
        .map(createGroupFields)
        .filter((fields) => Object.keys(fields).length > 0)
        .map((fields) => ({ fileName, docType, fields }))
    : [];

  const parsedData = generalDocumentParser(rawText, metaRx, tableRx, docType);

  return buildSuccessResult(fileName, docType, parsedData, rawText, initialMetadata);
};

// --- Main Pipeline ---

/**
 * Parse already-extracted PDF raw text using the active parser configuration.
 *
 * @param {string} rawText
 * @param {string} fileName
 * @param {Parser[]} allParsers
 * @param {string} selectedParser
 * @param {string} oneShotRegex
 * @param {boolean} oneShotGlobal
 * @returns {{ doc: Docs, metadataEntries: DocMetadata[], matched: boolean }}
 */
function parseDocumentText(
  rawText,
  fileName,
  allParsers,
  selectedParser,
  oneShotRegex,
  oneShotGlobal,
) {
  if (selectedParser === "one-shot") {
    try {
      return parseOneShot(rawText, fileName, oneShotRegex, oneShotGlobal);
    } catch (e) {
      console.error("One-shot Regex Error:", e);
      throw new Error(
        `Invalid One-shot Regex: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }

  const cleanCheckText = rawText.replace(/\s+/g, " ").toLowerCase();
  const matchedParser = allParsers.find((p) =>
    matchesParser(p, selectedParser, cleanCheckText)
  );

  if (!matchedParser) {
    return buildFailureResult(fileName, rawText);
  }

  const { name, parsedData } = runParser(matchedParser, rawText);

  return parsedData
    ? buildSuccessResult(fileName, name, parsedData, rawText)
    : buildFailureResult(fileName, rawText);
}

class FileProcessor {
  /**
   * @type {File[]}
   */
  fileList = [];
  currentIndex = 0;
  /** @type {Docs[]} */
  tempDocuments = [];
  /** @type {DocMetadata[]} */
  tempMetadata = [];
  successCount = 0;
  /** @type {Parser[]} */
  allParsers = [];
  selectedParser = "auto";
  savedPassword = "";
  oneShotRegex = "";
  oneShotGlobal = false;
  /**
   * @param {any} dispatchApp
   * @param {any} dispatchParser
   */
  constructor(dispatchApp, dispatchParser) {
    this.dispatchApp = dispatchApp;
    this.dispatchParser = dispatchParser;
    this.reset();
  }

  reset() {
    this.fileList = [];
    this.currentIndex = 0;
    this.tempDocuments = [];
    this.tempMetadata = [];
    this.successCount = 0;
    this.allParsers = [];
    this.selectedParser = "auto";
    this.savedPassword = "";
    this.oneShotRegex = "";
    this.oneShotGlobal = false;
  }

  /**
   * @param {FileList} fileList
   * @param {any[]} allParsers
   * @param {string} selectedParser
   * @param {string} savedPassword
   * @param {string} oneShotRegex
   * @param {boolean} oneShotGlobal
   */
  async start(fileList, allParsers, selectedParser, savedPassword, oneShotRegex, oneShotGlobal) {
    if (!fileList || fileList.length === 0) {
      this.dispatchApp({ type: "SET_IS_RESULT_VISIBLE", payload: false });
      this.dispatchApp({
        type: "SET_STATUS",
        payload: { message: "", type: "" },
      });
      return;
    }

    const files = Array.from(fileList).filter((f) =>
      f.type === "application/pdf"
    );

    if (files.length === 0) {
      this.dispatchApp({ type: "SET_IS_RESULT_VISIBLE", payload: false });
      this.dispatchApp({
        type: "SET_STATUS",
        payload: { message: "", type: "" },
      });
      return;
    }

    this.reset();
    this.fileList = files;
    this.allParsers = allParsers;
    this.selectedParser = selectedParser;
    this.savedPassword = savedPassword;
    this.oneShotRegex = oneShotRegex;
    this.oneShotGlobal = oneShotGlobal;

    // Reset UI state
    this.dispatchApp({ type: "START_FILE_PROCESSING", payload: undefined });
    if (selectedParser === "one-shot") {
      this.dispatchApp({ type: "SET_IS_CONSOLIDATED_VISIBLE", payload: true });
    }

    await this.processNextFile();
  }

  async processNextFile() {
    if (this.currentIndex >= this.fileList.length) {
      this.finalize();
      return;
    }

    const file = this.fileList[this.currentIndex];
    this.dispatchApp({
      type: "SET_STATUS",
      payload: {
        message: `Processing ${
          this.currentIndex + 1
        } of ${this.fileList.length}: ${file.name}...`,
        type: "info",
      },
    });

    try {
      await this.processFileContent(file, this.savedPassword);

      this.successCount++;
      this.currentIndex++;
      await this.processNextFile();
    } catch (e) {
      if (
        e instanceof PasswordRequiredError ||
        (e instanceof Error && e.name === "PasswordException")
      ) {
        // PAUSE: Open modal
        this.dispatchApp({
          type: "UPDATE_PASSWORD_MODAL",
          payload: {
            isOpen: true,
            fileName: file.name,
            fileToProcess: file,
            passwordInput: "",
          },
        });
        return;
      }

      // Other Error
      console.error(`Error processing ${file.name}:`, e);

      this.currentIndex++;
      await this.processNextFile();
    }
  }

  /**
   * @param {File} file
   * @param {string} password
   */
  async processFileContent(file, password) {
    /** @type {string} */
    let rawText = await extractAllPdfText(file, password);
    rawText = rawText.replace(/   /g, " ");

    const result = parseDocumentText(
      rawText,
      file.name,
      this.allParsers,
      this.selectedParser,
      this.oneShotRegex,
      this.oneShotGlobal,
    );

    this.tempMetadata.push(...result.metadataEntries);
    this.tempDocuments.push(result.doc);

    if (!result.matched) {
      throw new Error("Document type unknown. Data not extracted.");
    }
  }

  finalize() {
    let statusMsg = { message: "", type: "" };
    if (this.tempDocuments.length === 0 && this.tempMetadata.length === 0) {
      statusMsg = {
        message: "Processed files but found no recognized data.",
        type: "info",
      };
    } else {
      statusMsg = {
        message:
          `Successfully processed ${this.successCount} of ${this.fileList.length} files!`,
        type: "success",
      };
    }

    this.dispatchApp({
      type: "FINALIZE_PROCESSING",
      payload: {
        documents: this.tempDocuments,
        consolidatedMetadata: this.tempMetadata,
        status: statusMsg,
      },
    });
  }

  /**
   * @param {File} fileToProcess
   * @param {string} password
   * @param {boolean} useSubsequent
   */
  async handlePasswordSubmit(fileToProcess, password, useSubsequent) {
    if (password.length === 0) {
      this.dispatchApp({
        type: "SET_STATUS",
        payload: { message: "Please enter a password.", type: "error" },
      });
      return;
    }

    // 1. Close modal and set saved password
    this.dispatchApp({
      type: "SET_PASSWORD_MODAL",
      payload: INITIAL_MODAL_STATE,
    });
    this.savedPassword = useSubsequent ? password : "";
    this.dispatchApp({
      type: "SET_SAVED_PASSWORD",
      payload: this.savedPassword,
    });
    this.dispatchApp({
      type: "SET_STATUS",
      payload: { message: "", type: "" },
    });

    // 2. Attempt to re-process the file with the new password
    try {
      await this.processFileContent(fileToProcess, password);

      this.successCount++;
      this.currentIndex++;
      await this.processNextFile();
    } catch (e) {
      if (
        e instanceof PasswordRequiredError ||
        (e instanceof Error && e.name === "PasswordException")
      ) {
        this.dispatchApp({
          type: "SET_STATUS",
          payload: {
            message: "Incorrect password. Please try again.",
            type: "error",
          },
        });
        this.dispatchApp({
          type: "UPDATE_PASSWORD_MODAL",
          payload: {
            isOpen: true,
            fileName: fileToProcess.name,
            fileToProcess: fileToProcess,
            passwordInput: password,
          },
        });
        return;
      }

      // Other error: log and skip this file, continue the main loop
      console.error("Error after password retry:", e);
      this.currentIndex++;
      await this.processNextFile();
    }
  }

  async handlePasswordSkip() {
    this.dispatchApp({
      type: "SET_PASSWORD_MODAL",
      payload: INITIAL_MODAL_STATE,
    });
    this.dispatchApp({
      type: "SET_STATUS",
      payload: { message: "", type: "" },
    });

    if (this.currentIndex < this.fileList.length) {
      this.tempDocuments.push({
        fileName: this.fileList[this.currentIndex].name,
        docType: "SKIPPED",
        metadata: {},
        headers: [],
        rows: [],
        text: "Skipped by user.",
        rawText: "",
        status: "skipped",
      });
    }
    this.currentIndex++;
    await this.processNextFile();
  }
}

function App() {
  // --- State Declarations ---
  const [parserState, dispatchParser] = useReducer(
    parserReducer,
    initialParserState,
    parserInit,
  );
  const {
    customParsers,
    isParserFormVisible,
    expandedParsers,
    isTemplatesModalVisible,
    templatesText,
    selectedParser,
    oneShotRegex,
    oneShotGlobal,
  } = parserState;

  // --- External Built-in Extractor Config (loaded asynchronously) ---
  const [builtInParsers, setBuiltInParsers] = useState([]);
  const [parsersLoading, setParsersLoading] = useState(true);
  const [parsersError, setParsersError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    loadBuiltInParsers("/extractors-config.json")
      .then((parsers) => {
        if (!cancelled) {
          setBuiltInParsers(parsers);
          setParsersLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error("Failed to load built-in extractor config:", err);
          setParsersError(err);
          setParsersLoading(false);
          setBuiltInParsers([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // --- App State (Replaces multiple useState calls) ---
  const [appState, dispatchApp] = useReducer(appReducer, initialAppState);

  const {
    status,
    documents,
    consolidatedMetadata,
    isResultVisible,
    isTableVisible,
    isConsolidatedVisible,
    inlineMetadata,
    excludeRepeatHeaders,
    excludeFileNameRow,
    passwordModal,
    savedPassword,
    activeTab,
    textFilter,
    textSearch,
    expandedTextFiles,
    extractorSearch,
  } = appState;

  // File Processor Instance
  /** @type {any}*/
  const fileProcessor = useRef(null);
  if (!fileProcessor.current) {
    fileProcessor.current = new FileProcessor(dispatchApp, dispatchParser);
  }

  /** @type {ConsolidatedTable[]} */
  const consolidatedTables = useMemo(
    () => generateConsolidatedTables(consolidatedMetadata),
    [consolidatedMetadata],
  );

  const allParsers = useMemo(() => [
    ...customParsers.map((/** @type {Parser} */ p) => ({
      ...p,
      name: p.name + " (Custom)",
    })),
    ...builtInParsers,
  ], [customParsers, builtInParsers]);

  // --- Handlers (Memoized) ---

  /** @param {string} configJson @returns {boolean} */
  const addCustomParser = (configJson) => {
    let newParser;
    try {
      newParser = parseParserJsonConfig(configJson);
    } catch (e) {
      dispatchApp({
        type: "SET_STATUS",
        payload: {
          message: e instanceof Error ? e.message : String(e),
          type: "error",
        },
      });
      return false;
    }

    const { name } = newParser;
    const currentParsers = [...customParsers];
    const existingIndex = currentParsers.findIndex((p) => p.name === name);

    let newParserList;
    let action;

    if (existingIndex !== -1) {
      // @ts-ignore
      currentParsers[existingIndex] = newParser;
      newParserList = currentParsers;
      action = "updated";
    } else {
      newParserList = [...currentParsers, newParser];
      action = "added";
    }

    dispatchParser({ type: "UPDATE_PARSERS", payload: newParserList });
    dispatchParser({ type: "CLOSE_FORM", payload: undefined });
    reparseLoadedDocuments(newParserList);
    dispatchApp({
      type: "SET_STATUS",
      payload: {
        message: `Custom parser "${name}" successfully ${action}!`,
        type: "success",
      },
    });
    return true;
  };

  const removeCustomParser = (/** @type {number} */ index) => {
    const name = customParsers[index].name;
    const current = [...customParsers];
    current.splice(index, 1);
    dispatchParser({ type: "UPDATE_PARSERS", payload: current });
    reparseLoadedDocuments(current);
    dispatchApp({
      type: "SET_STATUS",
      payload: { message: `Custom parser "${name}" removed.`, type: "info" },
    });
  };

  // --- File Processing Logic ---

  const processFiles = useCallback((/** @type {FileList} */ fileList) => {
    if (parsersLoading) {
      dispatchApp({
        type: "SET_STATUS",
        payload: {
          message: "Loading extractor config... please wait.",
          type: "info",
        },
      });
      return;
    }
    dispatchApp({ type: "SET_IS_RESULT_VISIBLE", payload: true });
    fileProcessor.current.start(
      fileList,
      allParsers,
      selectedParser,
      savedPassword,
      oneShotRegex,
      oneShotGlobal,
    );
  }, [allParsers, selectedParser, savedPassword, oneShotRegex, oneShotGlobal, parsersLoading]);

  const handlePasswordSubmit = useCallback(async () => {
    const { fileToProcess, passwordInput, useForSubsequent } = passwordModal;

    if (fileToProcess) {
      await fileProcessor.current.handlePasswordSubmit(
        fileToProcess,
        passwordInput,
        useForSubsequent,
      );
    }
  }, [passwordModal]);

  const handlePasswordSkip = () => fileProcessor.current.handlePasswordSkip();

  /**
   * Re-runs extraction over already-loaded documents' rawText without re-reading PDFs.
   * @param {Parser[]} [overrideCustomParsers]
   */
  const reparseLoadedDocuments = (overrideCustomParsers) => {
    if (!documents || documents.length === 0) return;

    const effectiveCustom = overrideCustomParsers ?? customParsers;
    const effectiveAllParsers = [
      ...effectiveCustom.map((/** @type {Parser} */ p) => ({
        ...p,
        name: p.name + " (Custom)",
      })),
      ...builtInParsers,
    ];

    /** @type {Docs[]} */
    const nextDocs = [];
    /** @type {DocMetadata[]} */
    const nextMeta = [];
    let matchedCount = 0;

    for (const doc of documents) {
      if (doc.status === "skipped") {
        nextDocs.push(doc);
        continue;
      }
      try {
        const res = parseDocumentText(
          doc.rawText || "",
          doc.fileName,
          effectiveAllParsers,
          selectedParser,
          oneShotRegex,
          oneShotGlobal,
        );
        nextDocs.push(res.doc);
        nextMeta.push(...res.metadataEntries);
        if (res.matched) matchedCount++;
      } catch (err) {
        nextDocs.push({
          ...doc,
          docType: "FAILED",
          metadata: {},
          headers: [],
          rows: [],
          text: err instanceof Error ? err.message : String(err),
          status: "error",
        });
      }
    }

    dispatchApp({
      type: "FINALIZE_PROCESSING",
      payload: {
        documents: nextDocs,
        consolidatedMetadata: nextMeta,
        status: {
          message: `Re-extracted ${matchedCount} of ${nextDocs.length} loaded file(s).`,
          type: matchedCount > 0 ? "success" : "info",
        },
      },
    });
  };

  /** @param {Parser} parser */
  const cloneBuiltInParser = (parser) => {
    const baseName = `${parser.name} Copy`;
    let candidateName = baseName;
    let counter = 2;
    while (customParsers.some((p) => p.name === candidateName)) {
      candidateName = `${baseName} ${counter++}`;
    }

    const parserAny = /** @type {any} */ (parser);
    const cloned = {
      name: candidateName,
      matches: [...(parser.matches || [])],
      metadata: parser.metadata instanceof RegExp ? parser.metadata.source : (parser.metadata || ""),
      metadataFlags: parser.metadata instanceof RegExp
        ? (parser.metadata.flags || "s")
        : (parserAny.metadataFlags || "s"),
      table: parser.table instanceof RegExp ? parser.table.source : (parser.table || ""),
      tableFlags: parser.table instanceof RegExp
        ? (parser.table.flags || "g")
        : (parserAny.tableFlags || "g"),
    };

    const nextList = [...customParsers, cloned];
    dispatchParser({ type: "UPDATE_PARSERS", payload: nextList });
    dispatchApp({
      type: "SET_STATUS",
      payload: { message: `Cloned "${parser.name}" to "${candidateName}".`, type: "success" },
    });
  };

  const exportCustomParsersJson = () => {
    const json = JSON.stringify(customParsers, null, 2);
    downloadBlob(json, "custom-extractors.json", "application/json");
  };

  /** @param {File} file */
  const importCustomParsersJson = async (file) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error("Expected a JSON array of extractors.");
      const valid = parsed.map((item) => normalizeParserConfigObject(item));
      if (valid.length === 0) throw new Error("No valid extractor entries found.");

      const merged = [...customParsers];
      for (const item of valid) {
        const idx = merged.findIndex((p) => p.name === item.name);
        if (idx !== -1) merged[idx] = item;
        else merged.push(item);
      }
      dispatchParser({ type: "UPDATE_PARSERS", payload: merged });
      reparseLoadedDocuments(merged);
      dispatchApp({
        type: "SET_STATUS",
        payload: { message: `Imported ${valid.length} custom extractor(s).`, type: "success" },
      });
    } catch (err) {
      dispatchApp({
        type: "SET_STATUS",
        payload: {
          message: `Import failed: ${err instanceof Error ? err.message : String(err)}`,
          type: "error",
        },
      });
    }
  };

  const matchedCount = documents.filter((d) => d.status === "success").length;
  const unmatchedCount = documents.filter((d) => d.status !== "success").length;

  // --- Main Render Function (Lit-HTML Template) ---
  return html`
    <app-layout title="Universal Data Extractor">
      <div class="relative space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          ${lwSegmentedControl([
            {
              label: html`
                <span class="inline-flex items-center gap-1.5">
                  ${iconTable(14)}
                  <span>Data &amp; Tables</span>
                </span>
              `,
              active: activeTab === "home",
              onClick: () => dispatchApp({ type: "SET_ACTIVE_TAB", payload: "home" }),
            },
            {
              label: html`
                <span class="inline-flex items-center gap-1.5">
                  ${iconSlidersHorizontal(14)}
                  <span>Extractors (${allParsers.length})</span>
                </span>
              `,
              active: activeTab === "extractors",
              onClick: () => dispatchApp({ type: "SET_ACTIVE_TAB", payload: "extractors" }),
            },
            {
              label: html`
                <span class="inline-flex items-center gap-1.5">
                  ${iconFileText(14)}
                  <span>Extracted Text (${documents.length})</span>
                </span>
              `,
              active: activeTab === "texts",
              onClick: () => dispatchApp({ type: "SET_ACTIVE_TAB", payload: "texts" }),
            },
          ], "100%")}
        </div>

        ${renderStatus(status)}

        ${when(activeTab === "home", () => html`
          ${renderControls(
            selectedParser,
            oneShotRegex,
            oneShotGlobal,
            dispatchParser,
            allParsers,
          )}

          ${lwGroup("Input", lwCard(html`
            <div class="p-4">
              <drop-zone @file-selected="${(/** @type {CustomEvent} */ e) => {
                processFiles(e.detail);
              }}"></drop-zone>
            </div>
          `))}

          ${when(documents.length > 0, () => html`
            <div class="flex flex-wrap items-center justify-between gap-2 px-1">
              <div class="flex items-center gap-2 text-xs">
                <button
                  class="btn btn-flat btn-sm de-success-text"
                  @click=${() => {
                    dispatchApp({ type: "SET_TEXT_FILTER", payload: "matched" });
                    dispatchApp({ type: "SET_ACTIVE_TAB", payload: "texts" });
                  }}
                >
                  ${iconCheck(14)}<span>${matchedCount} Matched</span>
                </button>
                <button
                  class="btn btn-flat btn-sm ${unmatchedCount > 0 ? "de-warning-text" : "de-muted"}"
                  @click=${() => {
                    dispatchApp({ type: "SET_TEXT_FILTER", payload: "unmatched" });
                    dispatchApp({ type: "SET_ACTIVE_TAB", payload: "texts" });
                  }}
                >
                  ${iconTriangleAlert(14)}<span>${unmatchedCount} Unmatched</span>
                </button>
              </div>
              <button
                class="btn btn-secondary btn-sm"
                @click=${() => reparseLoadedDocuments()}
              >
                ${iconRotateCcw(14)}<span>Re-run Extractors</span>
              </button>
            </div>
          `)}

          ${when(
            isResultVisible,
            () =>
              renderResults(
                isTableVisible,
                isConsolidatedVisible,
                consolidatedTables,
                documents,
                inlineMetadata,
                excludeRepeatHeaders,
                excludeFileNameRow,
              ),
          )}
        `)}

        ${when(activeTab === "extractors", () =>
          renderExtractorsTab(
            builtInParsers,
            customParsers,
            dispatchParser,
            removeCustomParser,
            addCustomParser,
            isParserFormVisible,
            expandedParsers,
            extractorSearch,
            dispatchApp,
            documents,
            cloneBuiltInParser,
            exportCustomParsersJson,
            importCustomParsersJson,
            () => reparseLoadedDocuments(),
          )
        )}

        ${when(activeTab === "texts", () =>
          renderExtractedTextsTab(
            documents,
            textFilter,
            textSearch,
            expandedTextFiles,
            dispatchApp,
            () => dispatchApp({ type: "SET_ACTIVE_TAB", payload: "home" }),
          )
        )}
      </div>

      <div slot="utility">
        ${lwGroup("View Settings", lwCard(html`
          ${lwRow("Inline Metadata", "Metadata as columns.", html`
            <input
              id="inlineMetadata"
              class="nd-switch"
              type="checkbox"
              ?checked="${inlineMetadata}"
              @click="${() => dispatchApp({ type: "SET_INLINE_METADATA", payload: !inlineMetadata })}"
            />
          `)}

          ${lwRow("No Duplicate Headers", undefined, html`
            <input
              id="excludeRepeatHeaders"
              class="nd-switch"
              type="checkbox"
              ?checked="${excludeRepeatHeaders}"
              @click="${() => dispatchApp({ type: "SET_EXCLUDE_REPEAT_HEADERS", payload: !excludeRepeatHeaders })}"
            />
          `)}

          ${lwRow("Hide Source File", undefined, html`
            <input
              id="excludeFileNameRow"
              class="nd-switch"
              type="checkbox"
              ?checked="${excludeFileNameRow}"
              @click="${() => dispatchApp({ type: "SET_EXCLUDE_FILE_NAME_ROW", payload: !excludeFileNameRow })}"
            />
          `)}
        `))}

        ${lwGroup("Display Options", lwCard(html`
          ${lwRow("Show Details", undefined, html`
            <input
              id="isTableVisible"
              class="nd-switch"
              type="checkbox"
              ?checked="${isTableVisible}"
              @click="${() =>
                dispatchApp({
                  type: "SET_IS_TABLE_VISIBLE",
                  payload: !isTableVisible,
                })}"
            />
          `)}

          ${lwRow("Summary Table", undefined, html`
            <input
              id="isConsolidatedVisible"
              class="nd-switch"
              type="checkbox"
              ?checked="${isConsolidatedVisible}"
              @click="${() =>
                dispatchApp({
                  type: "SET_IS_CONSOLIDATED_VISIBLE",
                  payload: !isConsolidatedVisible,
                })}"
            />
          `)}
        `))}
      </div>

      <!-- Modals -->
      ${when(
        passwordModal.isOpen,
        () =>
          renderPasswordModal(
            dispatchApp,
            passwordModal,
            handlePasswordSubmit,
            handlePasswordSkip,
          ),
      )}
      ${when(
        isTemplatesModalVisible,
        () => renderTemplatesModal(dispatchParser, dispatchApp, templatesText),
      )}
    </app-layout>
  `;
}

// Register the Web Component
// @ts-ignore
customElements.define("app-root", component(App, { useShadowDOM: false }));

/**
 * @param {{ message: string; type: string; }} status
 */
function renderStatus(status) {
  if (!status.message) {
    return nothing;
  }

  return html`
    <status-message .type="${status.type}" .message="${status.message}"></status-message>
  `;
}

/**
 * @param {string} selectedParser
 * @param {string} oneShotRegex
 * @param {boolean} oneShotGlobal
 * @param {(arg0: { type: string; payload: any; }) => void} dispatchParser
 * @param {any[]} allParsers
 */
function renderControls(
  selectedParser,
  oneShotRegex,
  oneShotGlobal,
  dispatchParser,
  allParsers,
) {
  const isOneShot = selectedParser === "one-shot";

  return lwGroup("Extraction Mode", lwCard(html`
    ${lwRow(
      "One-shot Regex Mode",
      "Use a single ad-hoc regex instead of built-in or custom extractors.",
      html`
        <input
          type="checkbox"
          class="nd-switch"
          .checked=${isOneShot}
          @change=${(/** @type {Event} */ e) =>
            dispatchParser({
              type: "SET_SELECTED_PARSER",
              // @ts-ignore
              payload: e.target.checked ? "one-shot" : "auto",
            })}
        />
      `,
    )}

    ${when(!isOneShot, () => html`
      ${lwRow("Specific Parser", "Select a specific parser if auto-detect fails.", html`
        <select
          class="border-none bg-transparent font-semibold text-right cursor-pointer"
          style="max-width: 200px;"
          .value="${selectedParser}"
          @change="${(/** @type {Event} */ e) =>
            dispatchParser({
              type: "SET_SELECTED_PARSER",
              // @ts-ignore
              payload: e.target.value,
            })}"
        >
          <option value="auto">Auto-detect (Default)</option>
          ${allParsers.map((p) =>
            html`
              <option value="${p.name}">${p.name}</option>
            `
          )}
        </select>
      `)}
    `)}

    ${when(isOneShot, () => html`
      <div class="de-accent-panel">
        <label class="block text-sm font-bold de-accent-text mb-2 flex items-center gap-2">
          ${iconSlidersHorizontal(15)}
          <span>One-shot Regex (Global Table Match)</span>
        </label>
        <input
          type="text"
          class="w-full font-mono text-sm"
          placeholder="(?<Date>\\d{2}/\\d{2}/\\d{4})\\s+(?<Amt>[\\d,]+\\.\\d{2})"
          .value="${oneShotRegex}"
          @input="${(/** @type {Event} */ e) =>
            dispatchParser({
              type: "SET_ONE_SHOT_REGEX",
              // @ts-ignore
              payload: e.target.value,
            })}"
        />
        <div class="flex flex-wrap items-center justify-between gap-3 mt-2">
          <p class="text-xs de-muted">
            Use <strong>(?&lt;Name&gt;...)</strong> groups to define columns. ${oneShotGlobal ? "Extracts multiple matches." : "Extracts first match."}
          </p>
          <div class="flex items-center gap-3">
            <label class="flex items-center gap-1.5 text-xs font-semibold de-accent-text cursor-pointer select-none">
              <input
                type="checkbox"
                class="nd-switch"
                .checked=${oneShotGlobal}
                @change=${(/** @type {Event} */ e) =>
                  dispatchParser({
                    type: "SET_ONE_SHOT_GLOBAL",
                    // @ts-ignore
                    payload: e.target.checked,
                  })}
              />
              <span>Global (/g)</span>
            </label>
            <button
              @click="${() => dispatchParser({ type: "SET_ONE_SHOT_REGEX", payload: "" })}"
              class="btn btn-flat btn-sm"
            >
              Clear
            </button>
          </div>
        </div>
      </div>
    `)}
  `));
}

/**
 * @param {boolean} isTableVisible
 * @param {boolean} isConsolidatedVisible
 * @param {ConsolidatedTable[]} consolidatedTables
 * @param {Docs[]} documents
 * @param {boolean} inlineMetadata
 * @param {boolean | undefined} excludeRepeatHeaders
 * @param {boolean | undefined} excludeFileNameRow
 */
function renderResults(
  isTableVisible,
  isConsolidatedVisible,
  consolidatedTables,
  documents,
  inlineMetadata,
  excludeRepeatHeaders,
  excludeFileNameRow,
) {
  const detailedData = buildDetailedExportData(documents, inlineMetadata, {
    includeFileName: !excludeFileNameRow,
  });
  const optimizedData = buildOptimizedExportData(documents);
  const hasRows = Array.isArray(documents) &&
    documents.some((doc) => (doc.rows || []).length > 0);

  return html`
    ${lwGroup("Results", html`
      <div class="mb-6">
        ${lwCard(lwToolbar({
          title: "Extraction Output",
          subtitle: "Copy or export detailed and optimized datasets.",
          right: html`
            ${copySplitButton(detailedData, {
              label: "Copy Details",
              defaultFormat: "tsv",
              formats: ["tsv", "csv", "json", "plain"],
              variant: "secondary",
              disabled: !hasRows,
            })}
            ${downloadSplitButton(detailedData, {
              label: "Export Details",
              filename: "extracted-details",
              defaultFormat: "csv",
              formats: ["csv", "tsv", "json", "xlsx"],
              variant: "secondary",
              disabled: !hasRows,
            })}
            ${lwToolbarDivider()}
            ${copySplitButton(optimizedData, {
              label: "Copy Optimized",
              defaultFormat: "tsv",
              formats: ["tsv", "csv", "json", "plain"],
              variant: "primary",
              disabled: !hasRows,
            })}
            ${downloadSplitButton(optimizedData, {
              label: "Export Optimized",
              filename: "extracted-optimized",
              defaultFormat: "csv",
              formats: ["csv", "tsv", "json", "xlsx"],
              variant: "primary",
              disabled: !hasRows,
            })}
          `,
        }))}
      </div>

      <!-- Detailed Table -->
      ${when(isTableVisible, () =>
        renderDetailedTable(
          documents,
          inlineMetadata,
          excludeRepeatHeaders,
          excludeFileNameRow,
        ), () =>
        html`
          <div class="de-empty de-panel mt-6">
            Details are hidden.
          </div>
        `)}

      <!-- Consolidated Summary -->
      ${when(
        isConsolidatedVisible && consolidatedTables.length > 0,
        () => renderConsolidatedSummary(consolidatedTables),
      )}
    `)}
  `;
}

/**
 * Counts how many loaded documents match a parser's `matches` keywords.
 * @param {Parser} parser
 * @param {Docs[]} documents
 * @returns {number}
 */
function countParserMatches(parser, documents) {
  if (!documents || documents.length === 0) return 0;
  const keywords = parser.matches || [];
  let count = 0;
  for (const doc of documents) {
    const cleanText = (doc.rawText || "").replace(/\s+/g, " ").toLowerCase();
    if (keywords.length > 0 && keywords.every((k) => cleanText.includes(k.toLowerCase()))) {
      count++;
    }
  }
  return count;
}

/**
 * Tab 2: Available & Custom Extractors
 * @param {Parser[]} builtInParsers
 * @param {Parser[]} customParsers
 * @param {(action: { type: string; payload?: any }) => void} dispatchParser
 * @param {(index: number) => void} removeCustomParser
 * @param {(configText: string) => void} addCustomParser
 * @param {boolean} isParserFormVisible
 * @param {Record<string, boolean>} expandedParsers
 * @param {string} extractorSearch
 * @param {(action: { type: string; payload?: any }) => void} dispatchApp
 * @param {Docs[]} documents
 * @param {(parser: Parser) => void} cloneBuiltInParser
 * @param {() => void} exportCustomParsersJson
 * @param {(file: File) => void} importCustomParsersJson
 * @param {() => void} onRerun
 */
function renderExtractorsTab(
  builtInParsers,
  customParsers,
  dispatchParser,
  removeCustomParser,
  addCustomParser,
  isParserFormVisible,
  expandedParsers,
  extractorSearch,
  dispatchApp,
  documents,
  cloneBuiltInParser,
  exportCustomParsersJson,
  importCustomParsersJson,
  onRerun,
) {
  const q = (extractorSearch || "").trim().toLowerCase();
  const matchesSearch = (/** @type {Parser} */ p) =>
    !q ||
    p.name.toLowerCase().includes(q) ||
    (p.matches || []).some((m) => m.toLowerCase().includes(q));

  const filteredCustom = customParsers
    .map((p, idx) => ({ parser: p, idx }))
    .filter(({ parser }) => matchesSearch(parser));
  const filteredBuiltIn = builtInParsers
    .map((p, idx) => ({ parser: p, idx }))
    .filter(({ parser }) => matchesSearch(parser));

  const renderRegexDetails = (
    /** @type {string} */ metadata,
    /** @type {string} */ table,
    /** @type {string | undefined} */ metadataFlags,
    /** @type {string | undefined} */ tableFlags,
  ) => html`
    <div class="p-3 de-panel text-xs font-mono space-y-2 overflow-x-auto">
      <div>
        <strong class="de-code-label">Metadata Regex</strong>
        ${metadataFlags
          ? html`<span class="de-muted"> (flags: <code class="de-code-inline">${metadataFlags}</code>)</span>`
          : nothing}:
        <div class="mt-0.5 break-all">${metadata || "N/A"}</div>
      </div>
      <div>
        <strong class="de-code-label">Table Regex</strong>
        ${tableFlags
          ? html`<span class="de-muted"> (flags: <code class="de-code-inline">${tableFlags}</code>)</span>`
          : nothing}:
        <div class="mt-0.5 break-all">${table || "N/A"}</div>
      </div>
    </div>
  `;

  const renderChevron = (/** @type {boolean} */ isExpanded) => html`
    <span class="inline-flex items-center de-muted transition-transform ${isExpanded ? "rotate-180" : ""}">
      ${iconChevronDown(14)}
    </span>
  `;

  return html`
    <div class="space-y-6">
      ${lwGroup("Search & Actions", lwCard(lwToolbar({
        left: html`
          <input
            type="text"
            class="de-search-input"
            placeholder="Filter extractors by name or match keyword..."
            .value=${extractorSearch}
            @input=${(/** @type {Event} */ e) =>
              dispatchApp({
                type: "SET_EXTRACTOR_SEARCH",
                // @ts-ignore
                payload: e.target.value,
              })}
          />
        `,
        right: html`
          <button
            class="btn btn-secondary btn-sm"
            @click=${exportCustomParsersJson}
            ?disabled=${customParsers.length === 0}
          >
            ${iconDownload(14)}<span>Export JSON</span>
          </button>
          <label class="btn btn-secondary btn-sm cursor-pointer">
            ${iconUpload(14)}<span>Import JSON</span>
            <input
              type="file"
              accept="application/json,.json"
              class="hidden"
              @change=${(/** @type {Event} */ e) => {
                // @ts-ignore
                const file = e.target.files?.[0];
                if (file) importCustomParsersJson(file);
                // @ts-ignore
                e.target.value = "";
              }}
            />
          </label>
          ${when(documents.length > 0, () => html`
            <button class="btn btn-primary btn-sm" @click=${onRerun}>
              ${iconRotateCcw(14)}<span>Re-run on Loaded Files</span>
            </button>
          `)}
        `,
      })))}

      ${renderParserForm(
        customParsers,
        dispatchParser,
        removeCustomParser,
        addCustomParser,
        isParserFormVisible,
        "auto",
      )}

      ${lwGroup(`Custom Extractors (${filteredCustom.length})`, lwCard(
        filteredCustom.length === 0
          ? html`
              <div class="de-empty">
                ${customParsers.length === 0
                  ? "No custom extractors yet. Use Custom Rules above or clone a built-in extractor below."
                  : "No custom extractors match your filter."}
              </div>
            `
          : html`
              ${filteredCustom.map(({ parser, idx }) => {
                const id = `custom-${idx}`;
                const isExpanded = !!expandedParsers[id];
                const matchCount = countParserMatches(parser, documents);
                const pAny = /** @type {any} */ (parser);
                return html`
                  <div class="de-parser-row">
                    <div
                      class="adw-row cursor-pointer de-row-hover"
                      @click=${() =>
                        dispatchParser({ type: "TOGGLE_EXPAND_PARSER", payload: id })}
                    >
                      <div class="adw-row-content">
                        <div class="adw-row-title">${parser.name}</div>
                        <div class="adw-row-subtitle">
                          Matches: ${(parser.matches || []).join(", ")}
                        </div>
                      </div>
                      <div class="flex items-center gap-2">
                        ${when(documents.length > 0, () =>
                          lwBadge(`${matchCount}/${documents.length}`)
                        )}
                        <button
                          class="btn btn-flat btn-sm de-danger-text"
                          @click=${(/** @type {Event} */ e) => {
                            e.stopPropagation();
                            removeCustomParser(idx);
                          }}
                        >
                          ${iconTrash(14)}<span>Remove</span>
                        </button>
                        ${renderChevron(isExpanded)}
                      </div>
                    </div>
                    ${when(isExpanded, () =>
                      renderRegexDetails(
                        parser.metadata ? String(parser.metadata) : "",
                        parser.table ? String(parser.table) : "",
                        pAny.metadataFlags || "s",
                        pAny.tableFlags || "g",
                      )
                    )}
                  </div>
                `;
              })}
            `,
      ))}

      ${lwGroup(`Built-in Extractors (${filteredBuiltIn.length})`, lwCard(
        filteredBuiltIn.length === 0
          ? html`
              <div class="de-empty">
                No built-in extractors match your filter.
              </div>
            `
          : html`
              ${filteredBuiltIn.map(({ parser, idx }) => {
                const id = `builtin-${idx}`;
                const isExpanded = !!expandedParsers[id];
                const matchCount = countParserMatches(parser, documents);
                return html`
                  <div class="de-parser-row">
                    <div
                      class="adw-row cursor-pointer de-row-hover"
                      @click=${() =>
                        dispatchParser({ type: "TOGGLE_EXPAND_PARSER", payload: id })}
                    >
                      <div class="adw-row-content">
                        <div class="adw-row-title">${parser.name}</div>
                        <div class="adw-row-subtitle">
                          Matches: ${(parser.matches || []).join(", ")}
                        </div>
                      </div>
                      <div class="flex items-center gap-2">
                        ${when(documents.length > 0, () =>
                          lwBadge(`${matchCount}/${documents.length}`)
                        )}
                        <button
                          class="btn btn-secondary btn-sm"
                          title="Clone to Custom Extractors"
                          @click=${(/** @type {Event} */ e) => {
                            e.stopPropagation();
                            cloneBuiltInParser(parser);
                          }}
                        >
                          ${iconCopy(14)}<span>Clone</span>
                        </button>
                        ${renderChevron(isExpanded)}
                      </div>
                    </div>
                    ${when(isExpanded, () =>
                      renderRegexDetails(
                        parser.metadata ? parser.metadata.toString() : "",
                        parser.table ? parser.table.toString() : "",
                        undefined,
                        undefined,
                      )
                    )}
                  </div>
                `;
              })}
            `,
      ))}
    </div>
  `;
}

/**
 * Tab 3: Extracted Text Files (Filterable + Accordion with resizable textarea)
 * @param {Docs[]} documents
 * @param {'all' | 'matched' | 'unmatched'} textFilter
 * @param {string} textSearch
 * @param {Record<string, boolean>} expandedTextFiles
 * @param {(action: { type: string; payload?: any }) => void} dispatchApp
 * @param {() => void} goToHome
 */
function renderExtractedTextsTab(
  documents,
  textFilter,
  textSearch,
  expandedTextFiles,
  dispatchApp,
  goToHome,
) {
  if (!documents || documents.length === 0) {
    return lwGroup("Extracted Text Files", lwCard(html`
      <div class="de-empty space-y-3">
        <p class="text-sm de-muted">
          No PDFs have been processed yet. Upload files on the Data &amp; Tables tab first.
        </p>
        <button class="btn btn-primary btn-sm" @click=${goToHome}>
          Go to Data &amp; Tables
        </button>
      </div>
    `));
  }

  const matchedCount = documents.filter((d) => d.status === "success").length;
  const unmatchedCount = documents.length - matchedCount;
  const q = (textSearch || "").trim().toLowerCase();

  const filteredDocs = documents
    .map((doc, idx) => ({ doc, key: `${idx}:${doc.fileName}` }))
    .filter(({ doc }) => {
      if (textFilter === "matched" && doc.status !== "success") return false;
      if (textFilter === "unmatched" && doc.status === "success") return false;
      if (q) {
        const inName = doc.fileName.toLowerCase().includes(q);
        const inText = (doc.rawText || "").toLowerCase().includes(q);
        return inName || inText;
      }
      return true;
    });

  return html`
    <div class="space-y-4">
      ${lwGroup("Filter Extracted Files", lwCard(lwToolbar({
        left: lwSegmentedControl([
          {
            label: `All (${documents.length})`,
            active: textFilter === "all",
            onClick: () => dispatchApp({ type: "SET_TEXT_FILTER", payload: "all" }),
          },
          {
            label: `Matched (${matchedCount})`,
            active: textFilter === "matched",
            onClick: () => dispatchApp({ type: "SET_TEXT_FILTER", payload: "matched" }),
          },
          {
            label: `Unmatched (${unmatchedCount})`,
            active: textFilter === "unmatched",
            onClick: () => dispatchApp({ type: "SET_TEXT_FILTER", payload: "unmatched" }),
          },
        ], "330px"),
        right: html`
          <input
            type="text"
            class="de-search-input"
            placeholder="Search filename or text..."
            .value=${textSearch}
            @input=${(/** @type {Event} */ e) =>
              dispatchApp({
                type: "SET_TEXT_SEARCH",
                // @ts-ignore
                payload: e.target.value,
              })}
          />
        `,
      })))}

      ${lwGroup(`Files (${filteredDocs.length})`, lwCard(
        filteredDocs.length === 0
          ? html`
              <div class="de-empty">
                No files match the current filter.
              </div>
            `
          : html`
              ${filteredDocs.map(({ doc, key }) => {
                const isExpanded = !!expandedTextFiles[key];
                const isMatched = doc.status === "success";
                const statusLabel = isMatched
                  ? "Matched"
                  : doc.status === "skipped"
                    ? "Skipped"
                    : "Unmatched";
                return html`
                  <div class="de-parser-row">
                    <div
                      class="adw-row cursor-pointer de-row-hover"
                      @click=${() =>
                        dispatchApp({ type: "TOGGLE_TEXT_ACCORDION", payload: key })}
                    >
                      <div class="adw-row-content">
                        <div class="adw-row-title">${doc.fileName}</div>
                        <div class="adw-row-subtitle">
                          ${isMatched
                            ? `Matched: ${doc.docType}`
                            : doc.status === "skipped"
                              ? "Skipped (password)"
                              : "Unmatched — no extractor matched"}
                        </div>
                      </div>
                      <div class="flex items-center gap-1.5 flex-wrap justify-end">
                        <span class="de-pill ${isMatched ? "de-pill-success" : "de-pill-warning"}">
                          ${statusLabel}
                        </span>
                        <div class="flex items-center gap-1.5" @click=${(/** @type {Event} */ e) => e.stopPropagation()}>
                          ${copySplitButton(doc.rawText || "", {
                            label: "Copy",
                            defaultFormat: "plain",
                            formats: ["plain", "json"],
                            variant: "secondary",
                          })}
                          ${downloadSplitButton(doc.rawText || "", {
                            label: "Download",
                            filename: stripExtension(doc.fileName || "extracted-text"),
                            defaultFormat: "txt",
                            formats: ["txt", "json"],
                            variant: "secondary",
                          })}
                        </div>
                        <a
                          href="https://regex101.com/?testString=${encodeURIComponent(
                            doc.rawText || "",
                          )}"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="btn btn-flat btn-sm"
                          @click=${(/** @type {Event} */ e) => e.stopPropagation()}
                        >
                          ${iconLink(12)}<span>Regex101</span>
                        </a>
                        <span class="inline-flex items-center de-muted transition-transform ${isExpanded ? "rotate-180" : ""}">
                          ${iconChevronDown(14)}
                        </span>
                      </div>
                    </div>

                    ${when(isExpanded, () => html`
                      <div class="p-3 de-panel">
                        <textarea
                          readonly
                          rows="3"
                          class="de-textarea"
                          style="white-space: pre-wrap; min-height: 4.5rem;"
                          .value=${doc.rawText || ""}
                        ></textarea>
                      </div>
                    `)}
                  </div>
                `;
              })}
            `,
      ))}
    </div>
  `;
}

/**
 * @param {any[]} customParsers
 * @param {{ (e: { type: string; payload: any | undefined; }): void}} dispatchParser
 * @param {{ (index: number): void; (arg0: any): any; }} removeCustomParser
 * @param {{ (configJson: string): boolean }} addCustomParser
 * @param {any} isParserFormVisible
 * @param {string} selectedParser
 */
function renderParserForm(
  customParsers,
  dispatchParser,
  removeCustomParser,
  addCustomParser,
  isParserFormVisible,
  selectedParser,
) {
  if (selectedParser === "one-shot") {
    return nothing;
  }

  const customParsersHtml = when(customParsers.length > 0, () =>
    html`
      <div class="mb-4 space-y-1">
        <div class="text-xs font-bold de-muted mb-2 uppercase tracking-wider">Active Custom Parsers</div>
        ${customParsers.map((p, i) =>
          lwCard(html`
            <div class="adw-row">
              <div class="adw-row-content">
                <div class="adw-row-title">${p.name}</div>
                <div class="adw-row-subtitle">Match: ${p.matches.join(", ")}</div>
              </div>
              <button
                @click="${() => removeCustomParser(i)}"
                class="btn btn-flat btn-sm de-danger-text"
              >
                ${iconTrash(14)}<span>Remove</span>
              </button>
            </div>
          `)
        )}
        <div class="mt-2">
          <button
            @click="${() => {
              const jsonText = JSON.stringify(customParsers, null, 2);
              dispatchParser({ type: "SET_TEMPLATES_TEXT", payload: jsonText });
              dispatchParser({
                type: "TOGGLE_TEMPLATES_MODAL",
                payload: true,
              });
            }}"
            class="btn btn-secondary w-full"
          >
            ${iconBraces(14)}<span>Edit / Export All (JSON)</span>
          </button>
        </div>
      </div>
    `);

  const textAreaDefault = JSON.stringify(
    {
      name: "",
      matches: [""],
      metadata: "",
      metadataFlags: "si",
      table: "",
      tableFlags: "g",
    },
    null,
    2,
  );

  const submitForm = (/** @type {SubmitEvent} */ e) => {
    e.preventDefault();
    /** @type {HTMLTextAreaElement | null} */
    const configInput = document.querySelector("#configTextInput");
    if (configInput) {
      const ok = addCustomParser(configInput.value);
      if (ok) {
        configInput.value = textAreaDefault;
      }
    }
  };

  return lwGroup("Custom Rules (JSON)", lwCard(html`
    <div
      class="adw-row cursor-pointer de-row-hover"
      @click="${() => dispatchParser({ type: "TOGGLE_FORM", payload: undefined })}"
    >
      <div class="adw-row-content">
        <div class="adw-row-title">
          <span class="inline-flex items-center gap-2">
            ${iconSlidersHorizontal(15)}
            <span>Custom Parsers</span>
          </span>
        </div>
        <div class="adw-row-subtitle">Add or update custom extraction rules using JSON config &amp; regex flags.</div>
      </div>
      <span class="inline-flex items-center de-muted transition-transform ${isParserFormVisible ? "rotate-180" : ""}">
        ${iconChevronDown(14)}
      </span>
    </div>

    ${when(isParserFormVisible, () =>
      html`
        <div class="de-section-panel">
          ${customParsersHtml}

          <form @submit="${submitForm}" class="space-y-4">
            <div>
              <label class="block text-sm font-bold mb-1">JSON Extractor Config</label>
              <p class="text-xs de-muted mb-2">
                Supports <code class="de-code-inline">metadataFlags</code> (default <code class="de-code-inline">"s"</code>) and <code class="de-code-inline">tableFlags</code> (default <code class="de-code-inline">"g"</code>), e.g. <code class="de-code-inline">"si"</code> or <code class="de-code-inline">"gm"</code>.
              </p>
              <textarea
                id="configTextInput"
                class="de-textarea"
                rows="14"
                placeholder='{"name": "My Bank", "matches": ["Bank Statement"], "metadata": "Acc:\\s*(?<AccNo>\\d+)", "metadataFlags": "si", "table": "(?<Date>\\d{2}-\\d{2}-\\d{4})\\s+(?<Amt>[\\d,.]+)", "tableFlags": "gm"}'
                .defaultValue=${textAreaDefault}
              ></textarea>
            </div>

            <button
              type="submit"
              class="btn btn-primary w-full"
            >
              Add / Update Parser
            </button>
          </form>
        </div>
      `)}
  `));
}

/**
 * @param {{(action: { type: string; payload: any; }): void; }} dispatchParser
 * @param {{ (action: { type: string; payload: any; }): void; }} dispatchApp
 * @param {string} templatesText
 */
function renderTemplatesModal(dispatchParser, dispatchApp, templatesText) {
  const closeModal = () => {
    dispatchParser({ type: "TOGGLE_TEMPLATES_MODAL", payload: false });
  };

  const saveTemplates = () => {
    /** @type {string} */
    // @ts-ignore
    const raw = document.querySelector("#templatesTextarea").value;
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const newParsers = list.map((item) => normalizeParserConfigObject(item));

      dispatchParser({ type: "UPDATE_PARSERS", payload: newParsers });
      closeModal();
      dispatchParser({ type: "SET_TEMPLATES_TEXT", payload: "" });
      dispatchApp({
        type: "SET_STATUS",
        payload: {
          message: `Updated ${newParsers.length} custom parser(s).`,
          type: "success",
        },
      });
    } catch (err) {
      dispatchApp({
        type: "SET_STATUS",
        payload: {
          message: `JSON Config Error: ${err instanceof Error ? err.message : String(err)}`,
          type: "error",
        },
      });
    }
  };

  const content = html`
    <p class="text-sm de-muted mb-4">
      Edit or paste a JSON array of custom parser configs below. Each entry supports
      <code class="de-code-inline">name</code>, <code class="de-code-inline">matches</code>,
      <code class="de-code-inline">metadata</code>, <code class="de-code-inline">metadataFlags</code>,
      <code class="de-code-inline">table</code>, and <code class="de-code-inline">tableFlags</code>.
    </p>
    <textarea
      id="templatesTextarea"
      class="de-textarea"
      rows="12"
      style="max-height: 45vh;"
      .value="${templatesText}"
      @input="${(/** @type {InputEvent} */ e) =>
        dispatchParser({
          type: "SET_TEMPLATES_TEXT",
          // @ts-ignore we know this works
          payload: e.target.value,
        })}"
    ></textarea>
  `;

  return lwDialog(
    true,
    "Manage All Custom Parsers (JSON)",
    content,
    [
      { label: "Cancel", onClick: () => {}, variant: "secondary" },
      { label: "Save All Changes", onClick: saveTemplates, variant: "primary", closeOnClick: false },
    ],
    closeModal,
  );
}

/**
 * @param {{ (action: { type: string; payload: any; }): void; }} dispatchApp
 * @param {{ isOpen?: boolean; fileName: any; passwordInput: any; useForSubsequent: any; fileToProcess?: File | null; }} passwordModal
 * @param {() => void} handlePasswordSubmit
 * @param {() => void} handlePasswordSkip
 */
function renderPasswordModal(
  dispatchApp,
  passwordModal,
  handlePasswordSubmit,
  handlePasswordSkip,
) {
  const updatePassInput = (/** @type {SubmitEvent} */ e) => {
    /** @type {HTMLInputElement | null} */
    const useForSubsequentElm = document.querySelector("#useForSubsequent");
    if (useForSubsequentElm === null) {
      return;
    }
    const useForSubsequent = useForSubsequentElm.checked;

    /** @type {string} */
    // @ts-ignore
    const passwordInput = e.target.value;
    dispatchApp({
      type: "UPDATE_PASSWORD_MODAL",
      payload: {
        passwordInput,
        useForSubsequent,
      },
    });
  };

  const updateCheckbox = (/** @type {InputEvent} */ e) => {
    /** @type {string} */
    // @ts-ignore
    const passwordInput = document.querySelector("#passwordInput").value;

    /** @type {boolean} */
    // @ts-ignore
    const useForSubsequent = e.target.checked;
    dispatchApp({
      type: "UPDATE_PASSWORD_MODAL",
      payload: {
        passwordInput,
        useForSubsequent,
      },
    });
  };

  const content = html`
    <div class="space-y-4">
      <p class="text-sm text-center de-muted">
        The file <span class="font-bold de-accent-text">${passwordModal.fileName}</span> is encrypted.
      </p>

      <input
        type="password"
        id="passwordInput"
        class="w-full"
        placeholder="Enter PDF Password"
        .value="${passwordModal.passwordInput}"
        @input="${updatePassInput}"
        @keydown="${(/** @type {KeyboardEvent} */ e) => {
          if (e.key === "Enter") handlePasswordSubmit();
        }}"
        autofocus
      />

      ${lwCard(lwRow(
        "Remember password",
        "Use for subsequent files.",
        html`
          <input
            type="checkbox"
            id="useForSubsequent"
            class="nd-switch"
            ?checked="${passwordModal.useForSubsequent}"
            @change="${updateCheckbox}"
          />
        `,
      ))}
    </div>
  `;

  return lwDialog(
    true,
    "Password Required",
    content,
    [
      { label: "Skip File", onClick: handlePasswordSkip, variant: "secondary" },
      { label: "Unlock", onClick: handlePasswordSubmit, variant: "primary" },
    ],
  );
}
