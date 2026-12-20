import { describe, expect, it } from 'vitest';
import { createCoordinatePlane } from '../../src/coordinate-plane';
import { parseProject, sanitizeElement } from '../../src/file';
import { SELECTION_PAD_PX, boxHandles, canRotateInGroup, rotateElementAround, snapRotation } from '../../src/geom';
import {
  hitLineHandle,
  lineEndAngles,
  lineHandles,
  lineHitTest,
  lineNodes,
  lineSampledPath,
  moveLineEnd,
  moveOrthoSegment,
  orthoPoints,
} from '../../src/line';
import { createTable } from '../../src/tables/model';
import { createTrigonometricCircle } from '../../src/trigonometric-circle';
import type {
  Element,
  ImageEl,
  MathEl,
  PolyEl,
  ShapeEl,
  SolidEl,
  StikyNoteEl,
  StrokeEl,
  TaskEl,
  TextEl,
} from '../../src/types';

const rect = (id: string, x: number, y: number, w: number, h: number, extra: Partial<ShapeEl> = {}): ShapeEl => ({
  id,
  type: 'shape',
  shape: 'rect',
  x,
  y,
  w,
  h,
  color: '#1f2329',
  width: 2,
  ...extra,
});

const line = (id: string, x: number, y: number, w: number, h: number, extra: Partial<ShapeEl> = {}): ShapeEl => ({
  id,
  type: 'shape',
  shape: 'line',
  x,
  y,
  w,
  h,
  color: '#1f2329',
  width: 2,
  ...extra,
});

describe('поворот группы: ручка общей рамки и классификация элементов', () => {
  it('boxHandles добавляет ручку поворота только при withRotate=true у левого верхнего угла', () => {
    const box = { x0: 100, y0: 200, x1: 300, y1: 400 };
    const withoutRot = boxHandles(box, 2);
    expect(withoutRot).toHaveLength(8);
    expect(withoutRot.some((hp) => hp.h.kind === 'rotate')).toBe(false);

    const withRot = boxHandles(box, 2, SELECTION_PAD_PX, true);
    expect(withRot).toHaveLength(9);
    const rotHandle = withRot.find((hp) => hp.h.kind === 'rotate')!;
    expect(rotHandle).toBeDefined();
    expect(rotHandle.x).toBeCloseTo(100 - SELECTION_PAD_PX / 2 - 13 / 2, 6);
    expect(rotHandle.y).toBeCloseTo(200 - SELECTION_PAD_PX / 2 - 13 / 2, 6);
  });

  it('различает поворачиваемые и неповорачиваемые элементы в группе', () => {
    const rotatable: Element[] = [
      rect('r1', 0, 0, 50, 50),
      { ...rect('e1', 0, 0, 50, 50), shape: 'ellipse' },
      { ...rect('tr1', 0, 0, 50, 50), shape: 'triangle' },
      line('l1', 0, 0, 100, 0),
      line('a1', 0, 0, 100, 0, { endCap: 'arrow' }),
      { id: 'img1', type: 'image', x: 0, y: 0, w: 60, h: 40, src: 'data:image/png;base64,AA==' } as ImageEl,
      {
        id: 'm1',
        type: 'math',
        x: 0,
        y: 0,
        w: 60,
        h: 30,
        color: '#000',
        source: 'keyboard',
        latex: 'x',
        math: 'x',
      } as MathEl,
    ];
    for (const el of rotatable) expect(canRotateInGroup(el)).toBe(true);

    let bandSeq = 0;
    const nonRotatable: Element[] = [
      createCoordinatePlane('cp1', { x: 0, y: 0, w: 200, h: 200 }),
      createTrigonometricCircle('tc1', { x: 0, y: 0, w: 200, h: 200 }),
      { id: 'pg1', type: 'image', x: 0, y: 0, w: 100, h: 80, src: '', page: 'p2' } as ImageEl,
      rect('in-plane', 0, 0, 20, 20, { planeId: 'cp1' }),
      line('line-in-plane', 0, 0, 20, 20, { planeId: 'cp1' }),
      {
        id: 'tsk1',
        type: 'task',
        x: 0,
        y: 0,
        w: 240,
        h: 160,
        taskId: '1',
        examType: 'oge',
        topic: 't',
        statementMd: 's',
        answer: '1',
      } as TaskEl,
      createTable('tbl1', 0, 0, () => `b${++bandSeq}`),
      { id: 'sol1', type: 'solid', solid: 'cube', x: 0, y: 0, w: 60, d: 60, h: 60, color: '#000', width: 2 } as SolidEl,
      { id: 'txt1', type: 'text', x: 0, y: 0, text: 'abc', size: 24, color: '#000' } as TextEl,
      { id: 'stk1', type: 'stikyNote', x: 0, y: 0, w: 120, h: 120, text: 'a', color: '#ffe066' } as StikyNoteEl,
      {
        id: 'str1',
        type: 'stroke',
        tool: 'pen',
        color: '#000',
        width: 2,
        pts: [{ x: 0, y: 0, p: 0.5 }],
      } as StrokeEl,
      {
        id: 'pl1',
        type: 'poly',
        closed: false,
        color: '#000',
        width: 2,
        pts: [{ x: 0, y: 0, p: 0.5 }],
      } as PolyEl,
    ];
    for (const el of nonRotatable) expect(canRotateInGroup(el)).toBe(false);
  });
});

describe('rotateElementAround: математика поворота вокруг общего центра', () => {
  it.each([Math.PI / 12, Math.PI / 4, Math.PI / 2])(
    'сохраняет маршрут и наконечники ортогональной стрелки при повороте на %s',
    (delta) => {
      for (const pts of [
        undefined,
        [
          { x: 80, y: 0 },
          { x: 80, y: 60 },
        ],
      ]) {
        const arrow = line('ortho', 30, 40, 140, 60, { lineCurve: 'ortho', endCap: 'arrow', pts });
        const before = orthoPoints(arrow);
        const rotated = rotateElementAround(arrow, 90, 100, delta) as ShapeEl;
        const after = orthoPoints(rotated);
        expect(after).toHaveLength(before.length);
        before.forEach((p, i) => {
          expect(after[i].x).toBeCloseTo(90 + (p.x - 90) * Math.cos(delta) - (p.y - 100) * Math.sin(delta), 6);
          expect(after[i].y).toBeCloseTo(100 + (p.x - 90) * Math.sin(delta) + (p.y - 100) * Math.cos(delta), 6);
        });
        const angles = lineEndAngles(arrow);
        const newAngles = lineEndAngles(rotated);
        expect(Math.cos(newAngles.end - angles.end - delta)).toBeCloseTo(1, 6);
        expect(Math.cos(newAngles.start - angles.start - delta)).toBeCloseTo(1, 6);
        const loaded = sanitizeElement(JSON.parse(JSON.stringify(rotated))) as ShapeEl;
        expect(loaded.orthoAngle).toBeCloseTo(delta, 8);
        expect(orthoPoints(loaded)).toEqual(after);
        const path = lineSampledPath(loaded);
        expect(lineHitTest(loaded, path[1].x, path[1].y, 1)).toBe(true);
        const handle = lineHandles(loaded, 1).find((p) => p.h.kind === 'segment')!;
        expect(hitLineHandle(handle, handle.x, handle.y, 1, 4)).toBe(true);
        const moved = moveOrthoSegment(loaded, (handle.h as { i: number }).i, { x: handle.x + 10, y: handle.y + 20 });
        expect(orthoPoints(moved)).not.toEqual(after);
        const movedEnd = moveLineEnd(loaded, 1, { x: loaded.x + loaded.w + 20, y: loaded.y + loaded.h + 10 });
        const end = orthoPoints(movedEnd).at(-1)!;
        expect(end.x).toBeCloseTo(loaded.x + loaded.w + 20, 6);
        expect(end.y).toBeCloseTo(loaded.y + loaded.h + 10, 6);
      }
    },
  );
  it('поворачивает прямоугольники, картинки и формулы вокруг общего центра на 90° с сохранением размеров', () => {
    // Два прямоугольника по сторонам от общего центра (75, 25)
    const a = rect('a', 0, 0, 50, 50); // центр (25, 25)
    const b = rect('b', 100, 0, 50, 50); // центр (125, 25)
    const img: ImageEl = { id: 'img', type: 'image', x: 50, y: -50, w: 50, h: 50, src: 'data:image/png;base64,AA==' }; // центр (75, -25)
    const m: MathEl = {
      id: 'm',
      type: 'math',
      x: 50,
      y: 50,
      w: 50,
      h: 50,
      color: '#000',
      source: 'keyboard',
      latex: 'x',
      math: 'x',
    }; // центр (75, 75)

    const delta = Math.PI / 2;
    const ra = rotateElementAround(a, 75, 25, delta) as ShapeEl;
    const rb = rotateElementAround(b, 75, 25, delta) as ShapeEl;
    const rimg = rotateElementAround(img, 75, 25, delta) as ImageEl;
    const rm = rotateElementAround(m, 75, 25, delta) as MathEl;

    // Центр a: (25, 25) вокруг (75, 25) на +90° (по часовой) => (75, -25)
    expect(ra.x + ra.w / 2).toBeCloseTo(75, 5);
    expect(ra.y + ra.h / 2).toBeCloseTo(-25, 5);
    expect(ra.w).toBe(50);
    expect(ra.h).toBe(50);
    expect(ra.rot).toBeCloseTo(Math.PI / 2, 5);

    // Центр b: (125, 25) вокруг (75, 25) на +90° => (75, 75)
    expect(rb.x + rb.w / 2).toBeCloseTo(75, 5);
    expect(rb.y + rb.h / 2).toBeCloseTo(75, 5);
    expect(rb.rot).toBeCloseTo(Math.PI / 2, 5);

    // Центр img: (75, -25) => (125, 25)
    expect(rimg.x + rimg.w / 2).toBeCloseTo(125, 5);
    expect(rimg.y + rimg.h / 2).toBeCloseTo(25, 5);
    expect(rimg.rot).toBeCloseTo(Math.PI / 2, 5);

    // Центр m: (75, 75) => (25, 25)
    expect(rm.x + rm.w / 2).toBeCloseTo(25, 5);
    expect(rm.y + rm.h / 2).toBeCloseTo(25, 5);
    expect(rm.rot).toBeCloseTo(Math.PI / 2, 5);
  });

  it('поворачивает линии и стрелки вместе с промежуточными узлами без добавления rot', () => {
    const arrow = line('a1', 100, 100, 100, 0, {
      endCap: 'arrow',
      lineCurve: 'curve',
      pts: [{ x: 50, y: -30 }],
    });
    const beforeAngles = lineEndAngles(arrow);
    const rotated = rotateElementAround(arrow, 100, 100, Math.PI / 2) as ShapeEl;

    expect(rotated.rot).toBeUndefined();
    const nodes = lineNodes(rotated);
    expect(nodes).toHaveLength(3);
    // (100, 100) => (100, 100)
    expect(nodes[0].x).toBeCloseTo(100, 5);
    expect(nodes[0].y).toBeCloseTo(100, 5);
    // (150, 70) вокруг (100, 100) на +90° => (130, 150)
    expect(nodes[1].x).toBeCloseTo(130, 5);
    expect(nodes[1].y).toBeCloseTo(150, 5);
    // (200, 100) вокруг (100, 100) на +90° => (100, 200)
    expect(nodes[2].x).toBeCloseTo(100, 5);
    expect(nodes[2].y).toBeCloseTo(200, 5);

    const afterAngles = lineEndAngles(rotated);
    expect(afterAngles.end - beforeAngles.end).toBeCloseTo(Math.PI / 2, 4);

    // Сохранение и загрузка проекта не теряют повернутые элементы
    const project = parseProject({
      id: 'p1',
      name: 'Поворот',
      createdAt: 1,
      updatedAt: 1,
      pages: [
        {
          id: 'pg1',
          name: 'Лист 1',
          grid: 'none',
          elements: [
            sanitizeElement(rotated)!,
            sanitizeElement(rotateElementAround(rect('r1', 0, 0, 50, 50), 100, 100, Math.PI / 4))!,
          ],
        },
      ],
    });
    expect(project?.pages[0].elements).toHaveLength(2);
    expect((project?.pages[0].elements[0] as ShapeEl).pts).toHaveLength(1);
    expect((project?.pages[0].elements[1] as ShapeEl).rot).toBeCloseTo(Math.PI / 4, 5);
  });

  it('оставляет неповорачиваемые элементы без изменений и поддерживает шаг 15° / магнит 45°', () => {
    const txt: TextEl = { id: 't1', type: 'text', x: 10, y: 20, text: 'Текст', size: 24, color: '#000' };
    const cp = createCoordinatePlane('cp1', { x: 0, y: 0, w: 200, h: 200 });
    expect(rotateElementAround(txt, 100, 100, Math.PI / 2)).toBe(txt);
    expect(rotateElementAround(cp, 100, 100, Math.PI / 2)).toBe(cp);

    // Shift-шаг 15° и примагничивание к 45° через snapRotation
    expect(snapRotation((16 * Math.PI) / 180, true)).toBeCloseTo(Math.PI / 12, 6);
    expect(snapRotation((47 * Math.PI) / 180, false)).toBeCloseTo(Math.PI / 4, 6);

    // Возврат в 0 очищает rot
    const r = rect('r', 0, 0, 40, 40, { rot: Math.PI / 2 });
    const back = rotateElementAround(r, 20, 20, -Math.PI / 2) as ShapeEl;
    expect(back.rot).toBeUndefined();
  });
});
