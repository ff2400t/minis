import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isValidCropArea,
  sanitizeSheetName,
  buildTabulaTemplateConfig,
  parseTabulaTemplateConfig,
} from "../pages/tabula-utils.js";

describe("tabula-utils: sanitizeSheetName", () => {
  it("strips extensions, replaces illegal Excel characters, and truncates to 31 chars", () => {
    const used = new Set();
    const s1 = sanitizeSheetName("Invoice [Jan/2026]: Very Long Customer Name.pdf", used);
    assert.ok(s1.length <= 31);
    assert.ok(!/[\\/?*[\]:]/.test(s1));
    assert.equal(s1, "Invoice _Jan_2026__ Very Long C");
  });

  it("deduplicates colliding sheet names within 31 chars", () => {
    const used = new Set();
    const a = sanitizeSheetName("VeryLongStatementFilename_January.pdf", used);
    const b = sanitizeSheetName("VeryLongStatementFilename_January.pdf", used);
    const c = sanitizeSheetName("VeryLongStatementFilename_January.pdf", used);
    assert.notEqual(a, b);
    assert.notEqual(b, c);
    assert.ok(a.length <= 31);
    assert.ok(b.length <= 31 && b.endsWith("_2"));
    assert.ok(c.length <= 31 && c.endsWith("_3"));
  });

  it("falls back to Sheet when name is empty", () => {
    assert.equal(sanitizeSheetName("'''.pdf"), "Sheet");
  });
});

describe("tabula-utils: template config build & parse", () => {
  it("builds a config and promotes currentPage crop/cuts when global is unset", () => {
    const cfg = buildTabulaTemplateConfig({
      mode: "stream",
      scope: "file",
      yTolerance: 8,
      detectRowBands: true,
      pruneEmptyCols: false,
      globalCropArea: null,
      globalColumnDividers: null,
      pageCropAreas: { 1: { x1: 20, y1: 50, x2: 580, y2: 720 } },
      customColumnDividers: { 1: [300, 120, 450] },
      pageOverrideFlags: {},
      currentPage: 1,
    });

    assert.equal(cfg.version, 1);
    assert.equal(cfg.mode, "stream");
    assert.deepEqual(cfg.globalCropArea, { x1: 20, y1: 50, x2: 580, y2: 720 });
    assert.deepEqual(cfg.globalColumnDividers, [120, 300, 450]);
  });

  it("parses and validates serialized template JSON", () => {
    const raw = JSON.stringify({
      version: 1,
      mode: "lattice",
      yTolerance: 5,
      globalCropArea: { x1: 10, y1: 20, x2: 500, y2: 700 },
      globalColumnDividers: [250, 100],
      pageCropAreas: {
        "2": { x1: 30, y1: 40, x2: 550, y2: 750 },
        "bad": { x1: 100, y1: 100, x2: 50, y2: 50 },
      },
      customColumnDividers: { "2": [400, "nope", 200] },
      pageOverrideFlags: { "2": true },
    });

    const parsed = parseTabulaTemplateConfig(raw);
    assert.equal(parsed.mode, "lattice");
    assert.equal(parsed.yTolerance, 5);
    assert.deepEqual(parsed.globalColumnDividers, [100, 250]);
    assert.deepEqual(parsed.pageCropAreas, { "2": { x1: 30, y1: 40, x2: 550, y2: 750 } });
    assert.deepEqual(parsed.customColumnDividers, { "2": [200, 400] });
    assert.deepEqual(parsed.pageOverrideFlags, { "2": true });
  });

  it("rejects invalid JSON or unrelated JSON objects", () => {
    assert.throws(() => parseTabulaTemplateConfig("{bad json"), /Invalid JSON/);
    assert.throws(() => parseTabulaTemplateConfig('{"foo": 123}'), /valid Tabula/);
    assert.equal(isValidCropArea({ x1: 10, y1: 20, x2: 5, y2: 50 }), false);
  });
});
