import { mathFrame } from '../../src/math/layer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyBoardPatch, diffElements } from '../../src/delta';
import { parseProject, serializeProject } from '../../src/file';
import { applyHandle, elementAABB, hitTest, translateElement } from '../../src/geom';
import { inkBounds, mathInkPoint } from '../../src/math/data';
import { keyboardRevision, mathExpression, parseMathExpression } from '../../src/math/expression';
import { createMathRecognition, type MathPreview } from '../../src/math/recognition';
import type { MathEl, Page, Project } from '../../src/types';

const stroke = [
  { x: 0.1, y: 0.3, p: 0.75 },
  { x: 0.9, y: 0.75, p: 0.5 },
];
const formula: MathEl = {
  id: 'formula',
  type: 'math',
  source: 'handwritten',
  x: 10,
  y: 20,
  w: 100,
  h: 40,
  color: '#334455',
  opacity: 0.7,
  rot: Math.PI / 4,
  inkWidth: 0.08,
  strokes: [stroke],
  latex: 'x^2',
  math: 'x^(2)',
  mathml: '<math><msup><mi>x</mi><mn>2</mn></msup></math>',
};
const page: Page = { id: 'p', name: 'Страница', grid: 'none', elements: [formula] };
const project: Project = { id: 'b', name: 'Доска', createdAt: 1, updatedAt: 1, pages: [page] };

afterEach(() => vi.useRealTimers());

describe('рукописная формула', () => {
  it('расширяет рамку с каждым добавленным штрихом', () => {
    expect(inkBounds([])).toBeNull();
    expect(inkBounds([stroke])).toEqual({ x0: 0.1, y0: 0.3, x1: 0.9, y1: 0.75 });
    expect(inkBounds([stroke, [{ x: -1, y: 2, p: 0.5 }]])).toEqual({ x0: -1, y0: 0.3, x1: 0.9, y1: 2 });
  });

  it('восстанавливает координаты штрихов после перемещения, масштаба и поворота', () => {
    const moved = translateElement(formula, 30, -20) as MathEl;
    const scaled = applyHandle(
      moved,
      { kind: 'resize', dx: 1, dy: 1 },
      { x: 180, y: 220, p: 0.5 },
      { proportional: true },
    ) as MathEl;
    expect(scaled.w / scaled.h).toBeCloseTo(formula.w / formula.h);
    expect(scaled.w).toBeGreaterThan(formula.w);
    expect(scaled.strokes).toEqual(formula.strokes);
    for (const point of stroke) {
      const board = mathInkPoint(scaled, point, true);
      const restored = mathInkPoint(scaled, board, false);
      expect(restored.x).toBeCloseTo(point.x);
      expect(restored.y).toBeCloseTo(point.y);
      expect(restored.p).toBe(point.p);
      expect(hitTest(scaled, board.x, board.y, 0)).toBe(true);
    }
    expect(elementAABB(moved).x0 - elementAABB(formula).x0).toBeCloseTo(30);
  });

  it('сохраняет штрихи, выражение и стиль в проекте и патче', () => {
    const serialized = serializeProject(project);
    expect(parseProject(JSON.parse(serialized))?.pages[0].elements).toEqual([formula]);
    const updated = { ...formula, latex: '1+1', math: '1+1', mathml: undefined };
    const patch = { t: 'patch' as const, pageId: page.id, rev: 1, ops: diffElements(page.elements, [updated]) };
    expect(applyBoardPatch(page, patch).elements).toEqual([updated]);
  });

  it('сохраняет способ создания, положение и оформление, а устаревшие штрихи удаляет', () => {
    const expression = { latex: 'x+1', math: 'x+1', mathml: '<math><mi>x</mi><mo>+</mo><mn>1</mn></math>' };
    expect(keyboardRevision(formula, formula, 1)).toBe(formula);
    const edited = keyboardRevision(formula, expression, 2);
    expect(edited).toMatchObject({
      ...expression,
      id: formula.id,
      source: 'handwritten',
      h: formula.h,
      y: formula.y,
      rot: formula.rot,
      color: formula.color,
      opacity: formula.opacity,
    });
    expect(edited.x + edited.w / 2).toBe(formula.x + formula.w / 2);
    expect(edited.strokes).toBeUndefined();
    expect(edited.inkWidth).toBeUndefined();
    const nextProject = { ...project, pages: [{ ...page, elements: [edited] }] };
    expect(parseProject(JSON.parse(serializeProject(nextProject)))?.pages[0].elements).toEqual([edited]);
    expect(mathExpression(edited)).toBe(expression.latex);
    expect(parseMathExpression(edited, (latex) => [latex])).toEqual({
      latex: expression.latex,
      expression: [expression.latex],
    });
    const error = new Error('Неизвестное выражение');
    expect(
      parseMathExpression(edited, () => {
        throw error;
      }),
    ).toEqual({ latex: expression.latex, error });
  });

  it('дожидается конца серии штрихов и отбрасывает устаревшие ответы', async () => {
    vi.useFakeTimers();
    const requests: { resolve: (s: string) => void; signal: AbortSignal }[] = [];
    const states: MathPreview<string>[] = [];
    const recognition = createMathRecognition(
      {
        recognize: (_strokes, signal) => new Promise((resolve) => requests.push({ resolve, signal })),
      },
      async (latex) => latex,
      (preview) => states.push(preview),
    );

    recognition.schedule([stroke]);
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(0);
    recognition.schedule([stroke, stroke]);
    await vi.advanceTimersByTimeAsync(350);
    expect(requests).toHaveLength(1);
    recognition.schedule([stroke, stroke, stroke]);
    await vi.advanceTimersByTimeAsync(350);
    expect(requests[0].signal.aborted).toBe(true);
    requests[1].resolve('2');
    requests[0].resolve('1');
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toEqual({ status: 'ready', value: '2' });
  });

  it('различает ошибку, пустой результат и очистку', async () => {
    vi.useFakeTimers();
    const states: MathPreview<string>[] = [];
    const recognize = vi.fn().mockRejectedValueOnce(new Error('модель')).mockResolvedValue(null);
    const recognition = createMathRecognition(
      { recognize },
      async (latex) => latex,
      (preview) => states.push(preview),
    );
    recognition.schedule([stroke]);
    await vi.advanceTimersByTimeAsync(350);
    expect(states.at(-1)).toMatchObject({ status: 'error' });
    recognition.schedule([stroke]);
    await vi.advanceTimersByTimeAsync(350);
    expect(states.at(-1)).toEqual({ status: 'none' });
    recognition.schedule([stroke]);
    recognition.schedule([]);
    await vi.advanceTimersByTimeAsync(350);
    expect(states.at(-1)).toEqual({ status: 'empty' });
    expect(recognize).toHaveBeenCalledTimes(2);
  });
});

it('даёт место для продолжения формулы и расширяет рамку за штрихами', () => {
  const first = { x: 100, y: 100, p: 0.5 };
  const far = { x: 360, y: 180, p: 0.5 };
  const layer = {
    anchor: first,
    strokes: [],
    active: [first],
    color: '#000000',
    width: 4,
    opacity: 1,
    bounds: inkBounds([[first]]),
  };
  expect(mathFrame(layer, 1)).toEqual({ x0: 68, y0: 40, x1: 308, y1: 160 });
  expect(mathFrame({ ...layer, active: [first, far], bounds: inkBounds([[first, far]]) }, 1)).toEqual({
    x0: 68,
    y0: 40,
    x1: 386,
    y1: 206,
  });
});

it('сохраняет рамку для кнопок после удаления всех штрихов', () => {
  const anchor = { x: 100, y: 100, p: 0.5 };
  const layer = { anchor, strokes: [], active: null, color: '#000000', width: 4, opacity: 1, bounds: null };
  expect(mathFrame(layer, 1)).toEqual({ x0: 68, y0: 40, x1: 308, y1: 160 });
});
