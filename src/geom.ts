import { fontFamily, listMarker } from './text-layout-style';
import { fitPlaneFrame, mathToBoard, resizeCoordinatePlane } from './coordinate-plane';
import { fitTrigCircleFrame, resizeTrigonometricCircle } from './trigonometric-circle';
import { fromPlane, isPlaneContent, planeById } from './coordinate-plane-content';
import { isElementLocked } from './element-lock';
import type { TextLayoutStyle } from './types';
import type { Camera, Element, Guide, Handle, HandlePos, ImageEl, PolyEl, Pt, ShapeEl, StrokeEl, TextAlign, TextEl, TextVAlign } from './types';
import { applyLineHandle, lineAABB, lineHandles, lineHitTest, lineNodes, lineWithNodes, orthoPoints } from './line';
import { applySolidParam, solidGeometry, solidHandles } from './solid';
import { widthAt } from './stroke';
import { styledSegments, type TextStyle } from './text-runs';

export interface AABB { x0: number; y0: number; x1: number; y1: number }

let measureCtx: CanvasRenderingContext2D | null = null;
function mctx(): CanvasRenderingContext2D {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!;
  return measureCtx;
}

export const TEXT_FONT = (size: number, bold = false, italic = false, font?: string) =>
  `${italic ? 'italic ' : ''}${bold ? '700 ' : ''}${size}px ${fontFamily(font)}`;

/** Строка текстового блока и смещение её первого символа в `el.text` (нужно для смешанного форматирования). */
export interface TextSpan { text: string; start: number; marker?: string }

/** Ширина куска [from, to) текста блока с учётом фрагментов разного начертания. */
export function measureRange(ctx: CanvasRenderingContext2D, el: TextStyle & TextLayoutStyle & { text: string; size: number }, from: number, to: number): number {
  if (!el.runs) {
    ctx.font = TEXT_FONT(el.size, el.bold, el.italic, el.font);
    return ctx.measureText(el.text.slice(from, to)).width;
  }
  let w = 0;
  for (const seg of styledSegments(el, from, to)) {
    ctx.font = TEXT_FONT(el.size, seg.style.bold, seg.style.italic, el.font);
    w += ctx.measureText(el.text.slice(seg.from, seg.to)).width;
  }
  return w;
}

export function measureSpan(ctx: CanvasRenderingContext2D, el: TextStyle & TextLayoutStyle & { text: string; size: number }, span: TextSpan): number {
  return measureRange(ctx, el, span.start, span.start + span.text.length)
    + (span.marker ? lineWidth(span.marker, el.size, el.bold, el.italic, el.font) : 0);
}

export function textFlowSize(el: TextEl): { w: number; h: number } {
  const spans = textSpans(el);
  const ctx = mctx();
  let w = 0;
  for (const span of spans) w = Math.max(w, span.text || span.marker ? measureSpan(ctx, el, span) : measureRange(ctx, { ...el, text: ' ', runs: undefined }, 0, 1));
  return { w: el.w ?? w, h: spans.length * el.size * 1.25 };
}

export function textSize(el: TextEl): { w: number; h: number } {
  const { w, h } = textFlowSize(el);
  return el.vertical ? { w: h, h: w } : { w, h };
}

export function textLines(el: TextEl): string[] {
  return textSpans(el).map(l => l.text);
}

/** Строки блока (с переносом по ширине, если она задана) вместе со смещениями в тексте. */
export function textSpans(el: TextStyle & TextLayoutStyle & { text: string; size: number; w?: number }): TextSpan[] {
  const result: TextSpan[] = [];
  let pos = 0;
  const paragraphs = el.text.split('\n');
  if (el.w === undefined) {
    for (const [index, par] of paragraphs.entries()) {
      result.push({ text: par, start: pos, ...(el.list && { marker: listMarker(el.list, index) }) });
      pos += par.length + 1;
    }
    return result;
  }
  const ctx = mctx();
  for (const [index, paragraph] of paragraphs.entries()) {
    let marker = listMarker(el.list, index);
    const lineWidthWithMarker = (from: number, to: number) => measureRange(ctx, el, from, to)
      + (marker ? lineWidth(marker, el.size, el.bold, el.italic, el.font) : 0);
    let lineStart = -1; // смещение первого символа строки; -1 — строка пуста
    let end = pos;      // смещение за последним символом строки
    const flush = () => { result.push({ text: lineStart < 0 ? '' : el.text.slice(lineStart, end).trimEnd(), start: lineStart < 0 ? end : lineStart, ...(marker && { marker }) }); lineStart = -1; marker = ''; };
    let at = pos;
    for (const part of paragraph.match(/\s+|\S+/g) || []) {
      const partEnd = at + part.length;
      if (lineStart >= 0 && lineWidthWithMarker(lineStart, partEnd) > el.w && !/^\s+$/.test(part)) flush();
      let i = at;
      for (const char of part) {
        const next = i + char.length;
        if (lineStart >= 0 && lineWidthWithMarker(lineStart, next) > el.w) flush();
        if (lineStart >= 0 || !/\s/.test(char)) { if (lineStart < 0) lineStart = i; end = next; }
        i = next;
      }
      at = partEnd;
    }
    flush();
    pos += paragraph.length + 1;
  }
  return result;
}

export function wrapText(text: string, size: number, maxW: number, bold = false, italic = false): string[] {
  const ctx = mctx();
  ctx.font = TEXT_FONT(size, bold, italic);
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    if (!raw) { out.push(''); continue; }
    let line = '';
    for (const word of raw.split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (ctx.measureText(t).width <= maxW || !line) line = t;
      else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export const STIKY_NOTE_W = 216;
export const STIKY_NOTE_H = 168;
export const STIKY_NOTE_PAD = 14;
export const STIKY_NOTE_FONT = 15;
export const STIKY_NOTE_FOLD = 14;
export const STIKY_NOTE_TEXT_COLOR = '#4a4633';
export const TEXT_SIZE = 24;

/** Ширина строки текста шрифтом size. */
export function lineWidth(text: string, size: number, bold = false, italic = false, font?: string): number {
  const ctx = mctx();
  ctx.font = TEXT_FONT(size, bold, italic, font);
  return ctx.measureText(text).width;
}

// ----- Кегль текста: стрелки в меню выделения ходят по этим значениям -----

export const TEXT_SIZES = [10, 12, 14, 18, 24, 36, 80, 144, 288];
export const TEXT_SIZE_MIN = 6;
export const TEXT_SIZE_MAX = 400;

/** Следующий (dir = 1) или предыдущий кегль из TEXT_SIZES; за крайними значениями — без изменений. */
export function stepTextSize(cur: number, dir: 1 | -1): number {
  if (dir > 0) return TEXT_SIZES.find(s => s > cur) ?? cur;
  return [...TEXT_SIZES].reverse().find(s => s < cur) ?? cur;
}

/** Кегль, набранный вручную: целое число в пределах TEXT_SIZE_MIN…TEXT_SIZE_MAX; иначе — что не так. */
export function parseTextSize(text: string): { size: number } | { error: string } {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*$/.exec(text);
  if (!m) return { error: 'Введите число, например 24' };
  const size = Math.round(Number(m[1].replace(',', '.')));
  if (size < TEXT_SIZE_MIN || size > TEXT_SIZE_MAX) return { error: `Размер - от ${TEXT_SIZE_MIN} до ${TEXT_SIZE_MAX}` };
  return { size };
}

// ----- Надпись внутри фигуры (как в Miro): по центру, кегль уменьшается, пока текст не влезет -----

export const SHAPE_TEXT_MAX = TEXT_SIZE;
export const SHAPE_TEXT_MIN = 6;
export const SHAPE_TEXT_LH = 1.25;
const SHAPE_TEXT_PAD = 8;

/** Фигуры, в которых можно писать: прямоугольник, эллипс, треугольник. */
export function shapeHoldsText(el: Element | null | undefined): el is ShapeEl {
  return !!el && el.type === 'shape' && (el.shape === 'rect' || el.shape === 'ellipse' || el.shape === 'triangle');
}

/**
 * Область надписи без учёта поворота: у прямоугольника — он сам без полей, у эллипса — вписанный
 * прямоугольник, у треугольника — вписанный наибольший (нижняя половина, по центру).
 */
export function shapeTextBox(s: ShapeEl): { x: number; y: number; w: number; h: number } {
  const x0 = Math.min(s.x, s.x + s.w), y0 = Math.min(s.y, s.y + s.h);
  const w = Math.abs(s.w), h = Math.abs(s.h);
  let bx = x0, by = y0, bw = w, bh = h;
  if (s.shape === 'ellipse') {
    bw = w / Math.SQRT2;
    bh = h / Math.SQRT2;
    bx = x0 + (w - bw) / 2;
    by = y0 + (h - bh) / 2;
  } else if (s.shape === 'triangle') {
    bw = w / 2;
    bh = h / 2;
    bx = x0 + w / 4;
    by = y0 + h / 2;
  }
  const pad = Math.min(SHAPE_TEXT_PAD, bw / 8, bh / 8);
  return { x: bx + pad, y: by + pad, w: Math.max(1, bw - pad * 2), h: Math.max(1, bh - pad * 2) };
}

/** Начертание надписи: заданный кегль (нет — подбирается) и жирность с курсивом. */
export interface CaptionFont extends TextLayoutStyle { size?: number; bold?: boolean; italic?: boolean; runs?: TextEl['runs'] }

/**
 * Кегль и строки надписи в области w×h. Кегль задан — только переносим строки;
 * нет — от SHAPE_TEXT_MAX вниз, пока не влезет (не меньше SHAPE_TEXT_MIN).
 */
export function fitShapeText(text: string, w: number, h: number, font: CaptionFont = {}): { size: number; lines: string[]; spans?: TextSpan[]; widths: number[] } {
  const b = !!font.bold, i = !!font.italic;
  let size = font.size ?? SHAPE_TEXT_MAX;
  for (;;) {
    const block = { ...font, text, size, w, color: '' };
    const spans = font.runs || font.font || font.list ? textSpans(block) : undefined;
    const lines = spans ? spans.map(span => span.text) : wrapText(text, size, w, b, i);
    const widths = spans
      ? spans.map(span => measureSpan(mctx(), block, span))
      : lines.map(line => lineWidth(line, size, b, i));
    const fits = lines.length * size * SHAPE_TEXT_LH <= h && widths.every(width => width <= w);
    if (font.size || fits || size <= SHAPE_TEXT_MIN) return { size, lines, spans, widths };
    size = Math.max(SHAPE_TEXT_MIN, size - Math.max(1, Math.round(size * 0.1)));
  }
}

/** Раскладка надписи фигуры (без поворота): область, кегль, строки, межстрочие и выравнивание. */
export interface Caption {
  box: { x: number; y: number; w: number; h: number };
  size: number;
  lines: string[];
  spans?: TextSpan[];
  widths: number[];
  lh: number;
  align: TextAlign;
  valign: TextVAlign;
  /** x опорной точки строк (левый край, середина или правый край области) и верх первой строки. */
  x: number;
  top: number;
}

/** Надпись фигуры s — с её текстом или с text (то, что сейчас набирают в редакторе). */
export function shapeCaption(s: ShapeEl, text = s.text ?? ''): Caption {
  const box = shapeTextBox(s);
  const flow = s.vertical ? { w: box.h, h: box.w } : box;
  const { size, lines, spans, widths } = fitShapeText(text, flow.w, flow.h, {
    size: s.textSize, bold: s.bold, italic: s.italic, runs: s.runs, font: s.font, list: s.list,
  });
  const lh = size * SHAPE_TEXT_LH;
  const align = s.align ?? 'center';
  const valign = s.valign ?? 'middle';
  const x = align === 'left' ? box.x : align === 'right' ? box.x + flow.w : box.x + flow.w / 2;
  const free = flow.h - lines.length * lh;
  const top = valign === 'top' ? box.y : valign === 'bottom' ? box.y + free : box.y + free / 2;
  return { box, size, lines, spans, widths, lh, align, valign, x, top };
}

/** Радиус скругления, который реально помещается в элемент (не больше половины меньшей стороны). */
export function cornerRadius(el: ShapeEl | ImageEl): number {
  return Math.max(0, Math.min(el.radius ?? 0, Math.abs(el.w) / 2, Math.abs(el.h) / 2));
}

/** У картинки есть рамка: задан цвет и ненулевая толщина. */
export function imageFrame(el: ImageEl | Extract<Element, { type: 'coordinatePlane' | 'trigonometricCircle' }>): { color: string; width: number } | null {
  return el.color && (el.width ?? 0) > 0 ? { color: el.color, width: el.width! } : null;
}

export function elementAABB(el: Element): AABB {
  switch (el.type) {
    case 'stroke': {
      const s = el as StrokeEl;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const r = s.width * 0.8; // запас на давление и скругление
      if (s.pts.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
      for (const p of s.pts) {
        if (p.x < x0) x0 = p.x;
        if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.y > y1) y1 = p.y;
      }
      return { x0: x0 - r, y0: y0 - r, x1: x1 + r, y1: y1 + r };
    }
    case 'shape': {
      const s = el as ShapeEl;
      if (s.shape === 'line') return lineAABB(s);
      const x0 = Math.min(s.x, s.x + s.w), y0 = Math.min(s.y, s.y + s.h);
      const x1 = Math.max(s.x, s.x + s.w), y1 = Math.max(s.y, s.y + s.h);
      if (s.rot) {
        // bbox повёрнутого прямоугольника: поворачиваем углы вокруг центра
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const cos = Math.cos(s.rot), sin = Math.sin(s.rot);
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const [px, py] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][]) {
          const rx = cx + (px - cx) * cos - (py - cy) * sin;
          const ry = cy + (px - cx) * sin + (py - cy) * cos;
          bx0 = Math.min(bx0, rx); bx1 = Math.max(bx1, rx);
          by0 = Math.min(by0, ry); by1 = Math.max(by1, ry);
        }
        return { x0: bx0, y0: by0, x1: bx1, y1: by1 };
      }
      return { x0, y0, x1, y1 };
    }
    case 'poly': {
      const s = el as PolyEl;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const r = s.width / 2 + 1;
      for (const p of s.pts) {
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
      return { x0: x0 - r, y0: y0 - r, x1: x1 + r, y1: y1 + r };
    }
    case 'text': {
      const t = textSize(el as TextEl);
      return { x0: el.x, y0: el.y, x1: el.x + t.w, y1: el.y + t.h };
    }
    case 'table':
      return { x0: el.x, y0: el.y, x1: el.x + el.columns.reduce((n, b) => n + b.size, 0), y1: el.y + el.rows.reduce((n, b) => n + b.size, 0) };
    case 'coordinatePlane':
    case 'trigonometricCircle':
    case 'stikyNote':
    case 'task':
      return { x0: el.x, y0: el.y, x1: el.x + el.w, y1: el.y + el.h };
    case 'reactionStamp':
    case 'math':
    case 'image': {
      if (el.rot) {
        const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
        const cos = Math.cos(el.rot), sin = Math.sin(el.rot);
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const [px, py] of [[el.x, el.y], [el.x + el.w, el.y], [el.x + el.w, el.y + el.h], [el.x, el.y + el.h]] as [number, number][]) {
          const rx = cx + (px - cx) * cos - (py - cy) * sin;
          const ry = cy + (px - cx) * sin + (py - cy) * cos;
          bx0 = Math.min(bx0, rx); bx1 = Math.max(bx1, rx);
          by0 = Math.min(by0, ry); by1 = Math.max(by1, ry);
        }
        return { x0: bx0, y0: by0, x1: bx1, y1: by1 };
      }
      return { x0: el.x, y0: el.y, x1: el.x + el.w, y1: el.y + el.h };
    }
    case 'solid': {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of solidGeometry(el).hull) {
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
      const r = el.width / 2 + 1;
      return { x0: x0 - r, y0: y0 - r, x1: x1 + r, y1: y1 + r };
    }
  }
}

export function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Ластик для пера и маркера: стирает у линии (pts, базовая толщина width) всё, что под кругом
 * радиуса r с центром (x, y). Точка стирается, если её след касается круга, — тогда уцелевший
 * край линии доходит ровно до ластика. Отрезки возле круга дробятся, иначе редкие точки длинной
 * прямой стирались бы целиком, до соседних точек.
 * Возвращает уцелевшие куски (ноль, один или несколько); null — круг линию не задел.
 */
export function erasePart(pts: Pt[], width: number, x: number, y: number, r: number): Pt[][] | null {
  const reach = r + widthAt(width, 1) / 2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  if (x < x0 - reach || x > x1 + reach || y < y0 - reach || y > y1 + reach) return null;
  const step = Math.max(r / 3, 0.25);
  const dense: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (distToSeg(x, y, a.x, a.y, b.x, b.y) <= reach) {
      const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step);
      for (let k = 1; k < n; k++) {
        const f = k / n;
        dense.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, p: a.p + (b.p - a.p) * f });
      }
    }
    dense.push(b);
  }
  const pieces: Pt[][] = [];
  let run: Pt[] = [];
  let hit = false;
  for (const p of dense) {
    if (Math.hypot(p.x - x, p.y - y) <= r + widthAt(width, p.p) / 2) {
      hit = true;
      if (run.length > 1) pieces.push(run); // одиночная точка у края — соринка, не оставляем
      run = [];
    } else {
      run.push(p);
    }
  }
  if (!hit) return null;
  if (run.length > 1) pieces.push(run);
  return pieces;
}

/** Попадание точки (координаты сцены) в элемент; tol — допуск в юнитах сцены. */
export function hitTest(el: Element, x: number, y: number, tol: number): boolean {
  switch (el.type) {
    case 'stroke': {
      const s = el as StrokeEl;
      const t = tol + (s.width * 0.8) / 2;
      const pts = s.pts;
      if (pts.length === 1) return Math.hypot(x - pts[0].x, y - pts[0].y) <= t;
      for (let i = 1; i < pts.length; i++) {
        if (distToSeg(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= t) return true;
      }
      return false;
    }
    case 'shape': {
      const s = el as ShapeEl;
      if (s.shape === 'line') return lineHitTest(s, x, y, tol);
      const lx0 = Math.min(s.x, s.x + s.w), ly0 = Math.min(s.y, s.y + s.h);
      const lx1 = Math.max(s.x, s.x + s.w), ly1 = Math.max(s.y, s.y + s.h);
      let px = x, py = y;
      if (s.rot) {
        const cx = (lx0 + lx1) / 2, cy = (ly0 + ly1) / 2;
        const cos = Math.cos(-s.rot), sin = Math.sin(-s.rot);
        const dx = x - cx, dy = y - cy;
        px = cx + dx * cos - dy * sin;
        py = cy + dx * sin + dy * cos;
      }
      if (s.shape === 'rect')
        return px >= lx0 - tol && px <= lx1 + tol && py >= ly0 - tol && py <= ly1 + tol;
      if (s.shape === 'triangle') {
        // равнобедренный: вершина — центр верхней грани, основание — нижняя грань; вся площадь
        if (py < ly0 - tol || py > ly1 + tol) return false;
        const t = ly1 > ly0 ? Math.min(Math.max((py - ly0) / (ly1 - ly0), 0), 1) : 1;
        return Math.abs(px - (lx0 + lx1) / 2) <= t * (lx1 - lx0) / 2 + tol;
      }
      // ellipse: вся площадь (удобнее перемещать)
      const ccx = (lx0 + lx1) / 2, ccy = (ly0 + ly1) / 2;
      const rx = Math.max((lx1 - lx0) / 2, 0.5), ry = Math.max((ly1 - ly0) / 2, 0.5);
      return ((px - ccx) / (rx + tol)) ** 2 + ((py - ccy) / (ry + tol)) ** 2 <= 1;
    }
    case 'poly': {
      const s = el as PolyEl;
      const t = tol + s.width / 2;
      const n = s.pts.length;
      if (n === 1) return Math.hypot(x - s.pts[0].x, y - s.pts[0].y) <= t;
      const last = s.closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const a = s.pts[i], b = s.pts[(i + 1) % n];
        if (distToSeg(x, y, a.x, a.y, b.x, b.y) <= t) return true;
      }
      return s.closed && pointInPoly(x, y, s.pts);
    }
    case 'text': {
      const a = elementAABB(el);
      return x >= a.x0 - tol && x <= a.x1 + tol && y >= a.y0 - tol && y <= a.y1 + tol;
    }
    case 'table': {
      const box = elementAABB(el);
      return x >= box.x0 - tol && x <= box.x1 + tol && y >= box.y0 - tol && y <= box.y1 + tol;
    }
    case 'coordinatePlane':
    case 'trigonometricCircle':
    case 'stikyNote':
    case 'task':
      return x >= el.x - tol && x <= el.x + el.w + tol && y >= el.y - tol && y <= el.y + el.h + tol;
    case 'reactionStamp':
    case 'math':
    case 'image': {
      let px = x, py = y;
      if (el.rot) {
        const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
        const cos = Math.cos(-el.rot), sin = Math.sin(-el.rot);
        const dx = x - cx, dy = y - cy;
        px = cx + dx * cos - dy * sin;
        py = cy + dx * sin + dy * cos;
      }
      return px >= el.x - tol && px <= el.x + el.w + tol && py >= el.y - tol && py <= el.y + el.h + tol;
    }
    case 'solid': {
      // вся проекция тела: удобнее хватать и перемещать
      const hull = solidGeometry(el).hull;
      if (pointInPoly(x, y, hull)) return true;
      const t = tol + el.width / 2;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length];
        if (distToSeg(x, y, a.x, a.y, b.x, b.y) <= t) return true;
      }
      return false;
    }
  }
}
/** Луч с чётным числом пересечений = внутри (для замкнутого контура). */
export function pointInPoly(x: number, y: number, pts: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const ROT_HANDLE_OFF_PX = 13; // отступ ручки поворота от левого верхнего угла по каждой оси, px экрана
const MIN_SHAPE_SIZE = 4;
const MIN_TEXT_SIZE = 6; // наименьший кегль при масштабировании текста за угол
const MIN_STIKY_NOTE_W = 80;
const MIN_STIKY_NOTE_H = 60;
const MIN_TASK_W = 220;
const MIN_TASK_H = 140;
const ROT_SNAP = Math.PI / 45; // ~4°: примагничивание к кратным 45°
const ROT_STEP = Math.PI / 12; // 15°: шаг поворота с Shift

/** Угол поворота: с Shift — строго шагами по 15°, без него — примагничивание к кратным 45°; результат в (-π, π]. */
export function snapRotation(ang: number, stepped = false): number {
  if (stepped) ang = Math.round(ang / ROT_STEP) * ROT_STEP;
  else {
    for (let k = 0; k < 8; k++) {
      const target = (k * Math.PI) / 4;
      let diff = ang - target;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      if (Math.abs(diff) < ROT_SNAP) { ang = target; break; }
    }
  }
  while (ang > Math.PI) ang -= 2 * Math.PI;
  while (ang <= -Math.PI) ang += 2 * Math.PI;
  return ang;
}

/** Видимый шаг сетки при данном зуме (LOD как у рендера). */
export function gridStepFor(zoom: number): number {
  let s = 40;
  while (s * zoom < 18) s *= 4;
  return s;
}

/** Округляет координату к шагу сетки; step <= 0 — без привязки. */
export function snapValue(v: number, step: number): number {
  return step > 0 ? Math.round(v / step) * step : v;
}

/** Ручки редактирования элемента (координаты сцены); zoom нужен для экранных отступов. */
export function elementHandles(el: Element, zoom: number): HandlePos[] {
  switch (el.type) {
    case 'shape': {
      const s = el as ShapeEl;
      if (s.shape === 'line') return lineHandles(s, zoom);
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      const rot = s.rot ?? 0;
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const out: HandlePos[] = [];
      const dirs: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
      for (const [dx, dy] of dirs) {
        const lx = dx * s.w / 2, ly = dy * s.h / 2;
        out.push({ h: { kind: 'resize', dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 }, x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });
      }
      const lx = -s.w / 2 - ROT_HANDLE_OFF_PX / zoom, ly = -s.h / 2 - ROT_HANDLE_OFF_PX / zoom;
      if (!el.planeId) out.push({ h: { kind: 'rotate' }, x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });
      return out;
    }
    case 'poly': {
      const s = el as PolyEl;
      const out: HandlePos[] = s.pts.map((p, i) => ({ h: { kind: 'node', i } as Handle, x: p.x, y: p.y }));
      const n = s.pts.length;
      const last = s.closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const a = s.pts[i], b = s.pts[(i + 1) % n];
        out.push({ h: { kind: 'insert', i }, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      }
      return out;
    }
    case 'text': {
      // боковые ручки меняют ширину блока, угловые — масштабируют текст целиком (кегль и ширину)
      const box = textSize(el);
      const out: HandlePos[] = ([-1, 1] as const).map(dir => el.vertical
        ? { h: { kind: 'resize', dx: 0, dy: dir }, x: el.x + box.w / 2, y: el.y + (dir > 0 ? box.h : 0) }
        : { h: { kind: 'resize', dx: dir, dy: 0 }, x: el.x + (dir > 0 ? box.w : 0), y: el.y + box.h / 2 });
      for (const dy of [-1, 1] as const) {
        for (const dx of [-1, 1] as const) {
          out.push({ h: { kind: 'resize', dx, dy }, x: el.x + (dx > 0 ? box.w : 0), y: el.y + (dy > 0 ? box.h : 0) });
        }
      }
      return out;
    }
    case 'coordinatePlane':
    case 'trigonometricCircle':
    case 'table': return el.locked ? [] : boxHandles(elementAABB(el), zoom, 0);
    case 'stikyNote':
    case 'task': {
      // липкий стикер и задание масштабируются за края и углы, без поворота
      const out: HandlePos[] = [];
      const dirs: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
      for (const [dx, dy] of dirs) {
        out.push({
          h: { kind: 'resize', dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 },
          x: el.x + el.w / 2 + (dx * el.w) / 2,
          y: el.y + el.h / 2 + (dy * el.h) / 2,
        });
      }
      return out;
    }
    case 'reactionStamp':
    case 'math':
    case 'image': {
      // картинка масштабируется и вращается как прямоугольник; страница на холсте — не вращается
      const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
      const rot = el.rot ?? 0;
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const out: HandlePos[] = [];
      const dirs: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
      for (const [dx, dy] of dirs) {
        const lx = (dx * el.w) / 2, ly = (dy * el.h) / 2;
        out.push({ h: { kind: 'resize', dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 }, x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });
      }
      if (el.type === 'image' && el.page) return out;
      const lx = -el.w / 2 - ROT_HANDLE_OFF_PX / zoom, ly = -el.h / 2 - ROT_HANDLE_OFF_PX / zoom;
      out.push({ h: { kind: 'rotate' }, x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });
      return out;
    }
    case 'solid':
      return solidHandles(el);
    default:
      return [];
  }
}

export interface ResizeMods {
  /** Shift/Ctrl: сохранять пропорции (у боковой ручки вторая сторона меняется от середины). */
  proportional?: boolean;
  /** Alt: изменение размера от центра. */
  fromCenter?: boolean;
  /** Shift: поворот шагами по 15°. */
  rotateStep?: boolean;
}

/**
 * Пост-обработка краёв прямоугольника под модификаторы Photoshop:
 * пропорции и/или рост от центра. Края задаются в локальной системе элемента.
 */
function applyResizeMods(
  box: { left: number; right: number; top: number; bottom: number },
  h: Extract<Handle, { kind: 'resize' }>,
  mods: ResizeMods | undefined,
  origW: number,
  origH: number,
  minSize: number,
): void {
  if (!mods) return;
  if (mods.fromCenter) {
    if (h.dx !== 0) {
      // края заданы в локальной системе от центра: box.right/left ≈ позиция курсора
      const half = Math.max(minSize / 2, Math.abs(h.dx > 0 ? box.right : box.left));
      box.left = -half;
      box.right = half;
    }
    if (h.dy !== 0) {
      const half = Math.max(minSize / 2, Math.abs(h.dy > 0 ? box.bottom : box.top));
      box.top = -half;
      box.bottom = half;
    }
  }
  if (mods.proportional && (h.dx !== 0 || h.dy !== 0) && origW > 1e-6 && origH > 1e-6) {
    // угловая ручка — по большему растяжению, боковая — по своей стороне
    const fX = (box.right - box.left) / origW;
    const fY = (box.bottom - box.top) / origH;
    const f = Math.max(h.dx === 0 ? fY : h.dy === 0 ? fX : Math.max(fX, fY), minSize / origW, minSize / origH);
    const nw = origW * f, nh = origH * f;
    // сторона без ручки (у боковой) растёт от середины
    if (mods.fromCenter || h.dx === 0) { box.left = -nw / 2; box.right = nw / 2; }
    else if (h.dx > 0) box.right = box.left + nw;
    else box.left = box.right - nw;
    if (mods.fromCenter || h.dy === 0) { box.top = -nh / 2; box.bottom = nh / 2; }
    else if (h.dy > 0) box.bottom = box.top + nh;
    else box.top = box.bottom - nh;
  }
}

/**
 * Применяет перетаскивание ручки к элементу: возвращает клон с новой геометрией.
 * el — оригинал (без накопления ошибки), pt — позиция курсора в сцене.
 */
export function applyHandle(el: Element, h: Handle, pt: Pt, mods?: ResizeMods, rotateAngle?: number): Element {
  if (el.type === 'shape') {
    const s = el as ShapeEl;
    if (s.shape === 'line' && (h.kind === 'end' || h.kind === 'node' || h.kind === 'segment')) {
      return applyLineHandle(s, h, pt);
    }
    if (h.kind === 'rotate') {
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      const ang0 = rotateAngle !== undefined ? rotateAngle : Math.atan2(pt.y - cy, pt.x - cx) - Math.atan2(-s.h, -s.w);
      const ang = snapRotation(ang0, mods?.rotateStep);
      return { ...s, rot: Math.abs(ang) < 0.002 ? undefined : ang };
    }
    if (h.kind === 'resize') {
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      const rot = s.rot ?? 0;
      const cos = Math.cos(-rot), sin = Math.sin(-rot);
      const dx = pt.x - cx, dy = pt.y - cy;
      const plx = dx * cos - dy * sin; // курсор в локальной системе
      const ply = dx * sin + dy * cos;
      const box = { left: -s.w / 2, right: s.w / 2, top: -s.h / 2, bottom: s.h / 2 };
      if (h.dx < 0) box.left = Math.min(plx, box.right - MIN_SHAPE_SIZE);
      if (h.dx > 0) box.right = Math.max(plx, box.left + MIN_SHAPE_SIZE);
      if (h.dy < 0) box.top = Math.min(ply, box.bottom - MIN_SHAPE_SIZE);
      if (h.dy > 0) box.bottom = Math.max(ply, box.top + MIN_SHAPE_SIZE);
      applyResizeMods(box, h, mods, s.w, s.h, MIN_SHAPE_SIZE);
      const { left, right, top, bottom } = box;
      const nw = right - left, nh = bottom - top;
      // новый центр: сдвиг локального центра нового прямоугольника
      const offx = (left + right) / 2, offy = (top + bottom) / 2;
      const ccos = Math.cos(rot), csin = Math.sin(rot);
      const ncx = cx + offx * ccos - offy * csin;
      const ncy = cy + offx * csin + offy * ccos;
      return { ...s, x: ncx - nw / 2, y: ncy - nh / 2, w: nw, h: nh };
    }
    return s;
  }
  if ((el.type === 'image' || el.type === 'math' || el.type === 'reactionStamp') && (h.kind === 'resize' || h.kind === 'rotate')) {
    if (h.kind === 'rotate') {
      const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
      const ang0 = rotateAngle !== undefined ? rotateAngle : Math.atan2(pt.y - cy, pt.x - cx) - Math.atan2(-el.h, -el.w);
      const ang = snapRotation(ang0, mods?.rotateStep);
      return { ...el, rot: Math.abs(ang) < 0.002 ? undefined : ang };
    }
    const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
    const rot = el.rot ?? 0;
    const cos = Math.cos(-rot), sin = Math.sin(-rot);
    const dx = pt.x - cx, dy = pt.y - cy;
    const plx = dx * cos - dy * sin;
    const ply = dx * sin + dy * cos;
    const box = { left: -el.w / 2, right: el.w / 2, top: -el.h / 2, bottom: el.h / 2 };
    if (h.dx < 0) box.left = Math.min(plx, box.right - MIN_SHAPE_SIZE);
    if (h.dx > 0) box.right = Math.max(plx, box.left + MIN_SHAPE_SIZE);
    if (h.dy < 0) box.top = Math.min(ply, box.bottom - MIN_SHAPE_SIZE);
    if (h.dy > 0) box.bottom = Math.max(ply, box.top + MIN_SHAPE_SIZE);
    applyResizeMods(box, h, mods, el.w, el.h, MIN_SHAPE_SIZE);
    const { left, right, top, bottom } = box;
    const nw = right - left, nh = bottom - top;
    const offx = (left + right) / 2, offy = (top + bottom) / 2;
    const ccos = Math.cos(rot), csin = Math.sin(rot);
    const ncx = cx + offx * ccos - offy * csin;
    const ncy = cy + offx * csin + offy * ccos;
    return { ...el, x: ncx - nw / 2, y: ncy - nh / 2, w: nw, h: nh };
  }
  if (el.type === 'text' && h.kind === 'resize' && h.dx && h.dy) {
    // угловая ручка: масштаб от противоположного угла, кегль и ширина растут пропорционально
    const box = textSize(el);
    const ax = h.dx > 0 ? el.x : el.x + box.w, ay = h.dy > 0 ? el.y : el.y + box.h;
    const fx = (h.dx > 0 ? pt.x - ax : ax - pt.x) / Math.max(box.w, 1e-6);
    const fy = (h.dy > 0 ? pt.y - ay : ay - pt.y) / Math.max(box.h, 1e-6);
    const f = Math.max(Math.max(fx, fy), MIN_TEXT_SIZE / el.size);
    const next: TextEl = { ...el, size: el.size * f };
    if (el.w !== undefined) next.w = el.w * f;
    next.x = h.dx > 0 ? ax : ax - box.w * f;
    next.y = h.dy > 0 ? ay : ay - box.h * f;
    return next;
  }
  if (el.type === 'text' && el.vertical && h.kind === 'resize' && h.dy) {
    const bottom = el.y + textSize(el).h;
    if (h.dy < 0) { const y = Math.min(pt.y, bottom - 24); return { ...el, y, w: bottom - y }; }
    return { ...el, w: Math.max(24, pt.y - el.y) };
  }
  if (el.type === 'text' && h.kind === 'resize' && h.dx) {
    const right = el.x + textSize(el).w;
    if (h.dx < 0) { const x = Math.min(pt.x, right - 24); return { ...el, x, w: right - x }; }
    return { ...el, w: Math.max(24, pt.x - el.x) };
  }
  if (el.type === 'coordinatePlane' && h.kind === 'resize' && !el.locked) {
    const box = resizeBox(elementAABB(el), h, pt, mods);
    return resizeCoordinatePlane(el, fitPlaneFrame(box.x0, box.y0, box.x1, box.y1), mathToBoard(el, { x: 0, y: 0 }));
  }
  if (el.type === 'trigonometricCircle' && h.kind === 'resize' && !el.locked) {
    const box = resizeBox(elementAABB(el), h, pt, mods);
    return resizeTrigonometricCircle(el, fitTrigCircleFrame(box.x0, box.y0, box.x1, box.y1));
  }
  if (el.type === 'table' && h.kind === 'resize') {
    const box = elementAABB(el);
    return scaleElement(el, box, resizeBox(box, h, pt, mods));
  }
  if ((el.type === 'stikyNote' || el.type === 'task') && h.kind === 'resize') {
    // приводим к центровой системе, чтобы модификаторы работали единообразно
    const minW = el.type === 'task' ? MIN_TASK_W : MIN_STIKY_NOTE_W, minH = el.type === 'task' ? MIN_TASK_H : MIN_STIKY_NOTE_H;
    const ncx = el.x + el.w / 2, ncy = el.y + el.h / 2;
    const plx = pt.x - ncx, ply = pt.y - ncy;
    const box = { left: -el.w / 2, right: el.w / 2, top: -el.h / 2, bottom: el.h / 2 };
    if (h.dx < 0) box.left = Math.min(plx, box.right - minW);
    if (h.dx > 0) box.right = Math.max(plx, box.left + minW);
    if (h.dy < 0) box.top = Math.min(ply, box.bottom - minH);
    if (h.dy > 0) box.bottom = Math.max(ply, box.top + minH);
    applyResizeMods(box, h, mods, el.w, el.h, Math.min(minW, minH));
    return { ...el, x: ncx + box.left, y: ncy + box.top, w: box.right - box.left, h: box.bottom - box.top };
  }
  if (el.type === 'solid' && h.kind === 'param') return applySolidParam(el, h.key, pt);
  if (el.type === 'poly' && h.kind === 'node') {
    const pts = el.pts.slice();
    pts[h.i] = { x: pt.x, y: pt.y, p: 0.5 };
    return { ...el, pts };
  }
  return el;
}

/** Отступ рамки выделения от габаритов, px экрана (как у одиночного элемента). */
export const SELECTION_PAD_PX = 4;

/** Ручки общего прямоугольника выделения: углы и середины сторон, при withRotate — и ручка поворота. */
export function boxHandles(box: AABB, zoom: number, padPx = SELECTION_PAD_PX, withRotate = false): HandlePos[] {
  const pad = padPx / zoom;
  const x0 = box.x0 - pad, y0 = box.y0 - pad, x1 = box.x1 + pad, y1 = box.y1 + pad;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const dirs: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  const out: HandlePos[] = dirs.map(([dx, dy]) => ({
    h: { kind: 'resize' as const, dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 },
    x: dx < 0 ? x0 : dx > 0 ? x1 : cx,
    y: dy < 0 ? y0 : dy > 0 ? y1 : cy,
  }));
  if (withRotate) {
    out.push({
      h: { kind: 'rotate' },
      x: x0 - ROT_HANDLE_OFF_PX / zoom,
      y: y0 - ROT_HANDLE_OFF_PX / zoom,
    });
  }
  return out;
}

/** Можно ли повернуть элемент в составе множественного выделения. */
export function canRotateInGroup(el: Element): boolean {
  if (isElementLocked(el)) return false;
  switch (el.type) {
    case 'shape':
      return !el.planeId;
    case 'image':
      return !el.page;
    case 'math':
    case 'reactionStamp':
      return true;
    default:
      return false;
  }
}

function normalizeRotation(ang: number): number | undefined {
  let a = ang;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return Math.abs(a) < 0.002 ? undefined : a;
}

/**
 * Поворачивает элемент вокруг точки (cx, cy) на угол delta (в радианах, по часовой на холсте).
 * Неповорачиваемые элементы возвращаются без изменений по исходной ссылке.
 */
export function rotateElementAround(el: Element, cx: number, cy: number, delta: number): Element {
  if (!canRotateInGroup(el)) return el;
  if (Math.abs(delta) < 1e-9) return el;
  const cos = Math.cos(delta);
  const sin = Math.sin(delta);
  const rotPt = (px: number, py: number) => ({
    x: cx + (px - cx) * cos - (py - cy) * sin,
    y: cy + (px - cx) * sin + (py - cy) * cos,
  });
  if (el.type === 'shape' && el.shape === 'line') {
    const ortho = el.lineCurve === 'ortho';
    const nodes = (ortho ? orthoPoints(el) : lineNodes(el)).map(p => rotPt(p.x, p.y));
    const next = lineWithNodes(el, nodes);
    if (ortho) {
      const angle = Math.atan2(Math.sin((el.orthoAngle ?? 0) + delta), Math.cos((el.orthoAngle ?? 0) + delta));
      if (Math.abs(angle) < 1e-10) delete next.orthoAngle;
      else next.orthoAngle = angle;
    }
    return next;
  }
  if (el.type === 'shape' || el.type === 'image' || el.type === 'math' || el.type === 'reactionStamp') {
    const c = rotPt(el.x + el.w / 2, el.y + el.h / 2);
    const rot = normalizeRotation((el.rot ?? 0) + delta);
    const next = { ...el, x: c.x - el.w / 2, y: c.y - el.h / 2 };
    if (rot === undefined) delete next.rot;
    else next.rot = rot;
    return next;
  }
  return el;
}

/** Новый прямоугольник выделения после перетаскивания ручки: края и модификаторы как у элемента. */
export function resizeBox(
  box: AABB,
  h: Extract<Handle, { kind: 'resize' }>,
  pt: Pt,
  mods?: ResizeMods,
  minSize = MIN_SHAPE_SIZE,
): AABB {
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
  const w = box.x1 - box.x0, hgt = box.y1 - box.y0;
  const inner = { left: -w / 2, right: w / 2, top: -hgt / 2, bottom: hgt / 2 };
  if (h.dx < 0) inner.left = Math.min(pt.x - cx, inner.right - minSize);
  if (h.dx > 0) inner.right = Math.max(pt.x - cx, inner.left + minSize);
  if (h.dy < 0) inner.top = Math.min(pt.y - cy, inner.bottom - minSize);
  if (h.dy > 0) inner.bottom = Math.max(pt.y - cy, inner.top + minSize);
  applyResizeMods(inner, h, mods, w, hgt, minSize);
  return { x0: cx + inner.left, y0: cy + inner.top, x1: cx + inner.right, y1: cy + inner.bottom };
}

/**
 * Масштабирует элемент из прямоугольника from в to. Толщины и кегли берут средний
 * масштаб, чтобы сильное растяжение по одной оси не делало линии непомерно толстыми.
 */
export function scaleElement(el: Element, from: AABB, to: AABB): Element {
  const fw = from.x1 - from.x0, fh = from.y1 - from.y0;
  const sx = fw > 1e-6 ? (to.x1 - to.x0) / fw : 1;
  const sy = fh > 1e-6 ? (to.y1 - to.y0) / fh : 1;
  const mx = (x: number) => to.x0 + (x - from.x0) * sx;
  const my = (y: number) => to.y0 + (y - from.y0) * sy;
  const s = Math.sqrt(sx * sy) || 1;
  switch (el.type) {
    case 'stroke':
      return { ...el, width: Math.max(0.25, el.width * s), pts: el.pts.map(p => ({ x: mx(p.x), y: my(p.y), p: p.p })) };
    case 'poly':
      return { ...el, width: Math.max(0.25, el.width * s), pts: el.pts.map(p => ({ x: mx(p.x), y: my(p.y), p: p.p })) };
    case 'shape': {
      const nw = el.w * sx, nh = el.h * sy;
      const ncx = mx(el.x + el.w / 2), ncy = my(el.y + el.h / 2);
      const next: ShapeEl = { ...el, x: ncx - nw / 2, y: ncy - nh / 2, w: nw, h: nh };
      if (el.pts) next.pts = el.pts.map(p => ({ x: p.x * sx, y: p.y * sy }));
      if (el.textSize) next.textSize = Math.max(1, el.textSize * sy);
      if (el.radius) next.radius = el.radius * Math.min(sx, sy);
      return next;
    }
    case 'text': {
      const next: TextEl = { ...el, x: mx(el.x), y: my(el.y), size: Math.max(1, el.size * (el.vertical ? sx : sy)) };
      if (el.w !== undefined) next.w = el.w * (el.vertical ? sy : sx);
      return next;
    }
    case 'table': {
      return { ...el, x: mx(el.x), y: my(el.y), rows: el.rows.map(b => ({ ...b, size: b.size * sy })), columns: el.columns.map(b => ({ ...b, size: b.size * sx })) };
    }
    case 'coordinatePlane': {
      if (el.locked) return el;
      const left = mx(el.x), top = my(el.y);
      const frame = fitPlaneFrame(left, top, mx(el.x + el.w), my(el.y + el.h));
      return resizeCoordinatePlane(el, frame, mathToBoard(el, { x: 0, y: 0 }));
    }
    case 'trigonometricCircle': {
      if (el.locked) return el;
      const left = mx(el.x), top = my(el.y);
      const frame = fitTrigCircleFrame(left, top, mx(el.x + el.w), my(el.y + el.h));
      return resizeTrigonometricCircle(el, frame);
    }
    case 'stikyNote':
    case 'reactionStamp':
    case 'task': {
      const nw = el.w * sx, nh = el.h * sy;
      const ncx = mx(el.x + el.w / 2), ncy = my(el.y + el.h / 2);
      return { ...el, x: ncx - nw / 2, y: ncy - nh / 2, w: nw, h: nh };
    }
    case 'math': {
      const nw = el.w * s, nh = el.h * s;
      return { ...el, x: mx(el.x + el.w / 2) - nw / 2, y: my(el.y + el.h / 2) - nh / 2, w: nw, h: nh };
    }
    case 'image': {
      const nw = el.w * sx, nh = el.h * sy;
      const ncx = mx(el.x + el.w / 2), ncy = my(el.y + el.h / 2);
      const next: ImageEl = { ...el, x: ncx - nw / 2, y: ncy - nh / 2, w: nw, h: nh };
      if (el.radius) next.radius = el.radius * Math.min(sx, sy);
      return next;
    }
    case 'solid': {
      // якорь у тел не совпадает с центром габаритов: двигаем к центру новой рамки
      const old = elementAABB(el);
      const ox = (old.x0 + old.x1) / 2, oy = (old.y0 + old.y1) / 2;
      return {
        ...el,
        x: el.x + (mx(ox) - ox),
        y: el.y + (my(oy) - oy),
        w: el.w * sx,
        d: el.d * s,
        h: el.h * sy,
        width: Math.max(0.25, el.width * s),
      };
    }
  }
}

/** Вставляет узел в ребро i (перед i+1) ломаной; возвращает клон. */
export function insertPolyNode(el: PolyEl, i: number, pt: Pt): PolyEl {
  const pts = el.pts.slice();
  pts.splice(i + 1, 0, { x: pt.x, y: pt.y, p: 0.5 });
  return { ...el, pts };
}

/** Удаляет узел i ломаной (сохраняя минимум вершин); null — удалять нельзя. */
export function removePolyNode(el: PolyEl, i: number): PolyEl | null {
  const min = el.closed ? 3 : 2;
  if (el.pts.length <= min) return null;
  return { ...el, pts: el.pts.filter((_, k) => k !== i) };
}

/** Сдвиг элемента на (dx, dy) в координатах сцены. */
export function translateElement(el: Element, dx: number, dy: number): Element {
  if (el.type === 'stroke' || el.type === 'poly') {
    return { ...el, pts: el.pts.map(p => ({ x: p.x + dx, y: p.y + dy, p: p.p })) };
  }
  if (el.type === 'coordinatePlane') {
    const x = el.x + dx, y = el.y + dy;
    return { ...el, ...fitPlaneFrame(x, y, x + el.w, y + el.h), w: el.w, h: el.h };
  }
  if (el.type === 'trigonometricCircle') {
    const x = el.x + dx, y = el.y + dy;
    return { ...el, ...fitTrigCircleFrame(x, y, x + el.w, y + el.h), w: el.w, h: el.h };
  }
  return { ...el, x: el.x + dx, y: el.y + dy };
}

export function aabbUnion(a: AABB, b: AABB): AABB {
  return {
    x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1),
  };
}

export function aabbIntersects(a: AABB, b: AABB): boolean {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
}

export function visibleElementBox(el: Element, elements: readonly Element[]): AABB | null {
  if (!isPlaneContent(el)) return elementAABB(el);
  const plane = planeById(elements, el.planeId);
  if (!plane) return null;
  const a = elementAABB(fromPlane(el, elements));
  const b = elementAABB(plane);
  if (!aabbIntersects(a, b)) return null;
  return { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) };
}

// ----- Направляющие выравнивания (как в Miro и Figma) -----

/** Опорные линии рамки по оси: оба края и центр. */
export function boxAnchors(b: AABB, axis: 'x' | 'y'): number[] {
  return axis === 'x' ? [b.x0, (b.x0 + b.x1) / 2, b.x1] : [b.y0, (b.y0 + b.y1) / 2, b.y1];
}

/**
 * Сдвиг по оси (по модулю не больше tol), совмещающий одно из values (опорные линии того, что тянут)
 * с ближайшей опорной линией соседей; null — рядом ничего нет.
 */
export function alignShift(values: number[], others: AABB[], axis: 'x' | 'y', tol: number): number | null {
  let best: number | null = null;
  for (const o of others) {
    for (const t of boxAnchors(o, axis)) {
      for (const v of values) {
        const d = t - v;
        if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
  }
  return best;
}

/**
 * Направляющие через совпавшие (с точностью eps) опорные линии: values — линии того, что тянут (его рамка — box),
 * линия идёт от box до каждого совпавшего соседа; совпадения на одной линии сливаются в одну.
 */
export function alignGuides(box: AABB, values: number[], others: AABB[], axis: 'x' | 'y', eps: number): Guide[] {
  const out: Guide[] = [];
  for (const o of others) {
    for (const t of boxAnchors(o, axis)) {
      if (!values.some(v => Math.abs(v - t) <= eps)) continue;
      const from = axis === 'x' ? Math.min(box.y0, o.y0) : Math.min(box.x0, o.x0);
      const to = axis === 'x' ? Math.max(box.y1, o.y1) : Math.max(box.x1, o.x1);
      const same = out.find(g => Math.abs(g.at - t) <= eps);
      if (same) {
        same.from = Math.min(same.from, from);
        same.to = Math.max(same.to, to);
      } else {
        out.push({ axis, at: t, from, to });
      }
    }
  }
  return out;
}

/**
 * Камера окна демонстрации: область сцены, видимая в основном холсте (mainW×mainH),
 * целиком и по центру окна w×h — лишнее по краям добирается соседней частью доски.
 */
export function presentCamera(cam: Camera, mainW: number, mainH: number, w: number, h: number): Camera {
  const zoom = cam.zoom * Math.min(w / mainW, h / mainH);
  return {
    x: cam.x + mainW / cam.zoom / 2 - w / zoom / 2,
    y: cam.y + mainH / cam.zoom / 2 - h / zoom / 2,
    zoom,
  };
}

/** Поля вокруг содержимого в превью страницы на холсте — как у «Показать всё» (fitContent). */
const LINK_VIEW_PAD = 80;
/** Меньше этого превью не приближает: точка на пустой странице не растягивается на весь экран. */
const LINK_VIEW_MIN_W = 640;
const LINK_VIEW_MIN_H = 400;

/**
 * Какую область страницы показывает её превью на холсте с соотношением сторон aspect:
 * всё содержимое с полями по центру (пустая — вокруг начала координат), не меньше минимума.
 * При переходе на страницу она встаёт на экран ровно так же — поэтому переход бесшовный.
 */
export function pageLinkView(elements: readonly Element[], aspect: number): AABB {
  let cx = 0, cy = 0, w = 0, h = 0;
  if (elements.length > 0) {
    const bb = elements.map(elementAABB).reduce(aabbUnion);
    cx = (bb.x0 + bb.x1) / 2;
    cy = (bb.y0 + bb.y1) / 2;
    w = bb.x1 - bb.x0 + LINK_VIEW_PAD * 2;
    h = bb.y1 - bb.y0 + LINK_VIEW_PAD * 2;
  }
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : LINK_VIEW_MIN_W / LINK_VIEW_MIN_H;
  const vw = Math.max(w, h * a, LINK_VIEW_MIN_W, LINK_VIEW_MIN_H * a);
  const vh = vw / a;
  return { x0: cx - vw / 2, y0: cy - vh / 2, x1: cx + vw / 2, y1: cy + vh / 2 };
}
