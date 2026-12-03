/**
 * Row background band detection and multi-line row grouping utilities
 * for Tabula Stream extraction.
 *
 * Pure ES module with no DOM dependencies so it can be unit-tested in Node.js
 * and imported directly by pages/tabula-table-extractor.js.
 */

/**
 * @typedef {Object} PdfArea
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 */

/**
 * @typedef {Object} FilledRect
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 * @property {number} width
 * @property {number} height
 * @property {[number, number, number]} color
 * @property {string} colorKey
 */

/**
 * @typedef {Object} RowBand
 * @property {number} x1
 * @property {number} y1
 * @property {number} x2
 * @property {number} y2
 * @property {[number, number, number] | null} color
 * @property {string} colorKey
 * @property {boolean} isInferred
 */

/**
 * @typedef {Object} TextNode
 * @property {string} text
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

/**
 * Multiply two 2D affine transformation matrices [a, b, c, d, e, f].
 * @param {number[]} m1
 * @param {number[]} m2
 * @returns {number[]}
 */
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

/**
 * Transform a 2D point by an affine matrix.
 * @param {[number, number]} p
 * @param {number[]} m
 * @returns {[number, number]}
 */
function transformPoint(p, m) {
  return [
    m[0] * p[0] + m[2] * p[1] + m[4],
    m[1] * p[0] + m[3] * p[1] + m[5],
  ];
}

/**
 * Parse a CSS hex or rgb() string or numeric channel tuple into [r, g, b] (0..255).
 * @param {number} fn
 * @param {any[]} args
 * @param {Record<string, number>} OPS
 * @returns {[number, number, number] | null}
 */
export function normalizePdfFillColor(fn, args, OPS) {
  if (!args || args.length === 0) return null;

  if (fn === OPS.setFillRGBColor) {
    const first = args[0];
    if (typeof first === "string") {
      const hex = first.trim();
      if (hex.startsWith("#") && hex.length === 7) {
        return [
          parseInt(hex.slice(1, 3), 16),
          parseInt(hex.slice(3, 5), 16),
          parseInt(hex.slice(5, 7), 16),
        ];
      }
      if (hex.startsWith("#") && hex.length === 4) {
        return [
          parseInt(hex[1] + hex[1], 16),
          parseInt(hex[2] + hex[2], 16),
          parseInt(hex[3] + hex[3], 16),
        ];
      }
      const rgbMatch = hex.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (rgbMatch) {
        return [
          parseInt(rgbMatch[1], 10),
          parseInt(rgbMatch[2], 10),
          parseInt(rgbMatch[3], 10),
        ];
      }
      return null;
    }

    const raw = Array.isArray(first) || ArrayBuffer.isView(first) ? first : args;
    if (raw.length >= 3) {
      const r = Number(raw[0]);
      const g = Number(raw[1]);
      const b = Number(raw[2]);
      const maxVal = Math.max(r, g, b);
      if (maxVal <= 1) {
        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
      }
      return [Math.round(r), Math.round(g), Math.round(b)];
    }
  }

  if (fn === OPS.setFillGray) {
    const val = Number(args[0]);
    const g = val <= 1 ? Math.round(val * 255) : Math.round(val);
    return [g, g, g];
  }

  if (fn === OPS.setFillCMYKColor && args.length >= 4) {
    const c = Number(args[0]);
    const m = Number(args[1]);
    const y = Number(args[2]);
    const k = Number(args[3]);
    return [
      Math.round(255 * (1 - c) * (1 - k)),
      Math.round(255 * (1 - m) * (1 - k)),
      Math.round(255 * (1 - y) * (1 - k)),
    ];
  }

  return null;
}

/**
 * Check whether an RGB color is effectively white / page background.
 * @param {[number, number, number] | null} rgb
 * @returns {boolean}
 */
export function isNearWhite(rgb) {
  if (!rgb) return true;
  return rgb[0] >= 250 && rgb[1] >= 250 && rgb[2] >= 250;
}

/**
 * Check whether two RGB colors are visually similar within a channel tolerance.
 * @param {[number, number, number] | null} c1
 * @param {[number, number, number] | null} c2
 * @param {number} [tolerance=10]
 * @returns {boolean}
 */
export function colorsMatch(c1, c2, tolerance = 10) {
  if (!c1 || !c2) return c1 === c2;
  return (
    Math.abs(c1[0] - c2[0]) <= tolerance &&
    Math.abs(c1[1] - c2[1]) <= tolerance &&
    Math.abs(c1[2] - c2[2]) <= tolerance
  );
}

/**
 * Extract filled horizontal rectangles from a PDF.js operator list.
 * Tracks graphics state (CTM and fill color) and only emits rectangles that
 * are actually filled (via fill / eoFill / fillStroke / eoFillStroke).
 *
 * @param {{ fnArray: number[], argsArray: any[] }} opList
 * @param {Record<string, number>} OPS
 * @param {{ minBandHeight?: number, maxBandHeight?: number, minBandWidth?: number, pageObjs?: any }} [options]
 * @returns {FilledRect[]}
 */
export function extractFilledRectsFromOpList(opList, OPS, options = {}) {
  const minBandHeight = options.minBandHeight ?? 8;
  const maxBandHeight = options.maxBandHeight ?? 160;
  const minBandWidth = options.minBandWidth ?? 40;
  const pageObjs = options.pageObjs ?? null;

  /** @type {FilledRect[]} */
  const filledRects = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  /** @type {[number, number, number]} */
  let fillColor = [0, 0, 0];
  /** @type {{ ctm: number[], fillColor: [number, number, number] }[]} */
  const stateStack = [];
  /** @type {{ x1: number, y1: number, x2: number, y2: number }[]} */
  let pendingRects = [];

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} w
   * @param {number} h
   */
  function pushPendingRect(x, y, w, h) {
    const p1 = transformPoint([x, y], ctm);
    const p2 = transformPoint([x + w, y], ctm);
    const p3 = transformPoint([x + w, y + h], ctm);
    const p4 = transformPoint([x, y + h], ctm);
    const x1 = Math.min(p1[0], p2[0], p3[0], p4[0]);
    const x2 = Math.max(p1[0], p2[0], p3[0], p4[0]);
    const y1 = Math.min(p1[1], p2[1], p3[1], p4[1]);
    const y2 = Math.max(p1[1], p2[1], p3[1], p4[1]);
    pendingRects.push({ x1, y1, x2, y2 });
  }

  function flushFilledRects() {
    for (const r of pendingRects) {
      const width = r.x2 - r.x1;
      const height = r.y2 - r.y1;
      if (height > minBandHeight && height <= maxBandHeight && width >= minBandWidth) {
        filledRects.push({
          x1: r.x1,
          y1: r.y1,
          x2: r.x2,
          y2: r.y2,
          width,
          height,
          color: [fillColor[0], fillColor[1], fillColor[2]],
          colorKey: `rgb(${fillColor[0]},${fillColor[1]},${fillColor[2]})`,
        });
      }
    }
    pendingRects = [];
  }

  /**
   * @param {number[]} fnArray
   * @param {any[]} argsArray
   */
  function parseOps(fnArray, argsArray) {
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];

      if (fn === OPS.save) {
        stateStack.push({ ctm: [...ctm], fillColor: [fillColor[0], fillColor[1], fillColor[2]] });
      } else if (fn === OPS.restore) {
        const prev = stateStack.pop();
        if (prev) {
          ctm = prev.ctm;
          fillColor = prev.fillColor;
        }
      } else if (fn === OPS.transform && args) {
        ctm = multiplyMatrix(ctm, args);
      } else if (fn === OPS.setFillRGBColor || fn === OPS.setFillGray || fn === OPS.setFillCMYKColor) {
        const parsed = normalizePdfFillColor(fn, args, OPS);
        if (parsed) fillColor = parsed;
      } else if (fn === OPS.rectangle && args) {
        pushPendingRect(args[0], args[1], args[2], args[3]);
      } else if (fn === OPS.constructPath && args) {
        const subOps = args[0] || [];
        const coords = args[1] || [];
        let cIdx = 0;
        for (const subOp of subOps) {
          if (subOp === OPS.moveTo || subOp === OPS.lineTo) {
            cIdx += 2;
          } else if (subOp === OPS.curveTo) {
            cIdx += 6;
          } else if (subOp === OPS.curveTo2 || subOp === OPS.curveTo3) {
            cIdx += 4;
          } else if (subOp === OPS.rectangle) {
            pushPendingRect(coords[cIdx], coords[cIdx + 1], coords[cIdx + 2], coords[cIdx + 3]);
            cIdx += 4;
          }
        }
      } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke || fn === OPS.eoFillStroke) {
        flushFilledRects();
      } else if (fn === OPS.stroke || fn === OPS.closeStroke || fn === OPS.endPath || fn === OPS.clip || fn === OPS.eoClip) {
        pendingRects = [];
      } else if (fn === OPS.paintFormXObject && pageObjs && args && args[0]) {
        try {
          const xobj = pageObjs.get(args[0]);
          if (xobj && xobj.opList) {
            parseOps(xobj.opList.fnArray, xobj.opList.argsArray);
          }
        } catch {
          // Ignore unavailable XObjects
        }
      }
    }
  }

  if (opList && opList.fnArray && opList.argsArray) {
    parseOps(opList.fnArray, opList.argsArray);
  }
  return filledRects;
}

/**
 * Detect alternating row background bands from filled PDF rectangles.
 * Merges per-cell background rectangles into full-row bands and infers
 * unshaded alternate row bands in the gaps between shaded bands.
 *
 * @param {FilledRect[]} filledRects
 * @param {PdfArea | null} [area=null]
 * @param {{ minRowHeight?: number, minBandWidth?: number }} [options={}]
 * @returns {RowBand[]}
 */
export function detectRowBackgroundBands(filledRects, area = null, options = {}) {
  if (!filledRects || filledRects.length === 0) return [];

  const minRowHeight = options.minRowHeight ?? 8;
  const minBandWidth = options.minBandWidth ?? 40;

  // 1. Filter to non-white rects overlapping the crop area (if any)
  let candidates = filledRects.filter((r) => !isNearWhite(r.color));
  if (area) {
    candidates = candidates.filter((r) => {
      const overlapX = Math.min(r.x2, area.x2) - Math.max(r.x1, area.x1);
      const overlapY = Math.min(r.y2, area.y2) - Math.max(r.y1, area.y1);
      return overlapX > 4 && overlapY > 2;
    });
  }

  if (candidates.length < 2) return [];

  // 2. Merge per-cell rectangles on the same horizontal row with matching fill color
  candidates.sort((a, b) => b.y2 - a.y2 || a.x1 - b.x1);

  /** @type {{ x1: number, y1: number, x2: number, y2: number, color: [number, number, number], colorKey: string, count: number }[]} */
  const merged = [];
  for (const r of candidates) {
    const existing = merged.find(
      (b) =>
        Math.abs(b.y1 - r.y1) <= 2.5 &&
        Math.abs(b.y2 - r.y2) <= 2.5 &&
        colorsMatch(b.color, r.color)
    );
    if (existing) {
      existing.x1 = Math.min(existing.x1, r.x1);
      existing.x2 = Math.max(existing.x2, r.x2);
      existing.y1 = (existing.y1 * existing.count + r.y1) / (existing.count + 1);
      existing.y2 = (existing.y2 * existing.count + r.y2) / (existing.count + 1);
      existing.count += 1;
    } else {
      merged.push({
        x1: r.x1,
        y1: r.y1,
        x2: r.x2,
        y2: r.y2,
        color: r.color,
        colorKey: r.colorKey,
        count: 1,
      });
    }
  }

  // 3. Keep bands that span a meaningful fraction of the table width
  const refWidth = area
    ? area.x2 - area.x1
    : Math.max(...merged.map((b) => b.x2 - b.x1), 0);
  const widthThreshold = Math.max(minBandWidth, refWidth * 0.35);

  const shadedBands = merged
    .filter((b) => b.x2 - b.x1 >= widthThreshold)
    .sort((a, b) => b.y2 - a.y2);

  if (shadedBands.length < 2) return [];

  // 4. Deduplicate vertically overlapping bands (keep wider band)
  /** @type {typeof shadedBands} */
  const cleanShaded = [];
  for (const band of shadedBands) {
    if (cleanShaded.length === 0) {
      cleanShaded.push(band);
      continue;
    }
    const prev = cleanShaded[cleanShaded.length - 1];
    const overlapY = Math.min(prev.y2, band.y2) - Math.max(prev.y1, band.y1);
    const minH = Math.min(prev.y2 - prev.y1, band.y2 - band.y1);
    if (overlapY > minH * 0.5) {
      if (band.x2 - band.x1 > prev.x2 - prev.x1) {
        cleanShaded[cleanShaded.length - 1] = band;
      }
    } else {
      cleanShaded.push(band);
    }
  }

  if (cleanShaded.length < 2) return [];

  // Compute median shaded band height to bound inferred alternate-row gaps
  const sortedHeights = cleanShaded.map((b) => b.y2 - b.y1).sort((a, b) => a - b);
  const medianHeight = sortedHeights[Math.floor(sortedHeights.length / 2)];
  const minGapH = minRowHeight * 0.6;
  const maxGapH = Math.max(medianHeight * 2.5, 50);

  // 5. Build full alternating band list (shaded bands + inferred unshaded gaps)
  /** @type {RowBand[]} */
  const allBands = [];
  for (let i = 0; i < cleanShaded.length; i++) {
    const cur = cleanShaded[i];
    allBands.push({
      x1: cur.x1,
      y1: cur.y1,
      x2: cur.x2,
      y2: cur.y2,
      color: cur.color,
      colorKey: cur.colorKey,
      isInferred: false,
    });

    if (i < cleanShaded.length - 1) {
      const next = cleanShaded[i + 1];
      const gapTop = cur.y1;
      const gapBottom = next.y2;
      const gapH = gapTop - gapBottom;
      if (gapH >= minGapH && gapH <= maxGapH) {
        allBands.push({
          x1: Math.min(cur.x1, next.x1),
          y1: gapBottom,
          x2: Math.max(cur.x2, next.x2),
          y2: gapTop,
          color: null,
          colorKey: "unshaded",
          isInferred: true,
        });
      }
    }
  }

  return allBands;
}

/**
 * Cluster sorted text nodes into rows using standard yTolerance.
 * @param {TextNode[]} nodes
 * @param {number} yTolerance
 * @returns {TextNode[][]}
 */
export function clusterRowsByYTolerance(nodes, yTolerance = 6) {
  /** @type {TextNode[][]} */
  const rows = [];
  /** @type {TextNode[]} */
  let currentRow = [];
  /** @type {number | null} */
  let currentY = null;

  for (const node of nodes) {
    if (currentY === null || Math.abs(currentY - node.y) <= yTolerance) {
      currentRow.push(node);
      currentY = node.y;
    } else {
      rows.push(currentRow);
      currentRow = [node];
      currentY = node.y;
    }
  }
  if (currentRow.length) rows.push(currentRow);
  return rows;
}

/**
 * Group sorted text nodes into table rows using detected alternating row bands
 * when available, falling back to yTolerance clustering for nodes outside bands.
 *
 * @param {TextNode[]} textNodes - Already sorted top-to-bottom, left-to-right
 * @param {RowBand[] | null | undefined} rowBands
 * @param {number} [yTolerance=6]
 * @returns {TextNode[][]}
 */
export function groupTextNodesWithRowBands(textNodes, rowBands, yTolerance = 6) {
  if (!rowBands || rowBands.length === 0) {
    return clusterRowsByYTolerance(textNodes, yTolerance);
  }

  /** @type {TextNode[][]} */
  const bandBuckets = rowBands.map(() => []);
  /** @type {TextNode[]} */
  const unbandedNodes = [];

  for (const node of textNodes) {
    const midY = node.y + (node.height || 10) / 2;
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < rowBands.length; i++) {
      const band = rowBands[i];
      if (midY >= band.y1 - 1.5 && midY <= band.y2 + 1.5) {
        const center = (band.y1 + band.y2) / 2;
        const dist = Math.abs(midY - center);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
    }

    if (bestIdx !== -1) {
      bandBuckets[bestIdx].push(node);
    } else {
      unbandedNodes.push(node);
    }
  }

  /** @type {{ sortY: number, nodes: TextNode[] }[]} */
  const combined = [];

  for (let i = 0; i < rowBands.length; i++) {
    if (bandBuckets[i].length > 0) {
      // Preserve top-to-bottom line order, and left-to-right within each visual line
      bandBuckets[i].sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x));
      combined.push({
        sortY: (rowBands[i].y1 + rowBands[i].y2) / 2,
        nodes: bandBuckets[i],
      });
    }
  }

  const unbandedRows = clusterRowsByYTolerance(unbandedNodes, yTolerance);
  for (const row of unbandedRows) {
    if (row.length > 0) {
      combined.push({
        sortY: row[0].y,
        nodes: row,
      });
    }
  }

  combined.sort((a, b) => b.sortY - a.sortY);
  return combined.map((entry) => entry.nodes);
}
