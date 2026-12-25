/**
 * Pure OCR post-processing, table reconstruction, and export helpers.
 * Zero DOM dependencies so these functions can be unit-tested in Node.js.
 */

/**
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * @param {number} x
 * @returns {number}
 */
export function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}

/**
 * Convert an IEEE-754 float16 integer bit pattern to float32.
 * @param {number} h
 * @returns {number}
 */
export function halfToFloat32(h) {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7C00) >> 10;
  const f = h & 0x03FF;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1F) return f ? NaN : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

/**
 * Sort detected boxes in top-to-bottom, left-to-right reading order.
 * @param {Array<{x: number, y: number, w: number, h: number}>} boxes
 */
export function sortBoxesReadingOrder(boxes) {
  boxes.sort((a, b) => {
    const cyA = a.y + a.h / 2;
    const cyB = b.y + b.h / 2;
    const tol = Math.max(10, Math.min(a.h, b.h) * 0.65);
    if (Math.abs(cyA - cyB) < tol) return a.x - b.x;
    return a.y - b.y;
  });
}

/**
 * Parse a currency / numeric cell string into a finite number, or null.
 * @param {unknown} str
 * @returns {number|null}
 */
export function parseNum(str) {
  if (str === null || str === undefined || str === '') return null;
  const clean = String(str).replace(/[$,€£₹%\s,]/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

/**
 * Compute sum validation checks for a table grid whose last row is a Total/Sum row.
 * @param {Array<Array<{text?: string}|null>>} grid
 */
export function computeTableSumChecks(grid) {
  const checks = [];
  if (!Array.isArray(grid) || grid.length < 3) return checks;
  const lastRow = grid[grid.length - 1];
  const firstLabel = (lastRow?.[0]?.text || '').toLowerCase();
  if (!/total|sum/.test(firstLabel)) return checks;

  const dataRows = grid.slice(1, -1);
  for (let c = 1; c < lastRow.length; c++) {
    const target = parseNum(lastRow[c]?.text);
    if (target === null) continue;
    let sum = 0;
    let hits = 0;
    for (const dr of dataRows) {
      const rLabel = (dr[0]?.text || '').toLowerCase();
      if (/subtotal|sub-total|gst|tax|vat|discount|shipping/.test(rLabel)) continue;
      const v = dr[c] ? parseNum(dr[c].text) : null;
      if (v !== null) {
        sum += v;
        hits++;
      }
    }
    if (hits >= 2) {
      const diff = Math.abs(sum - target);
      checks.push({
        col: grid[0]?.[c]?.text || `Col ${c + 1}`,
        computed: +sum.toFixed(2),
        reported: +target.toFixed(2),
        ok: diff <= 0.05,
      });
    }
  }
  return checks;
}

/**
 * Serialize structured blocks into canonical HTML, Markdown, CSV, and sum checks.
 * @param {Array<any>} blocks
 */
export function serializeBlocks(blocks) {
  const htmlParts = [];
  const mdParts = [];
  const csvRows = [];
  const sumChecks = [];

  (blocks || []).forEach((b) => {
    if (b.type === 'heading') {
      const bid = b.ids?.[0] ? ` data-box-id="${escapeHtml(b.ids[0])}"` : '';
      htmlParts.push(`<h3${bid}>${escapeHtml(b.text)}</h3>`);
      mdParts.push(`## ${b.text}`);
    } else if (b.type === 'paragraph') {
      const bid = b.ids?.[0] ? ` data-box-id="${escapeHtml(b.ids[0])}"` : '';
      htmlParts.push(`<p${bid}>${escapeHtml(b.text)}</p>`);
      mdParts.push(b.text);
    } else if (b.type === 'table') {
      const tRows = b.table.rows;
      sumChecks.push(...computeTableSumChecks(tRows));

      let tHtml = '<table>\n<thead><tr>';
      const hdr = tRows[0] || [];
      hdr.forEach((cell) => {
        const cls = cell?.isNum ? ' class="num"' : '';
        const bid = cell?.id ? ` data-box-id="${escapeHtml(cell.id)}"` : '';
        tHtml += `<th${cls}${bid}>${escapeHtml(cell?.text || '')}</th>`;
      });
      tHtml += '</tr></thead>\n<tbody>';
      tRows.slice(1).forEach((row, rIdx) => {
        const isTotal = rIdx === tRows.length - 2 && /total|sum/i.test(row?.[0]?.text || '');
        tHtml += `\n<tr${isTotal ? ' class="total-row"' : ''}>`;
        row.forEach((cell) => {
          const cls = cell?.isNum ? ' class="num"' : '';
          const bid = cell?.id ? ` data-box-id="${escapeHtml(cell.id)}"` : '';
          tHtml += `<td${cls}${bid}>${escapeHtml(cell?.text || '')}</td>`;
        });
        tHtml += '</tr>';
      });
      tHtml += '\n</tbody>\n</table>';
      htmlParts.push(tHtml);

      mdParts.push('| ' + hdr.map((c) => (c?.text || '').replace(/\|/g, '\\|')).join(' | ') + ' |');
      mdParts.push('| ' + hdr.map(() => '---').join(' | ') + ' |');
      tRows.slice(1).forEach((row) => {
        mdParts.push('| ' + row.map((c) => (c?.text || '').replace(/\|/g, '\\|')).join(' | ') + ' |');
      });

      tRows.forEach((row) => {
        csvRows.push(row.map((c) => `"${String(c?.text || '').replace(/"/g, '""')}"`).join(','));
      });
    }
  });

  return {
    html: htmlParts.join('\n\n'),
    markdown: mdParts.join('\n'),
    csv: csvRows.join('\n'),
    sumChecks,
  };
}

/**
 * Group OCR line boxes into headings, paragraphs, and geometric tables.
 * @param {Array<{id?: string, x: number, y: number, w: number, h: number, text: string, conf?: number, role?: string}>} inputLines
 */
export function buildStructuredDocument(inputLines) {
  const lines = (inputLines || []).map((l, i) => ({ ...l, id: l.id || `ln-${i + 1}` }));
  if (!lines.length) {
    return { lines: [], tables: [], blocks: [], html: '', markdown: '', csv: '', sumChecks: [] };
  }

  const sorted = [...lines].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  sorted.forEach((ln) => {
    const cy = ln.y + ln.h / 2;
    const match = rows.find((r) => Math.abs(r.cy - cy) < Math.max(14, Math.min(r.avgH, ln.h) * 0.72));
    if (match) {
      match.items.push(ln);
      match.cy = match.items.reduce((s, it) => s + it.y + it.h / 2, 0) / match.items.length;
      match.avgH = match.items.reduce((s, it) => s + it.h, 0) / match.items.length;
    } else {
      rows.push({ cy, avgH: ln.h, items: [ln] });
    }
  });
  rows.sort((a, b) => a.cy - b.cy);
  rows.forEach((r) => r.items.sort((a, b) => a.x - b.x));

  const blocks = [];
  const tables = [];
  let pendingTableRows = [];

  const flushTable = () => {
    if (!pendingTableRows.length) return;
    const maxCols = Math.max(...pendingTableRows.map((r) => r.items.length));
    if (maxCols < 2 || pendingTableRows.length < 2) {
      pendingTableRows.forEach((r) => {
        blocks.push({ type: 'paragraph', text: r.items.map((i) => i.text).join(' '), ids: r.items.map((i) => i.id) });
      });
      pendingTableRows = [];
      return;
    }

    const colCenters = [];
    pendingTableRows.forEach((r) => {
      r.items.forEach((it) => {
        const cx = it.x + it.w / 2;
        const hit = colCenters.find((c) => Math.abs(c.val - cx) < 65);
        if (hit) {
          hit.val = (hit.val * hit.n + cx) / (hit.n + 1);
          hit.n++;
        } else {
          colCenters.push({ val: cx, n: 1 });
        }
      });
    });
    colCenters.sort((a, b) => a.val - b.val);
    const colCount = Math.max(maxCols, colCenters.length);

    const grid = pendingTableRows.map((r) => {
      const cells = new Array(colCount).fill(null);
      r.items.forEach((it) => {
        const cx = it.x + it.w / 2;
        let bestC = 0;
        let bestD = Infinity;
        colCenters.forEach((c, ci) => {
          const d = Math.abs(c.val - cx);
          if (d < bestD) {
            bestD = d;
            bestC = ci;
          }
        });
        const itemConf = typeof it.conf === 'number' ? it.conf : null;
        if (!cells[bestC]) {
          cells[bestC] = { text: it.text, id: it.id, isNum: parseNum(it.text) !== null, conf: itemConf };
        } else {
          cells[bestC].text += ' ' + it.text;
          cells[bestC].isNum = false;
          if (itemConf !== null) {
            cells[bestC].conf = cells[bestC].conf === null ? itemConf : Math.min(cells[bestC].conf, itemConf);
          }
        }
      });
      return cells;
    });

    const allItems = pendingTableRows.flatMap((r) => r.items);
    const minX = Math.min(...allItems.map((i) => i.x));
    const minY = Math.min(...allItems.map((i) => i.y));
    const maxX = Math.max(...allItems.map((i) => i.x + i.w));
    const maxY = Math.max(...allItems.map((i) => i.y + i.h));

    const tbl = {
      id: `tbl-${tables.length + 1}`,
      bbox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
      rows: grid,
    };
    tables.push(tbl);
    blocks.push({ type: 'table', table: tbl });
    pendingTableRows = [];
  };

  rows.forEach((r) => {
    if (r.items.length >= 2) {
      pendingTableRows.push(r);
    } else {
      flushTable();
      const item = r.items[0];
      blocks.push({
        type: item.role === 'title' ? 'heading' : 'paragraph',
        text: item.text,
        ids: [item.id],
      });
    }
  });
  flushTable();

  const serialized = serializeBlocks(blocks);
  return {
    lines,
    tables,
    blocks,
    html: serialized.html,
    markdown: serialized.markdown,
    csv: serialized.csv,
    sumChecks: serialized.sumChecks,
  };
}

/**
 * Compute Character Error Rate (percentage, rounded to 1 decimal place).
 * @param {string} hyp
 * @param {string} ref
 * @returns {number|null}
 */
export function computeCER(hyp, ref) {
  if (!ref || !ref.length) return null;
  const a = hyp.replace(/\s+/g, '');
  const b = ref.replace(/\s+/g, '');
  if (!b.length) return null;
  const maxLen = Math.min(400, b.length);
  const s1 = a.slice(0, maxLen);
  const s2 = b.slice(0, maxLen);
  let prev = Array.from({ length: s2.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s1.length; i++) {
    const curr = [i];
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return +((prev[s2.length] / s2.length) * 100).toFixed(1);
}

/**
 * Format an OCR result object as pretty-printed JSON for the JSON tab.
 * @param {any} res
 * @returns {string}
 */
export function formatResultJson(res) {
  if (!res) return '';
  if (res.mode === 'error') {
    return JSON.stringify({ engine: res.engineName, mode: 'error', error: res.error?.message || '' }, null, 2);
  }
  return JSON.stringify({
    engine: res.engineName,
    mode: res.mode,
    runtime: res.runtime,
    totalMs: res.totalMs,
    rotationApplied: res.rotationApplied,
    cerPercent: res.cer,
    sumChecks: res.sumChecks,
    tablesCount: res.tables.length,
    lines: res.lines,
  }, null, 2);
}

/**
 * Convert reconstructed tables into sheet descriptors suitable for exportSheetsToXlsx.
 * @param {Array<{id?: string, rows: Array<Array<{text?: string}|null>>}>} tables
 * @returns {Array<{name: string, rows: string[][]}>}
 */
export function tablesToXlsxSheets(tables) {
  return (tables || []).map((tbl, idx) => ({
    name: `Table_${idx + 1}`,
    rows: (tbl.rows || []).map((row) => row.map((cell) => cell?.text || '')),
  }));
}
