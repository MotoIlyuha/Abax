import { describe, expect, it } from 'vitest';
import { analyzeGraphExpression } from '../../src/math/graph-expression';
import {
  GRAPH_POINT_LIMIT,
  searchGraphPoints,
  type GraphPoint,
  type GraphPointKind,
} from '../../src/math/graph-significant-points';

const view = { minX: -7, maxX: 7, minY: -10, maxY: 10 };

async function points(expressions: string[], viewOverride = view): Promise<GraphPoint[]> {
  const inputs = await Promise.all(
    expressions.map(async (latex, i) => {
      const result = await analyzeGraphExpression(latex);
      if (!('function' in result)) throw new Error(latex + ': ' + result.message);
      return {
        id: 'g' + i,
        fn: result.function,
        options: { roots: true, extrema: true, yIntercept: true } as const,
      };
    }),
  );
  const search = searchGraphPoints(inputs, viewOverride, inputs.length > 1);
  let progress = search.next();
  while (!progress.done) progress = search.next();
  return progress.value;
}

function xs(points: GraphPoint[], kind: GraphPointKind): number[] {
  return points
    .filter((p) => p.kinds.includes(kind))
    .map(({ x }) => x)
    .sort((a, b) => a - b);
}

function expectXs(points: GraphPoint[], kind: GraphPointKind, expected: number[]): void {
  const received = xs(points, kind);
  expect(received).toHaveLength(expected.length);
  expected.forEach((value, i) => expect(received[i]).toBeCloseTo(value, 7));
}

describe('Значимые точки графиков', () => {
  it('два нуля параболы, пересечение с Y и совмещённые типы', async () => {
    const square = await points(['y=x^2-4']);
    expectXs(square, 'root', [-2, 2]);
    expect(square.find((p) => p.kinds.includes('minimum'))).toMatchObject({
      x: 0,
      y: -4,
      kinds: expect.arrayContaining(['minimum', 'yIntercept']),
    });
    const tangent = await points(['x^2']);
    expect(tangent).toHaveLength(1);
    expect(tangent[0]).toMatchObject({
      x: 0,
      y: 0,
      kinds: expect.arrayContaining(['minimum', 'root', 'yIntercept']),
      graphIds: ['g0'],
    });
  });

  it('минимум модуля и отсутствие экстремума у кубической функции', async () => {
    expectXs(await points(['\\left|x\\right|']), 'minimum', [0]);
    const cubic = await points(['x^3']);
    expectXs(cubic, 'root', [0]);
    expectXs(cubic, 'minimum', []);
    expectXs(cubic, 'maximum', []);
  });

  it('не принимает разрывы, асимптоты и открытые края за значимые точки', async () => {
    for (const formula of ['1/x', '1/x^2', 'x/x', '1/(x-0.123)^2']) {
      expect(await points([formula])).toEqual([]);
    }
    const tangent = await points(['\\tan(x)']);
    expectXs(tangent, 'root', [-2 * Math.PI, -Math.PI, 0, Math.PI, 2 * Math.PI]);
    expectXs(tangent, 'minimum', []);
    expectXs(tangent, 'maximum', []);
    const logarithm = await points(['\\ln(x)']);
    expectXs(logarithm, 'root', [1]);
    expectXs(logarithm, 'yIntercept', []);
    expectXs(logarithm, 'minimum', []);
    const finiteLimit = await points(['(x-0.123)\\ln(x-0.123)']);
    expectXs(finiteLimit, 'maximum', []);
    expectXs(finiteLimit, 'root', [1.123]);
  });

  it('ищет несколько корней и экстремумов синуса', async () => {
    const sine = await points(['\\sin(x)']);
    expectXs(sine, 'root', [-2 * Math.PI, -Math.PI, 0, Math.PI, 2 * Math.PI]);
    expectXs(sine, 'minimum', [-Math.PI / 2, (3 * Math.PI) / 2]);
    expectXs(sine, 'maximum', [(-3 * Math.PI) / 2, Math.PI / 2]);
  });

  it('распознаёт конечные границы области определения с одной стороны', async () => {
    for (const [formula, x] of [
      ['\\sqrt{x}', 0],
      ['\\sqrt{x-0.123}', 0.123],
      ['\\sqrt{1-x}', 1],
    ] as const) {
      const curve = await points([formula]);
      expectXs(curve, 'root', [x]);
      expectXs(curve, 'minimum', [x]);
    }
    const top = await points(['-\\sqrt{x-0.321}+1']);
    expectXs(top, 'maximum', [0.321]);
    expectXs(top, 'root', [1.321]);
  });

  it('постоянные функции дают только точку на Y', async () => {
    for (const value of ['0', '3', 'x-x']) {
      const curve = await points([value]);
      expect(curve).toHaveLength(1);
      expect(curve[0].kinds).toEqual(['yIntercept']);
    }
  });

  it('не отмечает нуль или пересечение рядом с закрытой границей, если кривые не соприкасаются', async () => {
    const formula = '\\sqrt{x-0.123}+0.0000000001';
    const curve = await points([formula]);
    expectXs(curve, 'minimum', [0.123]);
    expectXs(curve, 'root', []);
    expectXs(await points([formula, '0']), 'intersection', []);
  });

  it('находит пересечения параболы с прямой и их касание между узлами', async () => {
    expectXs(await points(['x^2', 'x+2']), 'intersection', [-1, 2]);
    const tangent = await points(['(x-0.129)^2+1', '1']);
    expectXs(tangent, 'intersection', [0.129]);
    expect(tangent.find((p) => p.kinds.includes('intersection'))?.graphIds).toEqual(['g0', 'g1']);
    expectXs(await points(['\\sqrt{x}', '0']), 'intersection', [0]);
  });

  it('пропускает совпадение графиков, ложное касание и асимптоту между кривыми', async () => {
    for (const pair of [
      ['x^2', 'x^2'],
      ['x^2', 'x\\cdot x'],
      ['x/x', '1'],
      ['(x-0.129)^2+0.0000000000000001', '0'],
      ['1/x', '0'],
      ['1/x^2', '-1'],
    ])
      expectXs(await points(pair), 'intersection', []);
    const near = await points(['1/x', '1000'], { ...view, minY: -1500, maxY: 1500 });
    expectXs(near, 'intersection', [0.001]);
    const shifted = await points(['1/(x-0.123)', '1000'], { ...view, minY: -1500, maxY: 1500 });
    expectXs(shifted, 'intersection', [0.124]);
  });

  it('различает два корня в одном шаге выборки и обрезает точки видимым диапазоном', async () => {
    expectXs(await points(['(x-0.129)^2-0.00000016']), 'root', [0.1286, 0.1294]);
    const cropped = await points(['x^2-4'], { minX: 1, maxX: 3, minY: -1, maxY: 1 });
    expectXs(cropped, 'root', [2]);
    expect(cropped).toHaveLength(1);
  });

  it('ограничивает вычисления и результат для двенадцати графиков', async () => {
    const busy = Array.from({ length: 12 }, (_, i) => '\\sin(12x+' + i + ')');
    expect((await points(busy)).length).toBeLessThanOrEqual(GRAPH_POINT_LIMIT);
  });
});
