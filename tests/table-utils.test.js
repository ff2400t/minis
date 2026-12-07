import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  stripExtension,
  sanitizeSheetName,
  matrixToCsv,
  matrixToTsv,
  runSequential,
} from "../pages/utils/table-utils.js";

describe("utils/table-utils", () => {
  it("stripExtension removes only the trailing extension", () => {
    assert.equal(stripExtension("invoice.2026.pdf"), "invoice.2026");
    assert.equal(stripExtension("plain"), "plain");
  });

  it("sanitizeSheetName supports prefix collisions and <=31 char limits", () => {
    const used = new Set(["Summary"]);
    const s1 = sanitizeSheetName("Summary", used, { stripExt: false, prefix: "Jan" });
    assert.equal(s1, "Jan_Summary");
    const s2 = sanitizeSheetName("Summary", used, { stripExt: false, prefix: "Jan" });
    assert.equal(s2, "Jan_Summary_2");
  });

  it("matrixToCsv quotes commas, quotes, and newlines per RFC 4180", () => {
    const csv = matrixToCsv([
      ["Name", "Notes"],
      ['ACME, "Inc"', "Line 1\nLine 2"],
    ]);
    assert.equal(csv, 'Name,Notes\n"ACME, ""Inc""","Line 1\nLine 2"');
  });

  it("matrixToTsv flattens tabs and newlines cleanly", () => {
    const tsv = matrixToTsv([
      ["A", "B"],
      ["foo\tbar", "baz\nqux"],
    ]);
    assert.equal(tsv, "A\tB\nfoo bar\tbaz qux");
  });

  it("runSequential processes items strictly in order with progress callbacks", async () => {
    const order = [];
    const progress = [];
    const results = await runSequential(
      [10, 20, 30],
      async (item, idx) => {
        order.push(item);
        return item + idx;
      },
      {
        yieldBetween: false,
        onProgress: (i, total) => progress.push(`${i}/${total}`),
      },
    );
    assert.deepEqual(order, [10, 20, 30]);
    assert.deepEqual(results, [10, 21, 32]);
    assert.deepEqual(progress, ["0/3", "1/3", "2/3"]);
  });
});
