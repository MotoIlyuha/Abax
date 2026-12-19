import { beforeEach, describe, expect, it } from 'vitest';
import { PROFESSIONAL_TOOLS, preferencesForSubjects } from '../../shared/pro-tools';
import {
  fromPlane,
  intoPlane,
  isPlaneHost,
  planeAt,
  planeLayerOrder,
  withPlaneContents,
} from '../../src/coordinate-plane-content';
import { isElementLocked } from '../../src/element-lock';
import { sanitizeElement } from '../../src/file';
import { applyHandle, elementAABB, elementHandles, hitTest, scaleElement, translateElement } from '../../src/geom';
import { replaceElements, state, setTool } from '../../src/state';
import { tipAvailable, TIPS } from '../../src/tips-catalog';
import { defaultToolbar, sanitizeToolbar, toolbarRows } from '../../src/toolbar';
import {
  advanceTrigTracks,
  applyTrigTracks,
  createTrigonometricCircle,
  defaultTrigCircleAnimation,
  defaultTrigCircleSettings,
  fitTrigCircleFrame,
  readTrigTracks,
  resizeTrigonometricCircle,
  TRIG_LIMITS,
  trigTrackAngle,
  trigTrackPhase,
} from '../../src/trigonometric-circle';
import { trigCircleRadius, trigMathToBoard } from '../../src/trigonometric-circle-math';
import type { ShapeEl, StrokeEl } from '../../src/types';

const circle = createTrigonometricCircle('trig-1', { x: 100, y: 80, w: 400, h: 300 });

beforeEach(() => {
  localStorage.clear();
  state.project = {
    id: 'p-test',
    name: 'Test',
    createdAt: 1,
    updatedAt: 1,
    pages: [{ id: 'pg-1', name: '1', grid: 'none', elements: [] }],
  };
  state.board = state.project.pages[0];
  state.pageId = state.board.id;
  state.selection.clear();
  state.collabRole = null;
  state.linkMode = null;
});

describe('объект тригонометрической окружности', () => {
  it('всегда оставляет математическую окружность круглой при любом соотношении сторон рамки', () => {
    expect(trigCircleRadius(circle)).toBe(90);
    const wide = resizeTrigonometricCircle(circle, { x: 100, y: 80, w: 600, h: 300 });
    expect(trigCircleRadius(wide)).toBe(90);
    expect(trigMathToBoard(wide, { x: 1, y: 0 })).toEqual({ x: 490, y: 230 });
    expect(trigMathToBoard(wide, { x: 0, y: 1 })).toEqual({ x: 400, y: 140 });

    const resized = applyHandle(circle, { kind: 'resize', dx: 1, dy: 1 }, { x: 700, y: 480, p: 0.5 }) as typeof circle;
    expect(resized).toMatchObject({ x: 100, y: 80, w: 600, h: 400 });
    expect(trigCircleRadius(resized)).toBe(120);

    const scaled = scaleElement(circle, elementAABB(circle), { x0: 100, y0: 80, x1: 300, y1: 280 }) as typeof circle;
    expect(trigCircleRadius(scaled)).toBe(60);

    expect(fitTrigCircleFrame(20, 30, 20, 30)).toEqual({
      x: 20,
      y: 30,
      w: TRIG_LIMITS.size[0],
      h: TRIG_LIMITS.size[0],
    });
    expect(hitTest(circle, 200, 180, 0)).toBe(true);
    expect(hitTest(circle, 95, 180, 0)).toBe(false);
    expect(elementHandles(circle, 1).map(({ h }) => h.kind)).toEqual(Array(8).fill('resize'));
  });

  it('поддерживает дочерние штрихи/маркеры/фигуры через planeId и запрещает вложение другой ТО', () => {
    expect(isPlaneHost(circle)).toBe(true);
    const marker: StrokeEl = {
      id: 'hl-1',
      type: 'stroke',
      tool: 'highlighter',
      color: '#ffec99',
      width: 12,
      opacity: 0.45,
      pts: [
        { x: 300, y: 230, p: 0.5 },
        { x: 390, y: 230, p: 0.5 },
      ],
    };
    const childStroke = intoPlane(marker, circle) as StrokeEl;
    expect(childStroke.planeId).toBe(circle.id);
    expect(childStroke.pts[1]).toEqual({ x: 1, y: 0, p: 0.5 });

    const rect: ShapeEl = {
      id: 'r-1',
      type: 'shape',
      shape: 'rect',
      x: 300,
      y: 140,
      w: 90,
      h: 90,
      color: '#222222',
      width: 2,
    };
    const childShape = intoPlane(rect, circle) as ShapeEl;
    expect(childShape).toMatchObject({ planeId: circle.id, x: 0, y: -1, w: 1, h: 1 });
    expect(fromPlane(childShape, [circle])).toMatchObject({ x: 300, y: 140, w: 90, h: 90 });

    const moved = translateElement(circle, 50, 20) as typeof circle;
    expect((fromPlane(childStroke, [moved]) as StrokeEl).pts[0]).toEqual({ x: 350, y: 250, p: 0.5 });

    const resized = resizeTrigonometricCircle(circle, { x: 100, y: 80, w: 600, h: 600 });
    expect((fromPlane(childStroke, [resized]) as StrokeEl).pts[1]).toEqual({ x: 580, y: 380, p: 0.5 });

    expect(planeAt([circle], 300, 230, () => true)).toBe(circle);
    expect(planeLayerOrder([circle, rect, childStroke])).toEqual([circle, childStroke, rect]);
    expect(withPlaneContents(new Set([circle.id]), [circle, rect, childStroke])).toEqual(
      new Set([circle.id, childStroke.id]),
    );
  });

  it('при блокировке сохраняет рамку и оформление палитры, позволяя владельцу менять угол и настройки', () => {
    const locked = { ...circle, locked: true, color: '#235ccc', width: 2 };
    expect(isElementLocked(locked)).toBe(true);
    expect(elementHandles(locked, 1)).toEqual([]);

    state.board.elements = [locked];
    replaceElements([{ ...locked, x: 999 }]);
    expect(state.board.elements[0]).toBe(locked);

    replaceElements([{ ...locked, angle: Math.PI / 3, settings: { ...locked.settings, showSin: true } }], locked.id);
    expect(state.board.elements[0]).toMatchObject({ angle: Math.PI / 3, settings: { showSin: true } });
  });

  it('строго проверяет поля в sanitizeElement и отклоняет некорректные значения', () => {
    const anim = { ...defaultTrigCircleAnimation(), step: Math.PI / 6, mode: 'alternate' as const, speed: 2 };
    const full = { ...circle, locked: true, color: '#235ccc', width: 3, animation: anim };
    expect(sanitizeElement({ ...full, extra: 123 })).toEqual(full);

    for (const bad of [
      { angle: NaN },
      { angle: 99999 },
      { w: 2 },
      { h: Infinity },
      { locked: 'yes' },
      { settings: { ...circle.settings, unit: 'grad' } },
      { settings: { ...circle.settings, valuePlacement: 'top' } },
      { settings: { ...circle.settings, showSin: 1 } },
      { settings: { ...circle.settings, circleColor: 'red' } },
      { animation: { ...anim, duration: 0 } },
      { animation: { ...anim, speed: 10 } },
      { animation: { ...anim, mode: 'bounce' } },
      { animation: { ...anim, extra: true } },
    ]) {
      expect(sanitizeElement({ ...circle, ...bad })).toBeNull();
    }
  });

  it('корректно рассчитывает фазы анимации: направления, режимы и дискретный шаг', () => {
    const loop = {
      ...defaultTrigCircleAnimation(),
      start: 0,
      end: 2 * Math.PI,
      duration: 4,
      speed: 1,
      mode: 'loop' as const,
      direction: 'ccw' as const,
      step: 0,
    };
    const trackLoop = { angle: 0, animation: loop, phase: 0, motion: 'playing' as const };
    expect(trigTrackPhase(trackLoop, 2000)).toBeCloseTo(0.5, 9);
    expect(trigTrackAngle(trackLoop, 2000)).toBeCloseTo(Math.PI, 9);
    expect(trigTrackAngle(trackLoop, 5000)).toBeCloseTo(Math.PI / 2, 9);

    const cw = { ...loop, direction: 'cw' as const, start: 0, end: 2 * Math.PI };
    expect(trigTrackAngle({ angle: 2 * Math.PI, animation: cw, phase: 0, motion: 'playing' }, 1000)).toBeCloseTo(
      1.5 * Math.PI,
      9,
    );

    const once = { angle: 0, animation: { ...loop, mode: 'once' as const }, phase: 0, motion: 'playing' as const };
    expect(trigTrackPhase(once, 8000)).toBe(1);
    expect(trigTrackAngle(once, 8000)).toBeCloseTo(2 * Math.PI, 9);

    const alt = { angle: 0, animation: { ...loop, mode: 'alternate' as const }, phase: 0, motion: 'playing' as const };
    expect(trigTrackAngle(alt, 6000)).toBeCloseTo(Math.PI, 9);

    const discrete = {
      angle: 0,
      animation: { ...loop, end: Math.PI / 2, duration: 4, step: Math.PI / 6 },
      phase: 0,
      motion: 'playing' as const,
    };
    expect(trigTrackAngle(discrete, 1100)).toBeCloseTo(Math.PI / 6, 9);

    const tracks = advanceTrigTracks({ angle: trackLoop }, 2000);
    expect(readTrigTracks(tracks)).toEqual(tracks);
    const updated = applyTrigTracks(circle, tracks, 0);
    expect(updated.angle).toBeCloseTo(Math.PI, 9);
  });

  it('интегрируется в каталог Математика и советы без изменения ПИ старых пользователей', () => {
    expect(PROFESSIONAL_TOOLS['trigonometric-circle'].tools).toEqual(['trigonometricCircle']);
    expect(preferencesForSubjects(['math']).tools).toContain('trigonometric-circle');
    expect(preferencesForSubjects([]).tools).not.toContain('trigonometric-circle');

    // У существующего пользователя сохранённая ПИ не получает ТО на открытую панель — остаётся скрытой
    const legacy = sanitizeToolbar({
      items: [
        { type: 'tool', id: 'select' },
        { type: 'tool', id: 'pen' },
      ],
      hidden: [{ type: 'tool', id: 'pan' }],
    });
    expect(toolbarRows(legacy, 'hidden').map((r) => (r.type === 'tool' || r.type === 'group' ? r.id : ''))).toContain(
      'trigonometricCircle',
    );
    expect(defaultToolbar().hidden.some((it) => it.type === 'tool' && it.id === 'trigonometricCircle')).toBe(true);

    // Сброс настроек восстанавливает все значения по умолчанию
    expect(defaultTrigCircleSettings().valuePlacement).toBe('auto');

    // Совет показывается только на редактируемой доске с включённым инструментом ТО
    const tip = TIPS.find((t) => t.id === 'trigonometric-circle')!;
    expect(tip).toBeDefined();
    expect(
      tipAvailable(tip, {
        edit: true,
        trigCircleTool: true,
        pointer: true,
        comment: true,
        copy: true,
        anotherParticipant: false,
        openThreads: false,
        image: false,
        selectedImage: false,
        content: true,
        draft: false,
        severalPages: false,
        toolGroup: true,
        snapping: false,
        coordinates: false,
        mainMenu: true,
        present: false,
        mouse: true,
        touch: false,
        keyboard: true,
      }),
    ).toBe(true);
    expect(
      tipAvailable(tip, {
        edit: true,
        trigCircleTool: false,
        pointer: true,
        comment: true,
        copy: true,
        anotherParticipant: false,
        openThreads: false,
        image: false,
        selectedImage: false,
        content: true,
        draft: false,
        severalPages: false,
        toolGroup: true,
        snapping: false,
        coordinates: false,
        mainMenu: true,
        present: false,
        mouse: true,
        touch: false,
        keyboard: true,
      }),
    ).toBe(false);

    setTool('select');
  });
});
