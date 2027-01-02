import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_VIEW_PREFERENCES,
  buildCombinedExportSheets,
  buildConsolidatedSummaryExportData,
  buildDetailedExportData,
  buildDetailedGroupData,
  buildMetadataDisplayData,
  buildRawTextExportData,
  compileParserRegex,
  generateConsolidatedTables,
  groupDocumentsByType,
  normalizeParserConfigObject,
  normalizeViewPreferences,
  parseDocumentText,
  parseOneShot,
  parseParserJsonConfig,
} from "../pages/pdf-extractor-utils.js";

/**
 * @param {Record<string, any>} [overrides]
 */
function makeDoc(overrides = {}) {
  return {
    fileName: "statement.pdf",
    docType: "Bank Statement",
    metadata: { Account: "1234" },
    headers: ["Date", "Amount"],
    rows: [["2024-01-02", "100"]],
    text: "",
    rawText: "",
    status: "success",
    ...overrides,
  };
}

test("normalizeViewPreferences returns defaults for missing or invalid data", () => {
  assert.deepEqual(normalizeViewPreferences(null), DEFAULT_VIEW_PREFERENCES);
  assert.deepEqual(normalizeViewPreferences("bad"), DEFAULT_VIEW_PREFERENCES);
  assert.deepEqual(normalizeViewPreferences([]), DEFAULT_VIEW_PREFERENCES);
});

test("normalizeViewPreferences keeps valid fields and trims selected parser", () => {
  const prefs = normalizeViewPreferences({
    inlineMetadata: false,
    excludeFileNameRow: "yes",
    isTableVisible: false,
    isConsolidatedVisible: true,
    selectedParser: "  My Parser  ",
  });

  assert.deepEqual(prefs, {
    inlineMetadata: false,
    excludeFileNameRow: false,
    isTableVisible: false,
    isConsolidatedVisible: true,
    selectedParser: "My Parser",
  });
});

test("normalizeParserConfigObject supports nested regex config and global table flag", () => {
  const normalized = normalizeParserConfigObject({
    name: "  My Bank  ",
    matches: "Bank Statement, Account",
    metadata: { pattern: "(?<Acc>\\d+)", flags: "si" },
    table: { pattern: "(?<Date>\\d{4}-\\d{2}-\\d{2})", flags: "m" },
  });

  assert.deepEqual(normalized, {
    name: "My Bank",
    matches: ["Bank Statement", "Account"],
    metadata: "(?<Acc>\\d+)",
    metadataFlags: "si",
    table: "(?<Date>\\d{4}-\\d{2}-\\d{2})",
    tableFlags: "mg",
  });
});

test("normalizeParserConfigObject validates required fields and regexes", () => {
  assert.throws(() => normalizeParserConfigObject(null), /Config must be/);
  assert.throws(() => normalizeParserConfigObject({ name: "X" }), /matches/);
  assert.throws(
    () => normalizeParserConfigObject({ name: "X", matches: ["x"], metadata: "(" }),
    /Invalid metadata regex/,
  );
});

test("parseParserJsonConfig reports invalid JSON and returns normalized config", () => {
  assert.throws(() => parseParserJsonConfig("{"), /Invalid JSON/);
  const parsed = parseParserJsonConfig(
    JSON.stringify({ name: "P", matches: ["p"], table: "(?<A>\\w+)" }),
  );
  assert.equal(parsed.name, "P");
  assert.equal(parsed.tableFlags, "g");
});

test("compileParserRegex applies defaults and optional global flag", () => {
  const globalRx = compileParserRegex("x", "im", "s", true);
  assert.ok(globalRx instanceof RegExp);
  assert.equal(globalRx.flags, "gim");

  const provided = /abc/g;
  assert.equal(compileParserRegex(provided, "s", "s"), provided);
  assert.equal(compileParserRegex("", "s", "s"), undefined);
});

test("generateConsolidatedTables groups by type and merges metadata fields", () => {
  const tables = generateConsolidatedTables([
    { fileName: "a.pdf", docType: "Bank", fields: { Account: "1", IFSC: "ABC" } },
    { fileName: "b.pdf", docType: "Invoice", fields: { Total: "50" } },
    { fileName: "c.pdf", docType: "Bank", fields: { Account: "2", Branch: "Main" } },
  ]);

  assert.deepEqual(tables, [
    {
      title: "Bank",
      headers: ["Source File", "Account", "IFSC", "Branch"],
      rows: [
        ["a.pdf", "1", "ABC", ""],
        ["c.pdf", "2", "", "Main"],
      ],
    },
    {
      title: "Invoice",
      headers: ["Source File", "Total"],
      rows: [["b.pdf", "50"]],
    },
  ]);
});

test("groupDocumentsByType preserves first-seen order and defaults empty type", () => {
  const groups = groupDocumentsByType([
    makeDoc({ fileName: "1.pdf", docType: "B" }),
    makeDoc({ fileName: "2.pdf", docType: "A" }),
    makeDoc({ fileName: "3.pdf", docType: "B" }),
    makeDoc({ fileName: "4.pdf", docType: "" }),
  ]);

  assert.deepEqual(groups.map((g) => g.docType), ["B", "A", "Unknown"]);
  assert.deepEqual(groups[0].docs.map((d) => d.fileName), ["1.pdf", "3.pdf"]);
  assert.deepEqual(groups[2].docs.map((d) => d.fileName), ["4.pdf"]);
});

test("buildDetailedGroupData aligns rows by header and optionally inlines metadata", () => {
  const docs = [
    makeDoc({
      fileName: "a.pdf",
      metadata: { Account: "A1", Branch: "Main" },
      headers: ["Date", "Amount"],
      rows: [["2024-01-01", "10"], ["2024-01-02", "20"]],
    }),
    makeDoc({
      fileName: "b.pdf",
      metadata: { Branch: "West" },
      headers: ["Amount", "Date", "Ref"],
      rows: [["30", "2024-01-03", "R1"]],
    }),
  ];

  assert.deepEqual(buildDetailedGroupData(docs, true, true), [
    ["Source File", "Date", "Amount", "Ref", "Account", "Branch"],
    ["a.pdf", "2024-01-01", "10", "", "A1", "Main"],
    ["a.pdf", "2024-01-02", "20", "", "A1", "Main"],
    ["b.pdf", "2024-01-03", "30", "R1", "", "West"],
  ]);

  assert.deepEqual(buildDetailedGroupData(docs, false, false), [
    ["Date", "Amount", "Ref"],
    ["2024-01-01", "10", ""],
    ["2024-01-02", "20", ""],
    ["2024-01-03", "30", "R1"],
  ]);
});

test("buildDetailedExportData omits heading row for a single document type", () => {
  const docs = [
    makeDoc({ fileName: "a.pdf" }),
    makeDoc({ fileName: "b.pdf" }),
  ];

  assert.deepEqual(buildDetailedExportData(docs, true, { includeFileName: true }), [
    ["Source File", "Date", "Amount", "Account"],
    ["a.pdf", "2024-01-02", "100", "1234"],
    ["b.pdf", "2024-01-02", "100", "1234"],
  ]);
});

test("buildDetailedExportData adds type headings and separators for multiple types", () => {
  const docs = [
    makeDoc({ fileName: "a.pdf", docType: "Bank" }),
    makeDoc({
      fileName: "b.pdf",
      docType: "Invoice",
      metadata: { Vendor: "ACME" },
      headers: ["Item"],
      rows: [["Widget"]],
    }),
  ];

  assert.deepEqual(buildDetailedExportData(docs, false, { includeFileName: false }), [
    ["Bank"],
    ["Date", "Amount"],
    ["2024-01-02", "100"],
    [],
    ["Invoice"],
    ["Item"],
    ["Widget"],
  ]);
});

test("buildConsolidatedSummaryExportData emits one table without headings and separates multiples", () => {
  const one = [
    { title: "Bank", headers: ["Source File", "Account"], rows: [["a.pdf", "1"]] },
  ];
  assert.deepEqual(buildConsolidatedSummaryExportData(one), [
    ["Source File", "Account"],
    ["a.pdf", "1"],
  ]);

  const many = [
    { title: "Bank", headers: ["Source File", "Account"], rows: [["a.pdf", "1"]] },
    { title: "Invoice", headers: ["Source File", "Total"], rows: [["b.pdf", "50"]] },
  ];
  assert.deepEqual(buildConsolidatedSummaryExportData(many), [
    ["Bank"],
    ["Source File", "Account"],
    ["a.pdf", "1"],
    [],
    ["Invoice"],
    ["Source File", "Total"],
    ["b.pdf", "50"],
  ]);
  assert.deepEqual(buildConsolidatedSummaryExportData([]), []);
});

test("buildRawTextExportData emits chunked rows per document", () => {
  const docs = [
    makeDoc({ fileName: "a.pdf", rawText: "0123456789" }),
    makeDoc({
      fileName: "b.pdf",
      docType: "FAILED",
      status: "error",
      rawText: "",
    }),
  ];

  assert.deepEqual(buildRawTextExportData(docs, { maxCellLength: 4 }), [
    ["Source File", "Document Type", "Status", "Part", "Raw Text"],
    ["a.pdf", "Bank Statement", "success", 1, "0123"],
    ["a.pdf", "Bank Statement", "success", 2, "4567"],
    ["a.pdf", "Bank Statement", "success", 3, "89"],
    ["b.pdf", "FAILED", "error", 1, ""],
  ]);
});

test("buildCombinedExportSheets includes only toggled sections", () => {
  const docs = [
    makeDoc({
      fileName: "a.pdf",
      rawText: "hello",
      headers: ["Date", "Amount"],
      rows: [["2024-01-02", "100"]],
    }),
  ];
  const tables = [
    {
      title: "Bank Statement",
      headers: ["Source File", "Account"],
      rows: [["a.pdf", "1234"]],
    },
  ];

  const all = buildCombinedExportSheets(docs, tables, {
    inlineMetadata: true,
    includeFileName: true,
    maxRawTextCellLength: 3,
  });
  assert.deepEqual(
    all.map((sheet) => sheet.name),
    ["Detailed", "Consolidated Summary", "Raw Text"],
  );
  assert.deepEqual(all[0].rows, [
    ["Source File", "Date", "Amount", "Account"],
    ["a.pdf", "2024-01-02", "100", "1234"],
  ]);
  assert.deepEqual(all[1].rows, [
    ["Source File", "Account"],
    ["a.pdf", "1234"],
  ]);
  assert.deepEqual(all[2].rows, [
    ["Source File", "Document Type", "Status", "Part", "Raw Text"],
    ["a.pdf", "Bank Statement", "success", 1, "hel"],
    ["a.pdf", "Bank Statement", "success", 2, "lo"],
  ]);

  const consolidatedOnly = buildCombinedExportSheets(docs, tables, {
    includeDetailed: false,
    includeConsolidated: true,
    includeRawText: false,
  });
  assert.deepEqual(
    consolidatedOnly.map((sheet) => sheet.name),
    ["Consolidated Summary"],
  );

  // No consolidated tables -> summary sheet is omitted even when enabled.
  const rawOnly = buildCombinedExportSheets(docs, [], {
    includeDetailed: false,
    includeConsolidated: true,
    includeRawText: true,
  });
  assert.deepEqual(rawOnly.map((sheet) => sheet.name), ["Raw Text"]);

  assert.deepEqual(
    buildCombinedExportSheets(docs, tables, {
      includeDetailed: false,
      includeConsolidated: false,
      includeRawText: false,
    }),
    [],
  );
});

test("buildMetadataDisplayData flattens metadata with optional source file", () => {
  const docs = [
    makeDoc({ metadata: { Account: "1234", Branch: "Main" } }),
    makeDoc({ fileName: "b.pdf", metadata: { Account: "9999" } }),
  ];

  assert.deepEqual(buildMetadataDisplayData(docs, true), [
    ["Source File", "Field", "Value"],
    ["statement.pdf", "Account", "1234"],
    ["statement.pdf", "Branch", "Main"],
    ["b.pdf", "Account", "9999"],
  ]);
  assert.deepEqual(buildMetadataDisplayData(docs, false), [
    ["Field", "Value"],
    ["Account", "1234"],
    ["Branch", "Main"],
    ["Account", "9999"],
  ]);
});

test("parseOneShot extracts metadata for non-global regex", () => {
  const result = parseOneShot(
    "Invoice INV-42 Date 2024-01-02",
    "invoice.pdf",
    "(?<Invoice>INV-\\d+).*?(?<Date>\\d{4}-\\d{2}-\\d{2})",
    false,
  );

  assert.equal(result.matched, true);
  assert.equal(result.doc.docType, "One-shot Regex");
  assert.deepEqual(result.doc.metadata, { Invoice: "INV-42", Date: "2024-01-02" });
  assert.deepEqual(result.metadataEntries, [{
    fileName: "invoice.pdf",
    docType: "One-shot Regex",
    fields: { Invoice: "INV-42", Date: "2024-01-02" },
  }]);
});

test("parseOneShot extracts rows and metadata entries for global regex", () => {
  const result = parseOneShot(
    "A-1 B-2",
    "items.pdf",
    "(?<Item>[A-Z]+)-(?<Qty>\\d+)",
    true,
  );

  assert.equal(result.matched, true);
  assert.deepEqual(result.doc.headers, ["Item", "Qty"]);
  assert.deepEqual(result.doc.rows, [["A", "1"], ["B", "2"]]);
  assert.equal(result.metadataEntries.length, 2);
  assert.deepEqual(result.metadataEntries[0].fields, { Item: "A", Qty: "1" });
  assert.deepEqual(result.metadataEntries[1].fields, { Item: "B", Qty: "2" });
});

test("parseOneShot rejects an empty regex", () => {
  assert.throws(() => parseOneShot("text", "a.pdf", "   ", false), /empty/i);
});

test("parseDocumentText matches an auto-detected parser and extracts data", () => {
  const parsers = [
    {
      name: "Invoice Parser",
      matches: ["invoice"],
      metadata: "Invoice:\\s*(?<Number>\\d+)",
      metadataFlags: "s",
      table: "(?<Item>[A-Za-z]+)\\s+(?<Total>\\d+)",
      tableFlags: "g",
    },
  ];

  const result = parseDocumentText(
    "Invoice: 77\nWidget 25\nGadget 40",
    "invoice.pdf",
    /** @type {any} */ (parsers),
    "auto",
    "",
    false,
  );

  assert.equal(result.matched, true);
  assert.equal(result.doc.docType, "Invoice Parser");
  assert.deepEqual(result.doc.metadata, { Number: "77" });
  assert.deepEqual(result.doc.headers, ["Item", "Total"]);
  assert.deepEqual(result.doc.rows, [["Widget", "25"], ["Gadget", "40"]]);
});

test("parseDocumentText returns a failed result when no parser matches", () => {
  const result = parseDocumentText(
    "Unknown content",
    "unknown.pdf",
    [],
    "auto",
    "",
    false,
  );

  assert.equal(result.matched, false);
  assert.equal(result.doc.status, "error");
  assert.equal(result.doc.docType, "FAILED");
  assert.equal(result.doc.fileName, "unknown.pdf");
});

test("parseDocumentText wraps invalid one-shot regex errors", () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.throws(
      () => parseDocumentText("text", "a.pdf", [], "one-shot", "", false),
      /Invalid One-shot Regex/,
    );
  } finally {
    console.error = originalError;
  }
});
