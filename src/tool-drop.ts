// Фигуры и стереометрические тела при перетаскивании имеют постоянный экранный размер.
// Липкий стикер сохраняет свой размер на холсте при любом масштабе.

import type { Element, LineCurve, LineDash, PolyEl, Pt, ShapeEl, SolidKind, ToolId } from './types';
import { STIKY_NOTE_W, STIKY_NOTE_H } from './geom';
import { lineStyleFields } from './line';
import { fitSolid, SOLID_CLICK_SIZE } from './solid';
import { opacityField } from './state';
import { createCoordinatePlane, fitPlaneFrame, PLANE_CLICK_SIZE } from './coordinate-plane';
import { createTrigonometricCircle, fitTrigCircleFrame } from './trigonometric-circle';
import { TRIG_CLICK_SIZE } from './trigonometric-circle-math';

/** Минимальные экранные размеры новых фигур. */
const SHAPE_SIZE: Record<ShapeEl['shape'], [number, number]> = {
  rect: [180, 120],
  ellipse: [180, 120],
  triangle: [160, 140],
  line: [180, 110],
};

/** Ломаная без протягивания — знакомый зигзаг, как на иконке инструмента. */
const POLY_POINTS: Pt[] = [
  { x: -90, y: 40, p: 0.5 },
  { x: -45, y: -40, p: 0.5 },
  { x: 0, y: 40, p: 0.5 },
  { x: 45, y: -40, p: 0.5 },
  { x: 90, y: 40, p: 0.5 },
];

const SHAPE_TOOLS = new Set<ToolId>(['rect', 'ellipse', 'triangle', 'line', 'arrow', 'poly']);
const SOLID_TOOLS = new Set<ToolId>(['cube', 'box', 'prism', 'pyramid', 'truncPyramid', 'cylinder', 'cone', 'truncCone', 'sphere']);

/** Инструмент можно «выронить» на холст — на нём появляется соответствующий объект. */
export function canDropTool(tool: ToolId): boolean {
  return SHAPE_TOOLS.has(tool) || SOLID_TOOLS.has(tool) || tool === 'stikyNote' || tool === 'coordinatePlane' || tool === 'trigonometricCircle';
}

export interface DropStyle {
  color: string;
  width: number;
  opacity?: number;
  lineStyle?: { curve: LineCurve; dash: LineDash };
}

/**
 * Объект, который создаётся при броске инструмента в точку сцены at.
 * zoom — текущий масштаб холста (переводит экранные размеры в сцену).
 */
export function toolDropElement(
  tool: ToolId,
  id: string,
  at: { x: number; y: number },
  zoom: number,
  style: DropStyle,
  stikyNoteColor: string,
): Element | null {
  if (!canDropTool(tool)) return null;
  if (tool === 'coordinatePlane') {
    const { w, h } = PLANE_CLICK_SIZE;
    return createCoordinatePlane(id, fitPlaneFrame(at.x - w / 2, at.y - h / 2, at.x + w / 2, at.y + h / 2));
  }
  if (tool === 'trigonometricCircle') {
    const { w, h } = TRIG_CLICK_SIZE;
    return createTrigonometricCircle(id, fitTrigCircleFrame(at.x - w / 2, at.y - h / 2, at.x + w / 2, at.y + h / 2));
  }
  if (tool === 'stikyNote') {
    return {
      id, type: 'stikyNote',
      x: at.x - STIKY_NOTE_W / 2, y: at.y - STIKY_NOTE_H / 2, w: STIKY_NOTE_W, h: STIKY_NOTE_H,
      text: '', color: stikyNoteColor,
    };
  }
  if (SOLID_TOOLS.has(tool)) {
    const [sw, sh] = SOLID_CLICK_SIZE[tool as SolidKind];
    const w = sw / zoom;
    const h = sh / zoom;
    const solid = fitSolid(
      tool as SolidKind,
      at.x - w / 2, at.y - h / 2, at.x + w / 2, at.y + h / 2,
      { id, color: style.color, width: style.width },
    );
    return { ...solid, ...opacityField(style.opacity) };
  }
  if (tool === 'poly') {
    const pts = POLY_POINTS.map(p => ({ x: at.x + p.x / zoom, y: at.y + p.y / zoom, p: p.p }));
    const poly: PolyEl = {
      id, type: 'poly', closed: false, color: style.color, width: style.width,
      ...opacityField(style.opacity), pts,
    };
    return poly;
  }
  if (tool === 'line' || tool === 'arrow') {
    const [sw, sh] = SHAPE_SIZE.line;
    const w = sw / zoom;
    const h = sh / zoom;
    return {
      id, type: 'shape', shape: 'line',
      x: at.x - w / 2, y: at.y + h / 2, w, h: -h,
      color: style.color, width: style.width, ...opacityField(style.opacity),
      ...(tool === 'arrow' ? { endCap: 'arrow' as const } : {}),
      ...lineStyleFields(style.lineStyle?.curve, style.lineStyle?.dash),
    };
  }
  const shape = tool as ShapeEl['shape'];
  const [sw, sh] = SHAPE_SIZE[shape];
  const w = sw / zoom;
  const h = sh / zoom;
  return {
    id, type: 'shape', shape,
    x: at.x - w / 2, y: at.y - h / 2, w, h,
    color: style.color, width: style.width, ...opacityField(style.opacity),
  };
}
