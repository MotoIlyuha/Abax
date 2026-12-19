import { describe, expect, it } from 'vitest';
import { applyBoardPatch } from '../../src/delta';
import { parseProject, sanitizeElement } from '../../src/file';
import { applyHandle, elementAABB, elementHandles, hitTest, scaleElement, translateElement } from '../../src/geom';
import { describeChange } from '../../src/history-diff';
import {
  LINE_CAPS,
  LINE_CURVES,
  LINE_DASHES,
  capGeometry,
  curveCubicSegments,
  evalCubic,
  hitLineHandle,
  insertLineNode,
  lineDashPattern,
  lineEndAngles,
  lineNodes,
  lineSampledPath,
  moveOrthoSegment,
  orthoPoints,
  orthoSegments,
  removeLineNode,
  trimLinePolyline,
} from '../../src/line';
import {
  addElement,
  applyStyleToSelection,
  redo,
  replaceElements,
  setSelection,
  state,
  swapLineCaps,
  undo,
} from '../../src/state';
import { toolDropElement } from '../../src/tool-drop';
import type { Page, ShapeEl } from '../../src/types';

const makeLine = (o: Partial<ShapeEl> = {}): ShapeEl => ({
  id: 'l1',
  type: 'shape',
  shape: 'line',
  x: 0,
  y: 0,
  w: 100,
  h: 0,
  color: '#1f2329',
  width: 4,
  ...o,
});

describe('единая модель линии и обратная совместимость', () => {
  it('мигрирует старый shape arrow в shape line с endCap arrow через sanitizeElement, parseProject и applyBoardPatch', () => {
    const legacy = {
      id: 'old-arrow',
      type: 'shape',
      shape: 'arrow',
      x: 10,
      y: 20,
      w: 100,
      h: -40,
      color: '#123456',
      width: 3,
    };
    const clean = sanitizeElement(legacy) as ShapeEl;
    expect(clean).toEqual({
      id: 'old-arrow',
      type: 'shape',
      shape: 'line',
      endCap: 'arrow',
      x: 10,
      y: 20,
      w: 100,
      h: -40,
      color: '#123456',
      width: 3,
    });

    const project = parseProject({
      id: 'p1',
      name: 'Старый проект',
      createdAt: 1,
      updatedAt: 1,
      pages: [{ id: 'pg1', name: 'Лист', grid: 'none', elements: [legacy] }],
    });
    expect(project?.pages[0].elements[0]).toEqual(clean);

    const page: Page = { id: 'pg1', name: 'Лист', grid: 'none', elements: [] };
    const patched = applyBoardPatch(page, {
      t: 'patch',
      pageId: 'pg1',
      rev: 1,
      ops: [{ op: 'put', el: legacy as unknown as ShapeEl }],
    });
    expect(patched.elements[0]).toEqual(clean);
  });

  it('сохраняет валидные поля линии и очищает значения по умолчанию и битые узлы', () => {
    const valid = sanitizeElement(
      makeLine({
        startCap: 'triangle',
        endCap: 'stealth',
        lineCurve: 'curve',
        lineDash: 'dashed',
        pts: [{ x: 40, y: -30 }],
      }),
    ) as ShapeEl;
    expect(valid).toMatchObject({
      shape: 'line',
      startCap: 'triangle',
      endCap: 'stealth',
      lineCurve: 'curve',
      lineDash: 'dashed',
      pts: [{ x: 40, y: -30 }],
    });

    const defaults = sanitizeElement({
      ...makeLine(),
      startCap: 'none',
      endCap: 'none',
      lineCurve: 'straight',
      lineDash: 'solid',
      pts: [{ x: 10, y: Number.NaN }],
    }) as ShapeEl;
    expect(defaults.startCap).toBeUndefined();
    expect(defaults.endCap).toBeUndefined();
    expect(defaults.lineCurve).toBeUndefined();
    expect(defaults.lineDash).toBeUndefined();
    expect(defaults.pts).toBeUndefined();

    const invalid = sanitizeElement({
      ...makeLine(),
      startCap: 'diamond',
      lineCurve: 'spiral',
      lineDash: 'zigzag',
    }) as ShapeEl;
    expect(invalid.startCap).toBeUndefined();
    expect(invalid.lineCurve).toBeUndefined();
    expect(invalid.lineDash).toBeUndefined();
  });

  it('toolDropElement создаёт line и arrow одним shape с нужными наконечниками и стилем', () => {
    const baseStyle = {
      color: '#112233',
      width: 3,
      lineStyle: { curve: 'ortho' as const, dash: 'dotted' as const },
    };
    const l = toolDropElement('line', 'l', { x: 100, y: 100 }, 1, baseStyle, '#ffe066') as ShapeEl;
    const a = toolDropElement('arrow', 'a', { x: 100, y: 100 }, 1, baseStyle, '#ffe066') as ShapeEl;
    expect(l).toMatchObject({ shape: 'line', lineCurve: 'ortho', lineDash: 'dotted' });
    expect(l.endCap).toBeUndefined();
    expect(a).toMatchObject({ shape: 'line', endCap: 'arrow', lineCurve: 'ortho', lineDash: 'dotted' });
  });

  it('содержит ровно 5 наконечников, 3 изгиба и 3 типа линии', () => {
    expect(LINE_CAPS).toEqual(['none', 'arrow', 'stealth', 'sharp', 'triangle']);
    expect(LINE_CURVES).toEqual(['straight', 'ortho', 'curve']);
    expect(LINE_DASHES).toEqual(['solid', 'dashed', 'dotted']);
    expect(lineDashPattern('solid', 4)).toEqual([]);
    expect(lineDashPattern('dashed', 4)).toHaveLength(2);
    expect(lineDashPattern('dotted', 4)[0]).toBeLessThan(0.1);
  });
});

describe('сегментация и редактирование ручками', () => {
  it('вставляет, перемещает и удаляет промежуточный узел с сохранением концов', () => {
    const l = makeLine({ x: 10, y: 20, w: 100, h: 0 });
    const withNode = insertLineNode(l, 0, { x: 60, y: -20 });
    expect(withNode.pts).toEqual([{ x: 50, y: -40 }]);
    expect(lineNodes(withNode)).toEqual([
      { x: 10, y: 20 },
      { x: 60, y: -20 },
      { x: 110, y: 20 },
    ]);

    const movedNode = applyHandle(withNode, { kind: 'node', i: 0 }, { x: 70, y: -30, p: 0.5 }) as ShapeEl;
    expect(lineNodes(movedNode)).toEqual([
      { x: 10, y: 20 },
      { x: 70, y: -30 },
      { x: 110, y: 20 },
    ]);

    const movedStart = applyHandle(movedNode, { kind: 'end', i: 0 }, { x: 30, y: 40, p: 0.5 }) as ShapeEl;
    expect(lineNodes(movedStart)).toEqual([
      { x: 30, y: 40 },
      { x: 70, y: -30 },
      { x: 110, y: 20 },
    ]);

    const reduced = removeLineNode(movedStart, 0);
    expect(reduced?.pts).toBeUndefined();
    expect(lineNodes(reduced!)).toEqual([
      { x: 30, y: 40 },
      { x: 110, y: 20 },
    ]);
    expect(removeLineNode(reduced!, 0)).toBeNull();
  });

  it('строит ортогональный маршрут, показывает пилюли и двигает средний сегмент', () => {
    const l = makeLine({ x: 0, y: 0, w: 200, h: 100, lineCurve: 'ortho' });
    const pts = orthoPoints(l);
    expect(pts).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const segs = orthoSegments(pts);
    expect(segs.map((s) => s.axis)).toEqual(['y', 'x', 'y']);

    const handles = elementHandles(l, 1);
    const pills = handles.filter((h) => h.h.kind === 'segment');
    expect(pills).toHaveLength(3);
    expect(handles.some((h) => h.h.kind === 'insert')).toBe(false);

    const middlePill = pills[1];
    expect(hitLineHandle(middlePill, middlePill.x, middlePill.y + 6, 1, 8)).toBe(true);
    expect(hitLineHandle(middlePill, middlePill.x + 20, middlePill.y, 1, 8)).toBe(false);

    const shifted = moveOrthoSegment(l, 1, { x: 140, y: 50 });
    const shiftedPts = orthoPoints(shifted);
    expect(shiftedPts).toEqual([
      { x: 0, y: 0 },
      { x: 140, y: 0 },
      { x: 140, y: 100 },
      { x: 200, y: 100 },
    ]);

    // Сдвиг крайнего сегмента сохраняет начало закреплённым.
    const movedEdge = moveOrthoSegment(l, 0, { x: 40, y: -30 });
    expect(orthoPoints(movedEdge)[0]).toEqual({ x: 0, y: 0 });
    expect(orthoPoints(movedEdge).some((p) => p.y === -30)).toBe(true);
  });

  it('строит плавную кривую, размещает точку вставки на самой кривой и вычисляет касательные', () => {
    const l = makeLine({ x: 0, y: 0, w: 200, h: 0, lineCurve: 'curve', pts: [{ x: 100, y: -80 }] });
    const segs = curveCubicSegments(lineNodes(l));
    expect(segs).toHaveLength(2);
    const mid0 = evalCubic(segs[0], 0.5);
    const handles = elementHandles(l, 1);
    const insert0 = handles.find((h) => h.h.kind === 'insert' && h.h.i === 0)!;
    expect(insert0.x).toBeCloseTo(mid0.x, 6);
    expect(insert0.y).toBeCloseTo(mid0.y, 6);

    const angles = lineEndAngles(l);
    expect(angles.start).toBeGreaterThan(Math.PI / 2);
    expect(angles.end).toBeGreaterThan(0);
    expect(angles.end).toBeLessThan(Math.PI / 2);

    const box = elementAABB(l);
    expect(box.y0).toBeLessThan(-70);
    expect(hitTest(l, mid0.x, mid0.y, 2)).toBe(true);
    expect(hitTest(l, 100, 0, 2)).toBe(false);
  });

  it('масштабирование и сдвиг сохраняют форму промежуточных узлов', () => {
    const l = makeLine({ x: 10, y: 20, w: 100, h: 0, pts: [{ x: 50, y: -40 }] });
    const moved = translateElement(l, 25, 15) as ShapeEl;
    expect(lineNodes(moved)).toEqual([
      { x: 35, y: 35 },
      { x: 85, y: -5 },
      { x: 135, y: 35 },
    ]);

    const from = elementAABB(l);
    const to = { x0: from.x0, y0: from.y0, x1: from.x0 + 200, y1: from.y0 + 80 };
    const scaled = scaleElement(l, from, to) as ShapeEl;
    const nodes = lineNodes(scaled);
    expect(nodes[2].x - nodes[0].x).toBeCloseTo(200, 5);
    expect(nodes[1].y).toBeCloseTo(from.y0, 5);
  });
});

describe('наконечники, укорачивание древка, история и обмен концов', () => {
  it('укорачивает древко для закрашенных наконечников и учитывает их в AABB и hitTest', () => {
    const line = makeLine({ x: 0, y: 0, w: 120, h: 0, endCap: 'triangle', width: 6 });
    const cap = capGeometry({ x: 120, y: 0 }, 0, 'triangle', 6);
    expect(cap.kind).toBe('filled');
    expect(cap.trim).toBeGreaterThan(0);

    const sampled = lineSampledPath(line);
    const trimmed = trimLinePolyline(sampled, 0, cap.trim);
    expect(trimmed[trimmed.length - 1].x).toBeLessThan(120);

    const box = elementAABB(line);
    expect(box.y0).toBeLessThan(-8);
    expect(box.y1).toBeGreaterThan(8);
    expect(hitTest(line, 110, 6, 0)).toBe(true);
  });

  it('меняет местами наконечники одним шагом Undo/Redo и подписывает стиль в истории', () => {
    const l = makeLine({
      id: 'swap-line',
      startCap: 'arrow',
      endCap: 'triangle',
      lineCurve: 'curve',
      lineDash: 'dashed',
    });
    replaceElements([]);
    addElement(l);
    setSelection([l.id]);

    const before = state.board.elements;
    swapLineCaps();
    const afterSwap = state.board.elements[0] as ShapeEl;
    expect(afterSwap.startCap).toBe('triangle');
    expect(afterSwap.endCap).toBe('arrow');
    expect(afterSwap.lineCurve).toBe('curve');
    expect(afterSwap.lineDash).toBe('dashed');
    expect(describeChange(before, state.board.elements)).toBe('Изменён стиль');

    undo();
    expect(state.board.elements[0]).toMatchObject({ startCap: 'arrow', endCap: 'triangle' });
    redo();
    expect(state.board.elements[0]).toMatchObject({ startCap: 'triangle', endCap: 'arrow' });

    setSelection([l.id]);
    applyStyleToSelection({ lineCurve: 'ortho', lineDash: 'dotted' });
    expect(state.board.elements[0]).toMatchObject({ lineCurve: 'ortho', lineDash: 'dotted' });
    undo();
    expect(state.board.elements[0]).toMatchObject({ lineCurve: 'curve', lineDash: 'dashed' });
  });
});
