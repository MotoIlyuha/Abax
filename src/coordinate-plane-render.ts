import { drawPlanePoints, type PointLabelBox } from './coordinate-plane-point-render';
import { drawPlaneGraphs } from './coordinate-plane-graph-render';
import { PLANE_BACKGROUND } from './coordinate-plane';
import { GRAPH_LIMITS } from './coordinate-plane-graphs';
import type { MathPicture } from './math/typeset';
import type { CoordinatePlaneEl, CoordinatePlaneGraph } from './types';

interface Viewport {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Tick {
  position: number;
  value: number;
}

const MAX_TICKS = 256;

/** Подвыборка кратных заданному шагу. Бюджет применяется к видимой части, а не ко всей рамке. */
export function planeTicks(
  min: number,
  max: number,
  origin: number,
  scale: number,
  step: number,
  spacing: number,
  span: number,
): Tick[] {
  const base = scale * step;
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(origin) || min > max) return [];
  const minimum = Math.max(spacing, span / (MAX_TICKS - 1), Math.abs(origin) * Number.EPSILON * 4);
  let multiple = 1;
  if (minimum > base) {
    const ratio = minimum / base;
    const decade = 10 ** Math.floor(Math.log10(ratio));
    const factor = ratio / decade;
    multiple = decade * (factor <= 1 ? 1 : factor <= 2 ? 2 : factor <= 5 ? 5 : 10);
  }
  const stride = base * multiple;
  if (!Number.isFinite(stride) || stride <= 0) return [];
  const first = Math.ceil((min - origin) / stride);
  const last = Math.floor((max - origin) / stride);
  const ticks: Tick[] = [];
  for (let i = 0; i < MAX_TICKS && first + i <= last; i++) {
    const index = first + i;
    ticks.push({ position: origin + index * stride, value: index * step * multiple });
  }
  return ticks;
}

const normalNumber = new Intl.NumberFormat('ru', { useGrouping: false, maximumSignificantDigits: 9 });

function labelOf(value: number): string {
  const absolute = Math.abs(value);
  const text =
    absolute >= 1e6 || (absolute > 0 && absolute < 0.0001)
      ? value
          .toExponential(2)
          .replace(/\.?0+e/, 'e')
          .replace('.', ',')
      : normalNumber.format(value);
  return text.replace(/^-/, '−');
}

export function planeColors(plane: CoordinatePlaneEl): { axis: string; grid: string } {
  const { axisColor, gridColor, backgroundColor } = plane.settings;
  const color = (backgroundColor ?? PLANE_BACKGROUND).slice(1);
  const rgb = color.length === 3 ? color.replace(/./g, (digit) => digit + digit) : color;
  const [red, green, blue] = [0, 2, 4].map((at) => Number.parseInt(rgb.slice(at, at + 2), 16));
  const dark = red * 0.2126 + green * 0.7152 + blue * 0.0722 < 135;
  return { axis: axisColor ?? (dark ? '#e5e9f2' : '#354256'), grid: gridColor ?? (dark ? '#70849d' : '#a9bbd1') };
}

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, unit: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - dx * 8 * unit - dy * 3.5 * unit, y - dy * 8 * unit + dx * 3.5 * unit);
  ctx.lineTo(x - dx * 8 * unit + dy * 3.5 * unit, y - dy * 8 * unit - dx * 3.5 * unit);
  ctx.closePath();
  ctx.fill();
}

export function planeLegendGraphs(plane: CoordinatePlaneEl): CoordinatePlaneGraph[] {
  return plane.graphLegend ? (plane.graphs ?? []).filter(({ visible }) => visible) : [];
}

export function planeLegendLayout(
  plane: CoordinatePlaneEl,
  zoom: number,
  pictureOf: (graph: CoordinatePlaneGraph) => MathPicture | undefined,
) {
  const rows = planeLegendGraphs(plane).flatMap((graph) => {
    const picture = pictureOf(graph);
    return picture ? [{ graph, picture }] : [];
  });
  if (!rows.length) return;

  const rowHeight = 24;
  const maxUnit = Math.min(plane.h / (rows.length * rowHeight + 24), plane.w / 96);
  const baseUnit = Math.min(1 / zoom, maxUnit);
  const inset = 8 * baseUnit;
  const availableWidth = plane.w - 2 * inset;
  const basePad = 6 * baseUnit;
  const baseFormulaX = 36 * baseUnit;
  const maxFormulaW = Math.min(plane.w * 0.65, availableWidth) - baseFormulaX - basePad;
  const baseWidths = rows.map(({ picture }) => Math.min(maxFormulaW, 16 * baseUnit * picture.ratio));
  const baseWidth = baseFormulaX + Math.max(...baseWidths) + basePad;
  const maxScale = Math.min(GRAPH_LIMITS.legendScale[1], maxUnit / baseUnit, availableWidth / baseWidth);
  const scale = Math.min(plane.graphLegendScale ?? 1, maxScale);
  const u = baseUnit * scale;
  const pad = basePad * scale;
  const formulaX = baseFormulaX * scale;
  const widths = baseWidths.map((width) => width * scale);
  const width = baseWidth * scale;
  const height = rows.length * rowHeight * u + 2 * pad;
  return { rows, widths, width, height, inset, pad, formulaX, rowHeight, u, scale, maxScale };
}

function drawPlaneLegend(
  ctx: CanvasRenderingContext2D,
  plane: CoordinatePlaneEl,
  zoom: number,
  pictureOf: (graph: CoordinatePlaneGraph) => MathPicture | undefined,
): void {
  const layout = planeLegendLayout(plane, zoom, pictureOf);
  if (!layout) return;
  const { rows, widths, width, height, inset, pad, formulaX, rowHeight, u } = layout;
  ctx.save();
  ctx.translate(inset, inset);
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, 5 * u);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#b7c3d3';
  ctx.lineWidth = u;
  ctx.setLineDash([]);
  ctx.stroke();
  rows.forEach(({ graph, picture }, index) => {
    const y = pad + (index + 0.5) * rowHeight * u;
    // Подложка образца совпадает с фоном КП, в том числе для светлых линий.
    ctx.fillStyle = plane.settings.backgroundColor ?? PLANE_BACKGROUND;
    ctx.fillRect(pad, y - 5 * u, 22 * u, 10 * u);
    ctx.beginPath();
    ctx.moveTo(pad + 2 * u, y);
    ctx.lineTo(pad + 20 * u, y);
    ctx.strokeStyle = graph.color;
    ctx.lineWidth = Math.min(4, Math.max(2, graph.width)) * u;
    ctx.lineCap = 'round';
    ctx.setLineDash(graph.style === 'dashed' ? [5 * u, 4 * u] : graph.style === 'dotted' ? [0, 5 * u] : []);
    ctx.stroke();
    const w = widths[index];
    const h = w / picture.ratio;
    ctx.drawImage(picture.image, formulaX, y - h / 2, w, h);
  });
  ctx.restore();
}

export interface PlaneDropPreview {
  id: string;
  outline: string;
  graph?: CoordinatePlaneGraph;
}

export function drawCoordinatePlane(
  ctx: CanvasRenderingContext2D,
  plane: CoordinatePlaneEl,
  zoom: number,
  view?: Viewport,
  onGraphsReady?: () => void,
  legendPicture?: (graph: CoordinatePlaneGraph) => MathPicture | undefined,
  drop?: PlaneDropPreview,
): void {
  const { x, y, w, h, settings: s } = plane;
  if (!Number.isFinite(zoom) || zoom <= 0 || !(w > 0 && h > 0)) return;
  const bounds = view ?? { x0: x, y0: y, x1: x + w, y1: y + h };
  const minX = Math.max(0, bounds.x0 - x),
    maxX = Math.min(w, bounds.x1 - x);
  const minY = Math.max(0, bounds.y0 - y),
    maxY = Math.min(h, bounds.y1 - y);
  const spanX = Math.min(w, bounds.x1 - bounds.x0),
    spanY = Math.min(h, bounds.y1 - bounds.y0);
  if (minX > maxX || minY > maxY) return;
  const u = 1 / zoom;
  const ox = s.originX,
    oy = s.originY;
  const horizontal = oy >= 0 && oy <= h;
  const vertical = ox >= 0 && ox <= w;
  const xTicks = (step: number, pixels: number) => planeTicks(minX, maxX, ox, s.scaleX, step, pixels * u, spanX);
  const yTicks = (step: number, pixels: number) => planeTicks(minY, maxY, oy, s.scaleY, step, pixels * u, spanY);
  const colors = planeColors(plane);
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  ctx.fillStyle = s.backgroundColor ?? PLANE_BACKGROUND;
  ctx.fillRect(0, 0, w, h);
  if (s.showGrid && s.gridOpacity > 0) {
    ctx.save();
    ctx.globalAlpha *= s.gridOpacity;
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = Math.max(s.gridWidth, 0.6 * u);
    ctx.beginPath();
    for (const tick of xTicks(s.gridStep, 12)) {
      if (tick.value === 0 && s.showAxes) continue;
      ctx.moveTo(tick.position, minY);
      ctx.lineTo(tick.position, maxY);
    }
    for (const tick of yTicks(s.gridStep, 12)) {
      if (tick.value === 0 && s.showAxes) continue;
      ctx.moveTo(minX, tick.position);
      ctx.lineTo(maxX, tick.position);
    }
    ctx.stroke();
    ctx.restore();
  }
  const xMarks = horizontal && (s.showAxes || s.showLabels) ? xTicks(s.labelStep, s.showLabels ? 38 : 13) : [];
  const yMarks = vertical && (s.showAxes || s.showLabels) ? yTicks(s.labelStep, s.showLabels ? 29 : 13) : [];
  ctx.fillStyle = ctx.strokeStyle = colors.axis;
  if (s.showAxes) {
    ctx.lineWidth = Math.max(s.axisWidth, u);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    if (horizontal) {
      ctx.moveTo(0, oy);
      ctx.lineTo(w, oy);
      for (const tick of xMarks) {
        if (tick.value === 0) continue;
        ctx.moveTo(tick.position, oy - 3 * u);
        ctx.lineTo(tick.position, oy + 3 * u);
      }
    }
    if (vertical) {
      ctx.moveTo(ox, 0);
      ctx.lineTo(ox, h);
      for (const tick of yMarks) {
        if (tick.value === 0) continue;
        ctx.moveTo(ox - 3 * u, tick.position);
        ctx.lineTo(ox + 3 * u, tick.position);
      }
    }
    ctx.stroke();
    if (s.showArrows && Math.min(w, h) > 18 * u) {
      if (horizontal) arrow(ctx, w - u, oy, 1, 0, u);
      if (vertical) arrow(ctx, ox, u, 0, -1, u);
    }
    if (horizontal && vertical) {
      ctx.beginPath();
      ctx.arc(ox, oy, 2 * u, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  const axisLabels: PointLabelBox[] = [];
  if (Math.min(w, h) >= 36 * u) {
    const printLabel = (label: string, left: number, center: number, width?: number) => {
      ctx.fillText(label, left, center);
      if (plane.significantPoints?.coordinates)
        axisLabels.push({
          x: left - u,
          y: center - 7 * u,
          w: (width ?? ctx.measureText(label).width) + 2 * u,
          h: 14 * u,
        });
    };
    ctx.font = `${12 * u}px "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const labelY = oy + (oy + 20 * u <= h ? 13 : -13) * u;
    let lastX = -Infinity;
    if (s.showLabels) {
      for (const tick of xMarks) {
        if (tick.value === 0) continue;
        const label = labelOf(tick.value);
        const half = ctx.measureText(label).width / 2;
        const left = tick.position - half,
          right = tick.position + half;
        if (
          left < 4 * u ||
          right > w - 19 * u ||
          left < lastX + 6 * u ||
          (vertical && left < ox + 22 * u && right > ox - 22 * u)
        )
          continue;
        printLabel(label, left, labelY, 2 * half);
        lastX = right;
      }
      for (const tick of yMarks) {
        if (
          tick.value === 0 ||
          tick.position < 23 * u ||
          tick.position > h - 5 * u ||
          (horizontal && Math.abs(tick.position - oy) < 27 * u)
        )
          continue;
        const label = labelOf(-tick.value);
        const width = ctx.measureText(label).width;
        const left = ox >= width + 10 * u ? ox - width - 7 * u : ox + 7 * u;
        if (left + width <= w - 4 * u) printLabel(label, left, tick.position, width);
      }
      if (horizontal && vertical) {
        const zeroX = ox + (ox >= 16 * u ? -13 : 7) * u;
        if (zeroX + 8 * u <= w) printLabel('0', zeroX, labelY);
      }
    }
    if (s.showAxes) {
      if (horizontal) printLabel('X', w - 19 * u, oy + (oy >= 17 * u ? -10 : 10) * u);
      if (vertical) printLabel('Y', ox + (ox + 20 * u <= w ? 8 : -15) * u, 12 * u);
    }
  }
  const graphView = { minX, maxX, minY, maxY };
  if (plane.graphs?.length || drop?.graph) drawPlaneGraphs(ctx, plane, zoom, graphView, onGraphsReady, drop?.graph);
  if (plane.graphs?.length) {
    drawPlanePoints(ctx, plane, zoom, graphView, onGraphsReady, axisLabels);
    if (legendPicture) drawPlaneLegend(ctx, plane, zoom, legendPicture);
  }
  if (plane.color && plane.width) {
    ctx.strokeStyle = plane.color;
    ctx.lineWidth = plane.width * 2;
    ctx.strokeRect(0, 0, w, h);
  }
  if (drop) {
    ctx.strokeStyle = drop.outline;
    ctx.lineWidth = 2 * u;
    ctx.strokeRect(u, u, w - 2 * u, h - 2 * u);
  }
  ctx.restore();
}
