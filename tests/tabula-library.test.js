import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  autoDetectTableArea,
  detectPageRowBands,
  parseTabulaLattice,
  parseTabulaStream,
  pruneEmptyColumns,
} from "../pages/tabula-library.js";

function item(str, x, y, width = 30, height = 10) {
  return {
    str,
    transform: [1, 0, 0, 1, x, y],
    width,
    height,
  };
}

function makeStreamItems() {
  return [
    item("Name", 10, 100, 30),
    item("Amount", 150, 100, 40),
    item("Alpha", 10, 80, 30),
    item("100", 160, 80, 20),
    item("Beta", 10, 60, 25),
    item("200", 160, 60, 20),
  ];
}

describe("tabula-library: shared extraction engine", () => {
  it("extracts a Stream table using shared preprocessing and gutter detection", () => {
    const result = parseTabulaStream(makeStreamItems(), 6, null, null, null, {
      minGutterWidth: 4,
      pruneEmptyRows: true,
      pruneEmptyCols: true,
      mergeWrappedRows: false,
    });
    assert.deepEqual(result.matrix, [
      ["Name", "Amount"],
      ["Alpha", "100"],
      ["Beta", "200"],
    ]);
    assert.equal(result.dividers.length, 1);
  });

  it("auto-detects the table area and prunes empty columns", () => {
    assert.deepEqual(autoDetectTableArea(makeStreamItems()), {
      x1: 0,
      x2: 200,
      y1: 50,
      y2: 120,
    });
    assert.deepEqual(
      pruneEmptyColumns([["A", "", "B"], ["1", "", "2"]], true),
      [["A", "B"], ["1", "2"]]
    );
    assert.deepEqual(
      pruneEmptyColumns([["A", "", "B"]], false),
      [["A", "", "B"]]
    );
  });

  it("extracts a Lattice table from a cached page operator list", async () => {
    const OPS = {
      save: 1,
      restore: 2,
      transform: 3,
      rectangle: 4,
      moveTo: 5,
      lineTo: 6,
      constructPath: 7,
      paintFormXObject: 8,
    };
    const previousPdfJs = globalThis.pdfjsLib;
    const previousWindow = globalThis.window;
    globalThis.pdfjsLib = { OPS };
    globalThis.window = { pdfjsLib: globalThis.pdfjsLib };

    try {
      let fetchedOperators = false;
      const page = {
        getOperatorList: async () => {
          fetchedOperators = true;
          return null;
        },
      };
      const cachedOpList = {
        fnArray: [OPS.rectangle, OPS.rectangle, OPS.rectangle, OPS.rectangle, OPS.rectangle],
        argsArray: [
          [10, 100, 100, 1],
          [10, 50, 100, 1],
          [10, 50, 1, 50],
          [60, 50, 1, 50],
          [110, 50, 1, 50],
        ],
      };
      const result = await parseTabulaLattice(
        page,
        [item("A", 15, 70, 10), item("B", 70, 70, 10)],
        null,
        {
          minLineLength: 14,
          maxBorderThickness: 8,
          minColWidth: 14,
          minRowHeight: 8,
          pruneEmptyRows: true,
          pruneEmptyCols: true,
        },
        cachedOpList
      );

      assert.equal(fetchedOperators, false);
      assert.equal(result.error, null);
      assert.deepEqual(result.matrix, [["A", "B"]]);
    } finally {
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
      if (previousPdfJs === undefined) delete globalThis.pdfjsLib;
      else globalThis.pdfjsLib = previousPdfJs;
    }
  });

  it("skips row-band detection when disabled", async () => {
    const bands = await detectPageRowBands({}, null, { detectRowBands: false });
    assert.deepEqual(bands, []);
  });
});
