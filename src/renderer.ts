import type { TextLayoutStyle } from './types';
import { drawReactionStamp } from './reaction-stamp';
import { drawTable } from './tables/render';
import { createCoordinatePlane, fitPlaneFrame } from './coordinate-plane';
import { createTrigonometricCircle, fitTrigCircleFrame } from './trigonometric-circle';
import { drawTrigonometricCircle, trigRequiredMathKeys } from './trigonometric-circle-render';
import {
  hasTrigPlayback,
  onTrigPlaybackChange,
  trigPlaybackSnapshot,
} from './trigonometric-circle-playback';
import { graphExpressionResource } from './coordinate-plane-graph-render';
import { hasPlanePlayback, onPlanePlaybackChange, planePlaybackSnapshot } from './coordinate-plane-playback';
import { preparePlanePoints } from './coordinate-plane-point-render';
import { drawCoordinatePlane, planeLegendGraphs, planeLegendLayout, type PlaneDropPreview } from './coordinate-plane-render';
import { fromPlane, isPlaneContent, planeById, planeLayerOrder, type PlaneHostEl } from './coordinate-plane-content';
import { isElementLocked } from './element-lock';
import type { Camera, CoordinatePlaneEl, CoordinatePlaneGraph, Element, GridMode, ImageEl, LaserPt, MathEl, Page, PolyEl, Pt, ShapeEl, SolidEl, TaskEl, TrigonometricCircleEl } from './types';
import { inkMorphFrame, prepareInkMorph } from './ink-morph';
import { EXAM_LABELS, SUBJECT_LABELS, TASK_FOOT_H, TASK_HEAD_H, TASK_H, TASK_STATUS_LABEL, TASK_W, taskCardTitle, taskFipiSource, taskStatus } from './task-element';
import { foreignSelections, readOnly } from './collab';
import { mySelectionColor } from './profile';
import { ROW_H, ITEM_GAP, MORE_W, commentWidth, layoutAnnotRows, pillWidth } from './annotations';
import { showComments, showReactions } from './annot-prefs';
import { notePerson } from './note-people';
import {
  type AABB, type Caption, boxHandles, cornerRadius, elementAABB, elementHandles, imageFrame, pageLinkView, presentCamera, shapeCaption, visibleElementBox,
  shapeHoldsText, wrapText, textSpans, measureSpan, textFlowSize, TEXT_FONT, STIKY_NOTE_PAD, STIKY_NOTE_FONT, STIKY_NOTE_FOLD, STIKY_NOTE_TEXT_COLOR,
} from './geom';
import { ribbonPath, trimStrokeStart } from './stroke';
import {
  type CapGeometry,
  curveCubicSegments,
  lineAABB,
  lineCapsGeometry,
  lineCurveOf,
  lineDashOf,
  lineDashPattern,
  lineNodes,
  lineSampledPath,
  orthoCornerGeometry,
  orthoPoints,
  trimLinePolyline,
} from './line';
import { styledSegments, type TextStyle } from './text-runs';
import { fitSolid, solidGeometry, type SolidPrim } from './solid';
import { FADE_STROKE_DELAY_MS, state } from './state';
import { drawMathLayer, drawMathPicture } from './math/layer';
import { createMathPictures } from './math/typeset';
import { createRenderImages } from './render-images';
import type { TaskIllustration } from './task-illustration';
import { ERASER_PATHS, ERASER_TIP } from './icons';
import { eraserRadius, eraserSettled } from './eraser-size';
import { SpatialIndex } from './spatial-index';
import { atRest, clamp, reduceMotion, S, spring, step, type Spring } from './motion';

const { imageOf, imageEpoch, imagesLoaded: bitmapImagesLoaded, invalidateImages } = createRenderImages(requestRender);
export const mathPicture = createMathPictures(() => { invalidateImages(); requestRender(); });
const trigMathPicture = createMathPictures(() => { invalidateImages(); requestRender(); }, 320);
const trigPicture = (latex: string, color: string) => trigMathPicture(latex, color).ready;
let highlightedTrigId: string | null = null;
export function setTrigPointHighlight(id: string | null): void {
  if (highlightedTrigId === id) return;
  highlightedTrigId = id;
  mainCache.invalidate();
  requestRender();
}
export { imageEpoch };
function refreshGraphResources(): void {
  invalidateImages();
  requestRender();
}

let graphPreview: { plane: Extract<Element, { type: 'coordinatePlane' }>; replacement: Element } | undefined;
let planeDropPreview: PlaneDropPreview | undefined;
let formulaMovePreview: { source: MathEl; moved: MathEl } | undefined;
let legendResize: { plane: CoordinatePlaneEl; scale: number } | undefined;

export function setPlaneLegendResize(preview?: typeof legendResize): void {
  legendResize = preview;
  mainCache.invalidate();
  requestRender();
}
export function setPlaneGraphPreview(plane?: Extract<Element, { type: 'coordinatePlane' }>, replacement?: Element): void {
  if (graphPreview?.plane === plane && graphPreview?.replacement === replacement) return;
  graphPreview = plane && replacement ? { plane, replacement } : undefined;
  mainCache.invalidate();
  requestRender();
}

export function planeGraphPreviewActive(el: Element): boolean {
  return graphPreview?.plane === el;
}

export function setPlaneDropPreview(next?: PlaneDropPreview): void {
  if (next?.id === planeDropPreview?.id && next?.outline === planeDropPreview?.outline
    && next?.graph === planeDropPreview?.graph) return;
  planeDropPreview = next;
  mainCache.invalidate(true);
  requestRender();
}

export function setFormulaMovePreview(source?: MathEl, moved?: MathEl): void {
  if (source && moved && formulaMovePreview?.source === source
    && formulaMovePreview.moved.x === moved.x && formulaMovePreview.moved.y === moved.y) return;
  if (!formulaMovePreview && (!source || !moved)) return;
  formulaMovePreview = source && moved ? { source, moved } : undefined;
  mainCache.invalidate(true);
  requestRender();
}

function withFormulaMove(el: Element): Element {
  return formulaMovePreview?.source === el ? formulaMovePreview.moved : el;
}

const formulaResources = new WeakMap<Element, ReturnType<typeof mathPicture>>();
const legendResources = new WeakMap<CoordinatePlaneGraph, ReturnType<typeof mathPicture>>();

function legendFormulaResource(graph: CoordinatePlaneGraph) {
  let resource = legendResources.get(graph);
  if (!resource) {
    resource = mathPicture(graph.latex, '#1f2329');
    legendResources.set(graph, resource);
  }
  return resource;
}

const legendPicture = (graph: CoordinatePlaneGraph) => legendFormulaResource(graph).ready;

export function coordinatePlaneLegendLayout(plane: CoordinatePlaneEl, zoom: number) {
  return planeLegendLayout(plane, zoom, legendPicture);
}

function formulaResource(el: Extract<Element, { type: 'math' }>) {
  let resource = formulaResources.get(el);
  if (!resource) {
    resource = mathPicture(el.latex, el.color);
    formulaResources.set(el, resource);
  }
  return resource;
}

export function imagesLoaded(els: readonly Element[], includePlanePoints = false): Promise<void> | null {
  const pending: Promise<unknown>[] = [];
  const images = bitmapImagesLoaded(els);
  if (images) pending.push(images);
  for (const el of els) {
    if (el.type === 'coordinatePlane') {
      const points = includePlanePoints && preparePlanePoints(el);
      if (points) pending.push(points);
      for (const graph of planeLegendGraphs(el)) {
        const resource = legendFormulaResource(graph);
        if (!resource.ready) pending.push(resource.promise.catch(() => undefined));
      }
      for (const graph of el.graphs ?? []) {
        if (!graph.visible) continue;
        const resource = graphExpressionResource(graph.latex);
        if (!resource.result) pending.push(resource.promise);
      }
    }
    if (el.type === 'trigonometricCircle') {
      for (const [latex, color] of trigRequiredMathKeys(el)) {
        const resource = trigMathPicture(latex, color);
        if (!resource.ready) pending.push(resource.promise.catch(() => undefined));
      }
    }
    if (el.type !== 'math') continue;
    const resource = formulaResource(el);
    if (!resource.ready) pending.push(resource.promise.catch(() => undefined));
  }
  return pending.length ? Promise.all(pending).then(() => undefined) : null;
}

interface ElCacheEntry {
  aabb: { x0: number; y0: number; x1: number; y1: number };
  path: Path2D | null;
  lines: string[] | null;
  /** Надпись фигуры, разложенная по строкам с подобранным кеглем. */
  fit: Caption | null;
}

// Элементы иммутабельны: кэш живёт столько же, сколько объект элемента.
let elCache = new WeakMap<Element, ElCacheEntry>();

function cacheOf(el: Element): ElCacheEntry {
  let c = elCache.get(el);
  if (!c) {
    c = { aabb: elementAABB(el), path: null, lines: null, fit: null };
    if (el.type === 'stroke') c.path = ribbonPath(el.pts, el.width);
    if (el.type === 'stikyNote') c.lines = wrapText(el.text, STIKY_NOTE_FONT, el.w - STIKY_NOTE_PAD * 2);
    if (el.type === 'task') c.lines = wrapText(el.statementMd, TASK_FONT, Math.max(1, el.w - TASK_PAD * 2));
    if (shapeHoldsText(el) && el.text) c.fit = shapeCaption(el);
    elCache.set(el, c);
  }
  return c;
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

const HIGHLIGHTER_ALPHA = 0.42;
const GRID_STEP = 40; // юниты сцены
const LASER_TTL = 700; // мс жизни точки следа указки
const LASER_R = 4.5; // полуширина следа у головы, px экрана
const LASER_COLOR = '#ff2d2d'; // цвет указки по умолчанию
const FADE_STROKE_ANIMATION_MS = { off: 0, normal: 650, enhanced: 280 };
let fadeRenderTimer: number | undefined;
const FLASH_MS = 1400; // мс подсветки контура
const FLASH_IN = 140;
const FLASH_OUT = 600;
const FLASH_COLOR = '#ff9f1c';
const FLASH_R = 4; // толщина контура подсветки, px экрана
const GUIDE_COLOR = '#f2357b';

function drawGrid(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, mode: GridMode, labels = true): void {
  const z = cam.zoom;
  let step = GRID_STEP;
  while (step * z < 18) step *= 4; // LOD: не рисуем чаще ~18px на экране
  const isMinor = step === GRID_STEP;
  if (mode === 'dots') {
    ctx.fillStyle = isMinor ? '#c9cfd9' : '#d8dde5';
    const r = isMinor ? 1.2 : 1.6;
    const d = r * 2;
    const sx0 = ((cam.x % step) + step) % step;
    const sy0 = ((cam.y % step) + step) % step;
    for (let sx = (sx0 - step) * z; sx < w; sx += step * z) {
      if (sx < -d) continue;
      for (let sy = (sy0 - step) * z; sy < h; sy += step * z) {
        if (sy < -d) continue;
        ctx.fillRect(sx - r, sy - r, d, d);
      }
    }
    return;
  }
  // square: тонкие минорные + чуть темнее мажорные каждые 5 шагов
  ctx.beginPath();
  const sx0 = Math.floor(cam.x / step) * step;
  const sy0 = Math.floor(cam.y / step) * step;
  for (let x = sx0; x <= cam.x + w / z; x += step) {
    const sx = (x - cam.x) * z;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, h);
  }
  for (let y = sy0; y <= cam.y + h / z; y += step) {
    const sy = (y - cam.y) * z;
    ctx.moveTo(0, sy);
    ctx.lineTo(w, sy);
  }
  ctx.strokeStyle = isMinor ? '#eef0f4' : '#e8ebf1';
  ctx.lineWidth = 1;
  ctx.stroke();
  const major = step * 5;
  if (major * z > 40) {
    ctx.beginPath();
    const mx0 = Math.floor(cam.x / major) * major;
    const my0 = Math.floor(cam.y / major) * major;
    for (let x = mx0; x <= cam.x + w / z; x += major) {
      const sx = (x - cam.x) * z;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = my0; y <= cam.y + h / z; y += major) {
      const sy = (y - cam.y) * z;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.strokeStyle = '#dfe3ea';
    ctx.stroke();
  }
  if (mode === 'coord') drawCoordAxes(ctx, cam, w, h, labels);
}

/** Оси координат через сцену (0,0): линии, стрелки, риски, подписи. */
function drawCoordAxes(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, labels: boolean): void {
  const z = cam.zoom;
  const ox = (0 - cam.x) * z; // экранная позиция оси Y (сцена x=0)
  const oy = (0 - cam.y) * z; // экранная позиция оси X (сцена y=0)
  const yVisible = ox >= -20 && ox <= w + 20;
  const xVisible = oy >= -20 && oy <= h + 20;
  if (!yVisible && !xVisible) return;
  ctx.strokeStyle = '#8a94a3';
  ctx.fillStyle = '#8a94a3';
  ctx.lineWidth = 1.5;
  ctx.font = '12px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  // стрелки на концах видимых осей
  const arrow = (x: number, y: number, dx: number, dy: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - dx * 9 - dy * 4, y - dy * 9 + dx * 4);
    ctx.lineTo(x - dx * 9 + dy * 4, y - dy * 9 - dx * 4);
    ctx.closePath();
    ctx.fill();
  };
  if (yVisible) {
    ctx.beginPath();
    ctx.moveTo(ox, 0);
    ctx.lineTo(ox, h);
    ctx.stroke();
    arrow(ox, 0, 0, -1);
    ctx.fillText('y', ox + 6, 12);
  }
  if (xVisible) {
    ctx.beginPath();
    ctx.moveTo(0, oy);
    ctx.lineTo(w, oy);
    ctx.stroke();
    arrow(w, oy, 1, 0);
    ctx.fillText('x', w - 10, oy - 6);
  }
  if (xVisible && yVisible) ctx.fillText('0', ox - 12, oy + 14);
  // риски: шаг подстраивается под зум (LOD)
  ctx.lineWidth = 1;
  ctx.beginPath();
  let tstep = GRID_STEP;
  while (tstep * z < 18) tstep *= 4;
  const tx0 = Math.ceil(cam.x / tstep) * tstep;
  for (let x = tx0; x <= cam.x + w / z; x += tstep) {
    if (x === 0) continue;
    const sx = (x - cam.x) * z;
    ctx.moveTo(sx, oy - 3);
    ctx.lineTo(sx, oy + 3);
  }
  const ty0 = Math.ceil(cam.y / tstep) * tstep;
  for (let y = ty0; y <= cam.y + h / z; y += tstep) {
    if (y === 0) continue;
    const sy = (y - cam.y) * z;
    ctx.moveTo(ox - 3, sy);
    ctx.lineTo(ox + 3, sy);
  }
  ctx.stroke();
  // числовые деления в математических единицах (клетка = 1):
  // наименьший удобочитаемый шаг, минимум 0.25 единицы (четверть клетки)
  if (!labels) return;
  let lstep = GRID_STEP / 4; // 0.25 единицы
  while (lstep * z < 34 && lstep < GRID_STEP * 4096) lstep *= 2;
  const fmt = (v: number): string => {
    const n = v / GRID_STEP;
    if (Number.isInteger(n)) return String(n);
    return String(Math.round(n * 100) / 100);
  };
  ctx.font = '11px "Segoe UI", system-ui, sans-serif';
  if (xVisible) {
    const lx0 = Math.ceil(cam.x / lstep) * lstep;
    for (let x = lx0; x <= cam.x + w / z; x += lstep) {
      if (x === 0) continue;
      const sx = (x - cam.x) * z;
      ctx.fillText(fmt(x), sx + 3, oy + 14);
    }
  }
  if (yVisible) {
    ctx.textAlign = 'right';
    const ly0 = Math.ceil(cam.y / lstep) * lstep;
    for (let y = ly0; y <= cam.y + h / z; y += lstep) {
      if (y === 0) continue;
      const sy = (y - cam.y) * z;
      // ось Y в математике смотрит вверх, а экранная — вниз: выше оси X положительные значения
      ctx.fillText(fmt(-y), ox - 5, sy + 4);
    }
    ctx.textAlign = 'left';
  }
}

/** Поворот фигуры вокруг её центра (вызывающий делает save/restore). */
function rotateShape(ctx: CanvasRenderingContext2D, el: ShapeEl, rot: number): void {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.translate(-cx, -cy);
}

let lineOffscreen: HTMLCanvasElement | null = null;

function traceLineShaft(ctx: CanvasRenderingContext2D, el: ShapeEl, trimStart: number, trimEnd: number): boolean {
  if (trimStart > 0 || trimEnd > 0) {
    const trimmed = trimLinePolyline(lineSampledPath(el), trimStart, trimEnd);
    if (trimmed.length < 2) return false;
    ctx.moveTo(trimmed[0].x, trimmed[0].y);
    for (let i = 1; i < trimmed.length; i++) ctx.lineTo(trimmed[i].x, trimmed[i].y);
    return true;
  }
  const curve = lineCurveOf(el);
  if (curve === 'straight') {
    const nodes = lineNodes(el);
    if (nodes.length < 2) return false;
    ctx.moveTo(nodes[0].x, nodes[0].y);
    for (let i = 1; i < nodes.length; i++) ctx.lineTo(nodes[i].x, nodes[i].y);
    return true;
  }
  if (curve === 'curve') {
    const segs = curveCubicSegments(lineNodes(el));
    if (segs.length === 0) return false;
    ctx.moveTo(segs[0].p0.x, segs[0].p0.y);
    for (const s of segs) ctx.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.p3.x, s.p3.y);
    return true;
  }
  const pts = orthoPoints(el);
  if (pts.length < 2) return false;
  const corners = orthoCornerGeometry(pts, el.width);
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const corner = corners[i];
    if (corner) ctx.arcTo(corner.vertex.x, corner.vertex.y, corner.outPt.x, corner.outPt.y, corner.radius);
    else ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  return true;
}

function traceCap(ctx: CanvasRenderingContext2D, cap: CapGeometry): void {
  if (cap.kind === 'none' || cap.points.length < 2) return;
  ctx.moveTo(cap.points[0].x, cap.points[0].y);
  for (let i = 1; i < cap.points.length; i++) ctx.lineTo(cap.points[i].x, cap.points[i].y);
  if (cap.kind === 'filled') ctx.closePath();
}

function drawLinePrimitives(
  ctx: CanvasRenderingContext2D,
  el: ShapeEl,
  caps: { start: CapGeometry; end: CapGeometry },
): void {
  const dash = lineDashOf(el);
  ctx.strokeStyle = el.color;
  ctx.fillStyle = el.color;
  ctx.lineWidth = el.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const singleStroke =
    dash === 'solid' &&
    caps.start.kind !== 'filled' &&
    caps.end.kind !== 'filled' &&
    caps.start.trim === 0 &&
    caps.end.trim === 0;
  if (singleStroke) {
    ctx.setLineDash([]);
    ctx.beginPath();
    traceLineShaft(ctx, el, 0, 0);
    traceCap(ctx, caps.start);
    traceCap(ctx, caps.end);
    ctx.stroke();
    return;
  }

  ctx.setLineDash(lineDashPattern(dash, el.width));
  ctx.beginPath();
  const hasShaft = traceLineShaft(ctx, el, caps.start.trim, caps.end.trim);
  if (hasShaft) ctx.stroke();
  ctx.setLineDash([]);

  for (const cap of [caps.start, caps.end]) {
    if (cap.kind === 'none') continue;
    ctx.beginPath();
    traceCap(ctx, cap);
    if (cap.kind === 'filled') ctx.fill();
    else ctx.stroke();
  }
}

function drawLineEl(ctx: CanvasRenderingContext2D, el: ShapeEl): void {
  const caps = lineCapsGeometry(el);
  const alpha = ctx.globalAlpha;
  const needsComposite =
    alpha < 0.999 &&
    (caps.start.kind !== 'none' || caps.end.kind !== 'none') &&
    typeof document !== 'undefined' &&
    typeof ctx.getTransform === 'function';
  if (needsComposite) {
    const box = lineAABB(el);
    const pad = Math.max(el.width, 2) + 2;
    const bx0 = box.x0 - pad;
    const by0 = box.y0 - pad;
    const bx1 = box.x1 + pad;
    const by1 = box.y1 + pad;
    const m = ctx.getTransform();
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [x, y] of [
      [bx0, by0],
      [bx1, by0],
      [bx1, by1],
      [bx0, by1],
    ]) {
      xs.push(m.a * x + m.c * y + m.e);
      ys.push(m.b * x + m.d * y + m.f);
    }
    const px0 = Math.floor(Math.min(...xs));
    const py0 = Math.floor(Math.min(...ys));
    const cw = Math.ceil(Math.max(...xs)) - px0;
    const ch = Math.ceil(Math.max(...ys)) - py0;
    if (cw > 0 && ch > 0 && cw <= 4096 && ch <= 4096) {
      if (!lineOffscreen) lineOffscreen = document.createElement('canvas');
      if (lineOffscreen.width < cw) lineOffscreen.width = cw;
      if (lineOffscreen.height < ch) lineOffscreen.height = ch;
      const octx = lineOffscreen.getContext('2d');
      if (octx) {
        octx.save();
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.clearRect(0, 0, cw, ch);
        octx.setTransform(m.a, m.b, m.c, m.d, m.e - px0, m.f - py0);
        octx.globalAlpha = 1;
        drawLinePrimitives(octx, el, caps);
        octx.restore();

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(lineOffscreen, 0, 0, cw, ch, px0, py0, cw, ch);
        ctx.restore();
        return;
      }
    }
  }
  ctx.save();
  drawLinePrimitives(ctx, el, caps);
  ctx.restore();
}

function drawShapeEl(ctx: CanvasRenderingContext2D, el: ShapeEl, text: Caption | null = null): void {
  if (el.shape === 'line') {
    drawLineEl(ctx, el);
    return;
  }
  const rot = el.rot ?? 0;
  if (rot) {
    ctx.save();
    rotateShape(ctx, el, rot);
  }
  ctx.strokeStyle = el.color;
  ctx.lineWidth = el.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = el.shape === 'triangle' ? 'round' : 'miter';
  ctx.beginPath();
  if (el.shape === 'rect') {
    const x = Math.min(el.x, el.x + el.w), y = Math.min(el.y, el.y + el.h);
    const r = cornerRadius(el);
    if (r > 0) ctx.roundRect(x, y, Math.abs(el.w), Math.abs(el.h), r);
    else ctx.rect(x, y, Math.abs(el.w), Math.abs(el.h));
  } else if (el.shape === 'triangle') {
    const x0 = Math.min(el.x, el.x + el.w), y0 = Math.min(el.y, el.y + el.h);
    const x1 = Math.max(el.x, el.x + el.w), y1 = Math.max(el.y, el.y + el.h);
    ctx.moveTo((x0 + x1) / 2, y0);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x0, y1);
    ctx.closePath();
  } else {
    const cx = el.x + el.w / 2;
    const cy = el.y + el.h / 2;
    ctx.ellipse(cx, cy, Math.abs(el.w / 2) || 0.5, Math.abs(el.h / 2) || 0.5, 0, 0, Math.PI * 2);
  }
  if (el.fill) {
    const borderAlpha = ctx.globalAlpha;
    ctx.globalAlpha = el.fillOpacity ?? el.opacity ?? 1;
    ctx.fillStyle = el.fill;
    ctx.fill();
    ctx.globalAlpha = borderAlpha;
  }
  ctx.stroke();
  if (text) {
    const borderAlpha = ctx.globalAlpha;
    ctx.globalAlpha = 1;
    drawShapeText(ctx, el, text);
    ctx.globalAlpha = borderAlpha;
  }
  if (rot) ctx.restore();
}

/** Рисует строку отрезками с их начертанием, цветом и текстовыми линиями. */
function drawStyledLine(ctx: CanvasRenderingContext2D, el: TextStyle & TextLayoutStyle, text: string, start: number, size: number, x: number, y: number, marker?: string): void {
  if (marker) {
    ctx.font = TEXT_FONT(size, el.bold, el.italic, el.font);
    ctx.fillStyle = el.color;
    ctx.fillText(marker, x, y);
    x += ctx.measureText(marker).width;
  }
  for (const { from, to, style } of styledSegments(el, start, start + text.length)) {
    const part = text.slice(from - start, to - start);
    ctx.font = TEXT_FONT(size, style.bold, style.italic, el.font);
    const width = ctx.measureText(part).width;
    if (style.background) {
      ctx.fillStyle = style.background;
      ctx.fillRect(x, y - size * (ctx.textBaseline === 'middle' ? 0.625 : 1), width, size * 1.25);
    }
    // Некорректный Canvas-цвет оставляет прежний fillStyle.
    ctx.fillStyle = '#000000';
    ctx.fillStyle = el.color;
    ctx.fillStyle = style.color;
    ctx.fillText(part, x, y);
    const thickness = Math.max(0.75, size / 16);
    const middle = ctx.textBaseline === 'middle';
    if (style.underline) ctx.fillRect(x, y + size * (middle ? 0.37 : 0.09), width, thickness);
    if (style.strike) ctx.fillRect(x, y + size * (middle ? -0.02 : -0.28), width, thickness);
    x += width;
  }
}

function rotateTextFlow(ctx: CanvasRenderingContext2D, x: number, y: number, width: number): void {
  ctx.translate(x + width, y);
  ctx.rotate(Math.PI / 2);
  ctx.translate(-x, -y);
}

/** Надпись в области текста фигуры — с её выравниванием и начертанием (поворот уже применён). */
function drawShapeText(ctx: CanvasRenderingContext2D, el: ShapeEl, c: Caption): void {
  ctx.save();
  if (el.vertical) rotateTextFlow(ctx, c.box.x, c.box.y, c.box.w);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < c.lines.length; i++) {
    const width = c.widths[i];
    const x = c.align === 'left' ? c.x : c.x - width * (c.align === 'center' ? 0.5 : 1);
    drawStyledLine(ctx, el, c.lines[i], c.spans?.[i].start ?? 0, c.size, x, c.top + (i + 0.5) * c.lh, c.spans?.[i].marker);
  }
  ctx.restore();
}

/** Только надпись фигуры (контур уже нарисован) — с её поворотом. */
function drawShapeCaption(ctx: CanvasRenderingContext2D, el: ShapeEl): void {
  if (!el.text) return;
  ctx.save();
  ctx.globalAlpha = 1;
  if (el.rot) rotateShape(ctx, el, el.rot);
  drawShapeText(ctx, el, shapeCaption(el));
  ctx.restore();
}

function traceSolidPrims(ctx: CanvasRenderingContext2D, prims: SolidPrim[], hidden: boolean): void {
  for (const p of prims) {
    if (p.hidden !== hidden) continue;
    if (p.k === 'seg') {
      ctx.moveTo(p.x0, p.y0);
      ctx.lineTo(p.x1, p.y1);
    } else {
      // без moveTo дуга соединилась бы линией с концом предыдущей
      ctx.moveTo(p.cx + p.rx * Math.cos(p.a0), p.cy + p.ry * Math.sin(p.a0));
      ctx.ellipse(p.cx, p.cy, Math.max(p.rx, 0.01), Math.max(p.ry, 0.01), 0, p.a0, p.a1);
    }
  }
}

/** Каркас тела: сначала невидимые линии пунктиром, поверх — видимые. */
function drawSolidEl(ctx: CanvasRenderingContext2D, el: SolidEl): void {
  const g = solidGeometry(el);
  ctx.strokeStyle = el.color;
  ctx.lineWidth = el.width;
  ctx.lineJoin = 'round';
  if (g.prims.some(p => p.hidden)) {
    const dash = Math.max(5, el.width * 2.2);
    ctx.lineCap = 'butt';
    ctx.setLineDash([dash, dash * 0.7]);
    ctx.beginPath();
    traceSolidPrims(ctx, g.prims, true);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.lineCap = 'round';
  ctx.beginPath();
  traceSolidPrims(ctx, g.prims, false);
  ctx.stroke();
}

function drawElement(
  ctx: CanvasRenderingContext2D, el: Element,
  vx0: number, vy0: number, vx1: number, vy1: number,
  drop?: PlaneDropPreview,
): void {
  const c = cacheOf(el);
  if (c.aabb.x1 < vx0 || c.aabb.x0 > vx1 || c.aabb.y1 < vy0 || c.aabb.y0 > vy1) return;
  // у картинки прозрачна только рамка — её непрозрачность выставляется при рисовании рамки
  const alpha = el.type !== 'image' && el.type !== 'stikyNote' && el.type !== 'task' && el.type !== 'table'
    && el.type !== 'reactionStamp' && el.type !== 'coordinatePlane' && el.type !== 'trigonometricCircle' ? el.opacity ?? 1 : 1;
  if (alpha < 1) ctx.globalAlpha = alpha;
  drawElementBody(ctx, el, c, vx0, vy0, vx1, vy1, drop?.id === el.id ? drop : undefined);
  if (alpha < 1) ctx.globalAlpha = 1;
}

function clipToPlane(ctx: CanvasRenderingContext2D, plane: { x: number; y: number; w: number; h: number }): void {
  ctx.beginPath();
  ctx.rect(plane.x, plane.y, plane.w, plane.h);
  ctx.clip();
}

function drawActivePlaneOutline(ctx: CanvasRenderingContext2D, plane: PlaneHostEl, zoom: number): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#3273f5';
  ctx.lineWidth = 2 / zoom;
  ctx.strokeRect(plane.x, plane.y, plane.w, plane.h);
  ctx.restore();
}

function drawSceneElements(ctx: CanvasRenderingContext2D, elements: readonly Element[], view: AABB, exclude?: Set<string>, reference = elements, drop?: PlaneDropPreview): void {
  const { x0, y0, x1, y1 } = view;
  const ordered = planeLayerOrder(elements);
  const orphans = reference === elements ? [] : elements.filter(el => isPlaneContent(el) && !planeById(elements, el.planeId));
  for (const el of orphans.length ? [...ordered, ...orphans] : ordered) {
    if (exclude?.has(el.id)) continue;
    if (!isPlaneContent(el)) { drawElement(ctx, el, x0, y0, x1, y1, drop); continue; }
    const plane = planeById(reference, el.planeId);
    if (!plane || exclude?.has(plane.id)) continue;
    ctx.save();
    clipToPlane(ctx, plane);
    drawElement(ctx, fromPlane(el, reference), x0, y0, x1, y1);
    ctx.restore();
  }
}

function drawStikyNotePaper(ctx: CanvasRenderingContext2D, note: { x: number; y: number; w: number; h: number; color: string }): void {
  const { x, y, w, h, color } = note;
  const right = x + w, bottom = y + h;
  const fold = Math.max(0, Math.min(STIKY_NOTE_FOLD, w / 6, h / 6));
  const transform = ctx.getTransform();
  const scale = Math.hypot(transform.a, transform.b);
  ctx.save();
  ctx.shadowColor = 'rgba(32, 24, 16, 0.21)';
  ctx.shadowBlur = 5 * scale;
  ctx.shadowOffsetY = 2 * scale;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(right, y);
  ctx.lineTo(right, bottom - fold);
  ctx.lineTo(right - fold, bottom);
  ctx.lineTo(x, bottom);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  if (fold > 0) {
    const crease = ctx.createLinearGradient(right - fold, bottom - fold, right, bottom);
    crease.addColorStop(0, 'rgba(40, 28, 16, 0.18)');
    crease.addColorStop(0.65, 'rgba(255, 255, 255, 0.36)');
    ctx.fillStyle = crease;
    ctx.beginPath();
    ctx.moveTo(right - fold, bottom - fold);
    ctx.lineTo(right, bottom - fold);
    ctx.lineTo(right - fold, bottom);
    ctx.closePath();
    ctx.fill();
  }
}

function drawElementBody(
  ctx: CanvasRenderingContext2D, el: Element, c: ElCacheEntry,
  x0: number, y0: number, x1: number, y1: number,
  drop?: PlaneDropPreview,
): void {
  switch (el.type) {
    case 'coordinatePlane': {
      const m = ctx.getTransform();
      drawCoordinatePlane(ctx, el, Math.hypot(m.a, m.b) / drawDpr, { x0, y0, x1, y1 }, refreshGraphResources, legendPicture, drop);
      break;
    }
    case 'trigonometricCircle': {
      const m = ctx.getTransform();
      drawTrigonometricCircle(
        ctx,
        el,
        Math.hypot(m.a, m.b) / drawDpr,
        { x0, y0, x1, y1 },
        trigPicture,
        highlightedTrigId === el.id,
      );
      break;
    }
    case 'reactionStamp':
      drawReactionStamp(ctx, el);
      break;
    case 'stroke':
      ctx.fillStyle = el.tool === 'highlighter' ? hexA(el.color, HIGHLIGHTER_ALPHA) : el.color;
      ctx.fill(c.path!);
      break;
    case 'shape':
      // надпись, которую правят на месте, показывает редактор
      drawShapeEl(ctx, el, el.id === state.hideTextId ? null : c.fit);
      break;
    case 'solid':
      drawSolidEl(ctx, el);
      break;
    case 'math': {
      const picture = formulaResource(el).ready;
      ctx.save();
      if (picture) drawMathPicture(ctx, el, picture.image);
      else {
        ctx.fillStyle = el.color;
        ctx.textBaseline = 'middle';
        ctx.font = Math.min(22, el.h) + 'px sans-serif';
        ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
        if (el.rot) ctx.rotate(el.rot);
        ctx.fillText(el.math, -el.w / 2, 0, el.w);
      }
      ctx.restore();
      break;
    }
    case 'text': {
      ctx.textBaseline = 'alphabetic';
      const lh = el.size * 1.25;
      const flow = textFlowSize(el);
      ctx.save();
      if (el.vertical) rotateTextFlow(ctx, el.x, el.y, flow.h);
      const spans = textSpans(el);
      for (let i = 0; i < spans.length; i++) {
        const { text, start, marker } = spans[i];
        const free = flow.w - measureSpan(ctx, el, spans[i]);
        const x = el.x + (el.align === 'right' ? free : el.align === 'center' ? free / 2 : 0);
        drawStyledLine(ctx, el, text, start, el.size, x, el.y + el.size + i * lh, marker);
      }
      ctx.restore();
      break;
    }
    case 'stikyNote': {
      drawStikyNotePaper(ctx, el);
      ctx.save();
      ctx.beginPath();
      ctx.rect(el.x, el.y, el.w, el.h);
      ctx.clip();
      const lh = STIKY_NOTE_FONT * 1.35;
      const block = { ...el, color: STIKY_NOTE_TEXT_COLOR, size: STIKY_NOTE_FONT, w: (el.vertical ? el.h : el.w) - STIKY_NOTE_PAD * 2 };
      if (el.vertical) rotateTextFlow(ctx, el.x + STIKY_NOTE_PAD, el.y + STIKY_NOTE_PAD, el.w - STIKY_NOTE_PAD * 2);
      const spans = textSpans(block);
      const freeY = Math.max(0, (el.vertical ? el.w : el.h) - STIKY_NOTE_PAD * 2 - spans.length * lh);
      const top = el.y + STIKY_NOTE_PAD + (el.valign === 'bottom' ? freeY : el.valign === 'middle' ? freeY / 2 : 0);
      for (let i = 0; i < spans.length; i++) {
        const width = measureSpan(ctx, block, spans[i]);
        const free = block.w - width;
        const x = el.x + STIKY_NOTE_PAD + (el.align === 'right' ? free : el.align === 'center' ? free / 2 : 0);
        drawStyledLine(ctx, block, spans[i].text, spans[i].start, STIKY_NOTE_FONT, x, top + STIKY_NOTE_FONT + i * lh, spans[i].marker);
      }
      ctx.restore();
      break;
    }
    case 'table': drawTable(ctx, el); break;
    case 'task':
      drawTaskEl(ctx, el, c.lines ?? []);
      break;
    case 'image': {
      if (el.page) { drawPageLink(ctx, el); break; }
      const img = imageOf(el);
      const rot = el.rot ?? 0;
      if (rot) {
        const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.translate(-cx, -cy);
      }
      const r = cornerRadius(el);
      if (r > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, r);
        ctx.clip();
      }
      if (img.complete && img.naturalWidth > 0) {
        const c = el.crop ?? { x: 0, y: 0, w: 1, h: 1 };
        ctx.drawImage(img, c.x * img.naturalWidth, c.y * img.naturalHeight, c.w * img.naturalWidth, c.h * img.naturalHeight, el.x, el.y, el.w, el.h);
      } else {
        ctx.fillStyle = '#f0f2f5';
        ctx.fillRect(el.x, el.y, el.w, el.h);
      }
      if (r > 0) ctx.restore();
      drawImageFrame(ctx, el, r);
      if (rot) ctx.restore();
      break;
    }
    case 'poly': {
      ctx.strokeStyle = el.color;
      ctx.lineWidth = el.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(el.pts[0].x, el.pts[0].y);
      for (let i = 1; i < el.pts.length; i++) ctx.lineTo(el.pts[i].x, el.pts[i].y);
      if (el.closed) ctx.closePath();
      ctx.stroke();
      break;
    }
  }
}

const TASK_FONT = 14;
const TASK_PAD = 14;
const TASK_LH = TASK_FONT * 1.4;
/** Высота задания из банка с учётом полного текста и отдельной строки заголовка. */
function illustrationSize(image: Pick<TaskIllustration, 'width' | 'height'>, available: number): { w: number; h: number } {
  const scale = Math.min(1, available / image.width, 320 / image.height);
  return { w: image.width * scale, h: image.height * scale };
}

export function bankTaskHeight(statementMd: string, images: readonly TaskIllustration[] = []): number {
  const lines = wrapText(statementMd, TASK_FONT, TASK_W - TASK_PAD * 2).length;
  const extra = images.reduce((sum, image) => sum + illustrationSize(image, TASK_W - TASK_PAD * 2).h + 8, 0);
  return Math.max(TASK_H, Math.ceil(TASK_HEAD_H + TASK_FOOT_H + TASK_PAD * 2 + TASK_LH * (lines + 1) + 4 + extra));
}

const TASK_STATUS_COLOR = { solved: '#2f9e44', unsolved: '#bd0a0a', none: '#7a8291' } as const;

/**
 * Карточка задания: предмет, экзамен, источник, тема и условие с переносом строк,
 * внизу — статус. Правильный ответ и решение на холст не попадают никогда: его видит окно демонстрации.
 */
function drawTaskEl(ctx: CanvasRenderingContext2D, el: TaskEl, lines: string[]): void {
  const { x, y, w, h } = el;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#c9d1e0';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.clip();
  ctx.textBaseline = 'alphabetic';

  // Шапка: предмет и экзамен слева, источник справа.
  ctx.font = TEXT_FONT(12, true);
  const subject = el.subjectLabel || SUBJECT_LABELS[el.subject ?? 'math'];
  const exam = el.examType === 'ege_prof' && el.statementContent && el.subject !== 'math'
    ? 'ЕГЭ' : EXAM_LABELS[el.examType];
  const source = taskFipiSource(el);
  let right = x + w - TASK_PAD;
  if (source) {
    const label = 'ФИПИ #' + source.code;
    ctx.fillStyle = '#305bab';
    ctx.textAlign = 'right';
    ctx.fillText(label, right, y + 22, w * 0.38);
    ctx.textAlign = 'left';
    right -= Math.min(ctx.measureText(label).width, w * 0.38) + 8;
  }
  right -= 30; // Место для кнопки отметки в оверлее.
  ctx.fillStyle = '#30343b';
  ctx.fillText(subject ? `${subject} · ${exam}` : exam, x + TASK_PAD, y + 22, Math.max(1, right - x - TASK_PAD));
  ctx.fillStyle = '#e4e8f0';
  ctx.fillRect(x, y + TASK_HEAD_H, w, 1);

  // тема и условие
  let top = y + TASK_HEAD_H + TASK_PAD;
  const bodyBottom = y + h - TASK_FOOT_H;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y + TASK_HEAD_H + 1, w, bodyBottom - y - TASK_HEAD_H - 1);
  ctx.clip();
  const title = taskCardTitle(el, source);
  if (title) {
    ctx.font = TEXT_FONT(TASK_FONT, true);
    ctx.fillStyle = '#1f2329';
    ctx.fillText(title, x + TASK_PAD, top + TASK_FONT * 0.8, w - TASK_PAD * 2);
    top += TASK_LH + 4;
  }
  ctx.font = TEXT_FONT(TASK_FONT);
  ctx.fillStyle = '#30343b';
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], x + TASK_PAD, top + TASK_FONT * 0.8 + i * TASK_LH);
  top += lines.length * TASK_LH;
  const images = el.statementContent
    ? el.statementContent.assets.flatMap(image => image.src && image.width && image.height
      ? [{ src: image.src, width: image.width, height: image.height, alt: '' }] : [])
    : el.statementImages ?? [];
  for (const image of images) {
    const { w: width, h: height } = illustrationSize(image, Math.max(1, w - TASK_PAD * 2));
    const img = imageOf(image);
    if (img.complete && img.naturalWidth) ctx.drawImage(img, x + (w - width) / 2, top + 8, width, height);
    top += height + 8;
  }
  ctx.restore();

  // подвал: статус и ввод ученика
  const status = taskStatus(el);
  ctx.fillStyle = '#f5f7fb';
  ctx.fillRect(x, bodyBottom, w, TASK_FOOT_H);
  ctx.font = TEXT_FONT(13, true);
  ctx.fillStyle = TASK_STATUS_COLOR[status];
  const statusText = el.manualReview ? 'Вручную' : TASK_STATUS_LABEL[status];
  ctx.fillText(statusText, x + TASK_PAD, bodyBottom + 20);
  if (el.studentDraft) {
    const used = ctx.measureText(statusText).width + TASK_PAD * 2;
    ctx.font = TEXT_FONT(13);
    ctx.fillStyle = '#4a4f59';
    const unit = el.answerUnit ? ` ${el.answerUnit}` : '';
    ctx.fillText(`Ответ: ${el.studentDraft}${unit}`, x + TASK_PAD + used, bodyBottom + 20, Math.max(10, w - used - TASK_PAD * 2));
  }
  ctx.restore();
}

const REACTION_FONT = '600 12px "Segoe UI", system-ui, sans-serif';

/**
 * Реакции и счётчики комментариев под объектами — в окне демонстрации (на основном холсте их рисует DOM-слой
 * src/annot-layer.ts). Та же раскладка, без кнопок; по ссылке просмотра их нет.
 */
function drawReactions(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, els: readonly Element[]): void {
  if (state.linkMode) return;
  const rows = layoutAnnotRows(els, state.board.comments, cam, w, h, { toolsFor: null, showReactions: showReactions(), showComments: showComments() });
  if (rows.length === 0) return;
  ctx.save();
  ctx.font = REACTION_FONT;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const pill = (x: number, y: number, pw: number, bg: string): void => {
    ctx.beginPath();
    ctx.roundRect(x, y, pw, ROW_H, ROW_H / 2);
    ctx.fillStyle = bg;
    ctx.fill();
  };
  for (const r of rows) {
    // справа налево: счётчик комментариев, «+n», реакции
    let x = r.right;
    const y = r.top;
    const cy = y + ROW_H / 2 + 0.5;
    if (r.comments > 0) {
      const cw = commentWidth(r.comments);
      x -= cw;
      pill(x, y, cw, r.resolved ? '#e9ecef' : '#ffffff');
      ctx.fillStyle = '#4a4f59';
      ctx.fillText(`💬 ${r.comments}`, x + 7, cy);
      x -= ITEM_GAP;
    }
    if (r.shown < r.reactions.length) {
      x -= MORE_W;
      pill(x, y, MORE_W, '#ffffff');
      ctx.fillStyle = '#4a4f59';
      ctx.fillText(`+${r.reactions.length - r.shown}`, x + 7, cy);
      x -= ITEM_GAP;
    }
    for (let i = r.shown - 1; i >= 0; i--) {
      const [emoji, users] = r.reactions[i];
      const pw = pillWidth(users.length);
      x -= pw;
      const who = notePerson(users[0]);
      pill(x, y, pw, who.bg);
      ctx.fillText(emoji, x + 8, cy);
      ctx.fillStyle = who.fg;
      ctx.fillText(String(users.length), x + 8 + 22, cy);
      x -= ITEM_GAP;
    }
  }
  ctx.restore();
}

/** Рамка картинки — внутри неё: габарит элемента не меняется. */
function drawImageFrame(ctx: CanvasRenderingContext2D, el: ImageEl, r: number): void {
  const frame = imageFrame(el);
  if (!frame) return;
  const bw = Math.min(frame.width, el.w / 2, el.h / 2);
  ctx.globalAlpha = el.opacity ?? 1;
  ctx.strokeStyle = frame.color;
  ctx.lineWidth = bw;
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  ctx.roundRect(el.x + bw / 2, el.y + bw / 2, el.w - bw, el.h - bw, Math.max(0, r - bw / 2));
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// ----- Страница на холсте (раздел «Экспериментальные») -----
// Превью рисуется векторно, теми же функциями, что и сама страница: при приближении перед
// переходом оно остаётся чётким и совпадает с кадром страницы до пикселя (см. openPageLink в app.ts).

/** Страница внутри страницы внутри страницы — дальше только подложка. */
const LINK_DEPTH = 2;
let linkDepth = 0;
/** CSS-пиксель в пикселях холста, на котором сейчас рисуем: сетке внутри превью нужна экранная толщина. */
let drawDpr = 1;

/** Страница проекта по id (у неоткрытых проектов на домашней ссылок не найти — будет подложка). */
export function linkedPage(id: string): Page | undefined {
  return state.project.pages.find(p => p.id === id);
}

const linkViews = new WeakMap<readonly Element[], Map<number, AABB>>();

/** Область страницы в превью (кэш по массиву элементов и соотношению сторон). */
export function linkView(page: Page, aspect: number): AABB {
  let m = linkViews.get(page.elements);
  if (!m) { m = new Map(); linkViews.set(page.elements, m); }
  let v = m.get(aspect);
  if (!v) {
    // пока превью тянут за ручку, соотношение сторон меняется каждый кадр — кэш не копим
    if (m.size > 32) m.clear();
    v = pageLinkView(page.elements, aspect);
    m.set(aspect, v);
  }
  return v;
}

const RECURSION_TEXTS = ['Вы достигли рекурсии!', 'Бесконечность - не предел!', 'Это вообще как? 🤔', 'Ты чего наделал...'];
const recursionStates = new Map<string, { current: number; previous: number; started: number }>();
let recursionEpoch = 0;

/** Ссылка считается рекурсивной относительно страницы, которой принадлежит элемент. */
export function isRecursiveLink(el: ImageEl): boolean {
  return !!el.page && !!state.project.pages.find(page => page.id === el.page && page.elements.some(item => item.id === el.id));
}
function recursionState(id: string) {
  let value = recursionStates.get(id);
  if (!value) { const n = Math.floor(Math.random() * RECURSION_TEXTS.length); value = { current: n, previous: n, started: 0 }; recursionStates.set(id, value); }
  return value;
}
export function advanceRecursion(el: ImageEl): void {
  const value = recursionState(el.id);
  value.previous = value.current;
  value.current = (value.current + 1 + Math.floor(Math.random() * (RECURSION_TEXTS.length - 1))) % RECURSION_TEXTS.length;
  value.started = performance.now();
  const animate = () => {
    recursionEpoch++; requestRender();
    if (performance.now() - value.started < 350) requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}
function drawRecursion(ctx: CanvasRenderingContext2D, el: ImageEl): void {
  const value = recursionState(el.id);
  ctx.fillStyle = '#f3f6fc'; ctx.fillRect(el.x, el.y, el.w, el.h);
  // Рамки повторяют внешнюю рамку страницы, уменьшаясь к центру.
  const frame = imageFrame(el);
  const line = Math.min(frame?.width ?? Math.min(el.w, el.h) * .012, Math.min(el.w, el.h) * .025);
  ctx.strokeStyle = frame?.color ?? '#9aa3b2';
  ctx.lineWidth = line;
  ctx.globalAlpha = el.opacity ?? 1;
  for (const scale of [.9, .8, .7]) {
    const w = el.w * scale, h = el.h * scale;
    const x = el.x + (el.w - w) / 2, y = el.y + (el.h - h) / 2;
    ctx.beginPath();
    ctx.roundRect(x + line / 2, y + line / 2, Math.max(0, w - line), Math.max(0, h - line), Math.max(0, cornerRadius(el) * scale - line / 2));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#3273f5'; ctx.font = `600 ${Math.min(el.w * .32, el.h * .4)}px "Segoe UI Symbol", sans-serif`;
  ctx.fillText('∞', el.x + el.w / 2, el.y + el.h * .44, el.w * .58);
  const size = Math.min(el.h * .09, el.w * .04);
  ctx.font = `500 ${size}px "Segoe UI", sans-serif`; ctx.fillStyle = '#3b465a';
  const progress = value.started ? Math.min(1, (performance.now() - value.started) / 350) : 1;
  ctx.globalAlpha = 1 - progress;
  ctx.fillText(RECURSION_TEXTS[value.previous], el.x + el.w / 2, el.y + el.h * .68, el.w * .6);
  ctx.globalAlpha = progress;
  ctx.fillText(RECURSION_TEXTS[value.current], el.x + el.w / 2, el.y + el.h * .68, el.w * .6);
  ctx.globalAlpha = 1;
}

function drawPageLink(ctx: CanvasRenderingContext2D, el: ImageEl): void {
  const r = cornerRadius(el);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(el.x, el.y, el.w, el.h, r);
  ctx.clip();
  const page = el.page ? linkedPage(el.page) : undefined;
  if (isRecursiveLink(el) && !state.settings.recursionEnabled) {
    drawRecursion(ctx, el);
  } else if (!page || linkDepth >= LINK_DEPTH) {
    // страницы нет (удалили, другой проект) или слишком глубоко — подложка
    ctx.fillStyle = '#eef0f3';
    ctx.fillRect(el.x, el.y, el.w, el.h);
  } else {
    ctx.fillStyle = page.backgroundColor ?? '#ffffff';
    ctx.fillRect(el.x, el.y, el.w, el.h);
    const view = linkView(page, el.w / el.h);
    const s = el.w / (view.x1 - view.x0);
    const m = ctx.getTransform();
    // пикселей холста на единицу сцены снаружи → CSS-пикселей на единицу страницы внутри
    const outer = Math.hypot(m.a, m.b) / drawDpr;
    if (page.grid !== 'none' && outer > 0) {
      ctx.save();
      ctx.translate(el.x, el.y);
      ctx.scale(1 / outer, 1 / outer);
      drawGrid(ctx, { x: view.x0, y: view.y0, zoom: s * outer }, el.w * outer, el.h * outer, page.grid, page.coordLabels !== false);
      ctx.restore();
    }
    ctx.translate(el.x, el.y);
    ctx.scale(s, s);
    ctx.translate(-view.x0, -view.y0);
    linkDepth++;
    try {
      drawSceneElements(ctx, page.elements, view);
    } finally {
      linkDepth--;
    }
  }
  ctx.restore();
  drawImageFrame(ctx, el, r);
}

const linkLists = new WeakMap<readonly Element[], ImageEl[]>();

/** Страницы на холсте среди элементов (кэш по массиву). */
function pageLinksIn(els: readonly Element[]): ImageEl[] {
  let l = linkLists.get(els);
  if (!l) {
    l = els.filter((e): e is ImageEl => e.type === 'image' && !!e.page);
    linkLists.set(els, l);
  }
  return l;
}

/** Что показывают страницы на холсте: поменялось — кэш сцены устарел. */
function linkStamp(els: readonly Element[]): unknown[] {
  const out: unknown[] = [];
  for (const l of pageLinksIn(els)) {
    const p = linkedPage(l.page!);
    out.push(p?.elements, p?.grid, p?.coordLabels, p?.backgroundColor);
  }
  return out;
}

function sameStamp(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Полный рендер набора элементов. Используется для кэша сцены и экспорта PNG. */
let sceneIndexes = new WeakMap<Element[], SpatialIndex<Element>>();
const seenScenes = new WeakSet<Element[]>();

const INK_MORPH_MS = 240;
let inkMorph: {
  target: ShapeEl | PolyEl; started: number; path: ReturnType<typeof prepareInkMorph>;
  elements: Element[]; backdrop: Page; above: Element[];
} | null = null;

export function animateInkRecognition(stroke: Pt[], target: ShapeEl | PolyEl): void {
  if (state.settings.animationMode !== 'enhanced') return;
  const elements = state.board.elements;
  const index = elements.indexOf(target);
  if (index < 0) return;
  inkMorph = {
    target, started: performance.now(), path: prepareInkMorph(stroke, target), elements,
    backdrop: { ...state.board, elements: elements.slice(0, index) }, above: elements.slice(index + 1),
  };
  requestRender();
}

function recognitionPreview() {
  if (!inkMorph) return;
  const { target, started, path } = inkMorph;
  const progress = (performance.now() - started) / INK_MORPH_MS;
  if (progress >= 1 || state.settings.animationMode !== 'enhanced' || state.board.elements !== inkMorph.elements ||
      state.liveEdit || state.layerPreview || state.dragHidden || state.hideElId) {
    inkMorph = null;
    return;
  }
  requestRender();
  const frame: Element = { type: 'stroke', tool: 'pen', id: target.id, color: target.color,
    width: target.width, opacity: target.opacity, pts: inkMorphFrame(path, progress) };
  return { frame, backdrop: inkMorph.backdrop, above: inkMorph.above };
}

export function renderScene(
  ctx: CanvasRenderingContext2D, elements: Element[],
  cam: Camera, wCss: number, hCss: number, dpr: number, grid: GridMode,
  exclude?: Set<string>, transparent = false, backgroundColor = '#ffffff', coordLabels = true,
  reference = elements,
  drop?: PlaneDropPreview,
): void {
  drawDpr = dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (transparent) ctx.clearRect(0, 0, wCss, hCss);
  else {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, wCss, hCss);
  }
  if (grid !== 'none') drawGrid(ctx, cam, wCss, hCss, grid, coordLabels);

  const zx = dpr * cam.zoom;
  ctx.setTransform(zx, 0, 0, zx, -cam.x * zx, -cam.y * zx);
  const vx0 = cam.x;
  const vy0 = cam.y;
  const vx1 = cam.x + wCss / cam.zoom;
  const vy1 = cam.y + hCss / cam.zoom;
  // честный z-порядок: элементы рисуются строго по порядку массива,
  // слои (выше/ниже) работают одинаково для всех типов
  if (elements.some(isPlaneContent)) {
    drawSceneElements(ctx, elements, { x0: vx0, y0: vy0, x1: vx1, y1: vy1 }, exclude, reference, drop);
    return;
  }
  let candidates: readonly Element[] = elements;
  if (elements.length >= 500) {
    let index = sceneIndexes.get(elements);
    // Не строим индекс для промежуточных массивов при непрерывном редактировании.
    if (!index && seenScenes.has(elements)) {
      index = new SpatialIndex(elements, el => cacheOf(el).aabb);
      sceneIndexes.set(elements, index);
    }
    seenScenes.add(elements);
    if (index) candidates = index.query({ x0: vx0, y0: vy0, x1: vx1, y1: vy1 });
  }
  for (const el of candidates) {
    if (!exclude?.has(el.id)) {
      drawElement(ctx, el, vx0, vy0, vx1, vy1, drop);
    }
  }
}

// ----- Битмап-кэш сцены -----
// Статика (фон + все элементы) рисуется в offscreen-канвас один раз и blit'ается
// каждый кадр. Новые элементы дописываются в кэш инкрементально (префикс-проверка
// массива). Изменение камеры НЕ инвалидирует кэш мгновенно: во время pan/zoom
// устаревший кэш рисуется с трансформом, открывшиеся края дорисовываются
// сразу, а полная резкая перерисовка происходит после остановки движения.
// Кэш свой у каждого холста: основного и окна демонстрации.

const REBUILD_DELAY = 120; // мс покоя камеры до резкой перерисовки
const HEAVY_BOARD = 1500; // элементов: выше — переносим выделенное поверх ради плавности

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let cssW = 0;
let cssH = 0;
let dpr = 1;
let rafId = 0;
let lastCamRef: Camera | null = null;
let lastCamChange = 0;
let settleTimer = 0;

function scheduleSettleRender(): void {
  if (settleTimer) return;
  const wait = Math.max(0, REBUILD_DELAY - (performance.now() - lastCamChange));
  settleTimer = window.setTimeout(() => {
    settleTimer = 0;
    requestRender();
  }, wait + 1);
}

/** true, если newArr = oldArr + добавленные в конец элементы. */
function isPrefixExtension(newArr: Element[], oldArr: Element[]): boolean {
  if (newArr.length < oldArr.length) return false;
  for (let i = 0; i < oldArr.length; i++) {
    if (newArr[i] !== oldArr[i]) return false;
  }
  return true;
}

class SceneCache {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d');
  /** Камера, с которой снят кэш; null — кэш ещё не собран. */
  cam: Camera | null = null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private arr: Element[] | null = null;
  private grid: GridMode = 'none';
  private backgroundColor = '';
  private coordLabels = true;
  private liveEdit = false;
  private hideId: string | null = null;
  private dragHidden: typeof state.dragHidden = null;
  private dragPage = '';
  private hideTextId: string | null = null;
  private imgEpoch = 0;
  private recursionEpoch = -1;
  private recursionEnabled = false;
  private links: unknown[] = [];
  private stale = false;
  private immediate = false;
  /** Страница, которую рисует кэш: обычно активная, а у окна демонстрации при черновике — «замороженная». */
  private board: Page = state.board;
  private pageId = state.pageId;
  /** Кэш показывает не ту страницу, что правят: выделение и перенос на ней ни при чём. */
  private held = false;
  private morphing = false;
  private drawnPlayback = new Map<string, CoordinatePlaneEl | TrigonometricCircleEl>();

  invalidate(immediate = false): void {
    this.stale = true;
    this.immediate ||= immediate;
  }

  private playbackInView(cam: Camera, w: number, h: number): Map<string, CoordinatePlaneEl | TrigonometricCircleEl> {
    const result = new Map<string, CoordinatePlaneEl | TrigonometricCircleEl>();
    const hasPlane = hasPlanePlayback(this.pageId);
    const hasTrig = hasTrigPlayback(this.pageId);
    if (this.held || (!hasPlane && !hasTrig)) return result;
    const right = cam.x + w / cam.zoom;
    const bottom = cam.y + h / cam.zoom;
    for (const el of this.board.elements) {
      if (el.type === 'coordinatePlane') {
        if (!el.parameters || el.x >= right || el.y >= bottom || el.x + el.w <= cam.x || el.y + el.h <= cam.y) continue;
        const source = this === mainCache && graphPreview?.plane === el && graphPreview.replacement.type === 'coordinatePlane'
          ? graphPreview.replacement : el;
        const snapshot = planePlaybackSnapshot(source, this.pageId);
        if (snapshot !== source) result.set(el.id, snapshot);
      } else if (el.type === 'trigonometricCircle') {
        if (el.x >= right || el.y >= bottom || el.x + el.w <= cam.x || el.y + el.h <= cam.y) continue;
        const snapshot = trigPlaybackSnapshot(el, this.pageId);
        if (snapshot !== el) result.set(el.id, snapshot);
      }
    }
    return result;
  }

  refreshPlayback(): boolean {
    if (!this.cam) return false;
    const next = this.playbackInView(this.cam, this.w, this.h);
    if (next.size === this.drawnPlayback.size && [...next].every(([id, value]) => this.drawnPlayback.get(id) === value)) return false;
    this.invalidate();
    return true;
  }

  private elementsToDraw(playback: Map<string, CoordinatePlaneEl | TrigonometricCircleEl>): Element[] {
    const elements = this.board.elements;
    if (this.held) return elements;
    const preview = this === mainCache ? graphPreview : undefined;
    const resize = this === mainCache ? legendResize : undefined;
    const move = this === mainCache ? formulaMovePreview : undefined;
    if (!preview && !resize && !playback.size && !move) return elements;
    let result: Element[] | undefined;
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (el.type !== 'coordinatePlane' && el.type !== 'trigonometricCircle' && el !== move?.source) continue;
      let next = el === move?.source ? move.moved : playback.get(el.id) ?? (preview?.plane === el ? preview.replacement : el);
      if (resize?.plane === el && next.type === 'coordinatePlane') next = { ...next, graphLegendScale: resize.scale };
      if (next !== el) {
        result ??= elements.slice();
        result[i] = next;
      }
    }
    return result ?? elements;
  }

  resize(wPx: number, hPx: number): void {
    this.canvas.width = wPx;
    this.canvas.height = hPx;
    this.stale = true;
  }

  release(): void {
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.cam = null;
    this.arr = null;
    this.drawnPlayback.clear();
    this.stale = true;
  }

  /** Приводит кэш к текущей сцене; пока камера движется, резкая перерисовка откладывается. */
  sync(cam: Camera, w: number, h: number, dpr: number, camSettled: boolean, board: Page = state.board, pageId: string = state.pageId, held = false, morphing = false): void {
    if (morphing !== this.morphing) camSettled = true;
    this.morphing = morphing;
    if (board !== this.board || pageId !== this.pageId || held !== this.held) this.stale = true;
    this.board = board;
    this.pageId = pageId;
    this.held = held;
    if (!this.ctx || (!this.cam && (w === 0 || h === 0))) return;
    const c = this.cam;
    if (!c || c.x !== cam.x || c.y !== cam.y || c.zoom !== cam.zoom || w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.stale = true;
    }
    if ((this.board.backgroundColor ?? '#ffffff') !== this.backgroundColor || this.board.grid !== this.grid || (this.board.coordLabels !== false) !== this.coordLabels || state.liveEdit !== this.liveEdit
      || this.recursionEpoch !== recursionEpoch || this.recursionEnabled !== state.settings.recursionEnabled || state.hideElId !== this.hideId || state.dragHidden !== this.dragHidden || this.pageId !== this.dragPage || state.hideTextId !== this.hideTextId || imageEpoch() !== this.imgEpoch) this.stale = true;
    // страницы на холсте показывают другие страницы: те поменялись — перерисовать
    if (!sameStamp(linkStamp(this.board.elements), this.links)) this.stale = true;
    const arr = this.board.elements;
    if (arr !== this.arr) {
      if (this.arr && !this.stale && !arr.some(isPlaneContent) && isPrefixExtension(arr, this.arr)) this.append(this.arr.length);
      else this.stale = true;
    }
    if (!this.stale) return;
    if (camSettled || !this.cam || this.immediate) this.rebuild(cam, w, h, dpr);
    else scheduleSettleRender(); // камера ещё движется: резкая перерисовка после остановки
  }

  private rebuild(cam: Camera, w: number, h: number, dpr: number): void {
    // выделение исключается из кэша только на очень больших досках,
    // где полная перерисовка каждый кадр переноса дорога; иначе честные слои
    const excl = new Set<string>();
    if (!this.held) {
      if (state.liveEdit && this.board.elements.length > HEAVY_BOARD && !this.board.elements.some(isPlaneContent)) {
        for (const id of state.selection) excl.add(id);
      }
      if (state.hideElId) excl.add(state.hideElId);
      if (state.dragHidden?.pageId === this.pageId) for (const id of state.dragHidden.ids) excl.add(id);
    }
    this.drawnPlayback = this.playbackInView(cam, w, h);
    const elements = this.elementsToDraw(this.drawnPlayback);
    renderScene(this.ctx!, elements, cam, w, h, dpr, this.board.grid, excl.size ? excl : undefined, false, this.board.backgroundColor, this.board.coordLabels !== false, elements, this === mainCache ? planeDropPreview : undefined);
    this.cam = { ...cam };
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.arr = this.board.elements;
    this.grid = this.board.grid;
    this.backgroundColor = this.board.backgroundColor ?? '#ffffff';
    this.coordLabels = this.board.coordLabels !== false;
    this.liveEdit = state.liveEdit;
    this.hideId = state.hideElId;
    this.dragHidden = state.dragHidden;
    this.dragPage = this.pageId;
    this.hideTextId = state.hideTextId;
    this.imgEpoch = imageEpoch();
    this.recursionEpoch = recursionEpoch;
    this.recursionEnabled = state.settings.recursionEnabled;
    this.links = linkStamp(this.board.elements);
    this.stale = false;
    this.immediate = false;
  }

  /** Дописывает только новые элементы поверх существующего кэша. */
  private append(from: number): void {
    const cam = this.cam!;
    drawDpr = this.dpr;
    const zx = this.dpr * cam.zoom;
    this.ctx!.setTransform(zx, 0, 0, zx, -cam.x * zx, -cam.y * zx);
    const vx1 = cam.x + this.w / cam.zoom;
    const vy1 = cam.y + this.h / cam.zoom;
    const arr = this.board.elements;
    for (let i = from; i < arr.length; i++) {
      const el = arr[i];
      if ((el.type === 'stroke' && el.tool === 'highlighter') || el.type === 'image') {
        // маркер/картинка должны лечь ПОД существующее — инвалидируем кэш
        this.stale = true;
        return;
      }
      drawElement(this.ctx!, el, cam.x, cam.y, vx1, vy1);
    }
    this.arr = arr;
  }

  /** Кэш покрывает сцену [cam .. cam + w/zoom]; рисуем его в координатах камеры cam. */
  blit(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, dpr: number): void {
    const c = this.cam;
    if (!c) return;
    const dx = (c.x - cam.x) * cam.zoom;
    const dy = (c.y - cam.y) * cam.zoom;
    const dw = (this.w / c.zoom) * cam.zoom;
    const dh = (this.h / c.zoom) * cam.zoom;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.board.backgroundColor ?? '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(this.canvas, 0, 0, this.canvas.width, this.canvas.height, dx, dy, dw, dh);

    // Рисуем только области, которых нет в снимке. Пересечение ограничиваем
    // экраном: прямоугольник за его пределами нельзя вычитать через evenodd.
    const x0 = Math.max(0, Math.min(w, dx));
    const y0 = Math.max(0, Math.min(h, dy));
    const x1 = Math.max(0, Math.min(w, dx + dw));
    const y1 = Math.max(0, Math.min(h, dy + dh));
    if (x0 > 0 || y0 > 0 || x1 < w || y1 < h) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      if (x1 > x0 && y1 > y0) ctx.rect(x0, y0, x1 - x0, y1 - y0);
      ctx.clip('evenodd');
      const exclude = new Set<string>();
      if (!this.held) {
        if (state.liveEdit && this.board.elements.length > HEAVY_BOARD) {
          for (const id of state.selection) exclude.add(id);
        }
        if (state.hideElId) exclude.add(state.hideElId);
        if (state.dragHidden?.pageId === this.pageId) for (const id of state.dragHidden.ids) exclude.add(id);
      }
      const elements = this.elementsToDraw(this.playbackInView(cam, w, h));
      renderScene(ctx, elements, cam, w, h, dpr, this.board.grid, exclude.size ? exclude : undefined, false, this.board.backgroundColor, this.board.coordLabels !== false, elements, this === mainCache ? planeDropPreview : undefined);
      ctx.restore();
    }
  }
}

const mainCache = new SceneCache();
onPlanePlaybackChange(() => {
  const mainChanged = mainCache.refreshPlayback();
  const presentChanged = present?.cache.refreshPlayback();
  if (mainChanged || presentChanged) requestRender();
});
onTrigPlaybackChange(() => {
  const mainChanged = mainCache.refreshPlayback();
  const presentChanged = present?.cache.refreshPlayback();
  if (mainChanged || presentChanged) requestRender();
});

// ----- Основной канвас -----

function attachCanvasRecovery(target: HTMLCanvasElement, onRestored: () => void): () => void {
  const onLost = (event: Event) => {
    event.preventDefault();
  };
  const onRestore = () => {
    onRestored();
  };
  target.addEventListener('contextlost', onLost);
  target.addEventListener('contextrestored', onRestore);
  return () => {
    target.removeEventListener('contextlost', onLost);
    target.removeEventListener('contextrestored', onRestore);
  };
}

function recoverMainCanvas(): void {
  mainCache.invalidate(true);
  invalidateImages();
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  requestRender();
}

let mainRecoveryBound = false;

export function initRenderer(c: HTMLCanvasElement): void {
  canvas = c;
  ctx = c.getContext('2d');
  new ResizeObserver(resize).observe(c.parentElement!);
  attachCanvasRecovery(c, recoverMainCanvas);
  if (!mainRecoveryBound) {
    mainRecoveryBound = true;
    attachCanvasRecovery(mainCache.canvas, recoverMainCanvas);
  }
  // после разворота свёрнутого окна rAF заморожен и кадр не приходит — перерисовываем сами
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      requestRender();
    }
  });
  resize();
}

function resize(): void {
  if (!canvas) return;
  const r = canvas.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cssW = r.width;
  cssH = r.height;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  mainCache.resize(canvas.width, canvas.height);
  requestRender();
}

export function refreshBoardFonts(): void {
  invalidateImages();
  elCache = new WeakMap();
  sceneIndexes = new WeakMap();
  requestRender();
}

export function requestRender(): void {
  if (rafId || !ctx) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    draw();
  });
}

/**
 * Кадр сразу и начисто, не дожидаясь rAF и покоя камеры: после смены страницы
 * кэш не должен показывать прежнюю страницу, а переход снимает готовый кадр новой.
 */
export function renderNow(): void {
  if (!ctx) return;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  lastCamRef = state.camera;
  lastCamChange = -Infinity;
  draw();
}

/**
 * Выделение одного элемента вне доски (превью в выборе курсора): пунктирная рамка и ручки
 * ровно как у выделенного элемента на холсте, цветом color. ctx — в экранных координатах (dpr учтён).
 */
export function drawSelectionPreview(ctx: CanvasRenderingContext2D, el: Element, cam: Camera, color: string): void {
  const prev = selColor;
  selColor = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  strokeSelectionBox(ctx, cam, cacheOf(el).aabb);
  ctx.setLineDash([]);
  drawElHandles(ctx, cam, el);
  selColor = prev;
}

function drawElHandles(ctx: CanvasRenderingContext2D, cam: Camera, el: Element): void {
  if (isElementLocked(el)) return;
  const hs = elementHandles(el, cam.zoom);
  // у штриха собственных ручек нет — масштабируем за общую рамку
  if (hs.length === 0) { drawBoxHandles(ctx, cam, elementAABB(el)); return; }
  // направляющие параметров (высота, радиус) — под ручками
  ctx.strokeStyle = selColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  for (const { x, y, from } of hs) {
    if (!from) continue;
    ctx.moveTo((from.x - cam.x) * cam.zoom, (from.y - cam.y) * cam.zoom);
    ctx.lineTo((x - cam.x) * cam.zoom, (y - cam.y) * cam.zoom);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  for (const { from } of hs) {
    if (!from) continue;
    ctx.fillStyle = selColor;
    ctx.beginPath();
    ctx.arc((from.x - cam.x) * cam.zoom, (from.y - cam.y) * cam.zoom, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const { h, x, y, axis, len, angle } of hs) {
    const sx = (x - cam.x) * cam.zoom;
    const sy = (y - cam.y) * cam.zoom;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = selColor;
    ctx.lineWidth = 1.5;
    if (h.kind === 'segment') {
      const major = len ?? 16;
      const minor = 7;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate((angle ?? 0) + (axis === 'y' ? 0 : Math.PI / 2));
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(-major / 2, -minor / 2, major, minor, minor / 2);
      else ctx.rect(-major / 2, -minor / 2, major, minor);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      continue;
    }
    if (h.kind === 'insert') {
      ctx.beginPath();
      ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = selColor;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      continue;
    }
    if (h.kind === 'resize') {
      ctx.beginPath();
      ctx.rect(sx - 3.5, sy - 3.5, 7, 7);
      ctx.fill();
      ctx.stroke();
      continue;
    }
    if (h.kind === 'param') {
      // параметр тела — залитая точка, отличается от ручек размера и узлов
      ctx.beginPath();
      ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = selColor;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      continue;
    }
    if (h.kind === 'rotate' && (el.type === 'shape' || el.type === 'image' || el.type === 'math' || el.type === 'reactionStamp')) {
      // у левого верхнего угла: только иконка «дуга со стрелками», без круга
      drawRotateIcon(ctx, sx, sy, (el.rot ?? 0) - Math.PI / 4);
      continue;
    }
    // end/node
    ctx.beginPath();
    ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

/** Иконка поворота: дуга с наконечниками стрелок на обоих концах. */
function drawRotateIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, angle = 0): void {
  const r = 5.5;
  const a0 = Math.PI * 1.15, a1 = Math.PI * 1.85; // дуга над центром
  ctx.save();
  // иконка наклонена на −45° и поворачивается вместе с фигурой
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.translate(-cx, -cy);
  ctx.strokeStyle = selColor;
  ctx.fillStyle = selColor;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy + 2, r, a0, a1);
  ctx.stroke();
  // наконечники по касательной к концам дуги, смотрят наружу
  for (const [ang, dir] of [[a0, -1], [a1, 1]] as const) {
    const px = cx + r * Math.cos(ang), py = cy + 2 + r * Math.sin(ang);
    const tx = -Math.sin(ang) * dir, ty = Math.cos(ang) * dir; // направление движения
    const nx = -ty, ny = tx;
    const L = 3.2, W = 2.2;
    ctx.beginPath();
    ctx.moveTo(px + tx * L, py + ty * L);
    ctx.lineTo(px - tx * 0.6 + nx * W, py - ty * 0.6 + ny * W);
    ctx.lineTo(px - tx * 0.6 - nx * W, py - ty * 0.6 - ny * W);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Ручки общего прямоугольника выделения: квадратики по углам и серединам сторон, при множественном выделении — и ручка поворота. */
function drawBoxHandles(ctx: CanvasRenderingContext2D, cam: Camera, box: AABB, withRotate = false): void {
  for (const { h, x, y } of boxHandles(box, cam.zoom, undefined, withRotate)) {
    const sx = (x - cam.x) * cam.zoom;
    const sy = (y - cam.y) * cam.zoom;
    if (h.kind === 'rotate') {
      drawRotateIcon(ctx, sx, sy, -Math.PI / 4);
      continue;
    }
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = selColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.rect(sx - 3.5, sy - 3.5, 7, 7);
    ctx.fill();
    ctx.stroke();
  }
}

/**
 * Инструмент «Раздвинуть»: пунктир линии разреза под курсором, а пока тянут — освобождаемая
 * полоса между линией и её новым местом, со стрелкой вниз (экранные координаты).
 */
function drawSpread(ctx: CanvasRenderingContext2D, cam: Camera, w: number): void {
  const sp = state.spread;
  if (!sp && (state.tool !== 'spread' || !state.hover)) return;
  const y0 = sp ? Math.round((sp.y - cam.y) * cam.zoom) + 0.5 : Math.round(state.hover!.y) + 0.5;
  const y1 = sp ? Math.round((sp.y + sp.dy - cam.y) * cam.zoom) + 0.5 : y0;
  ctx.save();
  if (y1 > y0) {
    ctx.fillStyle = 'rgba(50,115,245,0.08)';
    ctx.fillRect(0, y0, w, y1 - y0);
  }
  ctx.strokeStyle = '#3273f5';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(0, y0); ctx.lineTo(w, y0);
  if (y1 > y0) { ctx.moveTo(0, y1); ctx.lineTo(w, y1); }
  ctx.stroke();
  ctx.setLineDash([]);
  // стрелка вниз у курсора: куда поедет всё, что ниже линии
  const x = state.hover ? state.hover.x : w / 2;
  const tip = Math.max(y1, y0 + 14);
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y0 + 3); ctx.lineTo(x, tip - 1);
  ctx.moveTo(x - 4, tip - 5); ctx.lineTo(x, tip - 1); ctx.lineTo(x + 4, tip - 5);
  ctx.stroke();
  ctx.restore();
}

/** Направляющие выравнивания: пунктир по линии совпадения краёв или центров (экранные координаты). */
function drawGuides(ctx: CanvasRenderingContext2D, cam: Camera): void {
  ctx.strokeStyle = GUIDE_COLOR;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  for (const g of state.guides) {
    // полпикселя — чтобы однопиксельная линия была резкой
    const at = Math.round((g.axis === 'x' ? g.at - cam.x : g.at - cam.y) * cam.zoom) + 0.5;
    const from = (g.axis === 'x' ? g.from - cam.y : g.from - cam.x) * cam.zoom;
    const to = (g.axis === 'x' ? g.to - cam.y : g.to - cam.x) * cam.zoom;
    if (g.axis === 'x') {
      ctx.moveTo(at, from);
      ctx.lineTo(at, to);
    } else {
      ctx.moveTo(from, at);
      ctx.lineTo(to, at);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function withCurrentPlayback(el: Element): Element {
  if (el.type === 'coordinatePlane') return planePlaybackSnapshot(el, state.pageId);
  if (el.type === 'trigonometricCircle') return trigPlaybackSnapshot(el, state.pageId);
  return el;
}

/** Содержимое доски без интерфейса: кэш статики и превью живых объектов. */
function drawContent(ctx: CanvasRenderingContext2D, cache: SceneCache, cam: Camera, w: number, h: number, dpr: number, camSettled: boolean): void {
  drawDpr = dpr;
  const preview = recognitionPreview();
  cache.sync(cam, w, h, dpr, camSettled, preview?.backdrop ?? state.board, state.pageId, false, !!preview);
  if (state.layerPreview) {
    const layers = hasPlanePlayback(state.pageId) || hasTrigPlayback(state.pageId) ? state.layerPreview.map(withCurrentPlayback) : state.layerPreview;
    renderScene(ctx, layers, cam, w, h, dpr, state.board.grid, undefined, false, state.board.backgroundColor, state.board.coordLabels !== false);
  } else if (cache.cam) {
    cache.blit(ctx, cam, w, h, dpr);
    if (preview) {
      const z = dpr * cam.zoom;
      ctx.setTransform(z, 0, 0, z, -cam.x * z, -cam.y * z);
      const right = cam.x + w / cam.zoom, bottom = cam.y + h / cam.zoom;
      drawElement(ctx, preview.frame, cam.x, cam.y, right, bottom);
      for (const el of preview.above) drawElement(ctx, withCurrentPlayback(el), cam.x, cam.y, right, bottom);
    }
    // во время перетаскивания выделенное исключено из кэша — рисуем поверх;
    // в покое выделенный рендерится в кэше на своём слое
    if (state.liveEdit && state.board.elements.length > HEAVY_BOARD && state.selection.size > 0 && !state.board.elements.some(isPlaneContent)) {
      const zx0 = dpr * cam.zoom;
      ctx.setTransform(zx0, 0, 0, zx0, -cam.x * zx0, -cam.y * zx0);
      const ex0 = cam.x, ey0 = cam.y;
      const ex1 = cam.x + w / cam.zoom, ey1 = cam.y + h / cam.zoom;
      for (const el of state.board.elements) {
        if (!state.selection.has(el.id) || el.id === state.hideElId) continue;
        drawElement(ctx, withCurrentPlayback(cache === mainCache ? withFormulaMove(el) : el), ex0, ey0, ex1, ey1);
      }
    }
  }

  // превью живых объектов — поверх blit, в координатах сцены
  const zx = dpr * cam.zoom;
  ctx.setTransform(zx, 0, 0, zx, -cam.x * zx, -cam.y * zx);
  drawMathLayer(ctx, cam);
  if (state.liveStikyNote) drawStikyNotePaper(ctx, state.liveStikyNote);
  const activePlane = planeById(state.board.elements, state.drawingPlaneId ?? undefined);
  if (activePlane) { ctx.save(); clipToPlane(ctx, activePlane); }
  if (state.liveStroke && !activePlane && state.board.elements.some(el => el.layerPin === 'top')) {
    // Живой штрих тоже должен находиться под закреплёнными верхними объектами.
    const ls = state.liveStroke;
    const at = state.board.elements.findIndex(el => el.layerPin === 'top');
    const stroke: Element = { id: '', type: 'stroke', tool: ls.tool, color: ls.color,
      width: ls.tool === 'highlighter' ? ls.width * 3.2 : ls.width, opacity: ls.opacity, pts: ls.pts };
    const elements = preview ? [...preview.backdrop.elements, preview.frame, ...preview.above] : state.board.elements;
    const visible = hasPlanePlayback(state.pageId) || hasTrigPlayback(state.pageId) ? elements.map(withCurrentPlayback) : elements;
    renderScene(ctx, [...visible.slice(0, at), stroke, ...visible.slice(at)], cam, w, h, dpr, state.board.grid, undefined, false, state.board.backgroundColor, state.board.coordLabels !== false);
  } else if (state.liveStroke) {
    const ls = state.liveStroke;
    const base = ls.tool === 'highlighter' ? ls.width * 3.2 : ls.width;
    ctx.globalAlpha = ls.opacity ?? 1;
    ctx.fillStyle = ls.tool === 'highlighter' ? hexA(ls.color, HIGHLIGHTER_ALPHA) : ls.color;
    ctx.fill(ribbonPath(ls.pts, base));
    ctx.globalAlpha = 1;
  }
  if (state.liveShape) {
    const ls = state.liveShape;
    ctx.globalAlpha = ls.opacity ?? 1;
    drawShapeEl(ctx, {
      id: '', type: 'shape', shape: ls.shape,
      x: ls.x0, y: ls.y0, w: ls.x1 - ls.x0, h: ls.y1 - ls.y0,
      color: ls.color, width: ls.width,
      ...(ls.startCap ? { startCap: ls.startCap } : {}),
      ...(ls.endCap ? { endCap: ls.endCap } : {}),
      ...(ls.lineCurve ? { lineCurve: ls.lineCurve } : {}),
      ...(ls.lineDash ? { lineDash: ls.lineDash } : {}),
    });
    ctx.globalAlpha = 1;
  }
  if (activePlane) {
    ctx.restore();
    drawActivePlaneOutline(ctx, activePlane, cam.zoom);
  }
  if (state.liveSolid) {
    const ls = state.liveSolid;
    ctx.globalAlpha = ls.opacity ?? 1;
    drawSolidEl(ctx, fitSolid(ls.solid, ls.x0, ls.y0, ls.x1, ls.y1, { id: '', color: ls.color, width: ls.width }));
    ctx.globalAlpha = 1;
  }
  if (state.liveCoordinatePlane) {
    const { x0, y0, x1, y1 } = state.liveCoordinatePlane;
    const frame = fitPlaneFrame(x0, y0, x1, y1);
    drawCoordinatePlane(ctx, createCoordinatePlane('', frame), cam.zoom);
    ctx.save();
    ctx.lineWidth = 1 / cam.zoom;
    ctx.strokeStyle = '#3273f5';
    ctx.setLineDash([4 / cam.zoom, 3 / cam.zoom]);
    ctx.strokeRect(frame.x, frame.y, frame.w, frame.h);
    ctx.restore();
  }
  if (state.liveTrigonometricCircle) {
    const { x0, y0, x1, y1 } = state.liveTrigonometricCircle;
    const frame = fitTrigCircleFrame(x0, y0, x1, y1);
    drawTrigonometricCircle(ctx, createTrigonometricCircle('', frame), cam.zoom, undefined, trigPicture);
    ctx.save();
    ctx.lineWidth = 1 / cam.zoom;
    ctx.strokeStyle = '#3273f5';
    ctx.setLineDash([4 / cam.zoom, 3 / cam.zoom]);
    ctx.strokeRect(frame.x, frame.y, frame.w, frame.h);
    ctx.restore();
  }
  if (state.livePoly) {
    const lp = state.livePoly;
    const plane = planeById(state.board.elements, lp.planeId);
    if (plane) { ctx.save(); clipToPlane(ctx, plane); }
    ctx.globalAlpha = state.style.opacity ?? 1;
    ctx.strokeStyle = state.style.color;
    ctx.lineWidth = state.style.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (lp.pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(lp.pts[0].x, lp.pts[0].y);
      for (let i = 1; i < lp.pts.length; i++) ctx.lineTo(lp.pts[i].x, lp.pts[i].y);
      ctx.stroke();
    }
    if (lp.cursor && lp.pts.length > 0) {
      // резинка до курсора
      ctx.save();
      ctx.setLineDash([6 / cam.zoom, 4 / cam.zoom]);
      ctx.beginPath();
      ctx.moveTo(lp.pts[lp.pts.length - 1].x, lp.pts[lp.pts.length - 1].y);
      ctx.lineTo(lp.cursor.x, lp.cursor.y);
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    // узлы: поставленные точки + колечко на первой (замыкание)
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#3273f5';
    ctx.lineWidth = 1.5 / cam.zoom;
    for (let i = 0; i < lp.pts.length; i++) {
      const r = i === 0 ? 6 / cam.zoom : 4 / cam.zoom;
      ctx.beginPath();
      ctx.arc(lp.pts[i].x, lp.pts[i].y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    if (plane) { ctx.restore(); drawActivePlaneOutline(ctx, plane, cam.zoom); }
  }
  if (state.fadeStrokes.length > 0) drawFadeStrokes(ctx);
}

/** Цвет своего выделения на этот кадр: задаётся курсором пользователя (SPEC_NIGHT4 §4). */
let selColor = '#3273f5';

interface SelectionOutline {
  box: AABB;
  opacity: number;
  grouped: boolean;
}

let selectionPage = '';
let selectionIds: ReadonlySet<string> | null = null;
let selectionOutline: SelectionOutline | null = null;
let selectionTargetBox: AABB | undefined;
let selectionTransition: { from: SelectionOutline; progress: Spring; last: number; started: number } | null = null;
let selectionSpring: [number, number] | undefined;

/** Уменьшает рамку вокруг её центра в координатах доски. */
function contractSelection(box: AABB): AABB {
  const dx = (box.x1 - box.x0) * 0.24, dy = (box.y1 - box.y0) * 0.24;
  return { x0: box.x0 + dx, y0: box.y0 + dy, x1: box.x1 - dx, y1: box.y1 - dy };
}

function strokeSelectionBox(ctx: CanvasRenderingContext2D, cam: Camera, box: AABB): void {
  ctx.strokeRect((box.x0 - cam.x) * cam.zoom - 4, (box.y0 - cam.y) * cam.zoom - 4,
    (box.x1 - box.x0) * cam.zoom + 8, (box.y1 - box.y0) * cam.zoom + 8);
}

function drawLocalSelection(ctx: CanvasRenderingContext2D, cam: Camera, now: number): void {
  const selected = state.selection.size
    ? state.board.elements.filter(el => state.selection.has(el.id)).map(el => fromPlane(withFormulaMove(el), state.board.elements))
    : [];
  const grouped = selected.length > 1;
  const stamp = !grouped && selected[0]?.type === 'reactionStamp' ? selected[0] : null;
  const target: SelectionOutline | null = selected.length
    ? { box: grouped ? contentBBox(selected) : cacheOf(selected[0]).aabb, opacity: 1, grouped }
    : null;
  const page = state.view === 'board' ? `${state.project.id}:${state.pageId}` : '';
  const samePage = selectionPage === page;
  const changed = selectionIds !== state.selection
    && (!selectionIds || selectionIds.size !== state.selection.size || [...state.selection].some(id => !selectionIds!.has(id)));
  const prevBox = selectionTargetBox;
  const box = target?.box;
  // Нажатие уже готовит перенос, но прерываем анимацию только когда геометрия действительно меняется.
  const moving = state.liveEdit && !changed && box && prevBox
    && (box.x0 !== prevBox.x0 || box.y0 !== prevBox.y0 || box.x1 !== prevBox.x1 || box.y1 !== prevBox.y1);
  selectionPage = page;
  selectionIds = state.selection;
  selectionTargetBox = box;
  const mode = state.settings.animationMode;
  const reduced = (changed || selectionTransition) && reduceMotion();
  if (!samePage || !page || mode === 'off' || moving || reduced) {
    selectionTransition = null;
  } else if (changed) {
    const from = selectionOutline ?? (target && { ...target, box: contractSelection(target.box), opacity: 0 });
    if (from) {
      selectionSpring ??= spring('--menu-grow', [320, 28]);
      const progress = S(0, ...selectionSpring);
      progress.t = 1;
      selectionTransition = { from, progress, last: now, started: now };
    }
  }
  const transition = selectionTransition;
  let detailOpacity = 1;
  if (transition) {
    const { from, progress } = transition;
    const dt = clamp((now - transition.last) / 1000, 0, 0.05);
    transition.last = now;
    for (let i = 0; i < 4; i++) step(progress, dt / 4);
    const t = mode === 'enhanced' ? progress.x : 1 - (1 - clamp((now - transition.started) / 150, 0, 1)) ** 3;
    if (mode === 'enhanced' ? atRest(progress, 0.005) : t === 1) {
      selectionTransition = null;
      selectionOutline = target;
    } else {
      const to = target?.box ?? contractSelection(from.box);
      detailOpacity = clamp(t, 0, 1);
      const interpolate = (a: number, b: number) => a + (b - a) * detailOpacity;
      selectionOutline = {
        box: mode === 'enhanced' ? {
          x0: interpolate(from.box.x0, to.x0), y0: interpolate(from.box.y0, to.y0),
          x1: interpolate(from.box.x1, to.x1), y1: interpolate(from.box.y1, to.y1),
        } : target?.box ?? from.box,
        opacity: interpolate(from.opacity, target?.opacity ?? 0),
        grouped: target?.grouped ?? from.grouped,
      };
      requestRender();
    }
  } else selectionOutline = target;

  if (!selectionOutline) return;
  ctx.save();
  ctx.strokeStyle = selColor;
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = selectionOutline.opacity;
  ctx.setLineDash(selectionOutline.grouped ? [] : [5, 4]);
  if (stamp) {
    ctx.save();
    ctx.translate((stamp.x + stamp.w / 2 - cam.x) * cam.zoom, (stamp.y + stamp.h / 2 - cam.y) * cam.zoom);
    ctx.rotate(stamp.rot ?? 0);
    const w = stamp.w * cam.zoom, h = stamp.h * cam.zoom;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  } else {
    strokeSelectionBox(ctx, cam, selectionOutline.box);
  }
  if (target) {
    const editable = !state.linkMode && !readOnly();
    // Ручки всегда остаются в точках, по которым срабатывает перетаскивание.
    ctx.globalAlpha = detailOpacity;
    if (target.grouped) {
      ctx.setLineDash([5, 4]);
      for (const el of selected) strokeSelectionBox(ctx, cam, cacheOf(el).aabb);
    }
    ctx.setLineDash([]);
    if (editable && state.selection.size === 1) drawElHandles(ctx, cam, selected[0]);
    else if (editable) drawBoxHandles(ctx, cam, target.box, true);
  }
  ctx.restore();
}

const mainFlash: FlashScratch = { shape: document.createElement('canvas'), ring: document.createElement('canvas') };

function draw(): void {
  if (!ctx || !canvas) return;
  const cam = state.camera;
  selColor = mySelectionColor();
  if (cam !== lastCamRef) {
    lastCamRef = cam;
    lastCamChange = performance.now();
  }
  const camSettled = performance.now() - lastCamChange >= REBUILD_DELAY;

  drawContent(ctx, mainCache, cam, cssW, cssH, dpr, camSettled);
  // оверлеи в экранных координатах
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (state.flashes.length > 0) drawFlashes(ctx, cam, cssW, cssH, dpr, mainFlash);
  else releaseFlashScratch(mainFlash);
  if (state.attachmentPreview?.length) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#3273f5';
    ctx.fillStyle = 'rgba(50,115,245,0.16)';
    ctx.setLineDash([5, 4]);
    for (const preview of state.attachmentPreview) {
      for (const [id, fill] of [[preview.item, true], [preview.base, false]] as const) {
        const el = state.board.elements.find(e => e.id === id);
        if (!el) continue;
        const a = cacheOf(el).aabb;
        const x = (a.x0 - cam.x) * cam.zoom - 4, y = (a.y0 - cam.y) * cam.zoom - 4;
        const w = (a.x1 - a.x0) * cam.zoom + 8, h = (a.y1 - a.y0) * cam.zoom + 8;
        if (fill) ctx.fillRect(x, y, w, h); else ctx.strokeRect(x, y, w, h);
      }
    }
    ctx.setLineDash([]);
  }
  drawLocalSelection(ctx, cam, performance.now());
  if (state.tool === 'comment' && state.commentHoverId) {
    const target = state.board.elements.find(el => el.id === state.commentHoverId);
    if (target) {
      const a = cacheOf(target).aabb;
      ctx.strokeStyle = selColor;
      ctx.lineWidth = 2;
      ctx.strokeRect((a.x0 - cam.x) * cam.zoom - 4, (a.y0 - cam.y) * cam.zoom - 4, (a.x1 - a.x0) * cam.zoom + 8, (a.y1 - a.y0) * cam.zoom + 8);
    }
  }
  if (state.guides.length > 0) drawGuides(ctx, cam);
  if (state.marquee) {
    const m = state.marquee;
    ctx.strokeStyle = selColor;
    ctx.fillStyle = hexA(selColor, 0.06);
    ctx.lineWidth = 1;
    const x = Math.min(m.x0, m.x1);
    const y = Math.min(m.y0, m.y1);
    ctx.fillRect(x, y, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
    ctx.strokeRect(x, y, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
  }
  // выделения других участников совместной работы — рамки их цвета
  for (const fs of foreignSelections()) {
    ctx.strokeStyle = fs.color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    for (const el of state.board.elements) {
      if (!fs.ids.includes(el.id)) continue;
      const a = cacheOf(el).aabb;
      const fx = (a.x0 - cam.x) * cam.zoom - 4;
      const fy = (a.y0 - cam.y) * cam.zoom - 4;
      ctx.strokeRect(fx, fy, (a.x1 - a.x0) * cam.zoom + 8, (a.y1 - a.y0) * cam.zoom + 8);
    }
    ctx.setLineDash([]);
  }
  // у объектного ластика курсор — его иконка (CSS), кружок — только у ластика для пера и маркера
  if (state.tool === 'partEraser' && state.hover) {
    ctx.strokeStyle = '#7a828e';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    const er = eraserRadius();
    ctx.arc(state.hover.x, state.hover.y, er, 0, Math.PI * 2);
    ctx.stroke();
    if (!eraserSettled(er)) requestRender(); // гоним кадры, пока кружок сжимается
  }
  drawSpread(ctx, cam, cssW);
  drawLaser(ctx);
  if (present) drawPresent(camSettled);
  for (const fn of frameHooks) {
    // ошибка DOM-слоя над холстом не должна останавливать отрисовку доски
    try { fn(cam, cssW, cssH); } catch (e) { console.error(e); }
  }
}

const frameHooks = new Set<(cam: Camera, w: number, h: number) => void>();

/** Кадр основного холста нарисован (камера и размер холста) — DOM-слои над холстом встают по нему. Возвращает отписку. */
export function onBoardFrame(fn: (cam: Camera, w: number, h: number) => void): () => void {
  frameHooks.add(fn);
  return () => { frameHooks.delete(fn); };
}

// ----- Окно демонстрации -----
// Второй холст в отдельном окне (его показывают в видеозвонке): та же область доски,
// что видна в основном окне, но без интерфейса — ни выделения, ни ручек, ни рамки.
// Рисуется из этого же rAF, поэтому всегда синхронно с основным холстом.

interface PresentTarget {
  win: Window;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  dpr: number;
  cache: SceneCache;
  flash: FlashScratch;
  cleanup: () => void;
}
let present: PresentTarget | null = null;

function releaseFlashScratch(scratch: FlashScratch): void {
  if (scratch.shape.width !== 0 || scratch.shape.height !== 0) {
    scratch.shape.width = 0;
    scratch.shape.height = 0;
  }
  if (scratch.ring.width !== 0 || scratch.ring.height !== 0) {
    scratch.ring.width = 0;
    scratch.ring.height = 0;
  }
}

function releasePresentTarget(target: PresentTarget): void {
  target.cleanup();
  target.cache.release();
  releaseFlashScratch(target.flash);
}

/** Подключает холст окна демонстрации (canvas живёт в документе win). */
export function attachPresent(win: Window, c: HTMLCanvasElement): void {
  const pctx = c.getContext('2d');
  if (!pctx) return;
  if (present) releasePresentTarget(present);
  const cache = new SceneCache();
  const onRestored = () => {
    cache.invalidate(true);
    invalidateImages();
    requestRender();
  };
  const offCanvas = attachCanvasRecovery(c, onRestored);
  const offCache = attachCanvasRecovery(cache.canvas, onRestored);
  present = {
    win, canvas: c, ctx: pctx, w: 0, h: 0, dpr: 1, cache,
    flash: { shape: document.createElement('canvas'), ring: document.createElement('canvas') },
    cleanup: () => { offCanvas(); offCache(); },
  };
  requestRender();
}

export function detachPresent(): void {
  if (!present) return;
  const prev = present;
  present = null;
  releasePresentTarget(prev);
}

export function presenting(): boolean {
  return present !== null;
}

/** Холст окна демонстрации, если оно открыто. */
export function presentCanvas(): HTMLCanvasElement | null {
  return present && !present.win.closed ? present.canvas : null;
}

function drawPresent(camSettled: boolean): void {
  const p = present!;
  if (p.win.closed) { detachPresent(); return; }
  const w = p.win.innerWidth;
  const h = p.win.innerHeight;
  const pdpr = Math.min(p.win.devicePixelRatio || 1, 2);
  if (w !== p.w || h !== p.h || pdpr !== p.dpr) {
    p.w = w;
    p.h = h;
    p.dpr = pdpr;
    p.canvas.width = Math.round(w * pdpr);
    p.canvas.height = Math.round(h * pdpr);
    p.cache.resize(p.canvas.width, p.canvas.height);
  }
  if (w === 0 || h === 0 || cssW === 0 || cssH === 0) return;
  const c = p.ctx;
  const hold = state.hold;
  if (hold) {
    // автор в черновике: зрителям — та страница, с которой он ушёл, как её видели, и ничего живого
    const page = state.project.pages.find(pg => pg.id === hold.pageId) ?? state.project.pages[0];
    const hcam = presentCamera(hold.camera, cssW, cssH, w, h);
    p.cache.sync(hcam, w, h, pdpr, camSettled, page, page.id, true);
    if (p.cache.cam) p.cache.blit(c, hcam, w, h, pdpr);
    return;
  }
  const cam = state.camera;
  const pcam = presentCamera(cam, cssW, cssH, w, h);
  drawContent(c, p.cache, pcam, w, h, pdpr, camSettled);
  if (state.liveText) {
    // текст в процессе ввода: в основном окне его показывает редактор поверх холста
    const zx = pdpr * pcam.zoom;
    c.setTransform(zx, 0, 0, zx, -pcam.x * zx, -pcam.y * zx);
    // у фигуры контур уже в кэше — дорисовываем только надпись
    if (state.liveText.type === 'shape') drawShapeCaption(c, state.liveText);
    else drawElement(c, state.liveText, pcam.x, pcam.y, pcam.x + w / pcam.zoom, pcam.y + h / pcam.zoom);
  }
  c.setTransform(pdpr, 0, 0, pdpr, 0, 0);
  drawReactions(c, pcam, w, h, state.board.elements);
  if (state.flashes.length > 0) drawFlashes(c, pcam, w, h, pdpr, p.flash);
  else releaseFlashScratch(p.flash);
  // экранные координаты основного холста (указка, курсор) → окно демонстрации
  const k = pcam.zoom / cam.zoom;
  const ox = (cam.x - pcam.x) * pcam.zoom;
  const oy = (cam.y - pcam.y) * pcam.zoom;
  const hover = state.hover;
  if (hover && state.tool !== 'laser') {
    const x = hover.x * k + ox;
    const y = hover.y * k + oy;
    if (state.tool === 'partEraser') {
      c.strokeStyle = '#7a828e';
      c.lineWidth = 1.25;
      c.beginPath();
      c.arc(x, y, eraserRadius() * k, 0, Math.PI * 2);
      c.stroke();
    } else if (state.tool === 'eraser') {
      drawEraser(c, x, y);
    } else {
      drawPointer(c, x, y);
    }
  }
  c.setTransform(pdpr * k, 0, 0, pdpr * k, pdpr * ox, pdpr * oy);
  drawLaser(c);
}

let eraserPaths: Path2D[] | null = null;

/** Курсор объектного ластика в окне демонстрации — как в основном окне (см. ERASER_CURSOR). */
function drawEraser(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  eraserPaths ??= ERASER_PATHS.map(d => new Path2D(d));
  ctx.save();
  ctx.translate(x - ERASER_TIP.x, y - ERASER_TIP.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#ffffff';
  ctx.fill(eraserPaths[0]);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  for (const p of eraserPaths) ctx.stroke(p);
  ctx.strokeStyle = '#1f2329';
  ctx.lineWidth = 1.8;
  for (const p of eraserPaths) ctx.stroke(p);
  ctx.restore();
}

/** Курсор учителя: в окне демонстрации системного курсора нет, ученик видит этот. */
function drawPointer(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 16);
  ctx.lineTo(4.2, 12.2);
  ctx.lineTo(7, 18.4);
  ctx.lineTo(9.6, 17.2);
  ctx.lineTo(6.9, 11.2);
  ctx.lineTo(12, 11.2);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#1f2329';
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

function drawFadeStrokes(ctx: CanvasRenderingContext2D): void {
  const now = performance.now();
  const mode = state.settings.animationMode;
  const duration = FADE_STROKE_ANIMATION_MS[mode];
  clearTimeout(fadeRenderTimer);
  let nextStart = Infinity;
  let animating = false;
  state.fadeStrokes = state.fadeStrokes.filter(
    stroke => stroke.endT === null || now - stroke.endT < FADE_STROKE_DELAY_MS + duration,
  );
  for (const stroke of state.fadeStrokes) {
    const start = stroke.endT === null ? Infinity : stroke.endT + FADE_STROKE_DELAY_MS;
    let progress = 0;
    if (now >= start) {
      animating = true;
      progress = (now - start) / duration;
    } else {
      nextStart = Math.min(nextStart, start);
    }
    const points = mode === 'enhanced' ? trimStrokeStart(stroke.pts, progress) : stroke.pts;
    ctx.globalAlpha = (stroke.opacity ?? 1) * (1 - progress);
    ctx.fillStyle = hexA(stroke.color, HIGHLIGHTER_ALPHA);
    ctx.fill(ribbonPath(points, stroke.width));
  }
  ctx.globalAlpha = 1;
  if (animating) requestRender();
  else if (Number.isFinite(nextStart)) fadeRenderTimer = window.setTimeout(requestRender, Math.ceil(nextStart - now));
}

// Подсветка контура: силуэт элементов «раздувается» сдвинутыми копиями,
// затем сам силуэт вырезается — остаётся кольцо по форме объекта.
/** Служебные канвасы подсветки: свои у каждого холста. */
interface FlashScratch { shape: HTMLCanvasElement; ring: HTMLCanvasElement }

function flashAlpha(age: number, total: number): number {
  if (age < FLASH_IN) return age / FLASH_IN;
  if (age > total - FLASH_OUT) return Math.max(0, (total - age) / FLASH_OUT);
  return 1;
}

function drawFlashes(
  ctx: CanvasRenderingContext2D, cam: Camera, cssW: number, cssH: number, dpr: number, scratch: FlashScratch,
): void {
  const now = performance.now();
  state.flashes = state.flashes.filter(f => now - f.t < (f.ms ?? FLASH_MS));
  if (state.flashes.length === 0) {
    releaseFlashScratch(scratch);
    return;
  }
  const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
  const { shape: flashShape, ring: flashRing } = scratch;
  for (const c of [flashShape, flashRing]) {
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  }
  const sc = flashShape.getContext('2d')!;
  const rc = flashRing.getContext('2d')!;
  const vx1 = cam.x + cssW / cam.zoom, vy1 = cam.y + cssH / cam.zoom;
  const r = FLASH_R * dpr;
  const pad = r + 2;
  for (const f of state.flashes) {
    const ids = new Set(f.ids);
    const els = state.board.elements.filter(el => ids.has(el.id) && el.id !== state.hideElId);
    if (els.length === 0) continue;
    // работаем только в габарите подсвечиваемого — в пикселях канваса
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const el of els) {
      const a = cacheOf(el).aabb;
      x0 = Math.min(x0, a.x0); y0 = Math.min(y0, a.y0);
      x1 = Math.max(x1, a.x1); y1 = Math.max(y1, a.y1);
    }
    const bx = Math.max(0, Math.floor((x0 - cam.x) * cam.zoom * dpr - pad));
    const by = Math.max(0, Math.floor((y0 - cam.y) * cam.zoom * dpr - pad));
    const bw = Math.min(W, Math.ceil((x1 - cam.x) * cam.zoom * dpr + pad)) - bx;
    const bh = Math.min(H, Math.ceil((y1 - cam.y) * cam.zoom * dpr + pad)) - by;
    if (bw <= 0 || bh <= 0) continue;

    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.globalCompositeOperation = 'source-over';
    sc.clearRect(bx, by, bw, bh);
    const zx = dpr * cam.zoom;
    sc.setTransform(zx, 0, 0, zx, -cam.x * zx, -cam.y * zx);
    for (const el of els) drawElement(sc, el, cam.x, cam.y, vx1, vy1);
    sc.setTransform(1, 0, 0, 1, 0, 0);
    // полупрозрачное (маркер, сглаживание) уплотняем, затем красим силуэт
    sc.drawImage(flashShape, bx, by, bw, bh, bx, by, bw, bh);
    sc.drawImage(flashShape, bx, by, bw, bh, bx, by, bw, bh);
    sc.globalCompositeOperation = 'source-in';
    sc.fillStyle = FLASH_COLOR;
    sc.fillRect(bx, by, bw, bh);
    sc.globalCompositeOperation = 'source-over';

    rc.setTransform(1, 0, 0, 1, 0, 0);
    rc.globalCompositeOperation = 'source-over';
    rc.clearRect(bx, by, bw, bh);
    for (const rr of [r, r * 0.5]) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        rc.drawImage(flashShape, bx, by, bw, bh, bx + Math.cos(a) * rr, by + Math.sin(a) * rr, bw, bh);
      }
    }
    rc.globalCompositeOperation = 'destination-out';
    rc.drawImage(flashShape, bx, by, bw, bh, bx, by, bw, bh);
    rc.globalCompositeOperation = 'source-over';

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = flashAlpha(now - f.t, f.ms ?? FLASH_MS);
    ctx.shadowColor = FLASH_COLOR;
    ctx.shadowBlur = 10 * dpr;
    ctx.drawImage(flashRing, bx, by, bw, bh, bx, by, bw, bh);
    ctx.restore();
  }
  requestRender(); // гоним кадры до конца подсветки
}

/** Сужающаяся лента по точкам экрана: hw — полуширина в каждой точке. */
function taperPath(xs: number[], ys: number[], hw: number[]): Path2D {
  const path = new Path2D();
  const n = xs.length;
  const nx: number[] = [], ny: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const dx = xs[b] - xs[a], dy = ys[b] - ys[a];
    const len = Math.hypot(dx, dy) || 1;
    nx.push(-dy / len); ny.push(dx / len);
  }
  path.moveTo(xs[0] + nx[0] * hw[0], ys[0] + ny[0] * hw[0]);
  for (let i = 1; i < n; i++) path.lineTo(xs[i] + nx[i] * hw[i], ys[i] + ny[i] * hw[i]);
  // скруглённая голова в последней точке
  const th = Math.atan2(ny[n - 1], nx[n - 1]);
  path.arc(xs[n - 1], ys[n - 1], hw[n - 1], th, th - Math.PI, true);
  for (let i = n - 2; i >= 0; i--) path.lineTo(xs[i] - nx[i] * hw[i], ys[i] - ny[i] * hw[i]);
  path.closePath();
  return path;
}

/** Разбивает точки на росчерки: новый начинается с точки, у которой задан start. */
function laserStrokes(pts: LaserPt[]): LaserPt[][] {
  const out: LaserPt[][] = [];
  for (const p of pts) {
    if (p.start !== undefined || out.length === 0) out.push([]);
    out[out.length - 1].push(p);
  }
  return out;
}

/** Цвет, смешанный с белым: сердцевина следа светится ярче его краёв. */
function lighten(hex: string, t: number): string {
  const n = parseInt(hex.slice(1, 7), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * t);
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

/**
 * Сглаживание следа: лёгкий фильтр по соседним точкам убирает дрожь руки, а сплайн Катмулла — Рома
 * через них превращает ломаную в плавную кривую (иначе на быстром движении видны углы).
 */
function smoothTrail(xs: number[], ys: number[], ks: number[]): { xs: number[]; ys: number[]; ks: number[] } {
  const n = xs.length;
  if (n < 3) return { xs, ys, ks };
  let px = xs, py = ys;
  for (let pass = 0; pass < 2; pass++) {
    const nx = px.slice(), ny = py.slice();
    for (let i = 1; i < n - 1; i++) {
      nx[i] = (px[i - 1] + 2 * px[i] + px[i + 1]) / 4;
      ny[i] = (py[i - 1] + 2 * py[i] + py[i + 1]) / 4;
    }
    px = nx; py = ny;
  }
  const ox: number[] = [], oy: number[] = [], ok: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const i0 = Math.max(0, i - 1), i3 = Math.min(n - 1, i + 2);
    const steps = Math.min(8, Math.max(1, Math.ceil(Math.hypot(px[i + 1] - px[i], py[i + 1] - py[i]) / 3)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      ox.push(cr(px[i0], px[i], px[i + 1], px[i3]));
      oy.push(cr(py[i0], py[i], py[i + 1], py[i3]));
      ok.push(ks[i] + (ks[i + 1] - ks[i]) * t);
    }
  }
  ox.push(px[n - 1]); oy.push(py[n - 1]); ok.push(ks[n - 1]);
  return { xs: ox, ys: oy, ks: ok };
}

/** Светящийся след одного росчерка: сужается и гаснет к хвосту. pts — экранные точки, head — куда тянуть голову. */
function drawLaserTrail(
  ctx: CanvasRenderingContext2D, pts: { x: number; y: number; t: number }[], now: number, color: string,
  head: { x: number; y: number } | null,
): void {
  if (pts.length === 0) return;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const ks = pts.map(p => Math.pow(Math.max(0, 1 - (now - p.t) / LASER_TTL), 0.7));
  // хвост дотягиваем до курсора, чтобы голова не отставала
  if (head) { xs.push(head.x); ys.push(head.y); ks.push(1); }
  if (xs.length < 2) return;
  // свечение — широкий полупрозрачный ореол, а не shadowBlur: размытие
  // считается по габариту пути и на длинном следе стоит слишком дорого
  const s = smoothTrail(xs, ys, ks);
  ctx.fillStyle = hexA(color, 0.22);
  ctx.fill(taperPath(s.xs, s.ys, s.ks.map(v => v * LASER_R * 2.2)));
  ctx.fillStyle = color;
  ctx.fill(taperPath(s.xs, s.ys, s.ks.map(v => v * LASER_R)));
  ctx.fillStyle = lighten(color, 0.85);
  ctx.fill(taperPath(s.xs, s.ys, s.ks.map(v => v * LASER_R * 0.38)));
}

/** Голова указки: яркая точка с ореолом. */
function drawLaserHead(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.fillStyle = hexA(color, 0.25);
  ctx.beginPath();
  ctx.arc(x, y, LASER_R * 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, LASER_R + 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, 2.2, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Лазерная указка. След появляется, только пока кнопка зажата; без нажатия под курсором — одна голова.
 * Указки других участников приходят в координатах сцены и переводятся в экранные текущей камерой.
 */
function drawLaser(ctx: CanvasRenderingContext2D): void {
  const now = performance.now();
  const alive = state.laserPts.filter(p => now - p.t < LASER_TTL);
  if (alive.length !== state.laserPts.length) state.laserPts = alive;
  const remote = state.remoteLasers;
  const cam = state.camera;
  let busy = alive.length > 0;
  const hover = state.tool === 'laser' ? state.hover : null;
  const mine = state.tool === 'laser' ? state.style.color : LASER_COLOR;
  const strokes = laserStrokes(alive);
  strokes.forEach((seg, i) => {
    const live = state.laserDown && i === strokes.length - 1;
    drawLaserTrail(ctx, seg, now, seg[0].start ?? mine, live ? hover : null);
  });
  for (const [uid, r] of remote) {
    r.pts = r.pts.filter(p => now - p.t < LASER_TTL);
    if (r.pts.length === 0 && !r.down) { remote.delete(uid); continue; }
    if (r.pts.length === 0) continue;
    busy = true;
    const screen = r.pts.map(p => ({ x: (p.x - cam.x) * cam.zoom, y: (p.y - cam.y) * cam.zoom, t: p.t, start: p.start }));
    const segs = laserStrokes(screen);
    segs.forEach(seg => drawLaserTrail(ctx, seg, now, seg[0].start ?? LASER_COLOR, null));
    const tip = screen[screen.length - 1];
    if (r.down && tip) drawLaserHead(ctx, tip.x, tip.y, segs[segs.length - 1][0].start ?? LASER_COLOR);
  }
  if (hover) drawLaserHead(ctx, hover.x, hover.y, mine);
  else if (state.laserDown && alive.length > 0) {
    const tip = alive[alive.length - 1];
    drawLaserHead(ctx, tip.x, tip.y, strokes[strokes.length - 1][0].start ?? mine);
  }
  if (busy) requestRender(); // гоним кадры, пока след гаснет
}

export function contentBBox(elements: Element[], reference = elements) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const el of elements) {
    if (isPlaneContent(el) && planeById(elements, el.planeId)) continue;
    const a = visibleElementBox(el, reference);
    if (!a) continue;
    x0 = Math.min(x0, a.x0);
    y0 = Math.min(y0, a.y0);
    x1 = Math.max(x1, a.x1);
    y1 = Math.max(y1, a.y1);
  }
  return x0 === Infinity ? { x0: 0, y0: 0, x1: 0, y1: 0, w: 0, h: 0 } : { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}
