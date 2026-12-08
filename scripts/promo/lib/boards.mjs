// Сцены промо: настоящие проекты Abax, собранные модулями приложения
// (createCoordinatePlane и createTable), чтобы формат элементов совпадал с продуктом.
// Скрипт сам не рисует доску: он только готовит проект, который затем открывает доска.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CACHE_DIR, REPO_ROOT } from './env.mjs';

const ENTRY = `
export { createCoordinatePlane } from ${JSON.stringify(path.join(REPO_ROOT, 'src/coordinate-plane.ts'))};
export { cellKey, createTable } from ${JSON.stringify(path.join(REPO_ROOT, 'src/tables/model.ts'))};
export { homeExampleBoards } from ${JSON.stringify(path.join(REPO_ROOT, 'src/home-example-boards.ts'))};
export { solidGeometry } from ${JSON.stringify(path.join(REPO_ROOT, 'src/solid.ts'))};
`;

let api;
/** Модули приложения, собранные esbuild в один ESM-файл (кэш в /tmp). */
export async function appModules() {
  if (api) return api;
  mkdirSync(CACHE_DIR, { recursive: true });
  const entry = path.join(CACHE_DIR, 'entries.ts');
  const bundle = path.join(CACHE_DIR, 'boards-api.mjs');
  writeFileSync(entry, ENTRY);
  if (!existsSync(bundle)) {
    execFileSync(path.join(REPO_ROOT, 'node_modules/.bin/esbuild'), [
      entry,
      '--bundle',
      '--platform=node',
      '--format=esm',
      `--outfile=${bundle}`,
      '--log-level=warning',
    ]);
  }
  api = await import(pathToFileURL(bundle).href);
  return api;
}

/** Палитры двух тем: холст страницы, текст, координатная плоскость, стереометрия. */
export const THEMES = {
  light: {
    page: '#f5f7f9',
    ink: '#16212e',
    muted: '#5b6b7d',
    note: '#2f5fc4',
    warm: '#b04a48',
    plane: { background: '#ffffff', axis: '#33425a', grid: '#b9c8da', gridOpacity: 0.5 },
    graphs: { parabola: '#2f5fc4', line: '#bd534f' },
    solid: '#1f2b3a',
  },
  dark: {
    page: '#161b22',
    ink: '#e6edf3',
    muted: '#9aa7b8',
    note: '#8fb4ff',
    warm: '#ff9a9a',
    plane: { background: '#0f1520', axis: '#8fa0b4', grid: '#26313f', gridOpacity: 0.9 },
    graphs: { parabola: '#7aa2ff', line: '#ff8f8f' },
    solid: '#dbe5f1',
  },
};

export const SCENE_TEXT = {
  project: 'Алгебра, 11 класс',
  title: 'Параметры и объём',
  subtitle: 'Урок алгебры · страница 3 из 6',
  comment: 'Параметр a меняет раствор параболы',
};

function textEl(id, x, y, value, size, color, extra = {}) {
  return { id, type: 'text', x, y, text: value, size, color, font: 'Inter', ...extra };
}

function mathEl(id, x, y, latex, math, color, size, width, height) {
  return { id, type: 'math', source: 'keyboard', x, y, w: width ?? size * 4.6, h: height ?? size, latex, math, color };
}

/** Две раскладки: кадр 2× для README и кадр 1280×720 для ролика. */
export function sceneLayout(viewport) {
  if (viewport.width >= 1400) {
    return {
      pad: 96,
      titleY: 84,
      titleSize: 50,
      subY: 150,
      subSize: 22,
      plane: { x: 96, y: 196, w: 648, h: 510 },
      range: { x: 11, y: 8.8, top: 5.6 },
      formula: { x: 800, y: 208, size: 38, gap: 68 },
      solid: { left: 806, top: 384, width: 222 },
      volume: { x: 800, y: 648, size: 36 },
      note: { x: 802, y: 720, size: 22 },
    };
  }
  return {
    pad: 84,
    titleY: 74,
    titleSize: 36,
    subY: 118,
    subSize: 17,
    plane: { x: 84, y: 148, w: 556, h: 420 },
    range: { x: 11, y: 8.8, top: 5.6 },
    formula: { x: 762, y: 168, size: 31, gap: 58 },
    solid: { left: 732, top: 300, width: 190 },
    volume: { x: 726, y: 528, size: 30 },
    note: { x: 728, y: 586, size: 18 },
  };
}

/** Тело ставится по видимой проекции: сдвигаем элемент так, чтобы его контур попал в рамку. */
function placeSolid(modules, el, { left, top, width }) {
  const hull = modules.solidGeometry(el).hull;
  const x0 = Math.min(...hull.map((p) => p.x));
  const x1 = Math.max(...hull.map((p) => p.x));
  const y0 = Math.min(...hull.map((p) => p.y));
  const y1 = Math.max(...hull.map((p) => p.y));
  const k = width / (x1 - x0);
  // solidGeometry кэширует по ссылке на элемент: для повторного замера берём копию
  const scaled = { ...el, w: Math.round(el.w * k), h: Math.round(el.h * k), d: Math.round(el.d * k) };
  el.w = scaled.w;
  el.h = scaled.h;
  el.d = scaled.d;
  const next = modules.solidGeometry(scaled).hull;
  const nx0 = Math.min(...next.map((p) => p.x));
  const ny0 = Math.min(...next.map((p) => p.y));
  el.x += left - nx0;
  el.y += top - ny0;
  return el;
}

/** Проект сцены «Параметры и объём». */
export async function sceneProject({ theme = 'light', viewport, params = {} } = {}) {
  const modules = await appModules();
  const palette = THEMES[theme];
  const l = sceneLayout(viewport);
  const plane = modules.createCoordinatePlane('plane', l.plane);

  plane.settings = {
    ...plane.settings,
    originX: Math.round(l.plane.w * 0.5),
    originY: Math.round((l.range.top / l.range.y) * l.plane.h),
    scaleX: l.plane.w / l.range.x,
    scaleY: l.plane.h / l.range.y,
    linkedScales: false,
    gridOpacity: palette.plane.gridOpacity,
    axisColor: palette.plane.axis,
    gridColor: palette.plane.grid,
    backgroundColor: palette.plane.background,
    gridWidth: 0.8,
    axisWidth: 1.5,
  };
  plane.graphs = [
    { id: 'parabola', latex: 'ax^{2}-2', color: palette.graphs.parabola, width: 3, style: 'solid', visible: true },
    { id: 'line', latex: 'x+1', color: palette.graphs.line, width: 3, style: 'solid', visible: true },
  ];
  plane.parameters = {
    'parabola:a': {
      value: params.a ?? 0.4,
      min: 0.4,
      max: 1.3,
      step: 0.01,
      duration: params.duration ?? 5.7,
      mode: params.mode ?? 'alternate',
    },
  };
  plane.significantPoints = {
    intersections: true,
    coordinates: true,
    graphs: { parabola: { roots: true, extrema: true } },
  };

  const noteBottom = l.note.y + l.note.size + 12;
  const noteWidth = Math.round(SCENE_TEXT.comment.length * l.note.size * 0.47);
  const elements = [
    textEl('title', l.pad, l.titleY, SCENE_TEXT.title, l.titleSize, palette.ink, { bold: true }),
    textEl('subtitle', l.pad + 2, l.subY, SCENE_TEXT.subtitle, l.subSize, palette.muted),
    plane,
    mathEl('formula-parabola', l.formula.x, l.formula.y, 'y=ax^{2}-2', 'y = ax² - 2', palette.graphs.parabola, l.formula.size),
    mathEl('formula-line', l.formula.x, l.formula.y + l.formula.gap, 'y=x+1', 'y = x + 1', palette.graphs.line, l.formula.size * 0.92),
    placeSolid(
      modules,
      {
        id: 'prism',
        type: 'solid',
        solid: 'prism',
        n: 4,
        x: l.solid.left,
        y: l.solid.top,
        w: 156,
        h: 168,
        d: 96,
        color: palette.solid,
        width: 2.6,
      },
      l.solid,
    ),
    mathEl('volume', l.volume.x, l.volume.y, String.raw`V=S_{b}\cdot h`, 'V = Sосн · h', palette.ink, l.volume.size),
    textEl('comment', l.note.x, l.note.y, SCENE_TEXT.comment, l.note.size, palette.note),
    {
      id: 'comment-underline',
      type: 'stroke',
      tool: 'pen',
      width: 2.2,
      color: palette.warm,
      pts: [
        { x: l.note.x + 2, y: noteBottom, p: 0.3 },
        { x: l.note.x + noteWidth * 0.3, y: noteBottom - 3, p: 0.5 },
        { x: l.note.x + noteWidth * 0.66, y: noteBottom - 2, p: 0.45 },
        { x: l.note.x + noteWidth, y: noteBottom - 5, p: 0.3 },
      ],
    },
  ];

  return {
    id: 'promo-' + theme,
    name: SCENE_TEXT.project,
    createdAt: 1,
    updatedAt: 2,
    pages: [
      {
        id: 'promo-page-' + theme,
        name: SCENE_TEXT.title,
        grid: 'none',
        backgroundColor: palette.page,
        elements,
      },
    ],
  };
}

/** Доска совместной работы: два курсора и обсуждение прямо на доске. */
export async function collabProject({ theme = 'light', viewport } = {}) {
  const modules = await appModules();
  const palette = THEMES[theme];
  const wide = viewport.width >= 1400;
  const pad = wide ? 96 : 84;
  const colW = wide ? 356 : 306;
  const colGap = wide ? 34 : 28;
  const topY = wide ? 300 : 262;
  const rowH = wide ? 132 : 112;
  const rowGap = wide ? 30 : 24;
  // стикеры остаются светлыми в обеих темах: на них тёмные чернила, иначе текст не читается
  const notes = { green: '#dceee2', blue: '#dfe9fa', sand: '#f9ebc6', rose: '#f5e1e3' };
  // плашки-заголовки наоборот темнеют вместе с доской: текст на них цвета темы
  const headers =
    theme === 'dark'
      ? { green: '#17352a', blue: '#16283f', sand: '#33290f', rose: '#361c22' }
      : notes;
  const card = (id, x, y, w, h, label, fill) => ({
    id,
    type: 'shape',
    shape: 'rect',
    x,
    y,
    w,
    h,
    color: palette.ink,
    fill,
    width: 1.3,
    radius: 16,
    text: label,
    textSize: wide ? 23 : 20,
    textColor: palette.ink,
  });
  const sticky = (id, x, y, w, h, value, color) => ({
    id,
    type: 'stikyNote',
    x,
    y,
    w,
    h,
    text: value,
    color,
    size: wide ? 21 : 18,
  });
  const x0 = pad;
  const x1 = x0 + colW + colGap;
  const x2 = x1 + colW + colGap;

  // мини-график внизу: парабола x² − 4x + 3 и прямая y = 2 — та же математика, что в стикерах
  const mini = modules.createCoordinatePlane('mini-plane', {
    x: wide ? x1 : x1,
    y: wide ? 628 : 560,
    w: wide ? 420 : 330,
    h: wide ? 196 : 168,
  });
  mini.settings = {
    ...mini.settings,
    originX: Math.round(mini.w * 0.5),
    originY: Math.round((4.6 / 7.2) * mini.h),
    scaleX: mini.w / 10.4,
    scaleY: mini.h / 7.2,
    linkedScales: false,
    gridOpacity: palette.plane.gridOpacity,
    axisColor: palette.plane.axis,
    gridColor: palette.plane.grid,
    backgroundColor: palette.plane.background,
    gridWidth: 0.8,
    axisWidth: 1.4,
  };
  mini.graphs = [
    { id: 'parabola', latex: 'x^{2}-4x+3', color: palette.graphs.parabola, width: 3, style: 'solid', visible: true },
    { id: 'line', latex: '2', color: palette.graphs.line, width: 3, style: 'solid', visible: true },
  ];
  mini.significantPoints = { intersections: true, coordinates: true, graphs: { parabola: { roots: true, extrema: true } } };

  const elements = [
    textEl('title', pad, wide ? 88 : 72, 'Разбор задачи вместе', wide ? 50 : 38, palette.ink, { bold: true }),
    textEl('subtitle', pad + 2, wide ? 156 : 122, 'Илья ведёт разбор, Алина проверяет корни', wide ? 22 : 18, palette.muted),
    card('col-1', x0, topY - 84, colW, wide ? 52 : 44, 'Уже понятно', headers.green),
    card('col-2', x1, topY - 84, colW, wide ? 52 : 44, 'Разбираем сейчас', headers.rose),
    card('col-3', x2, topY - 84, colW, wide ? 52 : 44, 'Дальше', headers.blue),
    sticky('n1', x0, topY, colW, rowH, 'Ветви параболы зависят от знака a', notes.green),
    sticky('n2', x0, topY + rowH + rowGap, colW, rowH, 'Корни симметричны относительно оси', notes.blue),
    sticky('n3', x1, topY, colW, rowH, 'Нашли точки пересечения с прямой', notes.sand),
    sticky('n4', x1, topY + rowH + rowGap, colW, rowH, 'Координаты считаем вместе', notes.rose),
    sticky('n5', x2, topY, colW, rowH, 'Проверить ответ на графике', notes.blue),
    mini,
    mathEl('formula', pad, wide ? 654 : 588, 'y=x^{2}-4x+3', 'y = x² − 4x + 3', palette.graphs.parabola, wide ? 34 : 28),
    textEl('roots', pad + 4, wide ? 712 : 636, 'x₁ = 1,   x₂ = 3', wide ? 24 : 20, palette.muted),
  ];

  return {
    id: 'promo-collab-' + theme,
    name: 'Задачи с параметром',
    createdAt: 1,
    updatedAt: 2,
    pages: [
      {
        id: 'promo-collab-page-' + theme,
        name: 'Разбор задачи вместе',
        grid: 'none',
        backgroundColor: palette.page,
        elements,
        comments: [
          {
            id: 'thread-1',
            // обсуждение висит на заметке в правой колонке: карточка раскрывается под ней,
            // на свободном месте — текст соседних стикеров не перекрывается
            targetElementId: 'n5',
            x: x2 + colW - 10,
            y: topY + 10,
            messages: [
              {
                id: 'message-1',
                authorId: 'promo-ilya',
                authorName: 'Илья',
                text: 'Проверим обе точки на графике и запишем координаты.',
                createdAt: Date.now() - 4 * 60 * 1000,
              },
            ],
          },
        ],
      },
    ],
  };
}

/** Каталог проектов: три настоящие доски с миниатюрами (метка страницы ложится на спокойный угол). */
export async function catalogProjects({ theme = 'light', now = Date.now() } = {}) {
  const modules = await appModules();
  const palette = THEMES[theme];
  const stamps = { createdAt: now - 1000 * 60 * 60 * 26, updatedAt: now - 1000 * 60 * 42 };

  const params = await sceneProject({ theme, viewport: { width: 1440, height: 900 } });
  const paramsPage = params.pages[0];
  // «Параметры ЕГЭ»: плоскость сверху слева, формулы справа, заметка снизу
  const plane = paramsPage.elements.find((el) => el.type === 'coordinatePlane');
  plane.x = 0;
  plane.y = 0;
  plane.w = 560;
  plane.h = 372;
  plane.settings = {
    ...plane.settings,
    originX: 280,
    originY: 235,
    scaleX: 560 / 10.4,
    scaleY: 372 / 7.2,
  };
  paramsPage.elements = [
    plane,
    mathEl('f1', 604, 30, 'y=ax^{2}-2', 'y = ax² - 2', palette.graphs.parabola, 34),
    mathEl('f2', 604, 100, 'y=x+1', 'y = x + 1', palette.graphs.line, 31),
    mathEl('f3', 604, 168, String.raw`y''=2a`, 'y″ = 2a', palette.ink, 28),
    textEl('note', 604, 244, 'Найдите точки пересечения', 21, palette.muted),
    {
      id: 'note-line',
      type: 'stroke',
      tool: 'pen',
      width: 2,
      color: palette.warm,
      pts: [
        { x: 606, y: 276, p: 0.3 },
        { x: 660, y: 273, p: 0.5 },
        { x: 760, y: 274, p: 0.4 },
        { x: 846, y: 271, p: 0.3 },
      ],
    },
  ];
  params.id = 'promo-params-' + theme;
  params.name = 'Параметры ЕГЭ';
  params.pages[0].id = 'promo-params-page-' + theme;
  params.pages[0].name = 'Параметры ЕГЭ';
  params.createdAt = stamps.createdAt;
  params.updatedAt = stamps.updatedAt;

  // «Стереометрия»: призма и пирамида с объёмами
  const solidPage = {
    id: 'promo-solid-page-' + theme,
    name: 'Стереометрия',
    grid: 'none',
    backgroundColor: palette.page,
    elements: [
      placeSolid(
        modules,
        { id: 's1', type: 'solid', solid: 'prism', n: 4, x: 0, y: 0, w: 150, h: 160, d: 92, color: palette.solid, width: 2.6 },
        { left: 0, top: 30, width: 236 },
      ),
      placeSolid(
        modules,
        { id: 's2', type: 'solid', solid: 'pyramid', n: 4, x: 0, y: 0, w: 160, h: 170, d: 96, color: palette.solid, width: 2.6 },
        { left: 300, top: 6, width: 244 },
      ),
      mathEl('v1', 0, 330, String.raw`V=S_{b}\cdot h`, 'V = Sосн · h', palette.ink, 32),
      // дробь выше обычной формулы: бокс выше и шире, иначе в миниатюре знаки выглядят мельче соседних
      mathEl('v2', 300, 330, String.raw`V=\frac{1}{3}S_{b}\cdot h`, 'V = ⅓ Sосн · h', palette.graphs.parabola, 32, 220, 46),
      textEl('t1', 0, 400, 'Все рёбра призмы видны', 21, palette.muted),
      textEl('t2', 300, 400, 'Высота пирамиды внутри', 21, palette.muted),
    ],
  };

  // «План недели»: колонки дел, стикеры и таблица
  const planModules = modules;
  const table = planModules.createTable('plan-table', 0, 148, () => 'pc-' + Math.random().toString(36).slice(2, 8), 4, 3);
  const rows = [
    ['День', 'Главное дело', 'Когда'],
    ['Понедельник', 'Эскиз портфолио', 'До обеда'],
    ['Среда', 'Чтение и заметки', 'Вечером'],
    ['Пятница', 'Разбор недели', '16:00'],
  ];
  rows.forEach((row, r) =>
    row.forEach((value, c) => {
      table.cells[planModules.cellKey(table, r, c)] = {
        text: value,
        size: 22,
        bold: r === 0,
        fill: r === 0 ? (theme === 'light' ? '#e7eef9' : '#1b2735') : theme === 'light' ? '#ffffff' : '#141c26',
        color: r === 0 ? palette.ink : palette.muted,
      };
    }),
  );
  const sticker = (id, x, y, w, h, text, fill) => ({
    id,
    type: 'stikyNote',
    x,
    y,
    w,
    h,
    text,
    color: fill,
    size: 20,
  });
  const noteColors =
    theme === 'light'
      ? { green: '#dceee2', sand: '#f9ebc6', blue: '#dfe9fa' }
      : { green: '#dceee2', sand: '#f9ebc6', blue: '#dfe9fa' };
  const planPage = {
    id: 'promo-plan-page-' + theme,
    name: 'План недели',
    grid: 'none',
    backgroundColor: palette.page,
    elements: [
      sticker('w1', 0, 0, 220, 104, 'Портфолио до среды', noteColors.sand),
      sticker('w2', 246, 0, 220, 104, 'Прогулка в среду', noteColors.green),
      sticker('w3', 492, 0, 220, 104, 'Чтение вечером', noteColors.blue),
      table,
      sticker('w5', 0, 386, 712, 70, 'Итоги недели: разбор в пятницу в 16:00', noteColors.green),
    ],
  };

  return [
    { ...params, pages: [paramsPage] },
    {
      id: 'promo-solid-' + theme,
      name: 'Стереометрия',
      createdAt: stamps.createdAt + 1000,
      updatedAt: stamps.updatedAt - 1000 * 60 * 8,
      pages: [solidPage],
    },
    {
      id: 'promo-plan-' + theme,
      name: 'План недели',
      createdAt: stamps.createdAt + 2000,
      updatedAt: stamps.updatedAt - 1000 * 60 * 21,
      pages: [planPage],
    },
  ];
}
