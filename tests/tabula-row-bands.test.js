import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePdfFillColor,
  extractFilledRectsFromOpList,
  detectRowBackgroundBands,
  groupTextNodesWithRowBands,
} from "../pages/tabula-row-bands.js";

const MOCK_OPS = {
  save: 10,
  restore: 11,
  transform: 12,
  moveTo: 13,
  lineTo: 14,
  curveTo: 15,
  curveTo2: 16,
  curveTo3: 17,
  closePath: 18,
  rectangle: 19,
  stroke: 20,
  closeStroke: 21,
  fill: 22,
  eoFill: 23,
  fillStroke: 24,
  eoFillStroke: 25,
  endPath: 26,
  clip: 27,
  eoClip: 28,
  setFillGray: 56,
  setFillRGBColor: 58,
  setFillCMYKColor: 60,
  constructPath: 91,
  paintFormXObject: 92,
};

test("normalizePdfFillColor handles hex strings, 0-1 RGB, gray, and CMYK", () => {
  assert.deepEqual(normalizePdfFillColor(MOCK_OPS.setFillRGBColor, ["#f1f5f9"], MOCK_OPS), [241, 245, 249]);
  assert.deepEqual(normalizePdfFillColor(MOCK_OPS.setFillRGBColor, [0.9, 0.9, 1.0], MOCK_OPS), [230, 230, 255]);
  assert.deepEqual(normalizePdfFillColor(MOCK_OPS.setFillGray, [0.9], MOCK_OPS), [230, 230, 230]);
  assert.deepEqual(normalizePdfFillColor(MOCK_OPS.setFillCMYKColor, [0, 0, 0, 0.1], MOCK_OPS), [230, 230, 230]);
});

test("extractFilledRectsFromOpList captures filled bands and ignores stroked borders", () => {
  const opList = {
    fnArray: [
      MOCK_OPS.save,
      MOCK_OPS.setFillRGBColor,
      MOCK_OPS.rectangle,
      MOCK_OPS.fill,
      // Stroked border rectangle should be ignored
      MOCK_OPS.rectangle,
      MOCK_OPS.stroke,
      // Filled via constructPath + eoFill with transform
      MOCK_OPS.transform,
      MOCK_OPS.setFillGray,
      MOCK_OPS.constructPath,
      MOCK_OPS.eoFill,
      MOCK_OPS.restore,
    ],
    argsArray: [
      [],
      [0.93, 0.95, 0.98],
      [45, 648, 522, 36],
      [],
      [45, 610, 522, 36],
      [],
      [1, 0, 0, 1, 0, -74],
      [0.95],
      [[MOCK_OPS.rectangle], [45, 648, 522, 36]],
      [],
      [],
    ],
  };

  const rects = extractFilledRectsFromOpList(opList, MOCK_OPS);
  assert.equal(rects.length, 2);
  assert.equal(rects[0].y1, 648);
  assert.equal(rects[0].y2, 684);
  assert.equal(rects[1].y1, 574);
  assert.equal(rects[1].y2, 610);
});

test("detectRowBackgroundBands merges per-cell rects and infers unshaded alternate rows", () => {
  // Two shaded rows (each drawn as 3 cell rects) with an unshaded row gap between them
  const filledRects = [
    // Shaded row 1 (y: 648..684)
    { x1: 45, y1: 648, x2: 130, y2: 684, width: 85, height: 36, color: [237, 242, 250], colorKey: "rgb(237,242,250)" },
    { x1: 130, y1: 648, x2: 390, y2: 684, width: 260, height: 36, color: [237, 242, 250], colorKey: "rgb(237,242,250)" },
    { x1: 390, y1: 648, x2: 567, y2: 684, width: 177, height: 36, color: [237, 242, 250], colorKey: "rgb(237,242,250)" },
    // Pure white row in between (should be ignored as shaded, then inferred as gap)
    { x1: 45, y1: 610, x2: 567, y2: 648, width: 522, height: 38, color: [255, 255, 255], colorKey: "rgb(255,255,255)" },
    // Shaded row 3 (y: 574..610)
    { x1: 45, y1: 574, x2: 567, y2: 610, width: 522, height: 36, color: [237, 242, 250], colorKey: "rgb(237,242,250)" },
  ];

  const bands = detectRowBackgroundBands(filledRects);
  assert.equal(bands.length, 3);
  assert.equal(bands[0].isInferred, false);
  assert.equal(bands[0].x1, 45);
  assert.equal(bands[0].x2, 567);

  assert.equal(bands[1].isInferred, true);
  assert.equal(bands[1].y1, 610);
  assert.equal(bands[1].y2, 648);

  assert.equal(bands[2].isInferred, false);
  assert.equal(bands[2].y1, 574);
});

test("groupTextNodesWithRowBands groups multi-line text inside alternating shaded and unshaded bands", () => {
  const bands = [
    { x1: 45, y1: 648, x2: 567, y2: 684, color: [237, 242, 250], colorKey: "rgb(237,242,250)", isInferred: false },
    { x1: 45, y1: 610, x2: 567, y2: 648, color: null, colorKey: "unshaded", isInferred: true },
    { x1: 45, y1: 574, x2: 567, y2: 610, color: [237, 242, 250], colorKey: "rgb(237,242,250)", isInferred: false },
  ];

  const textNodes = [
    // Header above bands
    { text: "ID", x: 52, y: 695, width: 20, height: 10 },
    { text: "Notes", x: 135, y: 695, width: 40, height: 10 },
    // Row 1 (shaded, 2 wrapped lines 12pt apart > yTolerance=6)
    { text: "SHP-1", x: 52, y: 670, width: 35, height: 9 },
    { text: "Apex Hub", x: 135, y: 670, width: 55, height: 9 },
    { text: "Fragile", x: 135, y: 656, width: 40, height: 9 },
    // Row 2 (unshaded gap, 2 wrapped lines)
    { text: "SHP-2", x: 52, y: 632, width: 35, height: 9 },
    { text: "Beacon B2", x: 135, y: 632, width: 60, height: 9 },
    { text: "Cold Chain", x: 135, y: 618, width: 55, height: 9 },
    // Row 3 (shaded, single line)
    { text: "SHP-3", x: 52, y: 594, width: 35, height: 9 },
    { text: "Crestline", x: 135, y: 594, width: 50, height: 9 },
  ];

  const rows = groupTextNodesWithRowBands(textNodes, bands, 6);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0].map((n) => n.text), ["ID", "Notes"]);
  assert.deepEqual(rows[1].map((n) => n.text), ["SHP-1", "Apex Hub", "Fragile"]);
  assert.deepEqual(rows[2].map((n) => n.text), ["SHP-2", "Beacon B2", "Cold Chain"]);
  assert.deepEqual(rows[3].map((n) => n.text), ["SHP-3", "Crestline"]);
});
