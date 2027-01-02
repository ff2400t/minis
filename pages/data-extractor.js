/**
 * @typedef {Object} Parser
 * @property {string} name
 * @property {string[]} matches - Array of keywords to match
 * @property {RegExp} metadata - The regular expression used to extract metadata from the text.
 * @property {RegExp} [table] - The regular expression used to match table data from the text.
 * @property {string} [metadataFlags] - Flags used to compile the metadata regex.
 * @property {string} [tableFlags] - Flags used to compile the table regex.
 * @property {ParseFunc} [func] - A function that processes the text and applies regex patterns to extract metadata and table data.
 */

/**
 * @typedef {Object.<string, string>} StringMap
 * @typedef {{ headers: string[], rows: string[][], metadataFields: StringMap}} ParserResult
 */

/**
 * @callback ParseFunc
 * @param {string} text
 * @param {RegExp | undefined} metadata
 * @param {RegExp | undefined} table
 * @param {string | undefined} name
 * @returns {ParserResult | undefined}
 */

/**
 * JSON-serializable parser config as stored in the external source.
 *
 * @typedef {Object} ExternalParserConfig
 * @property {string} name - Extractor name
 * @property {string[]} matches - Keywords used for auto-detection
 * @property {string} [metadata] - Metadata regex pattern (string form)
 * @property {string} [metadataFlags="s"] - Metadata regex flags
 * @property {string} [table] - Table regex pattern (string form)
 * @property {string} [tableFlags="g"] - Table regex flags
 * @property {string} [extractorFunc="generalDocumentParser"] - Name of the
 *   extractor function (resolved from FUNCTIONS_MAP at load time)
 */

/**
 * Map of named extractor functions referenced by external parser configs.
 * External configs store only `extractorFunc` (a string name); the real
 * implementation is resolved here at load time. This keeps regexes editable
 * outside the repo while preserving custom extraction logic.
 *
 * @type {Object.<string, ParseFunc>}
 */
export const FUNCTIONS_MAP = {
  generalDocumentParser,
  gstChallanExtractor,
  gstr3bExtractor,
  idbiBankExtractor,
};

/**
 * GST Challan extractor: metadata + itemized tax table + grand total fallback.
 * @type {ParseFunc}
 */
function gstChallanExtractor(text, metaRx, tableRx) {
  /** @type {StringMap} */
  const metadataFields = {};
  // @ts-ignore: we know this will have a metadata regex
  const metaMatch = text.match(metaRx);
  if (metaMatch && metaMatch.groups) {
    Object.assign(metadataFields, metaMatch.groups);
  }

  // @ts-ignore
  const matches = [...text.matchAll(tableRx)];
  const headers = [
    "Head",
    "Tax",
    "Interest",
    "Penalty",
    "Fees",
    "Others",
    "Total",
  ];
  const dataRows = matches.map(
    (m) =>
      m.groups
        ? [
          m.groups.name,
          m.groups.tax,
          m.groups.interest,
          m.groups.penalty,
          m.groups.fees,
          m.groups.others,
          m.groups.total,
        ]
        : [],
  );

  const totalMatch = text.match(/Total Amount\s+([\d,]+)/);
  // @ts-ignore it's fine
  if (
    totalMatch &&
    !matches.find((m) => m.groups && m.groups.name === "Total")
  ) {
    dataRows.push([
      "Grand Total",
      "-",
      "-",
      "-",
      "-",
      "-",
      totalMatch[1].replace(/,/g, ""),
    ]);
  }
  return {
    headers,
    rows: dataRows,
    metadataFields,
  };
}

/**
 * GSTR-3B extractor: metadata + section-wise tax table.
 * @type {ParseFunc}
 */
function gstr3bExtractor(text, metadataRegex, tableRegex) {
  if (metadataRegex === undefined || tableRegex === undefined) {
    return;
  }
  try {
    const metaMatch = text.match(metadataRegex);
    let metadataFields = metaMatch && metaMatch.groups
      ? metaMatch.groups
      : {};

    const matches = [...text.matchAll(tableRegex)];
    let headers = matches.length > 0 && matches[0].groups
      ? Object.keys(matches[0].groups).map((k) =>
        k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, " ")
      )
      : [];
    let dataRows = matches.length > 0 && matches[0].groups
      ? matches.map((m) =>
        m.groups
          ? Object.values(m.groups).map((val) =>
            val ? val.trim().replace(/,/g, "") : ""
          )
          : []
      )
      : [];

    return { headers, rows: dataRows, metadataFields };
  } catch (e) {
    console.error("GSTR-3B: Table Regex Error", e);
  }
}

/**
 * IDBI Bank Statement extractor: typed metadata fields + signed amount table.
 * @type {ParseFunc}
 */
function idbiBankExtractor(text, metaRx, tableRx) {
  // @ts-ignore: we know this will have a metadata regex
  const metadataMatch = text.match(metaRx);
  const metadataFields = {
    "Account Name": metadataMatch?.groups?.Name?.trim() || "N/A",
    "Account Number": metadataMatch?.groups?.AccNo || "N/A",
  };

  // @ts-ignore
  const matches = [...text.matchAll(tableRx)];
  const headers = [
    "Date",
    "Particulars/Description",
    "Type",
    "Amount",
    "Serial No",
    "Balance",
  ];
  const dataRows = matches.map((m) => {
    /** @type {any} */
    const g = m.groups;
    const amount = g.type === "Dr." ? `-${g.Amt}` : g.Amt;
    return [
      g.date,
      g.particular.trim(),
      g.type,
      amount.replace(/,/g, ""),
      g.serialNo,
      g.Bal.replace(/,/g, ""),
    ];
  });
  return {
    headers,
    rows: dataRows,
    metadataFields,
  };
}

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

/**
 * Resolve a single external parser config into a runtime Parser object:
 * compiles regex patterns from strings and resolves the `extractorFunc`
 * name against FUNCTIONS_MAP.
 *
 * @param {any} raw
 * @returns {Parser}
 */
function resolveParserConfig(raw) {
  const normalized = normalizeParserConfigObject(raw);
  const metaRx = normalized.metadata
    ? new RegExp(normalized.metadata, normalized.metadataFlags)
    : undefined;
  const tableRx = normalized.table
    ? new RegExp(normalized.table, normalized.tableFlags)
    : undefined;

  const funcName = raw && typeof raw.extractorFunc === "string"
    ? raw.extractorFunc
    : undefined;
  const func =
    funcName && typeof FUNCTIONS_MAP[funcName] === "function"
      ? FUNCTIONS_MAP[funcName]
      : generalDocumentParser;

  return {
    name: normalized.name,
    matches: normalized.matches,
    metadata: metaRx,
    metadataFlags: normalized.metadataFlags,
    table: tableRx,
    tableFlags: normalized.tableFlags,
    func,
  };
}

/**
 * Fetch a raw external extractor config JSON document.
 * Throws on network, HTTP, or JSON parsing errors so callers can fall back
 * to a cached copy.
 *
 * @param {string} url - External JSON URL.
 * @returns {Promise<any>}
 */
export async function fetchExtractorConfig(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

/**
 * Compile an array of external parser config objects into runtime parsers.
 * Invalid entries are skipped with a warning; non-array input yields [].
 *
 * @param {any} configs
 * @returns {Parser[]}
 */
export function parseExtractorConfigs(configs) {
  if (!Array.isArray(configs)) return [];

  /** @type {Parser[]} */
  const parsers = [];
  for (let i = 0; i < configs.length; i++) {
    try {
      parsers.push(resolveParserConfig(configs[i]));
    } catch (e) {
      console.warn(
        `Skipping invalid extractor config entry #${i}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }
  return parsers;
}

/**
 * Load built-in parsers from an external JSON source.
 *
 * Each config entry may reference an extractor function by name via
 * `extractorFunc`; implementations are resolved from FUNCTIONS_MAP so the
 * external file only stores regexes and function names.
 *
 * On any failure (network, invalid JSON, invalid regexes) it returns an
 * empty array and logs a warning.
 *
 * @param {string} [url] - External JSON URL.
 * @returns {Promise<Parser[]>}
 */
export async function loadBuiltInParsers(url) {
  let configs;
  try {
    configs = await fetchExtractorConfig(url);
  } catch (e) {
    console.warn(
      "Failed to load external extractor config; no built-in parsers available:",
      e,
    );
    configs = [];
  }
  return parseExtractorConfigs(configs);
}

// --- Core Parser Function ---

/**
 * @type {ParseFunc} text
 */
export function generalDocumentParser(
  text,
  metadataRegex,
  tableRegex,
  name = "",
) {
  /** @type {{[key: string]: string}} */
  let metadataFields = {};

  // 1. Metadata Extraction
  if (metadataRegex) {
    try {
      const metaMatch = text.match(metadataRegex);
      if (metaMatch && metaMatch.groups) {
        for (const [key, value] of Object.entries(metaMatch.groups)) {
          const val = value ? value.trim() : "";
          metadataFields[key] = val;
        }
      }
    } catch (e) {
      console.error(name + ": Metadata Regex Error", e);
    }
  }

  // 2. Table Extraction
  /** @type {string[]} */
  let headers = [];
  /** @type {string[][]} */
  let dataRows = [];

  if (tableRegex) {
    try {
      const effectiveTableRegex = typeof tableRegex === "string"
        ? new RegExp(tableRegex, "g")
        : tableRegex;

      const matches = [...text.matchAll(effectiveTableRegex)];
      if (matches.length > 0) {
        const firstMatch = matches[0];
        headers = firstMatch.groups
          ? Object.keys(firstMatch.groups).map((k) =>
            k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, " ")
          )
          : Array.from(
            { length: firstMatch.length - 1 },
            (_, i) => `Col ${i + 1}`,
          );

        dataRows = matches.map((m) =>
          m.groups
            ? Object.values(m.groups).map((val) =>
              val ? val.trim().replace(/,/g, "") : ""
            )
            : m.slice(1).map((val) => val ? val.trim().replace(/,/g, "") : "")
        );
      }
    } catch (e) {
      console.error(name + ": Table Regex Error", e);
    }
  }

  return { headers, rows: dataRows, metadataFields };
}
