import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeHtml,
  sigmoid,
  halfToFloat32,
  sortBoxesReadingOrder,
  parseNum,
  computeCER,
  buildStructuredDocument,
  serializeBlocks,
  tablesToXlsxSheets,
} from '../pages/onnx-table-engine.js';

test('escapeHtml escapes special HTML characters', () => {
  assert.equal(escapeHtml(`<td a="1">'&'</td>`), '&lt;td a=&quot;1&quot;&gt;&#39;&amp;&#39;&lt;/td&gt;');
});

test('sigmoid and halfToFloat32 handle standard values', () => {
  assert.equal(sigmoid(0), 0.5);
  assert.ok(sigmoid(10) > 0.999);
  assert.equal(halfToFloat32(0x3C00), 1); // 1.0 in float16
  assert.equal(halfToFloat32(0xC000), -2); // -2.0 in float16
  assert.equal(halfToFloat32(0x0000), 0);
});

test('parseNum parses currencies, commas, percentages, and rejects text', () => {
  assert.equal(parseNum('$1,234.50'), 1234.5);
  assert.equal(parseNum('₹ 99.00'), 99);
  assert.equal(parseNum('-12.5%'), -12.5);
  assert.equal(parseNum('Total'), null);
  assert.equal(parseNum(''), null);
});

test('sortBoxesReadingOrder orders top-to-bottom then left-to-right', () => {
  const boxes = [
    { x: 200, y: 12, w: 40, h: 18 },
    { x: 20, y: 100, w: 40, h: 18 },
    { x: 10, y: 10, w: 40, h: 18 },
  ];
  sortBoxesReadingOrder(boxes);
  assert.deepEqual(boxes.map((b) => [b.x, b.y]), [
    [10, 10],
    [200, 12],
    [20, 100],
  ]);
});

test('computeCER returns 0 for identical text and positive % for diffs', () => {
  assert.equal(computeCER('hello world', 'helloworld'), 0);
  assert.equal(computeCER('abc', 'abd'), 33.3);
  assert.equal(computeCER('abc', ''), null);
});

test('buildStructuredDocument builds table, preserves confidence, and validates totals', () => {
  const lines = [
    { id: 't1', x: 10, y: 10, w: 200, h: 24, text: 'Quarterly Report', conf: 0.99, role: 'title' },
    { id: 'h1', x: 10, y: 60, w: 80, h: 18, text: 'Item', conf: 0.98 },
    { id: 'h2', x: 210, y: 60, w: 80, h: 18, text: 'Amount', conf: 0.97 },
    { id: 'r1a', x: 10, y: 95, w: 80, h: 18, text: 'Hosting', conf: 0.95 },
    { id: 'r1b', x: 210, y: 95, w: 80, h: 18, text: '$100.00', conf: 0.62 },
    { id: 'r2a', x: 10, y: 130, w: 80, h: 18, text: 'Domain', conf: 0.94 },
    { id: 'r2b', x: 210, y: 130, w: 80, h: 18, text: '$25.50', conf: 0.93 },
    { id: 'ta', x: 10, y: 165, w: 80, h: 18, text: 'Total', conf: 0.99 },
    { id: 'tb', x: 210, y: 165, w: 80, h: 18, text: '$125.50', conf: 0.96 },
  ];

  const doc = buildStructuredDocument(lines);
  assert.equal(doc.tables.length, 1);
  assert.equal(doc.blocks[0].type, 'heading');
  assert.equal(doc.blocks[1].type, 'table');
  assert.equal(doc.tables[0].rows[1][1].conf, 0.62);
  assert.equal(doc.sumChecks.length, 1);
  assert.equal(doc.sumChecks[0].ok, true);
  assert.equal(doc.sumChecks[0].computed, 125.5);

  const sheets = tablesToXlsxSheets(doc.tables);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, 'Table_1');
  assert.equal(sheets[0].rows[1][1], '$100.00');

  // Re-serializing after editing a cell updates exports and sumChecks
  doc.blocks[1].table.rows[1][1].text = '$110.00';
  const updated = serializeBlocks(doc.blocks);
  assert.equal(updated.sumChecks[0].ok, false);
  assert.equal(updated.sumChecks[0].computed, 135.5);
  assert.ok(updated.csv.includes('"$110.00"'));
});
