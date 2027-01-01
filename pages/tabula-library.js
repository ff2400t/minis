/**
 * tabula-library.js — Shared PDF table extraction engine
 *
 * This is the canonical Lattice/Stream extraction engine used by
 * `tabula-table-extractor.js` and available as a standalone, dependency-light
 * ES module for other tools that need structured tables from PDFs without the
 * interactive Tabula UI.
 *
 * Two extraction modes:
 *   • 'lattice' — Uses PDF ruling lines (grid borders) to find table cells.
 *   • 'stream'  — Uses whitespace gutters between text nodes to infer columns.
 *
 * How the crop area is chosen (important for skip* semantics):
 *   By default the table area is auto-detected per page from rows that contain
 *   2+ text nodes. This already discards single-column heading / footer lines
 *   (company name, "Page 1 of 3", signatures, etc.). Because of that,
 *   `skipHeaderRows` / `skipFooterRows` count rows *inside the detected table*,
 *   not lines on the page. Pass `area: {x1,y1,x2,y2}` (or `disableAutoArea: true`)
 *   to take full manual control instead.
 *
 * Usage:
 *
 *   import { TabulaExtractor } from "/tabula-library.js";
 *
 *   const extractor = new TabulaExtractor({
 *     mode: 'lattice',                // 'lattice' | 'stream'
 *     skipHeaderRows: 2,              // rows to drop from top of each page
 *     skipFooterRows: 1,              // rows to drop from bottom of each page
 *     pruneEmptyCols: true,           // drop all-whitespace columns
 *     pruneEmptyRows: true,           // drop all-whitespace rows
 *     yTolerance: 6,                  // pt: vertical clustering tolerance (stream)
 *     stopAtPattern: /total/i,        // stop extracting a page when a row matches
 *     onProgress: (page, total) => { console.log(`Page ${page}/${total}`); },
 *   });
 *
 *   const pdfFile = await fetch('/path/to/file.pdf').then(r => r.blob());
 *   const result = await extractor.extract(pdfFile);
 *   // result.matrix  → string[][] (table rows)
 *   // result.meta    → { pages, mode, rowCount, colCount, streamFallbackCount }
 *
 * Per-page overrides:
 *
 *   extractor.setPageOverride(3, { skipHeaderRows: 5, mode: 'stream' });
 *
 * PDF.js dependency:
 *   This module expects `pdfjsLib` to be available globally (loaded via CDN
 *   script tag before this module). Set `pdfjsLib.GlobalWorkerOptions.workerSrc`
 *   before calling extract().
 */

import {
  extractFilledRectsFromOpList,
  detectRowBackgroundBands,
  groupTextNodesWithRowBands,
  mergeContinuationRows,
} from "./tabula-utils.js";
import { matrixToCsv, matrixToTsv } from "./utils/table-utils.js";

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_ADVANCED = {
  minLineLength: 14,
  minColWidth: 14,
  minRowHeight: 8,
  maxBorderThickness: 8,
  yTolerance: 6,
  minGutterWidth: 4,
  detectRowBands: true,
  mergeWrappedRows: true,
  rowAnchorPattern: '',
  rowAnchorCol: 'auto',
  narrationCol: 'auto',
  pruneEmptyCols: true,
  pruneEmptyRows: true,
};

const DEFAULT_OPTIONS = {
  mode: 'lattice',            // 'lattice' | 'stream'
  scope: 'page',              // 'page' | 'file'
  startPage: 1,
  endPage: null,              // null = last page
  skipHeaderRows: 0,
  skipFooterRows: 0,
  pruneEmptyCols: true,
  pruneEmptyRows: true,
  yTolerance: 6,
  detectRowBands: true,
  mergeWrappedRows: true,
  rowAnchorPattern: '',
  rowAnchorCol: 'auto',
  narrationCol: 'auto',
  stopAtPattern: null,        // RegExp tested against first cell of each row
  area: null,                 // { x1, y1, x2, y2 } crop area in PDF points
  disableAutoArea: false,     // true = do NOT auto-detect table area
  onProgress: null,           // (pageNum, totalPages) => void
};

// ---------------------------------------------------------------------------
// Helpers (local, not exported)
// ---------------------------------------------------------------------------

function preprocessMultiSpaceTextNodes(items) {
  const result = [];
  for (const item of items) {
    const rawStr = item.str || '';
    if (!rawStr.trim()) continue;

    const baseStartX = item.transform[4];
    const baseStartY = item.transform[5];
    const fontWidth = item.width || 10;
    const fontHeight = item.height || 10;

    if (/\s{2,}|\t/.test(rawStr)) {
      const parts = rawStr.split(/(\s{2,}|\t)/);
      let currentOffsetChars = 0;
      const totalChars = Math.max(1, rawStr.length);

      for (const part of parts) {
        if (!part) continue;
        const partLen = part.length;
        if (/^\s+$/.test(part) || part === '\t') {
          currentOffsetChars += partLen;
          continue;
        }
        const charRatio = currentOffsetChars / totalChars;
        const nodeX = baseStartX + fontWidth * charRatio;
        const nodeWidth = Math.max(12, fontWidth * (partLen / totalChars));

        result.push({
          str: part.trim(),
          transform: [item.transform[0], item.transform[1], item.transform[2], item.transform[3], nodeX, baseStartY],
          width: nodeWidth,
          height: fontHeight,
        });
        currentOffsetChars += partLen;
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

export function parseTabulaStream(items, yTolerance = 6, area = null, userDividers = null, rowBands = null, advanced = DEFAULT_ADVANCED) {
  if (!items || items.length === 0) return { matrix: [], dividers: [], rowBands: [] };

  const processedItems = preprocessMultiSpaceTextNodes(items);
  let textNodes = processedItems.map((item) => ({
    text: (item.str || '').trim(),
    x: item.transform[4],
    y: item.transform[5],
    width: item.width,
    height: item.height || 10,
  })).filter((n) => n.text.length > 0);

  if (area) {
    textNodes = textNodes.filter((n) => {
      const midX = n.x + n.width / 2;
      const midY = n.y + n.height / 2;
      return midX >= area.x1 && midX <= area.x2 && midY >= area.y1 && midY <= area.y2;
    });
  }

  if (textNodes.length === 0) return { matrix: [], dividers: [], rowBands: rowBands || [] };

  textNodes.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows = groupTextNodesWithRowBands(textNodes, rowBands, yTolerance);

  let minX = Infinity;
  let maxX = -Infinity;
  textNodes.forEach((n) => {
    if (n.x < minX) minX = n.x;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
  });

  const spanWidth = Math.ceil(maxX - minX);
  if (spanWidth <= 0) return { matrix: [], dividers: [] };

  const multiItemRows = rows.filter((r) => r.length >= 2 || (r.length === 1 && r[0].width <= spanWidth * 0.35));
  const rowsForDetection = multiItemRows.length >= 2 ? multiItemRows : rows;

  const occupancy = new Float32Array(spanWidth + 1);
  rowsForDetection.forEach((r) => {
    r.forEach((n) => {
      const start = Math.max(0, Math.floor(n.x - minX));
      const end = Math.min(spanWidth, Math.ceil((n.x + n.width) - minX));
      for (let i = start; i <= end; i++) {
        occupancy[i] += 1;
      }
    });
  });

  const minGutterWidth = advanced.minGutterWidth || 4;
  const gutters = [];
  let inGutter = false;
  let gutterStart = 0;

  for (let i = 0; i <= spanWidth; i++) {
    if (occupancy[i] <= 0) {
      if (!inGutter) { inGutter = true; gutterStart = i; }
    } else {
      if (inGutter) {
        inGutter = false;
        const gutterWidth = i - gutterStart;
        if (gutterWidth >= minGutterWidth && gutterStart > 3 && i < spanWidth - 3) {
          gutters.push({ xCut: minX + (gutterStart + i) / 2, width: gutterWidth });
        }
      }
    }
  }

  let dividers = [];
  if (userDividers && Array.isArray(userDividers) && userDividers.length > 0) {
    dividers = [...userDividers].sort((a, b) => a - b);
  } else {
    dividers = gutters.map((g) => g.xCut);
    if (dividers.length < 2) {
      const xStarts = [];
      textNodes.forEach((n) => {
        const matched = xStarts.find((x) => Math.abs(x - n.x) < 12);
        if (!matched) xStarts.push(n.x);
      });
      xStarts.sort((a, b) => a - b);
      if (xStarts.length > 1) {
        const fallbackDividers = [];
        for (let i = 0; i < xStarts.length - 1; i++) {
          fallbackDividers.push((xStarts[i] + xStarts[i + 1]) / 2);
        }
        dividers = fallbackDividers;
      }
    }
  }

  const colBounds = [minX - 10, ...dividers, maxX + 10];
  const numCols = colBounds.length - 1;

  const matrix = rows.map((row) => {
    const tableRow = new Array(numCols).fill('');
    for (const node of row) {
      const midX = node.x + node.width / 2;
      let assignedCol = -1;
      for (let c = 0; c < numCols; c++) {
        if (midX >= colBounds[c] && midX < colBounds[c + 1]) {
          assignedCol = c;
          break;
        }
      }
      if (assignedCol === -1) {
        assignedCol = midX < colBounds[0] ? 0 : numCols - 1;
      }
      tableRow[assignedCol] = tableRow[assignedCol]
        ? `${tableRow[assignedCol]} ${node.text}`
        : node.text;
    }
    return tableRow;
  });

  let finalMatrix = matrix;
  if (advanced.pruneEmptyRows) {
    finalMatrix = finalMatrix.filter((row) => row.some((cell) => (cell || '').trim().length > 0));
  }
  if (advanced.mergeWrappedRows !== false) {
    finalMatrix = mergeContinuationRows(finalMatrix, {
      anchorPattern: advanced.rowAnchorPattern,
      anchorCol: advanced.rowAnchorCol,
      narrationCol: advanced.narrationCol,
    });
  }

  return { matrix: finalMatrix, dividers, colBounds, rowBands: rowBands || [] };
}

export async function parseTabulaLattice(page, textItems, area = null, advanced = DEFAULT_ADVANCED, cachedOpList = null) {
  if (!window.pdfjsLib) throw new Error('PDF.js library not loaded.');
  const OPS = pdfjsLib.OPS;

  const minLineLen = Math.max(2, advanced.minLineLength ?? 14);
  const maxThickness = Math.max(1, advanced.maxBorderThickness ?? 8);
  const minColW = Math.max(2, advanced.minColWidth ?? 14);
  const minRowH = Math.max(2, advanced.minRowHeight ?? 8);

  const opList = cachedOpList || await page.getOperatorList();
  const lines = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const ctmStack = [];
  let currentPt = [0, 0];

  function multiplyMatrix(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
  }

  function transformPoint(p, m) {
    return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  }

  function addSegment(p1, p2) {
    const dx = Math.abs(p1[0] - p2[0]);
    const dy = Math.abs(p1[1] - p2[1]);
    if (dy <= 3.0 && dx >= minLineLen) {
      lines.push({
        x1: Math.min(p1[0], p2[0]),
        x2: Math.max(p1[0], p2[0]),
        y1: (p1[1] + p2[1]) / 2,
        y2: (p1[1] + p2[1]) / 2,
        dir: 'h',
      });
    } else if (dx <= 3.0 && dy >= minLineLen) {
      lines.push({
        x1: (p1[0] + p2[0]) / 2,
        x2: (p1[0] + p2[0]) / 2,
        y1: Math.min(p1[1], p2[1]),
        y2: Math.max(p1[1], p2[1]),
        dir: 'v',
      });
    }
  }

  function addRect(x, y, w, h) {
    const p1 = transformPoint([x, y], ctm);
    const p2 = transformPoint([x + w, y], ctm);
    const p3 = transformPoint([x + w, y + h], ctm);
    const p4 = transformPoint([x, y + h], ctm);
    const realW = Math.abs(w * ctm[0]);
    const realH = Math.abs(h * ctm[3]);

    if (realW <= maxThickness && realH >= minLineLen) {
      lines.push({
        x1: (p1[0] + p2[0]) / 2,
        x2: (p1[0] + p2[0]) / 2,
        y1: Math.min(p1[1], p4[1]),
        y2: Math.max(p1[1], p4[1]),
        dir: 'v',
      });
      return;
    }
    if (realH <= maxThickness && realW >= minLineLen) {
      lines.push({
        x1: Math.min(p1[0], p2[0]),
        x2: Math.max(p1[0], p2[0]),
        y1: (p1[1] + p4[1]) / 2,
        y2: (p1[1] + p4[1]) / 2,
        dir: 'h',
      });
      return;
    }
    addSegment(p1, p2);
    addSegment(p2, p3);
    addSegment(p3, p4);
    addSegment(p4, p1);
  }

  function parseOps(fnArray, argsArray) {
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) ctmStack.push([...ctm]);
      else if (fn === OPS.restore && ctmStack.length) ctm = ctmStack.pop();
      else if (fn === OPS.transform) ctm = multiplyMatrix(ctm, args);
      else if (fn === OPS.rectangle) addRect(args[0], args[1], args[2], args[3]);
      else if (fn === OPS.moveTo) currentPt = transformPoint([args[0], args[1]], ctm);
      else if (fn === OPS.lineTo) {
        const nextPt = transformPoint([args[0], args[1]], ctm);
        addSegment(currentPt, nextPt);
        currentPt = nextPt;
      } else if (fn === OPS.constructPath) {
        const subOps = args[0];
        const coords = args[1];
        let cIdx = 0;
        for (const subOp of subOps) {
          if (subOp === OPS.moveTo) {
            currentPt = transformPoint([coords[cIdx], coords[cIdx + 1]], ctm);
            cIdx += 2;
          } else if (subOp === OPS.lineTo) {
            const nextPt = transformPoint([coords[cIdx], coords[cIdx + 1]], ctm);
            addSegment(currentPt, nextPt);
            currentPt = nextPt;
            cIdx += 2;
          } else if (subOp === OPS.rectangle) {
            addRect(coords[cIdx], coords[cIdx + 1], coords[cIdx + 2], coords[cIdx + 3]);
            cIdx += 4;
          }
        }
      } else if (fn === OPS.paintFormXObject && page.objs) {
        try {
          const xobj = page.objs.get(args[0]);
          if (xobj && xobj.opList) parseOps(xobj.opList.fnArray, xobj.opList.argsArray);
        } catch (e) {}
      }
    }
  }

  parseOps(opList.fnArray, opList.argsArray);

  let filteredLines = lines;
  if (area) {
    filteredLines = lines.filter(
      (l) =>
        Math.max(l.x1, l.x2) >= area.x1 && Math.min(l.x1, l.x2) <= area.x2 &&
        Math.max(l.y1, l.y2) >= area.y1 && Math.min(l.y1, l.y2) <= area.y2
    );
  }

  const hLines = filteredLines.filter((l) => l.dir === 'h');
  const vLines = filteredLines.filter((l) => l.dir === 'v');

  if (hLines.length < 2 || vLines.length < 2) {
    return { matrix: [], lines: filteredLines, error: 'Insufficient ruling lines detected for Lattice mode.' };
  }

  hLines.sort((a, b) => b.y1 - a.y1);
  const yClusters = [];
  for (const line of hLines) {
    let matched = false;
    for (const cluster of yClusters) {
      if (Math.abs(cluster.baseY - line.y1) <= minRowH) {
        cluster.lines.push(line);
        matched = true;
        break;
      }
    }
    if (!matched) yClusters.push({ baseY: line.y1, lines: [line] });
  }
  const finalY = yClusters.map((c) => c.lines.reduce((acc, l) => acc + l.y1, 0) / c.lines.length);

  vLines.sort((a, b) => a.x1 - b.x1);
  const xClusters = [];
  for (const line of vLines) {
    let matched = false;
    for (const cluster of xClusters) {
      if (Math.abs(cluster.baseX - line.x1) <= minColW) {
        cluster.lines.push(line);
        matched = true;
        break;
      }
    }
    if (!matched) xClusters.push({ baseX: line.x1, lines: [line] });
  }
  const finalX = xClusters.map((c) => c.lines.reduce((acc, l) => acc + l.x1, 0) / c.lines.length);

  finalY.sort((a, b) => b - a);
  finalX.sort((a, b) => a - b);

  const mergedX = [];
  for (const x of finalX) {
    if (mergedX.length === 0) {
      mergedX.push(x);
    } else {
      const lastIdx = mergedX.length - 1;
      if (x - mergedX[lastIdx] < minColW) {
        mergedX[lastIdx] = (mergedX[lastIdx] + x) / 2;
      } else {
        mergedX.push(x);
      }
    }
  }

  const mergedY = [];
  for (const y of finalY) {
    if (mergedY.length === 0) {
      mergedY.push(y);
    } else {
      const lastIdx = mergedY.length - 1;
      if (Math.abs(mergedY[lastIdx] - y) < minRowH) {
        mergedY[lastIdx] = (mergedY[lastIdx] + y) / 2;
      } else {
        mergedY.push(y);
      }
    }
  }

  if (mergedY.length < 2 || mergedX.length < 2) {
    return { matrix: [], lines: filteredLines, error: 'Insufficient distinct ruling lines for Lattice mode.' };
  }

  const numRows = mergedY.length - 1;
  const numCols = mergedX.length - 1;
  let matrix = Array.from({ length: numRows }, () => new Array(numCols).fill(''));

  const nodes = textItems
    .map((item) => ({
      text: (item.str || '').trim(),
      x: item.transform[4],
      y: item.transform[5],
      width: item.width,
      height: item.height || 10,
    }))
    .filter((n) => n.text.length > 0);

  for (const node of nodes) {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    let rIdx = -1;
    for (let r = 0; r < numRows; r++) {
      if (cy <= mergedY[r] + 3 && cy >= mergedY[r + 1] - 3) {
        rIdx = r;
        break;
      }
    }
    let cIdx = -1;
    for (let c = 0; c < numCols; c++) {
      if (cx >= mergedX[c] - 3 && cx <= mergedX[c + 1] + 3) {
        cIdx = c;
        break;
      }
    }
    if (rIdx !== -1 && cIdx !== -1) {
      matrix[rIdx][cIdx] = matrix[rIdx][cIdx]
        ? `${matrix[rIdx][cIdx]} ${node.text}`
        : node.text;
    }
  }

  if (advanced.pruneEmptyRows) {
    matrix = matrix.filter((row) => row.some((cell) => (cell || '').trim().length > 0));
  }

  if (advanced.pruneEmptyCols && matrix.length > 0) {
    const activeCols = [];
    const nCols = matrix[0].length;
    for (let c = 0; c < nCols; c++) {
      let hasVal = false;
      for (let r = 0; r < matrix.length; r++) {
        if ((matrix[r][c] || '').trim().length > 0) {
          hasVal = true;
          break;
        }
      }
      if (hasVal) activeCols.push(c);
    }
    if (activeCols.length > 0 && activeCols.length < nCols) {
      matrix = matrix.map((row) => activeCols.map((cIdx) => row[cIdx]));
    }
  }

  return { matrix, lines: filteredLines, yClusters: mergedY, xClusters: mergedX, error: null };
}

export function pruneEmptyColumns(matrix, enabled = true) {
  if (!enabled || !matrix || matrix.length === 0) return matrix;
  const numCols = matrix[0] ? matrix[0].length : 0;
  if (numCols <= 1) return matrix;

  const activeCols = [];
  for (let c = 0; c < numCols; c++) {
    let hasVal = false;
    for (let r = 0; r < matrix.length; r++) {
      if ((matrix[r][c] || '').trim().length > 0) {
        hasVal = true;
        break;
      }
    }
    if (hasVal) activeCols.push(c);
  }
  if (activeCols.length > 0 && activeCols.length < numCols) {
    return matrix.map((row) => activeCols.map((cIdx) => row[cIdx]));
  }
  return matrix;
}

export function autoDetectTableArea(items) {
  if (!items || items.length === 0) return null;
  const nodes = items
    .map((item) => ({
      x: item.transform[4],
      y: item.transform[5],
      width: item.width,
      height: item.height || 10,
      text: (item.str || '').trim(),
    }))
    .filter((n) => n.text.length > 0);

  nodes.sort((a, b) => b.y - a.y);
  const rows = [];
  let cur = [];
  let curY = null;
  for (const n of nodes) {
    if (curY === null || Math.abs(curY - n.y) <= 6) {
      cur.push(n);
      curY = n.y;
    } else {
      rows.push(cur);
      cur = [n];
      curY = n.y;
    }
  }
  if (cur.length) rows.push(cur);

  const tableRows = rows.filter((r) => r.length >= 2);
  if (tableRows.length < 2) return null;

  let minY = Infinity,
    maxY = -Infinity;
  let minX = Infinity,
    maxX = -Infinity;
  tableRows.forEach((row) => {
    row.forEach((n) => {
      if (n.y < minY) minY = n.y;
      if (n.y + n.height > maxY) maxY = n.y + n.height;
      if (n.x < minX) minX = n.x;
      if (n.x + n.width > maxX) maxX = n.x + n.width;
    });
  });

  return {
    x1: Math.max(0, minX - 10),
    x2: maxX + 10,
    y1: Math.max(0, minY - 10),
    y2: maxY + 10,
  };
}

/**
 * Detect alternating row background bands (zebra-striped tables) so that
 * multi-line rows can be grouped correctly in Stream mode.
 * @param {object} page - PDF.js page object
 * @param {object|null} area - optional crop area
 * @param {object} advanced - advanced tuning parameters
 * @returns {Promise<Array>}
 */
export async function detectPageRowBands(page, area = null, advanced = DEFAULT_ADVANCED, cachedOpList = null) {
  if (advanced.detectRowBands === false) return [];
  if (!window.pdfjsLib) return [];
  try {
    const opList = cachedOpList || await page.getOperatorList();
    const filledRects = extractFilledRectsFromOpList(opList, pdfjsLib.OPS, {
      minBandHeight: Math.max(4, advanced.maxBorderThickness ?? 8),
      minBandWidth: 40,
      pageObjs: page.objs,
    });
    return detectRowBackgroundBands(filledRects, area, {
      minRowHeight: Math.max(2, advanced.minRowHeight ?? 8),
      minBandWidth: 40,
    });
  } catch (err) {
    // Non-fatal: tables without zebra banding (or unreadable content streams)
    // simply skip band-assisted row grouping.
    console.debug('Row band detection skipped:', err && err.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// TabulaExtractor class
// ---------------------------------------------------------------------------

export class TabulaExtractor {
  /**
   * @param {object} options
   * @param {'lattice'|'stream'} [options.mode='lattice']
   * @param {'page'|'file'} [options.scope='page']
   * @param {number} [options.startPage=1]
   * @param {number} [options.endPage=null]
   * @param {number} [options.skipHeaderRows=0]
   * @param {number} [options.skipFooterRows=0]
   * @param {boolean} [options.pruneEmptyCols=true]
   * @param {boolean} [options.pruneEmptyRows=true]
   * @param {number} [options.yTolerance=6]
   * @param {boolean} [options.detectRowBands=true]
   * @param {boolean} [options.mergeWrappedRows=true]
   * @param {string} [options.rowAnchorPattern='']
   * @param {'auto'|number} [options.rowAnchorCol='auto']
   * @param {'auto'|number} [options.narrationCol='auto']
   * @param {RegExp} [options.stopAtPattern=null]
   * @param {object|null} [options.area=null] {x1, y1, x2, y2} in PDF points
   * @param {boolean} [options.disableAutoArea=false] Skip automatic table-area detection
   * @param {(pageNum:number, totalPages:number)=>void} [options.onProgress=null]
   */
  constructor(options = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...options };
    this.pageOverrides = new Map(); // pageNum => partial options override
  }

  /**
   * Set per-page override options.
   * @param {number} pageNum
   * @param {object} override
   */
  setPageOverride(pageNum, override) {
    this.pageOverrides.set(pageNum, { ...override });
  }

  /**
   * Clear all per-page overrides.
   */
  clearPageOverrides() {
    this.pageOverrides.clear();
  }

  /**
   * Resolve options for a specific page (defaults + global + page override).
   * @param {number} pageNum
   * @returns {object}
   */
  _resolveOptions(pageNum) {
    const override = this.pageOverrides.get(pageNum);
    return override ? { ...this.opts, ...override } : this.opts;
  }

  /**
   * Extract tables from a PDF source.
   *
   * @param {File|Blob|string|ArrayBuffer} source - PDF file, blob, URL string, or ArrayBuffer
   * @param {object} [runtimeOptions] - overrides merged with constructor options
   * @returns {Promise<{matrix: string[][], meta: object}>}
   */
  async extract(source, runtimeOptions = {}) {
    if (!window.pdfjsLib) {
      throw new Error(
        'PDF.js is not loaded. Include pdf.min.js before importing tabula-library.js and set pdfjsLib.GlobalWorkerOptions.workerSrc.'
      );
    }

    const opts = { ...this.opts, ...runtimeOptions };

    const loadingTask = pdfjsLib.getDocument(source);
    const pdfDoc = await loadingTask.promise;
    const numPages = pdfDoc.numPages;

    const startPage = Math.max(1, opts.startPage || 1);
    const endPage = opts.endPage ? Math.min(opts.endPage, numPages) : numPages;

    let combinedMatrix = [];
    let streamFallbackCount = 0;
    let lastPageError = null;

    for (let p = startPage; p <= endPage; p++) {
      if (opts.onProgress) opts.onProgress(p, numPages);

      const pageOpts = this._resolveOptions(p);
      const page = await pdfDoc.getPage(p);

      const tc = await page.getTextContent();
      const items = tc.items;

      const advanced = {
        ...DEFAULT_ADVANCED,
        yTolerance: pageOpts.yTolerance,
        detectRowBands: pageOpts.detectRowBands,
        mergeWrappedRows: pageOpts.mergeWrappedRows,
        rowAnchorPattern: pageOpts.rowAnchorPattern,
        rowAnchorCol: pageOpts.rowAnchorCol,
        narrationCol: pageOpts.narrationCol,
        pruneEmptyCols: pageOpts.pruneEmptyCols,
        pruneEmptyRows: pageOpts.pruneEmptyRows,
      };

      const cropArea = pageOpts.area
        || (pageOpts.disableAutoArea ? null : autoDetectTableArea(items));

      let pMatrix = [];

      if (pageOpts.mode === 'lattice') {
        let res;
        try {
          res = await parseTabulaLattice(page, items, cropArea, advanced);
        } catch (err) {
          // Corrupt/unreadable content stream — degrade to Stream mode
          res = { matrix: [], error: `Lattice parse failed: ${err.message}` };
        }
        lastPageError = res.error || null;

        if (res.error || !res.matrix || res.matrix.length === 0) {
          // Fallback to stream when no ruling grid is present
          const rowBands = await detectPageRowBands(page, cropArea, advanced);
          const streamRes = parseTabulaStream(
            items,
            pageOpts.yTolerance,
            cropArea,
            null,
            rowBands,
            advanced
          );
          pMatrix = streamRes.matrix || [];
          if (pMatrix.length > 0) streamFallbackCount++;
        } else {
          pMatrix = res.matrix;
        }
      } else {
        const rowBands = await detectPageRowBands(page, cropArea, advanced);
        const res = parseTabulaStream(
          items,
          pageOpts.yTolerance,
          cropArea,
          null,
          rowBands,
          advanced
        );
        pMatrix = res.matrix || [];
      }

      // Skip header rows
      if (pageOpts.skipHeaderRows > 0 && pMatrix.length > pageOpts.skipHeaderRows) {
        pMatrix = pMatrix.slice(pageOpts.skipHeaderRows);
      }

      // Skip footer rows
      if (pageOpts.skipFooterRows > 0 && pMatrix.length > pageOpts.skipFooterRows) {
        pMatrix = pMatrix.slice(0, -pageOpts.skipFooterRows);
      }

      // Stop-at pattern: drop this row and everything after it
      if (pageOpts.stopAtPattern instanceof RegExp) {
        const cutIdx = pMatrix.findIndex((row) =>
          (row[0] || '').toString().match(pageOpts.stopAtPattern)
        );
        if (cutIdx !== -1) {
          pMatrix = pMatrix.slice(0, cutIdx);
        }
      }

      // Prune empty columns
      if (pageOpts.pruneEmptyCols) {
        pMatrix = pruneEmptyColumns(pMatrix, true);
      }

      // Deduplicate repeated header row across pages
      if (combinedMatrix.length > 0 && pMatrix.length > 1) {
        if (
          JSON.stringify(pMatrix[0]) === JSON.stringify(combinedMatrix[0])
        ) {
          pMatrix = pMatrix.slice(1);
        }
      }

      combinedMatrix.push(...pMatrix);
    }

    const colCount = combinedMatrix.length > 0 ? combinedMatrix[0].length : 0;

    return {
      matrix: combinedMatrix,
      meta: {
        pages: endPage - startPage + 1,
        mode: opts.mode,
        rowCount: combinedMatrix.length,
        colCount,
        streamFallbackCount,
        lastPageError,
      },
    };
  }

  /**
   * Convert the last extracted matrix to CSV text.
   * @param {string[][]} matrix
   * @returns {string}
   */
  static toCsv(matrix) {
    return matrixToCsv(matrix);
  }

  /**
   * Convert the last extracted matrix to TSV text.
   * @param {string[][]} matrix
   * @returns {string}
   */
  static toTsv(matrix) {
    return matrixToTsv(matrix);
  }
}
