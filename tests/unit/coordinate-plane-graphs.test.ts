import { describe, expect, it } from 'vitest';
import { createCoordinatePlane, mathToLocal, readPlaneSettings } from '../../src/coordinate-plane';
import { planeForFunction, planePlacement } from '../../src/coordinate-plane-formula-layout';
import { newPlaneGraph, withPlaneGraphs } from '../../src/coordinate-plane-graphs';
import { samplePlaneGraph } from '../../src/coordinate-plane-graph-render';
import {
  DEFAULT_PARAMETER,
  advanceParameterTracks,
  trackValue,
  applyParameterTracks,
  graphParameterKey,
  storedParameter,
  withGraphParameters,
} from '../../src/coordinate-plane-parameters';
import { canonicalMathLatex } from '../../src/math/expression';
import { analyzeGraphExpression, type GraphFunction } from '../../src/math/graph-expression';
import { addElement, blankProject, insertCopies, openProject, replaceElements, state, undo } from '../../src/state';
import type { CoordinatePlaneEl, MathEl } from '../../src/types';

async function fn(latex: string): Promise<GraphFunction> {
  const result = await analyzeGraphExpression(latex);
  if (!('function' in result)) throw new Error(result.message + ': ' + latex);
  return result.function;
}

describe('явная функция из LaTeX', () => {
  it.each([
    ['y=2x+1', 3, 7],
    ['y=x^2-3', 3, 6],
    ['y=x^3', -2, -8],
    ['y=\\frac{1}{x}', 4, 0.25],
    ['y=\\sqrt{x}', 9, 3],
    ['y=\\left|x\\right|', -5, 5],
    ['y=\\sin(x)', Math.PI / 2, 1],
    ['y=\\tan(x)', Math.PI / 4, 1],
    ['y=2^x', 4, 16],
    ['y=\\ln(x)', Math.E, 1],
    ['f\\left(x\\right)=x^3', 2, 8],
    ['x^2', 4, 16],
    ['y=sin\\left(x\\right)', Math.PI / 2, 1],
    ['y=\\sqrt[3]{x}', -8, -2],
    ['y=\\log_3(x)', 27, 3],
    ['y=e^x', 1, Math.E],
    ['\\frac { 1 } { x }', 2, 0.5],
  ])('вычисляет %s', async (latex, x, y) => {
    const result = await analyzeGraphExpression(latex);
    expect(result.latex).toBe(latex);
    expect(await fn(latex)).toMatchObject({ variables: ['x'] });
    expect((await fn(latex)).evaluate(x)).toBeCloseTo(y);
  });

  it.each([
    ['', 'empty'],
    [' y=\\frac{1}{} ', 'syntax'],
    ['x^2+y^2=1', 'equation'],
    ['x>0', 'equation'],
    ['x=t^2', 'equation'],
    ['y=x+y', 'variable'],
    ['g(x)=x', 'equation'],
    ['x!', 'unsupported'],
    ['1/0', 'domain'],
    ['x/0', 'domain'],
    ['x+\\sqrt{-1}', 'domain'],
    ['\\sqrt{-x^2-1}', 'domain'],
    [Array.from({ length: 17 }, (_, i) => `a_{${i}}`).join('+'), 'parameters'],
    ['x'.repeat(513), 'complexity'],
    ['('.repeat(25) + 'x' + ')'.repeat(25), 'complexity'],
  ])('возвращает диагностику и исходный текст для %s', async (latex, code) => {
    expect(await analyzeGraphExpression(latex)).toMatchObject({ latex, code, message: expect.any(String) });
  });

  it('передаёт наружу только действительное конечное значение', async () => {
    expect((await fn('1/(1/x)')).evaluate(0)).toBeNaN();
    expect((await fn('x/x')).evaluate(0)).toBeNaN();
    expect((await fn('\\sqrt{x}')).evaluate(-1)).toBeNaN();
    expect((await fn('\\ln(x)')).evaluate(0)).toBeNaN();
    expect((await fn('2^x')).evaluate(2000)).toBeNaN();
    expect((await fn('\\tan(x)')).evaluate(Math.PI / 2)).toBeNaN();
    expect((await fn('\\frac{1}{2}')).variables).toEqual([]);
  });

  it('выделяет коэффициенты и переиспользует вычислитель с независимыми снимками значений', async () => {
    const shape = await analyzeGraphExpression('y=ax^2+bx+c+e+\\pi');
    const wave = await analyzeGraphExpression('y=a sin(bx+c)');
    if (!('function' in shape) || !('function' in wave)) throw new Error('Функция не разобрана');
    expect(shape.parameters).toEqual(['a', 'b', 'c']);
    expect(wave.parameters).toEqual(['a', 'b', 'c']);
    const values = { a: 2, b: -3, c: 4 };
    const initial = shape.bind(values);
    values.a = 5;
    expect(initial.evaluate(2)).toBeCloseTo(6 + Math.E + Math.PI);
    expect(shape.bind(values).evaluate(2)).toBeCloseTo(18 + Math.E + Math.PI);
    expect(wave.bind({ a: 2, b: 3, c: 0 }).evaluate(Math.PI / 6)).toBeCloseTo(2);
    expect(shape.bind({ a: Infinity }).evaluate(2)).toBeNaN();
  });

  it('проверяет область, полюсы и целые показатели с учётом снимка параметров', async () => {
    const pole = await analyzeGraphExpression('1/(x-a)');
    const radical = await analyzeGraphExpression('\\sqrt{x-a}');
    const power = await analyzeGraphExpression('x^n');
    if (!('function' in pole) || !('function' in radical) || !('function' in power))
      throw new Error('Функция не разобрана');
    const shifted = pole.bind({ a: 0.123 });
    expect(shifted.continuousOn(0, 0.2)).toBe(false);
    expect(shifted.continuousOn(0.13, 0.2)).toBe(true);
    const closed = radical.bind({ a: 3 });
    expect(closed.evaluate(2)).toBeNaN();
    expect(closed.closedBoundaryAt?.(3)).toBe(true);
    expect(closed.evaluate(3)).toBe(0);
    expect(power.bind({ n: 3 }).continuousOn(-3, 0)).toBe(true);
    expect(power.bind({ n: 2 }).evaluate(-2)).toBe(4);
    expect(power.bind({ n: 0.5 }).continuousOn(-3, 0)).toBe(false);
    expect(power.bind({ n: -2 }).continuousOn(-1, 1)).toBe(false);
    const plane = createCoordinatePlane('p', { x: 0, y: 0, w: 360, h: 280 });
    const view = { minX: 0, maxX: 360, minY: 0, maxY: 280 };
    const x = mathToLocal(plane, { x: 0.123, y: 0 }).x;
    const paths = samplePlaneGraph(plane, shifted, 1, view, true);
    expect(paths.length).toBeGreaterThan(1);
    expect(paths.some((path) => path[0].x < x && path.at(-1)!.x > x)).toBe(false);
  });
});

it('сохраняет только используемые настройки и моделирует паузу в трёх режимах', () => {
  const first = newPlaneGraph('first', 0, 'a');
  const second = newPlaneGraph('second', 1, 'a');
  const plane = withPlaneGraphs(createCoordinatePlane('p', { x: 0, y: 0, w: 360, h: 280 }), [first, second]);
  const legacy = { ...plane, parameters: { a: { ...DEFAULT_PARAMETER, value: 3 } } };
  const firstKey = graphParameterKey(first.id, 'a');
  const secondKey = graphParameterKey(second.id, 'a');
  expect(storedParameter(legacy, firstKey)?.value).toBe(3);
  expect(storedParameter(legacy, secondKey)?.value).toBe(3);
  const changed = applyParameterTracks(
    legacy,
    {
      [firstKey]: { parameter: { ...DEFAULT_PARAMETER, value: 4 }, phase: 0, motion: 'held' },
    },
    0,
  );
  expect(storedParameter(changed, firstKey)?.value).toBe(4);
  expect(storedParameter(changed, secondKey)?.value).toBe(3);
  expect(withGraphParameters(changed, first.id, ['c']).parameters).toEqual({
    ...legacy.parameters,
    [graphParameterKey(first.id, 'c')]: DEFAULT_PARAMETER,
  });
  expect(withPlaneGraphs(changed, [second]).parameters).toEqual(legacy.parameters);
  for (const [mode, expected] of [
    ['once', 5],
    ['loop', -2.5],
    ['alternate', 2.5],
  ] as const) {
    const track = { motion: 'playing' as const, phase: 0, parameter: { ...DEFAULT_PARAMETER, mode } };
    expect(trackValue(track, 7500)).toBeCloseTo(expected);
    expect(trackValue({ ...track, parameter: { ...track.parameter, speed: 0.5 } }, 15000)).toBeCloseTo(expected);
    expect(trackValue({ ...track, parameter: { ...track.parameter, speed: 5 } }, 1500)).toBeCloseTo(expected);
    const paused = { ...advanceParameterTracks({ a: track }, 7500).a, motion: 'paused' as const };
    expect(trackValue(paused, 100000)).toBeCloseTo(expected);
    expect(trackValue({ ...paused, motion: 'playing' }, 600)).toBeCloseTo(
      mode === 'once' ? 5 : mode === 'loop' ? -1.5 : 1.5,
    );
  }
});

describe('выборка графика', () => {
  const plane = createCoordinatePlane('p', { x: 0, y: 0, w: 360, h: 280 });
  const view = { minX: 0, maxX: 360, minY: 0, maxY: 280 };

  it.each([
    ['1/x', 0],
    ['1/(x-0.017)^2', 0.017],
    ['(x-0.017)/(x-0.017)', 0.017],
    ['\\tan(x)', Math.PI / 2],
  ])('разрывает полилинию %s', async (latex, pole) => {
    const paths = samplePlaneGraph(plane, await fn(latex), 2, view);
    const x = plane.settings.originX + pole * plane.settings.scaleX;
    expect(paths.length).toBeGreaterThan(1);
    expect(paths.some((path) => path.at(-1)!.x < x)).toBe(true);
    expect(paths.some((path) => path[0].x > x)).toBe(true);
    expect(paths.some((path) => path[0].x < x && path.at(-1)!.x > x)).toBe(false);
  });

  it('учитывает различные масштабы осей и начало', async () => {
    const changed = { ...plane, settings: { ...plane.settings, originX: 80, originY: 100, scaleX: 50, scaleY: 20 } };
    const start = samplePlaneGraph(changed, await fn('x'), 1, view)[0][0];
    expect(start.x).toBeCloseTo(0);
    expect(start.y).toBeCloseTo(132);
    const points = samplePlaneGraph(changed, await fn('\\sqrt{x}'), 1, view).flat();
    expect(points[0].x).toBeGreaterThanOrEqual(80);
    expect(points[0].x).toBeLessThan(83);
  });

  it('ограничивает работу при большом диапазоне и сложных разрывах', async () => {
    const extreme = { ...plane, settings: { ...plane.settings, scaleX: 0.0001, scaleY: 1e6 } };
    const compiled = await fn('\\tan(x^3)+1/(x-0.017)^2');
    let evaluations = 0;
    samplePlaneGraph(
      extreme,
      {
        ...compiled,
        evaluate: (x) => {
          evaluations++;
          return compiled.evaluate(x);
        },
      },
      1e5,
      view,
    );
    expect(evaluations).toBeGreaterThan(190);
    expect(evaluations).toBeLessThanOrEqual(1536 + 193);
  });
});

describe('новая КП из формулы', () => {
  const frame = { x: 0, y: 0, w: 360, h: 280 };

  it('нормализует LaTeX для новых графиков, сохраняя значение выражения', async () => {
    const latex = canonicalMathLatex('  y=sin(x)+\\frac { 1 } { 2 }  ');
    expect(latex).toBe('y=\\sin(x)+\\frac { 1 } { 2 }');
    expect((await fn(latex)).evaluate(Math.PI / 2)).toBeCloseTo(1.5);
  });

  it.each([
    ['x^2', 2],
    ['x^2+500', 0],
    ['1/x', -1],
    ['\\sqrt{x-100}', 110],
  ])('подбирает вид с участком %s', async (latex, x) => {
    const compiled = await fn(latex);
    const plane = planeForFunction('p', frame, compiled)!;
    expect(readPlaneSettings(plane.settings)).toEqual(plane.settings);
    const point = mathToLocal(plane, { x, y: compiled.evaluate(x) });
    expect(point.x).toBeGreaterThan(0);
    expect(point.x).toBeLessThan(frame.w);
    expect(point.y).toBeGreaterThan(0);
    expect(point.y).toBeLessThan(frame.h);
  });

  it('не создаёт вид, когда действительный участок вне диапазонов начального поиска', async () => {
    expect(planeForFunction('p', frame, await fn('\\sqrt{x-100000}'))).toBeNull();
  });

  it('обходит объекты справа от формулы в видимой области', () => {
    const source: MathEl = {
      id: 'm',
      type: 'math',
      source: 'keyboard',
      x: 320,
      y: 320,
      w: 50,
      h: 28,
      latex: 'x',
      math: 'x',
      color: '#000000',
    };
    const obstacle = createCoordinatePlane('occupied', { x: 390, y: 25, w: 360, h: 610 });
    const placed = planePlacement(source, [source, obstacle], { x: 0, y: 0, zoom: 1 }, 1100, 900)!;
    const f = placed.frame;
    expect(f.y >= obstacle.y + obstacle.h || f.x + f.w <= obstacle.x || f.x >= obstacle.x + obstacle.w).toBe(true);
    expect(f.x).toBeGreaterThanOrEqual(placed.view.x0);
    expect(f.x + f.w).toBeLessThanOrEqual(placed.view.x1);
  });
});

it('редактор вставляет КП без графиков и не меняет чужие графики через замену и историю', () => {
  openProject(blankProject('Графики'));
  const plane: CoordinatePlaneEl = {
    ...createCoordinatePlane('p', { x: 0, y: 0, w: 360, h: 280 }),
    graphs: [{ id: 'g', latex: 'x', color: '#235ccc', width: 2, style: 'solid', visible: true }],
  };
  addElement(plane);
  state.collabRole = 'guest';
  try {
    undo();
    expect(state.board.elements).toEqual([plane]);
    replaceElements([{ ...plane, graphs: [] }]);
    expect(state.board.elements).toEqual([plane]);
    addElement({ ...plane, id: 'new' });
    expect(state.board.elements).toEqual([plane]);
    const [copy] = insertCopies([plane], 24, 24);
    expect(copy).toMatchObject({ type: 'coordinatePlane', x: 24, y: 24 });
    expect(copy).not.toHaveProperty('graphs');
  } finally {
    state.collabRole = null;
  }
});
