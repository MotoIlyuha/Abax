import { fromPlane, intoPlane, planeAt, planeLayerOrder } from '../../src/coordinate-plane-content';
import { describe, expect, it } from 'vitest';
import {
  boardToMath,
  createCoordinatePlane,
  fitPlaneFrame,
  localToMath,
  mathToBoard,
  mathToLocal,
  navigatePlane,
  PLANE_LIMITS,
} from '../../src/coordinate-plane';
import { planeColors, planeTicks } from '../../src/coordinate-plane-render';
import { sanitizeElement } from '../../src/file';
import { applyHandle, elementAABB, elementHandles, hitTest, scaleElement, translateElement } from '../../src/geom';
import { preferencesForSubjects } from '../../shared/pro-tools';

const plane = createCoordinatePlane('plane', { x: 120, y: -35, w: 360, h: 280 });
const anisotropic = { ...plane, settings: { ...plane.settings, linkedScales: false, scaleX: 20, scaleY: 64 } };

describe('координаты плоскости', () => {
  it('сохраняет геометрию дочерней фигуры при разном масштабе осей и отделяет её порядок от слоёв доски', () => {
    const shape = {
      id: 'arrow',
      type: 'shape',
      shape: 'line',
      endCap: 'arrow',
      x: 280,
      y: 120,
      w: 40,
      h: -64,
      width: 3,
      color: '#222222',
    } as const;
    const child = intoPlane(shape, anisotropic);
    expect(child).toMatchObject({ planeId: plane.id, x: -1, w: 2, h: -1 });
    expect(fromPlane(child, [anisotropic])).toMatchObject(shape);
    const shifted = { ...anisotropic, settings: { ...anisotropic.settings, scaleX: 40, originY: 165 } };
    expect(fromPlane(child, [shifted])).toMatchObject({ x: 260, y: 145, w: 80, h: -64 });
    const upper = { ...plane, id: 'upper', locked: true };
    expect(planeAt([plane, upper], 280, 120, () => true)).toBe(upper);
    expect(planeAt([plane, upper], 280, 120, (el) => el.id !== upper.id)).toBe(plane);
    expect(planeLayerOrder([plane, upper, child])).toEqual([plane, child, upper]);
    expect(sanitizeElement(child)).toEqual(child);
  });
  it('преобразует точки в обе стороны с независимыми осями и инверсией Y', () => {
    const math = { x: -1.25, y: 1.5 };
    expect(mathToLocal(anisotropic, math)).toEqual({ x: 155, y: 44 });
    expect(localToMath(anisotropic, { x: 155, y: 44 })).toEqual(math);
    const board = mathToBoard(anisotropic, math);
    expect(board).toEqual({ x: 275, y: 9 });
    expect(boardToMath(anisotropic, board)).toEqual(math);
    const arbitrary = { x: Math.PI, y: -0.1645 };
    const roundtrip = boardToMath(anisotropic, mathToBoard(anisotropic, arbitrary));
    expect(roundtrip.x).toBeCloseTo(arbitrary.x, 12);
    expect(roundtrip.y).toBeCloseTo(arbitrary.y, 12);
  });

  it('при перемещении переносит оси, а при изменении рамки оставляет их на месте', () => {
    const origin = mathToBoard(plane, { x: 0, y: 0 });
    const moved = translateElement(plane, 25, -10) as typeof plane;
    expect(moved.settings).toBe(plane.settings);
    expect(mathToBoard(moved, { x: 0, y: 0 })).toEqual({ x: origin.x + 25, y: origin.y - 10 });
    const resized = applyHandle(plane, { kind: 'resize', dx: -1, dy: -1 }, { x: 60, y: 10, p: 0.5 }) as typeof plane;
    expect(resized).toMatchObject({ x: 60, y: 10, w: 420, h: 235, settings: { scaleX: 40, scaleY: 40 } });
    expect(mathToBoard(resized, { x: 0, y: 0 })).toEqual(origin);
    const grouped = scaleElement(plane, elementAABB(plane), { x0: 330, y0: 40, x1: 530, y1: 150 }) as typeof plane;
    expect(mathToBoard(grouped, { x: 0, y: 0 })).toEqual(origin);
    expect(grouped.settings.originX).toBeLessThan(0);
    expect(elementHandles(plane, 1).map(({ h }) => h.kind)).toEqual(Array(8).fill('resize'));
    expect(elementHandles({ ...plane, locked: true }, 1)).toEqual([]);
    expect(hitTest(plane, 160, 20, 0)).toBe(true);
    expect(hitTest(plane, 119, 20, 0)).toBe(false);
  });

  it('навигация удерживает математическую точку под жестом и соблюдает границы масштаба', () => {
    const from = { x: 220, y: 85 };
    const to = { x: 240, y: 90 };
    const s = navigatePlane(anisotropic, from, to, 2);
    expect(s).toMatchObject({ scaleX: 40, scaleY: 128 });
    expect(boardToMath({ ...plane, settings: s }, to)).toEqual(boardToMath(anisotropic, from));
    const maximum = navigatePlane(anisotropic, from, from, Infinity);
    expect(maximum.scaleY).toEqual(PLANE_LIMITS.numbers.scaleY[1]);
    expect(maximum.scaleX / maximum.scaleY).toBe(anisotropic.settings.scaleX / anisotropic.settings.scaleY);
    expect(navigatePlane(plane, from, from, 1)).toBe(plane.settings);
  });
});

describe('хранение и отображение', () => {
  it('сохраняет параметры и отбрасывает производные данные', () => {
    const { settings } = anisotropic;
    expect(sanitizeElement({ ...anisotropic, settings: { ...settings, ticks: [42] }, pixels: 'data' })).toEqual(
      anisotropic,
    );
    expect(sanitizeElement({ ...anisotropic, locked: true })).toEqual({ ...anisotropic, locked: true });
    expect(fitPlaneFrame(20, 30, 0, 30)).toEqual({ x: 0, y: 30, w: 20, h: PLANE_LIMITS.size[0] });
  });

  it.each([
    { settings: { ...plane.settings, scaleX: NaN } },
    { settings: { ...plane.settings, scaleY: -10 } },
    { settings: { ...plane.settings, scaleY: 24 } },
    { settings: { ...plane.settings, gridStep: 0 } },
    { settings: { ...plane.settings, labelStep: Infinity } },
    { settings: { ...plane.settings, gridOpacity: 2 } },
    { settings: { ...plane.settings, originX: Number.MAX_VALUE } },
    { settings: { ...plane.settings, axisColor: 'invalid' } },
    { settings: { ...plane.settings, showAxes: 0 } },
    { w: 0 },
    { h: Number.MAX_VALUE },
    { locked: 'true' },
  ])('отклоняет недопустимые поля %j', (bad) => {
    expect(sanitizeElement({ ...plane, ...bad })).toBeNull();
  });

  it('ограничивает отрисовку даже при предельно плотной сетке и далёком начале', () => {
    const ticks = planeTicks(0, 1e6, -2e12, 0.0001, 0.000001, 12, 1e6);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.length).toBeLessThanOrEqual(256);
    expect(ticks.every(({ position, value }) => position >= 0 && position <= 1e6 && Number.isFinite(value))).toBe(true);
    expect(planeTicks(0, 100, 0, 0, 1, 12, 100)).toEqual([]);
    expect(planeTicks(0, 60, 20, 20, 1, 10, 60)).toEqual([
      { position: 0, value: -1 },
      { position: 20, value: 0 },
      { position: 40, value: 1 },
      { position: 60, value: 2 },
    ]);
  });

  it('считает контраст по фону и рекомендует КП только с выбором математики', () => {
    expect(planeColors({ ...plane, settings: { ...plane.settings, backgroundColor: '#15212a' } })).not.toEqual(
      planeColors(plane),
    );
    expect(planeColors({ ...plane, settings: { ...plane.settings, backgroundColor: null } })).toEqual(
      planeColors(plane),
    );
    expect(planeColors({ ...plane, settings: { ...plane.settings, axisColor: '#112233' } })).toMatchObject({
      axis: '#112233',
    });
    expect(preferencesForSubjects(['math']).tools).toContain('coordinate-plane');
    expect(preferencesForSubjects([]).tools).not.toContain('coordinate-plane');
  });
});
