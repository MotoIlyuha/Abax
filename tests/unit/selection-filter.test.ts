import { describe, expect, it } from 'vitest';
import { createCoordinatePlane } from '../../src/coordinate-plane';
import {
  filterPoolIds,
  formatSelectionCount,
  groupSelectionByType,
  selectionCapabilities,
  selectionFilterType,
  toggleFilterType,
} from '../../src/selection-filter';
import { addElement, applyStyleToSelection, setSelection, state } from '../../src/state';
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

const rect = (id: string, extra: Partial<ShapeEl> = {}): ShapeEl => ({
  id,
  type: 'shape',
  shape: 'rect',
  x: 0,
  y: 0,
  w: 100,
  h: 60,
  color: '#1f2329',
  width: 2,
  ...extra,
});

const ellipse = (id: string): ShapeEl => ({ ...rect(id), shape: 'ellipse' });
const line = (id: string, extra: Partial<ShapeEl> = {}): ShapeEl => ({ ...rect(id), shape: 'line', ...extra });
const text = (id: string): TextEl => ({ id, type: 'text', x: 0, y: 0, text: 'Привет', size: 24, color: '#1f2329' });
const sticky = (id: string): StikyNoteEl => ({
  id,
  type: 'stikyNote',
  x: 0,
  y: 0,
  w: 200,
  h: 160,
  text: 'Заметка',
  color: '#ffe066',
});
const stroke = (id: string): StrokeEl => ({
  id,
  type: 'stroke',
  tool: 'pen',
  color: '#1f2329',
  width: 2,
  pts: [
    { x: 0, y: 0, p: 0.5 },
    { x: 40, y: 20, p: 0.5 },
  ],
});
const poly = (id: string): PolyEl => ({
  id,
  type: 'poly',
  closed: false,
  color: '#1f2329',
  width: 2,
  pts: [
    { x: 0, y: 0, p: 0.5 },
    { x: 50, y: 10, p: 0.5 },
  ],
});
const image = (id: string, page?: string): ImageEl => ({
  id,
  type: 'image',
  x: 0,
  y: 0,
  w: 100,
  h: 80,
  src: page ? '' : 'data:image/png;base64,iVBORw0KGgo=',
  ...(page ? { page } : {}),
});
const math = (id: string): MathEl => ({
  id,
  type: 'math',
  x: 0,
  y: 0,
  w: 80,
  h: 32,
  color: '#1f2329',
  source: 'keyboard',
  latex: 'x^2',
  math: 'x^2',
});
const solid = (id: string, kind: SolidEl['solid'] = 'prism'): SolidEl => ({
  id,
  type: 'solid',
  solid: kind,
  x: 0,
  y: 0,
  w: 80,
  d: 40,
  h: 80,
  color: '#1f2329',
  width: 2,
});
const task = (id: string): TaskEl => ({
  id,
  type: 'task',
  x: 0,
  y: 0,
  w: 260,
  h: 180,
  taskId: 't-1',
  examType: 'oge',
  topic: 'Алгебра',
  statementMd: 'Найдите x',
  answer: '42',
});
const plane = (id: string, locked = false) => ({
  ...createCoordinatePlane(id, { x: 0, y: 0, w: 300, h: 300 }),
  ...(locked ? { locked: true } : {}),
});
const trig = (id: string, locked = false) => ({
  ...createTrigonometricCircle(id, { x: 0, y: 0, w: 300, h: 300 }),
  ...(locked ? { locked: true } : {}),
});
let bandSeq = 0;
const table = (id: string) => createTable(id, 0, 0, () => `${id}-b${++bandSeq}`);

describe('selection-filter: группировка и переключение типов', () => {
  it('склоняет количество объектов на русском языке', () => {
    expect(formatSelectionCount(1)).toBe('1 объект');
    expect(formatSelectionCount(2)).toBe('2 объекта');
    expect(formatSelectionCount(4)).toBe('4 объекта');
    expect(formatSelectionCount(5)).toBe('5 объектов');
    expect(formatSelectionCount(11)).toBe('11 объектов');
    expect(formatSelectionCount(21)).toBe('21 объект');
    expect(formatSelectionCount(23)).toBe('23 объекта');
  });

  it('объединяет все shape (фигуры, линии и стрелки) в «Фигура» и различает остальные типы', () => {
    const items: Element[] = [
      rect('r1'),
      ellipse('e1'),
      line('l1'),
      line('a1', { endCap: 'arrow' }),
      text('t1'),
      sticky('s1'),
      image('img1'),
      image('pg1', 'page-2'),
      math('m1'),
      plane('cp1'),
      trig('tc1'),
      solid('sol1'),
      table('tbl1'),
      task('tsk1'),
      stroke('st1'),
      poly('pl1'),
      { id: 'rs1', type: 'reactionStamp', stamp: 'heart', x: 0, y: 0, w: 40, h: 40, authorName: 'Тест' },
    ];
    expect(selectionFilterType(items[items.length - 1])).toBeNull();
    const groups = groupSelectionByType(items);
    expect(groups.map((g) => [g.type, g.label, g.count])).toEqual([
      ['shape', 'Фигура', 4],
      ['text', 'Текст', 1],
      ['stikyNote', 'Липкий стикер', 1],
      ['image', 'Изображение', 1],
      ['page', 'Страница на холсте', 1],
      ['math', 'Формула', 1],
      ['coordinatePlane', 'Координатная плоскость', 1],
      ['trigonometricCircle', 'Тригонометрическая окружность', 1],
      ['solid', 'Объёмная фигура', 1],
      ['table', 'Таблица', 1],
      ['task', 'Задание', 1],
      ['stroke', 'Рисунок', 1],
      ['poly', 'Многоугольник', 1],
    ]);
    expect(groups[0].ids).toEqual(['r1', 'e1', 'l1', 'a1']);
  });

  it('переключает типы при мультивыборе и не позволяет снять последний оставшийся тип', () => {
    const pool = groupSelectionByType([rect('r1'), rect('r2'), text('t1'), sticky('s1')]);
    let active = new Set(pool.map((g) => g.type));

    active = toggleFilterType(active, 'stikyNote');
    expect([...active]).toEqual(['shape', 'text']);
    expect(filterPoolIds(pool, active)).toEqual(['r1', 'r2', 't1']);

    active = toggleFilterType(active, 'text');
    expect([...active]).toEqual(['shape']);
    expect(filterPoolIds(pool, active)).toEqual(['r1', 'r2']);

    // Последний оставшийся тип снять нельзя
    const unchanged = toggleFilterType(active, 'shape');
    expect([...unchanged]).toEqual(['shape']);

    // Возвращаем тип обратно и проверяем фильтрацию по существующим id
    active = toggleFilterType(active, 'stikyNote');
    expect(filterPoolIds(pool, active, new Set(['r1', 's1']))).toEqual(['r1', 's1']);
  });
});

describe('selectionCapabilities: пересечение возможностей (.every)', () => {
  it('скрывает ЦТ при сочетании с заданием, таблицей, заблокированной КП или недоступной ТО', () => {
    expect(selectionCapabilities([rect('r1'), task('t1')], { canManageTrig: true }).color).toBe(false);
    expect(selectionCapabilities([rect('r1'), table('tbl1')], { canManageTrig: true }).color).toBe(false);
    expect(selectionCapabilities([rect('r1'), plane('cp1', true)], { canManageTrig: true }).color).toBe(false);
    expect(selectionCapabilities([rect('r1'), trig('tc1', true)], { canManageTrig: true }).color).toBe(false);
    expect(selectionCapabilities([rect('r1'), trig('tc1', false)], { canManageTrig: false }).color).toBe(false);
    expect(selectionCapabilities([rect('r1'), plane('cp1', false)], { canManageTrig: true })).toMatchObject({
      color: true,
      width: true,
      opacity: false,
      fill: false,
      radius: false,
      borderRemoval: true,
    });
  });

  it('показывает толщину, прозрачность, скругление, заливку и свойства линии только если их поддерживает каждый элемент', () => {
    expect(selectionCapabilities([rect('r1'), text('t1')], { canManageTrig: true })).toMatchObject({
      color: true,
      width: false,
      opacity: true,
      fill: false,
      radius: false,
      borderRemoval: false,
      textFormat: false,
      textSize: false,
      textAlign: false,
      textLayout: true,
    });

    expect(selectionCapabilities([rect('r1'), image('i1')], { canManageTrig: true })).toMatchObject({
      color: true,
      width: true,
      opacity: true,
      fill: false,
      radius: true,
      borderRemoval: true,
      textLayout: false,
    });

    expect(selectionCapabilities([rect('r1'), ellipse('e1')], { canManageTrig: true })).toMatchObject({
      color: true,
      width: true,
      opacity: true,
      fill: true,
      radius: false,
    });

    expect(selectionCapabilities([line('l1'), rect('r1')], { canManageTrig: true })).toMatchObject({
      color: true,
      width: true,
      fill: false,
      lineStyle: false,
    });

    expect(selectionCapabilities([line('l1'), line('a1', { endCap: 'arrow' })], { canManageTrig: true })).toMatchObject(
      {
        color: true,
        width: true,
        lineStyle: true,
      },
    );
  });

  it('показывает текстовые свойства и число сторон основания только для совместимых комбинаций', () => {
    expect(selectionCapabilities([text('t1'), image('i1')], { canManageTrig: true })).toMatchObject({
      textFormat: false,
      textSize: false,
      textAlign: false,
      textVAlign: false,
      textLayout: false,
    });

    expect(selectionCapabilities([text('t1'), sticky('s1')], { canManageTrig: true })).toMatchObject({
      color: false,
      opacity: false,
      textFormat: false,
      textSize: false,
      textAlign: true,
      textVAlign: false,
      textLayout: true,
    });

    expect(selectionCapabilities([sticky('s1'), sticky('s2')], { canManageTrig: true })).toMatchObject({
      color: true,
      allSticky: true,
      opacity: false,
      textAlign: true,
      textVAlign: true,
      textLayout: true,
    });

    expect(selectionCapabilities([text('t1'), rect('r1', { text: 'Подпись' })], { canManageTrig: true })).toMatchObject(
      {
        textFormat: true,
        textSize: true,
        textAlign: true,
        textVAlign: false,
        textLayout: true,
      },
    );

    expect(
      selectionCapabilities([solid('s1', 'prism'), solid('s2', 'pyramid')], { canManageTrig: true }).solidSides,
    ).toBe(true);
    expect(selectionCapabilities([solid('s1', 'prism'), solid('s2', 'cube')], { canManageTrig: true }).solidSides).toBe(
      false,
    );
    expect(selectionCapabilities([solid('s1', 'prism'), rect('r1')], { canManageTrig: true }).solidSides).toBe(false);
  });

  it('применение цвета к смешанному выделению красит фигуру и не портит таблицу и липкий стикер', () => {
    state.board.elements = [];
    const r = rect('mix-r');
    const s = sticky('mix-s');
    const tbl = table('mix-t');
    addElement(r);
    addElement(s);
    addElement(tbl);
    setSelection([r.id, s.id, tbl.id]);
    applyStyleToSelection({ color: '#bd0a0a' });
    const after = state.board.elements;
    expect((after.find((e) => e.id === r.id) as ShapeEl).color).toBe('#bd0a0a');
    expect((after.find((e) => e.id === s.id) as StikyNoteEl).color).toBe('#ffe066');
    expect('color' in after.find((e) => e.id === tbl.id)!).toBe(false);
  });
});
