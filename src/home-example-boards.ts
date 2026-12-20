import { createCoordinatePlane } from './coordinate-plane';
import { cellKey, createTable } from './tables/model';
import type { Element, Project, ShapeEl, StikyNoteEl, TextEl } from './types';

const ink = '#213344';
const muted = '#4d6174';
const green = '#dceee2';
const blue = '#dfe9fa';
const sand = '#f9ebc6';
const rose = '#f5e1e3';
const paper = '#f5f7f9';

function text(id: string, x: number, y: number, value: string, size = 25, bold = false): TextEl {
  return { id, type: 'text', x, y, text: value, size, bold, color: bold ? ink : muted };
}

function sticky(id: string, x: number, y: number, value: string, color: string): StikyNoteEl {
  return { id, type: 'stikyNote', x, y, w: 230, h: 115, text: value, color };
}

function card(id: string, x: number, y: number, w: number, h: number, label: string, fill: string): ShapeEl {
  return {
    id,
    type: 'shape',
    shape: 'rect',
    x,
    y,
    w,
    h,
    color: ink,
    fill,
    width: 1.5,
    radius: 14,
    text: label,
    textSize: 24,
  };
}

function connector(id: string, x: number, y: number, w: number, h: number): ShapeEl {
  return { id, type: 'shape', shape: 'line', endCap: 'arrow', x, y, w, h, color: muted, width: 3 };
}

function board(id: string, name: string, elements: Element[]): Project {
  return {
    id: 'example-' + id,
    name,
    createdAt: 0,
    updatedAt: 0,
    pages: [{ id: 'example-' + id + '-page', name, grid: 'none', backgroundColor: paper, elements }],
  };
}

function planning(): Project {
  let next = 0;
  const table = createTable('calendar', 0, 100, () => 'calendar-' + ++next, 4, 3);
  const data = [
    ['День', 'Главное дело', 'Когда'],
    ['Понедельник', 'Эскиз портфолио', 'До обеда'],
    ['Среда', 'Чтение и заметки', 'Вечером'],
    ['Пятница', 'Разбор недели', '16:00'],
  ];
  data.forEach((row, r) =>
    row.forEach((value, c) => {
      table.cells[cellKey(table, r, c)] = { text: value, size: 23, bold: r === 0, fill: r === 0 ? blue : '#ffffff' };
    }),
  );
  return board('week', 'План недели', [
    text('title', 0, 0, 'Неделя без спешки', 54, true),
    table,
    sticky('focus', 55, 380, 'Приоритет: закончить эскиз', sand),
    sticky('walk', 305, 380, 'В среду: прогулка после работы', green),
    card('review', 555, 380, 165, 115, 'Итоги\nв пятницу', blue),
  ]);
}

function ideas(): Project {
  return board('ideas', 'Карта идей', [
    text('title', 0, 0, 'Городской книжный клуб', 50, true),
    text('subtitle', 0, 67, 'Как устроить первую встречу для соседей?', 25),
    connector('venue-link', 315, 215, -68, -38),
    connector('books-link', 315, 264, -68, 61),
    connector('people-link', 565, 215, 72, -38),
    connector('format-link', 565, 264, 72, 61),
    card('center', 315, 192, 250, 100, 'Первая встреча', green),
    card('venue', 0, 128, 245, 90, 'Место\nБиблиотека у парка', blue),
    card('books', 0, 284, 245, 90, 'Книга\nСборник рассказов', sand),
    card('people', 635, 128, 245, 90, 'Участники\nДо десяти соседей', rose),
    card('format', 635, 284, 245, 90, 'Формат\nЧас для обсуждения', blue),
    text('next', 0, 433, 'Первый шаг: уточнить дату в библиотеке.', 26, true),
  ]);
}

function math(): Project {
  const plane = createCoordinatePlane('plane', { x: 0, y: 120, w: 490, h: 360 });
  plane.settings = {
    ...plane.settings,
    originX: 245,
    originY: 235,
    scaleX: 40,
    scaleY: 35,
    linkedScales: false,
    gridOpacity: 0.45,
  };
  plane.graphs = [
    { id: 'parabola', latex: 'ax^{2}-2', color: '#315fbe', width: 3, style: 'solid', visible: true },
    { id: 'line', latex: 'x+1', color: '#a94b4a', width: 3, style: 'solid', visible: true },
  ];
  plane.parameters = { 'parabola:a': { value: 0.5, min: 0.2, max: 1.5, step: 0.1, duration: 4, mode: 'once' } };
  plane.significantPoints = {
    intersections: true,
    coordinates: true,
    graphs: { parabola: { roots: true, extrema: true } },
  };
  return board('math', 'Графики и объём', [
    text('title', 0, 0, 'Графики и объём', 52, true),
    text('subtitle', 0, 67, 'Найдите точки пересечения и вычислите объём призмы.', 25),
    plane,
    {
      id: 'curve',
      type: 'math',
      source: 'keyboard',
      x: 525,
      y: 130,
      w: 220,
      h: 38,
      latex: 'y=ax^{2}-2',
      math: 'y = ax² − 2',
      color: '#315fbe',
    },
    {
      id: 'line-expression',
      type: 'math',
      source: 'keyboard',
      x: 525,
      y: 190,
      w: 150,
      h: 33,
      latex: 'y=x+1',
      math: 'y = x + 1',
      color: '#a94b4a',
    },
    { id: 'prism', type: 'solid', solid: 'prism', n: 4, x: 565, y: 397, w: 105, h: 120, d: 75, color: ink, width: 3 },
    {
      id: 'volume',
      type: 'math',
      source: 'keyboard',
      x: 528,
      y: 430,
      w: 203,
      h: 36,
      latex: String.raw`V=S_{b}\cdot h`,
      math: 'V = Sосн · h',
      color: ink,
    },
    text('annotation', 510, 503, 'Отметьте основание', 22, false),
    {
      id: 'ink-underline',
      type: 'stroke',
      tool: 'pen',
      width: 3,
      color: '#a94b4a',
      pts: [
        { x: 520, y: 539, p: 0.4 },
        { x: 568, y: 535, p: 0.6 },
        { x: 630, y: 536, p: 0.5 },
        { x: 711, y: 532, p: 0.35 },
      ],
    },
    {
      id: 'ink-marker',
      type: 'stroke',
      tool: 'pen',
      width: 3,
      color: '#a94b4a',
      pts: [
        { x: 721, y: 394, p: 0.4 },
        { x: 699, y: 403, p: 0.6 },
        { x: 674, y: 412, p: 0.5 },
        { x: 638, y: 414, p: 0.45 },
        { x: 650, y: 407, p: 0.5 },
        { x: 638, y: 414, p: 0.5 },
        { x: 653, y: 420, p: 0.35 },
      ],
    },
  ]);
}

function collaboration(): Project {
  const project = board('team', 'Командная ретроспектива', [
    text('title', 0, 0, 'Что вынесем из спринта?', 49, true),
    text('subtitle', 0, 65, 'Ретроспектива команды мобильного приложения', 25),
    card('good', 0, 122, 230, 53, 'Что помогло', green),
    card('hard', 256, 122, 230, 53, 'Что помешало', rose),
    card('next', 512, 122, 230, 53, 'Что попробуем', blue),
    sticky('review', 0, 192, 'Дизайн проверили на двух устройствах заранее', green),
    sticky('lab', 0, 323, 'Парная работа ускорила исправления', green),
    sticky('slow', 256, 192, 'Три задачи одновременно ждали проверки', rose),
    sticky('roles', 256, 323, 'В начале недели забыли назначить ответственных', rose),
    sticky('slot', 512, 192, 'Ежедневный слот на проверку: 15 минут', blue),
    sticky('checklist', 512, 323, 'Один чек-лист для выпуска', sand),
  ]);
  project.pages[0].comments = [
    {
      id: 'review-thread',
      targetElementId: 'slot',
      x: 707,
      y: 220,
      messages: [
        {
          id: 'review-message',
          authorId: 'example-host',
          authorName: 'Ведущая ретроспективы',
          text: 'Проверим на следующей неделе, сколько задач ждут ревью к концу дня.',
          createdAt: 0,
        },
      ],
    },
  ];
  return project;
}

export const homeExampleBoards = [
  { build: planning, description: 'Стикеры, задачи и расписание' },
  { build: ideas, description: 'От замысла до первого шага' },
  { build: math, description: 'Формулы, КП и стереометрия' },
  { build: collaboration, description: 'Обсуждение итогов спринта' },
];
