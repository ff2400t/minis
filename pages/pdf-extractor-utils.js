/**
 * Pure helpers for the Universal Data Extractor.
 * Kept free of DOM/browser dependencies so they can be unit tested in Node.
 */
import { generalDocumentParser } from "./data-extractor.js";

/**
 * @typedef {import("./data-extractor.js").StringMap} StringMap
 * @typedef {import("./data-extractor.js").Parser} Parser
 * @typedef {{
 *   fileName: string,
 *   docType: string,
 *   metadata: StringMap,
 *   headers: string[],
 *   rows: string[][],
 *   text: string,
 *   rawText: string,
 *   status: string,
 * }} ExtractorDocument
 * @typedef {{ fileName: string, docType: string, fields: StringMap }} DocMetadata
 * @typedef {{ title: string, headers: string[], rows: string[][] }} ConsolidatedTable
 * @typedef {{
 *   name: string,
 *   matches: string[],
 *   metadata: string,
 *   metadataFlags: string,
 *   table: string,
 *   tableFlags: string,
 * }} CustomParserConfig
 * @typedef {{
 *   inlineMetadata: boolean,
 *   excludeFileNameRow: boolean,
 *   isTableVisible: boolean,
 *   isConsolidatedVisible: boolean,
 *   selectedParser: string,
 * }} ViewPreferences
 */

/** @type {Readonly<ViewPreferences>} */
export const DEFAULT_VIEW_PREFERENCES = Object.freeze({
  inlineMetadata: true,
  excludeFileNameRow: false,
  isTableVisible: true,
  isConsolidatedVisible: true,
  selectedParser: "auto",
});

/**
 * Normalize persisted view preferences, falling back for missing or invalid fields.
 * @param {any} raw
 * @returns {ViewPreferences}
 */
export function normalizeViewPreferences(raw) {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  /** @param {keyof ViewPreferences} key */
  const readBoolean = (key) =>
    typeof value[key] === "boolean"
      ? value[key]
      : /** @type {boolean} */ (DEFAULT_VIEW_PREFERENCES[key]);
  const selectedParser =
    typeof value.selectedParser === "string" && value.selectedParser.trim().length > 0
      ? value.selectedParser.trim()
      : DEFAULT_VIEW_PREFERENCES.selectedParser;

  return {
    inlineMetadata: readBoolean("inlineMetadata"),
    excludeFileNameRow: readBoolean("excludeFileNameRow"),
    isTableVisible: readBoolean("isTableVisible"),
    isConsolidatedVisible: readBoolean("isConsolidatedVisible"),
    selectedParser,
  };
}

/**
 * Normalize and validate a parsed JSON custom parser config object.
 * Supports flat `{ metadata, metadataFlags, table, tableFlags }` and
 * nested `{ metadata: { pattern, flags }, table: { pattern, flags } }`.
 *
 * @param {any} raw
 * @returns {CustomParserConfig}
 */
export function normalizeParserConfigObject(raw) {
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
      throw new Error(
        `Invalid metadata regex or flags ("${metadataFlags}"): ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  if (table) {
    try {
      new RegExp(table, tableFlags);
    } catch (e) {
      throw new Error(
        `Invalid table regex or flags ("${tableFlags}"): ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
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
 * @returns {CustomParserConfig}
 */
export function parseParserJsonConfig(jsonText) {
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
export function compileParserRegex(pattern, flags, defaultFlags, ensureGlobal = false) {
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

/**
 * Generate per-document-type metadata tables.
 * @param {DocMetadata[]} metadataList
 * @returns {ConsolidatedTable[]}
 */
export function generateConsolidatedTables(metadataList) {
  /** @type {Map<string, DocMetadata[]>} */
  const groups = new Map();
  for (const item of Array.isArray(metadataList) ? metadataList : []) {
    const type = item?.docType || "Unknown";
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push(item);
  }

  return Array.from(groups.entries()).map(([type, items]) => {
    /** @type {string[]} */
    const header = [];
    for (const item of items) {
      for (const key of Object.keys(item.fields || {})) {
        if (!header.includes(key)) header.push(key);
      }
    }

    const rows = items.map((item) => [
      item.fileName || "",
      ...header.map((h) => item.fields?.[h] || ""),
    ]);

    return {
      title: type,
      headers: ["Source File", ...header],
      rows,
    };
  });
}

/**
 * Group documents by document type, preserving first-seen order.
 * @param {ExtractorDocument[]} documents
 * @returns {Array<{ docType: string, docs: ExtractorDocument[] }>}
 */
export function groupDocumentsByType(documents) {
  /** @type {Map<string, ExtractorDocument[]>} */
  const groups = new Map();
  for (const doc of Array.isArray(documents) ? documents : []) {
    const docType = doc.docType || "Unknown";
    if (!groups.has(docType)) groups.set(docType, []);
    groups.get(docType).push(doc);
  }
  return Array.from(groups.entries()).map(([docType, docs]) => ({ docType, docs }));
}

/**
 * Build one table matrix for a group of documents of the same type.
 * @param {ExtractorDocument[]} docs
 * @param {boolean} inlineMetadata
 * @param {boolean} includeFileName
 * @returns {any[][]}
 */
export function buildDetailedGroupData(docs, inlineMetadata, includeFileName = true) {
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
    ...(includeFileName ? ["Source File"] : []),
    ...tableHeaders,
    ...metaKeys,
  ];
  const rows = [];
  for (const doc of docs) {
    const docRows = Array.isArray(doc.rows) ? doc.rows : [];
    const docHeaders = Array.isArray(doc.headers) ? doc.headers : [];
    for (const row of docRows) {
      /** @type {Record<string, any>} */
      const byHeader = {};
      docHeaders.forEach((h, i) => {
        byHeader[String(h)] = row?.[i] ?? "";
      });
      rows.push([
        ...(includeFileName ? [doc.fileName || ""] : []),
        ...tableHeaders.map((h) => byHeader[h] ?? ""),
        ...metaKeys.map((k) => doc.metadata?.[k] ?? ""),
      ]);
    }
  }
  return [headers, ...rows];
}

/**
 * Build a grouped export dataset for detailed output.
 * When multiple document types exist, each type is preceded by a heading row
 * with no per-row document type column. Single-type exports omit the heading.
 * @param {ExtractorDocument[]} documents
 * @param {boolean} inlineMetadata
 * @param {{ includeFileName?: boolean }} [options]
 * @returns {any[][]}
 */
export function buildDetailedExportData(documents, inlineMetadata, options = {}) {
  const includeFileName = options.includeFileName !== false;
  const groups = groupDocumentsByType(documents);
  /** @type {any[][]} */
  const output = [];
  const includeHeadings = groups.length > 1;
  groups.forEach((group, index) => {
    if (includeHeadings) {
      if (index > 0) output.push([]);
      output.push([group.docType]);
    }
    output.push(...buildDetailedGroupData(group.docs, inlineMetadata, includeFileName));
  });
  return output;
}

/**
 * Build a single combined table for all consolidated metadata summaries.
 * Multiple document types are separated by heading rows (matching the
 * detailed export style).
 * @param {ConsolidatedTable[]} consolidatedTables
 * @returns {any[][]}
 */
export function buildConsolidatedSummaryExportData(consolidatedTables) {
  const tables = Array.isArray(consolidatedTables) ? consolidatedTables : [];
  if (tables.length === 0) return [];

  const includeHeadings = tables.length > 1;
  /** @type {any[][]} */
  const output = [];
  tables.forEach((table, index) => {
    if (includeHeadings) {
      if (index > 0) output.push([]);
      output.push([table.title || ""]);
    }
    output.push([...(table.headers || [])]);
    for (const row of table.rows || []) output.push(row);
  });
  return output;
}

/**
 * Build a raw-text export table (one row per document). Very long raw text is
 * split into numbered parts so cells stay within Excel's 32,767 char limit.
 * @param {ExtractorDocument[]} documents
 * @param {{ maxCellLength?: number }} [options]
 * @returns {any[][]}
 */
export function buildRawTextExportData(documents, options = {}) {
  const docs = Array.isArray(documents) ? documents : [];
  const maxLen = Math.max(1, Math.floor(options.maxCellLength ?? 32000));
  /** @type {any[][]} */
  const rows = [["Source File", "Document Type", "Status", "Part", "Raw Text"]];

  for (const doc of docs) {
    const raw = typeof doc.rawText === "string" ? doc.rawText : "";
    /** @type {string[]} */
    const parts = [];
    if (raw.length === 0) {
      parts.push("");
    } else {
      for (let i = 0; i < raw.length; i += maxLen) {
        parts.push(raw.slice(i, i + maxLen));
      }
    }
    parts.forEach((part, index) => {
      rows.push([
        doc.fileName || "",
        doc.docType || "",
        doc.status || "",
        index + 1,
        part,
      ]);
    });
  }
  return rows;
}

/**
 * Build workbook-ready sheets for the combined export. Each enabled section
 * becomes a worksheet (`Detailed`, `Consolidated Summary`, `Raw Text`).
 * @param {ExtractorDocument[]} documents
 * @param {ConsolidatedTable[]} consolidatedTables
 * @param {{
 *   includeDetailed?: boolean,
 *   includeConsolidated?: boolean,
 *   includeRawText?: boolean,
 *   inlineMetadata?: boolean,
 *   includeFileName?: boolean,
 *   maxRawTextCellLength?: number,
 * }} [options]
 * @returns {Array<{ name: string, rows: any[][] }>}
 */
export function buildCombinedExportSheets(documents, consolidatedTables, options = {}) {
  const {
    includeDetailed = true,
    includeConsolidated = true,
    includeRawText = true,
    inlineMetadata = true,
    includeFileName = true,
    maxRawTextCellLength,
  } = options;

  const docs = Array.isArray(documents) ? documents : [];
  const tables = Array.isArray(consolidatedTables) ? consolidatedTables : [];
  /** @type {Array<{ name: string, rows: any[][] }>} */
  const sheets = [];

  if (includeDetailed && docs.length > 0) {
    const rows = buildDetailedExportData(docs, inlineMetadata, { includeFileName });
    if (rows.length > 0) sheets.push({ name: "Detailed", rows });
  }

  if (includeConsolidated && tables.length > 0) {
    const rows = buildConsolidatedSummaryExportData(tables);
    if (rows.length > 0) sheets.push({ name: "Consolidated Summary", rows });
  }

  if (includeRawText && docs.length > 0) {
    sheets.push({
      name: "Raw Text",
      rows: buildRawTextExportData(docs, { maxCellLength: maxRawTextCellLength }),
    });
  }

  return sheets;
}

/**
 * Build a flat metadata table for the non-inline detailed view.
 * @param {ExtractorDocument[]} documents
 * @param {boolean} includeFileName
 * @returns {any[][]}
 */
export function buildMetadataDisplayData(documents, includeFileName = true) {
  const docs = Array.isArray(documents) ? documents : [];
  const headers = [
    ...(includeFileName ? ["Source File"] : []),
    "Field",
    "Value",
  ];
  const rows = [];
  for (const doc of docs) {
    const entries = Object.entries(doc.metadata || {});
    for (const [field, value] of entries) {
      rows.push([
        ...(includeFileName ? [doc.fileName || ""] : []),
        field,
        value,
      ]);
    }
  }
  return [headers, ...rows];
}

/**
 * Turn a regex match's named groups or positional captures into a fields object.
 * @param {RegExpMatchArray} match
 * @returns {StringMap}
 */
export function createGroupFields(match) {
  if (match.groups && Object.keys(match.groups).length > 0) {
    return { ...match.groups };
  }
  if (match.length > 1) {
    return Object.fromEntries(
      match.slice(1).map((val, i) => [`Group ${i + 1}`, val ? val.trim() : ""]),
    );
  }
  return match[0] ? { Match: match[0].trim() } : {};
}

/**
 * Build a successful extraction result.
 * @param {string} fileName
 * @param {string} docType
 * @param {any} parsedData
 * @param {string} rawText
 * @param {DocMetadata[]} [extraMetadata]
 */
export function buildSuccessResult(
  fileName,
  docType,
  parsedData,
  rawText,
  extraMetadata = [],
) {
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
}

/**
 * Build a failed extraction result.
 * @param {string} fileName
 * @param {string} rawText
 */
export function buildFailureResult(fileName, rawText) {
  return {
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
  };
}

/**
 * Check whether a parser should be used for the selected mode and text.
 * @param {Parser} parser
 * @param {string} selectedParser
 * @param {string} cleanText
 */
export function matchesParser(parser, selectedParser, cleanText) {
  return selectedParser === "auto"
    ? parser.matches.every((s) => cleanText.includes(s.toLowerCase()))
    : parser.name === selectedParser;
}

/**
 * Run a parser against raw text.
 * @param {Parser} parser
 * @param {string} rawText
 */
export function runParser(parser, rawText) {
  const { name, metadata, table, func = generalDocumentParser } = parser;
  const parserAny = /** @type {any} */ (parser);
  const effectiveMetaRx = compileParserRegex(metadata, parserAny.metadataFlags, "s", false);
  const effectiveTableRx = compileParserRegex(table, parserAny.tableFlags, "g", true);

  return {
    name,
    parsedData: func(rawText, effectiveMetaRx, effectiveTableRx, name),
  };
}

/**
 * Parse text in one-shot regex mode.
 * @param {string} rawText
 * @param {string} fileName
 * @param {string} regexStr
 * @param {boolean} isGlobal
 */
export function parseOneShot(rawText, fileName, regexStr, isGlobal) {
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
}

/**
 * Parse already-extracted PDF raw text using the active parser configuration.
 *
 * @param {string} rawText
 * @param {string} fileName
 * @param {Parser[]} allParsers
 * @param {string} selectedParser
 * @param {string} oneShotRegex
 * @param {boolean} oneShotGlobal
 * @returns {{ doc: ExtractorDocument, metadataEntries: DocMetadata[], matched: boolean }}
 */
export function parseDocumentText(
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
        `Invalid One-shot Regex: ${e instanceof Error ? e.message : String(e)}`,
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
