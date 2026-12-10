/**
 * Build-time ink measurement for SVG icons (no DOM or external packages).
 *
 * Returns `[width, height]` of the painted ink as fractions of the viewBox's height, matching the
 * `Ink` convention in `$cmp/utility/inkFit.ts`. Supports all standard SVG shape primitives
 * (`path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`), inherited `<g>`/`<svg>`
 * stroke attributes, exact cubic/quadratic Bézier and elliptical-arc extrema, and stroke-width
 * expansion.
 */
export type SvgInk = readonly [number, number];

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface PaintStyle {
  stroke: string;
  strokeWidth: number;
}

function emptyBounds(): Bounds {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

function addPoint(b: Bounds, x: number, y: number): void {
  if (x < b.minX) b.minX = x;
  if (x > b.maxX) b.maxX = x;
  if (y < b.minY) b.minY = y;
  if (y > b.maxY) b.maxY = y;
}

function mergeBounds(target: Bounds, src: Bounds, pad = 0): void {
  if (!Number.isFinite(src.minX)) return;
  addPoint(target, src.minX - pad, src.minY - pad);
  addPoint(target, src.maxX + pad, src.maxY + pad);
}

function attr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|[\\s/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2]) : undefined;
}

function numAttr(attrs: string, name: string, fallback = 0): number {
  const raw = attr(attrs, name);
  if (raw === undefined) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseNumbers(raw: string): number[] {
  const out: number[] = [];
  const re = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) out.push(Number(m[0]));
  return out;
}

function quadExtrema(b: Bounds, p0: number, p1: number, p2: number, axis: 'x' | 'y'): void {
  const denom = p0 - 2 * p1 + p2;
  if (Math.abs(denom) > 1e-9) {
    const t = (p0 - p1) / denom;
    if (t > 0 && t < 1) {
      const mt = 1 - t;
      const v = mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
      if (axis === 'x') {
        if (v < b.minX) b.minX = v;
        if (v > b.maxX) b.maxX = v;
      } else {
        if (v < b.minY) b.minY = v;
        if (v > b.maxY) b.maxY = v;
      }
    }
  }
}

function cubicExtrema(
  b: Bounds,
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  axis: 'x' | 'y'
): void {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const bCoef = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const roots: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(bCoef) > 1e-9) roots.push(-c / bCoef);
  } else {
    const disc = bCoef * bCoef - 4 * a * c;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      roots.push((-bCoef + s) / (2 * a), (-bCoef - s) / (2 * a));
    }
  }
  for (const t of roots) {
    if (t <= 0 || t >= 1) continue;
    const mt = 1 - t;
    const v =
      mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
    if (axis === 'x') {
      if (v < b.minX) b.minX = v;
      if (v > b.maxX) b.maxX = v;
    } else {
      if (v < b.minY) b.minY = v;
      if (v > b.maxY) b.maxY = v;
    }
  }
}

function addArcBounds(
  b: Bounds,
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number
): void {
  addPoint(b, x1, y1);
  addPoint(b, x2, y2);
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-9 || ry < 1e-9 || (Math.abs(x1 - x2) < 1e-9 && Math.abs(y1 - y2) < 1e-9)) return;

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(den > 0 ? num / den : 0);
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angleBetween = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const cos = Math.max(-1, Math.min(1, len > 0 ? dot / len : 1));
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(cos);
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = angleBetween(1, 0, ux, uy);
  let deltaTheta = angleBetween(ux, uy, vx, vy);
  if (!sweepFlag && deltaTheta > 0) deltaTheta -= 2 * Math.PI;
  else if (sweepFlag && deltaTheta < 0) deltaTheta += 2 * Math.PI;

  const theta2 = theta1 + deltaTheta;
  const minT = Math.min(theta1, theta2);
  const maxT = Math.max(theta1, theta2);

  // Analytical extrema of x(t) and y(t) on the rotated ellipse
  const baseAngles = [
    Math.atan2(-ry * sinPhi, rx * cosPhi),
    Math.atan2(ry * cosPhi, rx * sinPhi),
  ];
  for (const base of baseAngles) {
    for (let k = -4; k <= 4; k++) {
      const t = base + k * Math.PI;
      if (t >= minT && t <= maxT) {
        const px = cx + rx * Math.cos(t) * cosPhi - ry * Math.sin(t) * sinPhi;
        const py = cy + rx * Math.cos(t) * sinPhi + ry * Math.sin(t) * cosPhi;
        addPoint(b, px, py);
      }
    }
  }
}

function pathBounds(d: string): Bounds {
  const b = emptyBounds();
  let i = 0;
  const len = d.length;

  const skipSep = (): void => {
    while (i < len && (d[i] === ' ' || d[i] === '\t' || d[i] === '\n' || d[i] === '\r' || d[i] === ',')) {
      i++;
    }
  };

  const readNumber = (): number => {
    skipSep();
    const start = i;
    if (i < len && (d[i] === '+' || d[i] === '-')) i++;
    let hasDot = false;
    while (i < len && ((d[i] >= '0' && d[i] <= '9') || (!hasDot && d[i] === '.'))) {
      if (d[i] === '.') hasDot = true;
      i++;
    }
    if (i < len && (d[i] === 'e' || d[i] === 'E')) {
      i++;
      if (i < len && (d[i] === '+' || d[i] === '-')) i++;
      while (i < len && d[i] >= '0' && d[i] <= '9') i++;
    }
    return i > start ? Number(d.slice(start, i)) : Number.NaN;
  };

  const readFlag = (): number => {
    skipSep();
    if (i < len && (d[i] === '0' || d[i] === '1')) {
      return d[i++] === '1' ? 1 : 0;
    }
    return Number.NaN;
  };

  const hasMoreNumbers = (): boolean => {
    skipSep();
    if (i >= len) return false;
    const ch = d[i];
    return (ch >= '0' && ch <= '9') || ch === '+' || ch === '-' || ch === '.';
  };

  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCmd = '';
  let lastCtrlX = 0;
  let lastCtrlY = 0;

  while (i < len) {
    skipSep();
    if (i >= len) break;
    let cmd = d[i];
    if (/[a-zA-Z]/.test(cmd)) {
      i++;
    } else if (lastCmd) {
      cmd = lastCmd === 'M' ? 'L' : lastCmd === 'm' ? 'l' : lastCmd;
    } else {
      break;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'Z') {
      cx = sx;
      cy = sy;
      lastCmd = cmd;
      continue;
    }

    let firstPair = true;
    while (firstPair || hasMoreNumbers()) {
      firstPair = false;
      switch (upper) {
        case 'M': {
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(x) || Number.isNaN(y)) break;
          cx = rel ? cx + x : x;
          cy = rel ? cy + y : y;
          if (lastCmd !== 'M' && lastCmd !== 'm') {
            sx = cx;
            sy = cy;
          }
          addPoint(b, cx, cy);
          // Subsequent pairs after M/m are implicit L/l
          lastCmd = cmd;
          cmd = rel ? 'l' : 'L';
          if (hasMoreNumbers()) continue;
          break;
        }
        case 'L': {
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(x) || Number.isNaN(y)) break;
          cx = rel ? cx + x : x;
          cy = rel ? cy + y : y;
          addPoint(b, cx, cy);
          break;
        }
        case 'H': {
          const x = readNumber();
          if (Number.isNaN(x)) break;
          cx = rel ? cx + x : x;
          addPoint(b, cx, cy);
          break;
        }
        case 'V': {
          const y = readNumber();
          if (Number.isNaN(y)) break;
          cy = rel ? cy + y : y;
          addPoint(b, cx, cy);
          break;
        }
        case 'C': {
          const x1 = readNumber();
          const y1 = readNumber();
          const x2 = readNumber();
          const y2 = readNumber();
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(y)) break;
          const ax1 = rel ? cx + x1 : x1;
          const ay1 = rel ? cy + y1 : y1;
          const ax2 = rel ? cx + x2 : x2;
          const ay2 = rel ? cy + y2 : y2;
          const ax = rel ? cx + x : x;
          const ay = rel ? cy + y : y;
          cubicExtrema(b, cx, ax1, ax2, ax, 'x');
          cubicExtrema(b, cy, ay1, ay2, ay, 'y');
          addPoint(b, ax, ay);
          lastCtrlX = ax2;
          lastCtrlY = ay2;
          cx = ax;
          cy = ay;
          break;
        }
        case 'S': {
          const x2 = readNumber();
          const y2 = readNumber();
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(y)) break;
          const prevCubic =
            lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's';
          const ax1 = prevCubic ? 2 * cx - lastCtrlX : cx;
          const ay1 = prevCubic ? 2 * cy - lastCtrlY : cy;
          const ax2 = rel ? cx + x2 : x2;
          const ay2 = rel ? cy + y2 : y2;
          const ax = rel ? cx + x : x;
          const ay = rel ? cy + y : y;
          cubicExtrema(b, cx, ax1, ax2, ax, 'x');
          cubicExtrema(b, cy, ay1, ay2, ay, 'y');
          addPoint(b, ax, ay);
          lastCtrlX = ax2;
          lastCtrlY = ay2;
          cx = ax;
          cy = ay;
          break;
        }
        case 'Q': {
          const x1 = readNumber();
          const y1 = readNumber();
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(y)) break;
          const ax1 = rel ? cx + x1 : x1;
          const ay1 = rel ? cy + y1 : y1;
          const ax = rel ? cx + x : x;
          const ay = rel ? cy + y : y;
          quadExtrema(b, cx, ax1, ax, 'x');
          quadExtrema(b, cy, ay1, ay, 'y');
          addPoint(b, ax, ay);
          lastCtrlX = ax1;
          lastCtrlY = ay1;
          cx = ax;
          cy = ay;
          break;
        }
        case 'T': {
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(y)) break;
          const prevQuad =
            lastCmd === 'Q' || lastCmd === 'q' || lastCmd === 'T' || lastCmd === 't';
          const ax1 = prevQuad ? 2 * cx - lastCtrlX : cx;
          const ay1 = prevQuad ? 2 * cy - lastCtrlY : cy;
          const ax = rel ? cx + x : x;
          const ay = rel ? cy + y : y;
          quadExtrema(b, cx, ax1, ax, 'x');
          quadExtrema(b, cy, ay1, ay, 'y');
          addPoint(b, ax, ay);
          lastCtrlX = ax1;
          lastCtrlY = ay1;
          cx = ax;
          cy = ay;
          break;
        }
        case 'A': {
          const rx = readNumber();
          const ry = readNumber();
          const rot = readNumber();
          const large = readFlag();
          const sweep = readFlag();
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(y)) break;
          const ax = rel ? cx + x : x;
          const ay = rel ? cy + y : y;
          addArcBounds(b, cx, cy, rx, ry, rot, large, sweep, ax, ay);
          cx = ax;
          cy = ay;
          break;
        }
        default:
          break;
      }
      lastCmd = cmd;
      if (upper === 'M') break;
    }
  }
  return b;
}

/** Measure an SVG string's painted ink as `[width / viewBoxHeight, height / viewBoxHeight]`. */
export function measureSvgInk(svg: string): SvgInk {
  const svgTag = /<svg\b([^>]*)>/i.exec(svg);
  const rootAttrs = svgTag?.[1] ?? '';
  const vbRaw = attr(rootAttrs, 'viewBox');
  const vbNums = vbRaw ? parseNumbers(vbRaw) : [];
  const vbX = vbNums.length >= 4 ? vbNums[0] : 0;
  const vbY = vbNums.length >= 4 ? vbNums[1] : 0;
  const vbW = vbNums.length >= 4 ? vbNums[2] : numAttr(rootAttrs, 'width', 24);
  const vbH = vbNums.length >= 4 ? vbNums[3] : numAttr(rootAttrs, 'height', 24);
  if (vbW <= 0 || vbH <= 0) return [1, 1];

  const rootStyle: PaintStyle = {
    stroke: attr(rootAttrs, 'stroke') ?? 'none',
    strokeWidth: numAttr(rootAttrs, 'stroke-width', 1),
  };
  const styleStack: PaintStyle[] = [rootStyle];
  const total = emptyBounds();

  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(svg)) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = m[3];
    const selfClosing = m[4] === '/';

    if (isClose) {
      if (tag === 'g' && styleStack.length > 1) styleStack.pop();
      continue;
    }

    const parent = styleStack[styleStack.length - 1];
    const stroke = attr(attrs, 'stroke') ?? parent.stroke;
    const strokeWidth = numAttr(attrs, 'stroke-width', parent.strokeWidth);

    if (tag === 'g') {
      if (!selfClosing) styleStack.push({ stroke, strokeWidth });
      continue;
    }

    if (attr(attrs, 'display') === 'none' || attr(attrs, 'visibility') === 'hidden') continue;

    const pad = stroke !== 'none' && stroke !== '' ? strokeWidth / 2 : 0;
    const shape = emptyBounds();

    switch (tag) {
      case 'path': {
        const d = attr(attrs, 'd');
        if (d) mergeBounds(shape, pathBounds(d));
        break;
      }
      case 'rect': {
        const x = numAttr(attrs, 'x', 0);
        const y = numAttr(attrs, 'y', 0);
        const w = numAttr(attrs, 'width', 0);
        const h = numAttr(attrs, 'height', 0);
        if (w > 0 && h > 0) {
          addPoint(shape, x, y);
          addPoint(shape, x + w, y + h);
        }
        break;
      }
      case 'circle': {
        const cx = numAttr(attrs, 'cx', 0);
        const cy = numAttr(attrs, 'cy', 0);
        const r = numAttr(attrs, 'r', 0);
        if (r > 0) {
          addPoint(shape, cx - r, cy - r);
          addPoint(shape, cx + r, cy + r);
        }
        break;
      }
      case 'ellipse': {
        const cx = numAttr(attrs, 'cx', 0);
        const cy = numAttr(attrs, 'cy', 0);
        const rx = numAttr(attrs, 'rx', 0);
        const ry = numAttr(attrs, 'ry', 0);
        if (rx > 0 && ry > 0) {
          addPoint(shape, cx - rx, cy - ry);
          addPoint(shape, cx + rx, cy + ry);
        }
        break;
      }
      case 'line': {
        const x1 = numAttr(attrs, 'x1', 0);
        const y1 = numAttr(attrs, 'y1', 0);
        const x2 = numAttr(attrs, 'x2', 0);
        const y2 = numAttr(attrs, 'y2', 0);
        addPoint(shape, x1, y1);
        addPoint(shape, x2, y2);
        break;
      }
      case 'polyline':
      case 'polygon': {
        const pts = parseNumbers(attr(attrs, 'points') ?? '');
        for (let k = 0; k + 1 < pts.length; k += 2) {
          addPoint(shape, pts[k], pts[k + 1]);
        }
        break;
      }
      default:
        break;
    }

    mergeBounds(total, shape, pad);
  }

  if (!Number.isFinite(total.minX)) return [1, 1];
  const minX = Math.max(vbX, total.minX);
  const maxX = Math.min(vbX + vbW, total.maxX);
  const minY = Math.max(vbY, total.minY);
  const maxY = Math.min(vbY + vbH, total.maxY);
  const w = Math.max(0.001, (maxX - minX) / vbH);
  const h = Math.max(0.001, (maxY - minY) / vbH);
  return [Number(w.toFixed(3)), Number(h.toFixed(3))];
}
