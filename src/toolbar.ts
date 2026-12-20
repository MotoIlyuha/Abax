// Каталог инструментов и пользовательская настройка панели инструментов:
// порядок кнопок, именованные группы, скрытые инструменты и горячие клавиши.
// Операции над настройкой чистые: возвращают новую настройку, старую не трогают.

import type { ToolId } from './types';
import { cursorSvg } from './cursors';
import { myCursorId } from './profile';
import { TOOL_ICONS } from './icons';
import { PROFESSIONAL_TOOLS } from '../shared/pro-tools';
import { professionalPreferences } from './pro-tools-preferences';

export interface ToolDef {
  id: ToolId; title: string; icon: string;
  /** Как пользоваться — дописывается к подсказке кнопки на панели. */
  hint?: string;
}

/** Все инструменты в порядке по умолчанию. */
export const TOOL_DEFS: ToolDef[] = [
  // вместо стандартной стрелки — персональный курсор пользователя (SPEC_NIGHT4 §4); разметка — из каталога
  { id: 'select', title: 'Выделение и перемещение', get icon() { return cursorSvg(myCursorId(), { size: 20, className: 'cursor-icon' }); } },
  { id: 'pan', title: 'Панорама', icon: TOOL_ICONS.pan },
  { id: 'pen', title: 'Перо', icon: TOOL_ICONS.pen },
  { id: 'highlighter', title: 'Маркер', icon: TOOL_ICONS.highlighter },
  { id: 'eraser', title: 'Ластик', icon: TOOL_ICONS.eraser },
  // стирает часть линии: маленький ластик над разрывом волнистой линии
  { id: 'partEraser', title: 'Ластик для пера и маркера', icon: TOOL_ICONS.partEraser },
  { id: 'text', title: 'Текст', icon: TOOL_ICONS.text },
  { id: 'handwrittenMath', title: 'Формула', icon: TOOL_ICONS.handwrittenMath },
  { id: 'coordinatePlane', title: 'Координатная плоскость', icon: TOOL_ICONS.coordinatePlane },
  { id: 'trigonometricCircle', title: 'Тригонометрическая окружность', icon: TOOL_ICONS.trigonometricCircle },
  { id: 'table', title: 'Таблица', icon: TOOL_ICONS.table },
  { id: 'stikyNote', title: 'Липкие стикеры', icon: TOOL_ICONS.stikyNote },
  // раздвинуть: всё, что ниже линии, уезжает вниз
  {
    id: 'spread', title: 'Раздвинуть',
    hint: 'нажмите на лист там, где не хватает места, и потяните вниз - всё, что ниже, сдвинется',
    icon: TOOL_ICONS.spread,
  },
  // фигуры
  { id: 'rect', title: 'Прямоугольник', icon: TOOL_ICONS.rect },
  { id: 'ellipse', title: 'Эллипс', icon: TOOL_ICONS.ellipse },
  { id: 'triangle', title: 'Треугольник', icon: TOOL_ICONS.triangle },
  { id: 'line', title: 'Линия', icon: TOOL_ICONS.line },
  { id: 'arrow', title: 'Стрелка', icon: TOOL_ICONS.arrow },
  { id: 'poly', title: 'Ломаная / многоугольник', icon: TOOL_ICONS.poly },
  // стереометрия: каркасные тела с пунктиром невидимых рёбер
  { id: 'cube', title: 'Куб', icon: TOOL_ICONS.cube },
  { id: 'box', title: 'Параллелепипед', icon: TOOL_ICONS.box },
  { id: 'prism', title: 'Призма', icon: TOOL_ICONS.prism },
  { id: 'pyramid', title: 'Пирамида', icon: TOOL_ICONS.pyramid },
  { id: 'truncPyramid', title: 'Усечённая пирамида', icon: TOOL_ICONS.truncPyramid },
  { id: 'cylinder', title: 'Цилиндр', icon: TOOL_ICONS.cylinder },
  { id: 'cone', title: 'Конус', icon: TOOL_ICONS.cone },
  { id: 'truncCone', title: 'Усечённый конус', icon: TOOL_ICONS.truncCone },
  { id: 'sphere', title: 'Шар', icon: TOOL_ICONS.sphere },
  // указка: показать, не оставляя следов на доске
  { id: 'laser', title: 'Лазерная указка', icon: TOOL_ICONS.laser },
  { id: 'fadePen', title: 'Исчезающий маркер', icon: TOOL_ICONS.fadePen },
  { id: 'comment', title: 'Комментировать', icon: TOOL_ICONS.comment },
  { id: 'reactionStamp', title: 'Реакции', icon: TOOL_ICONS.reactionStamp },
  { id: 'flash', title: 'Подсветка объектов', icon: TOOL_ICONS.flash },
];

const DEF_BY_ID = new Map(TOOL_DEFS.map(t => [t.id, t]));

/** Инструменты без цвета: у липких стикеров своя палитра, подсветка — фиксированного цвета (у лазерной указки цвет выбирается). */
const COLORLESS_TOOLS = new Set<ToolId>(['table', 'select', 'pan', 'eraser', 'partEraser', 'stikyNote', 'task', 'comment', 'reactionStamp', 'spread', 'flash', 'coordinatePlane', 'trigonometricCircle']);

/** Нужен ли инструменту выбор цвета и толщины на панели инструментов. */
export function toolUsesColor(id: ToolId): boolean {
  return !COLORLESS_TOOLS.has(id);
}

export function toolDef(id: ToolId): ToolDef {
  return DEF_BY_ID.get(id)!;
}

function readTool(v: unknown): ToolId | null {
  if (v === 'note') return 'stikyNote';
  return typeof v === 'string' && DEF_BY_ID.has(v as ToolId) ? v as ToolId : null;
}

// ----- Горячие клавиши -----

/** Клавиши по KeyboardEvent.code: работают при любой раскладке. */
const DEFAULT_KEYS: Partial<Record<ToolId, string>> = {
  table: 'KeyJ', select: 'KeyV', pan: 'KeyH', pen: 'KeyP', highlighter: 'KeyM', eraser: 'KeyE', partEraser: 'KeyX', text: 'KeyT', stikyNote: 'KeyN', spread: 'KeyS',
  rect: 'KeyR', ellipse: 'KeyO', triangle: 'KeyY', line: 'KeyL', arrow: 'KeyA', poly: 'KeyK', laser: 'KeyI',
};

/** Клавиши без модификаторов, которые занимает само приложение. */
const RESERVED_KEYS: Record<string, string> = { KeyB: 'список страниц', Digit0: 'показать всё содержимое' };

/** «KeyR» → «R», «Digit3» → «3». */
export function keyLabel(code: string): string {
  return code.replace(/^(Key|Digit)/, '');
}

/** Почему клавишу нельзя назначить инструменту; null — можно. */
export function keyProblem(code: string): string | null {
  if (code in RESERVED_KEYS) return `Клавиша ${keyLabel(code)} занята: ${RESERVED_KEYS[code]}`;
  if (!/^(Key[A-Z]|Digit[1-9])$/.test(code)) return 'Подойдёт буква или цифра от 1 до 9';
  return null;
}

// ----- Настройка панели -----

export interface ToolbarGroup { type: 'group'; id: string; name: string; tools: ToolId[]; columns?: number; presets?: number; separators?: number[] }
export type ToolbarItem = { type: 'tool'; id: ToolId } | ToolbarGroup;
export type ToolbarList = 'items' | 'hidden';

export interface ToolbarDivider { type: 'separator' | 'island'; before: number }

export interface ToolbarConfig {
  /** Границы перед ячейками видимой панели. */
  dividers?: ToolbarDivider[];
  presets?: number;
  /** Наборы, уже учтённые в раскладке. У старых раскладок поле отсутствует. */
  professionalSets?: string[];
  /** Кнопки панели по порядку: инструменты и группы. */
  items: ToolbarItem[];
  /** Убранное с панели. Скрытые инструменты по-прежнему включаются горячей клавишей. */
  hidden: ToolbarItem[];
  /** Горячая клавиша инструмента (KeyboardEvent.code); нет записи — без клавиши. */
  keys: Partial<Record<ToolId, string>>;
}

/** Инструмент или группа целиком — то, что перетаскивают в настройке. */
export type EntryRef = { tool: ToolId } | { group: string } | { divider: number; inGroup?: string };

export type ToolbarRow = ToolbarItem | { type: ToolbarDivider['type']; index: number; inGroup?: string };

function orderedRows(items: readonly ToolbarItem[], dividers: readonly ToolbarDivider[], inGroup?: string): ToolbarRow[] {
  const rows: ToolbarRow[] = [];
  for (let before = 0; before <= items.length; before++) {
    for (const [index, divider] of dividers.entries()) {
      if (divider.before === before) rows.push({ type: divider.type, index, inGroup });
    }
    const item = items[before];
    if (item) rows.push(item);
  }
  return rows;
}

export function toolbarGroupRows(group: ToolbarGroup): ToolbarRow[] {
  return orderedRows(
    group.tools.map(id => ({ type: 'tool', id })),
    (group.separators ?? []).map(before => ({ before, type: 'separator' })),
    group.id,
  );
}

/** Единый порядок инструментов, групп и разделителей в редакторе и на панели. */
export function toolbarRows(cfg: ToolbarConfig, list: ToolbarList, group?: ToolbarGroup): ToolbarRow[] {
  return group ? toolbarGroupRows(group) : orderedRows(cfg[list], list === 'items' ? cfg.dividers ?? [] : []);
}

export const GROUP_NAME_MAX = 40;
/** id группы попадает в id кнопки и data-ctx тулбара: только безопасные символы. */
const GROUP_ID_RE = /^[a-z][\w-]{0,39}$/i;
const CTX_KINDS = new Set(['style', 'stikyNote', 'font', 'align', 'format', 'list']);

export function groupSupportsPresets(group: ToolbarGroup): boolean {
  return group.tools.some(toolUsesColor);
}

export function groupPresets(group: ToolbarGroup): number {
  if (!groupSupportsPresets(group)) return 0;
  return group.presets ?? (group.id === 'draw' ? 3 : group.id === 'pointer' ? 1 : 0);
}

export function groupMaxColumns(group: ToolbarGroup): number {
  return Math.max(1, group.tools.length + groupPresets(group));
}

export function groupColumns(group: ToolbarGroup): number {
  const width = group.columns ?? (group.id === 'draw' || group.id === 'pointer' ? 1 : 3);
  return Math.min(width, groupMaxColumns(group));
}

function islandOf(item: ToolbarItem): number {
  if (item.type === 'group') return item.id === 'solids' ? 1 : 0;
  if (item.id === 'handwrittenMath' || item.id === 'coordinatePlane' || item.id === 'trigonometricCircle') return 1;
  return item.id === 'comment' || item.id === 'reactionStamp' ? 2 : 0;
}

function applyDefaultIslands(items: ToolbarItem[]): ToolbarDivider[] {
  items.sort((a, b) => islandOf(a) - islandOf(b));
  return items.flatMap((item, before) => before && islandOf(items[before - 1]) !== islandOf(item)
    ? [{ type: 'island', before }] : []);
}

function readNumber(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined;
}

export function defaultToolbar(): ToolbarConfig {
  const tool = (id: ToolId): ToolbarItem => ({ type: 'tool', id });
  const items: ToolbarItem[] = [
    tool('select'),
    { type: 'group', id: 'draw', name: 'Рисование', tools: ['pen', 'highlighter', 'eraser', 'partEraser'] },
    { type: 'group', id: 'pointer', name: 'Указка', tools: ['laser', 'fadePen', 'flash'] },
    tool('text'), tool('stikyNote'), tool('spread'), tool('table'),
    { type: 'group', id: 'shapes', name: 'Фигуры', tools: ['rect', 'ellipse', 'triangle', 'line', 'arrow', 'poly'] },
    { type: 'group', id: 'solids', name: PROFESSIONAL_TOOLS.solids.label, tools: [...PROFESSIONAL_TOOLS.solids.tools] },
    tool('handwrittenMath'), tool('comment'), tool('reactionStamp'),
  ];
  return {
    items, dividers: applyDefaultIslands(items), presets: 0,
    // «Панорама» убрана с панели по умолчанию; включается горячей клавишей H
    hidden: [tool('pan'), tool('coordinatePlane'), tool('trigonometricCircle')],
    keys: { ...DEFAULT_KEYS },
  };
}

function allGroups(cfg: ToolbarConfig): ToolbarGroup[] {
  return [...cfg.items, ...cfg.hidden].filter((it): it is ToolbarGroup => it.type === 'group');
}

function newGroupId(cfg: ToolbarConfig): string {
  const taken = new Set(allGroups(cfg).map(g => g.id));
  for (let n = 1; ; n++) {
    const id = `grp-${n}`;
    if (!taken.has(id)) return id;
  }
}

/** «Группа 1», «Группа 2», … — первое свободное название. */
export function nextGroupName(cfg: ToolbarConfig): string {
  const taken = new Set(allGroups(cfg).map(g => g.name));
  for (let n = 1; ; n++) {
    const name = `Группа ${n}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * Приводит сохранённое (или битое) значение к корректной настройке: каждый инструмент — ровно
 * один раз, у групп уникальные безопасные id, клавиши не повторяются. Инструменты, которых
 * в сохранённой настройке нет (появились в новой версии), встают в свою группу по умолчанию.
 */
export function sanitizeToolbar(raw: unknown): ToolbarConfig {
  const def = defaultToolbar();
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Record<string, unknown>;
  const seen = new Set<ToolId>();
  const groupIds = new Set<string>();
  const cfg: ToolbarConfig = { items: [], hidden: [], keys: {} };
  if (Array.isArray(r.professionalSets)) {
    const sets = r.professionalSets;
    cfg.professionalSets = Object.keys(PROFESSIONAL_TOOLS).filter(id => sets.includes(id));
    // Не возвращаем отключённые наборы при восстановлении недостающих кнопок.
    for (const [id, def] of Object.entries(PROFESSIONAL_TOOLS)) {
      if (!sets.includes(id)) for (const tool of def.tools) seen.add(tool);
    }
  }
  const readList = (v: unknown, out: ToolbarItem[]) => {
    if (!Array.isArray(v)) return;
    for (const it of v as Record<string, unknown>[]) {
      if (!it || typeof it !== 'object') continue;
      if (it.type === 'tool') {
        const id = readTool(it.id);
        if (id && !seen.has(id)) { seen.add(id); out.push({ type: 'tool', id }); }
      } else if (it.type === 'group') {
        const tools: ToolId[] = [];
        for (const rawTool of Array.isArray(it.tools) ? it.tools : []) {
          const t = readTool(rawTool);
          if (t && !seen.has(t)) { seen.add(t); tools.push(t); }
        }
        const okId = typeof it.id === 'string' && GROUP_ID_RE.test(it.id) && !CTX_KINDS.has(it.id) && !groupIds.has(it.id);
        // out — это cfg.items или cfg.hidden: уже прочитанные группы newGroupId видит
        const id = okId ? it.id as string : newGroupId(cfg);
        groupIds.add(id);
        const name = typeof it.name === 'string' && it.name.trim() ? it.name.trim().slice(0, GROUP_NAME_MAX) : 'Группа';
        const columns = readNumber(it.columns, 1, TOOL_DEFS.length + 3);
        const presets = readNumber(it.presets, 0, 3);
        const separators = Array.isArray(it.separators)
          ? it.separators.flatMap(v => readNumber(v, 0, tools.length) ?? []) : undefined;
        out.push({ type: 'group', id, name, tools, columns, presets, separators });
      }
    }
  };
  readList(r.items, cfg.items);
  readList(r.hidden, cfg.hidden);
  // инструменты, которых нет в сохранённой настройке и которые по умолчанию скрыты, остаются скрытыми
  for (const it of def.hidden) {
    if (it.type === 'tool' && !seen.has(it.id)) { seen.add(it.id); cfg.hidden.push(it); }
  }
  for (const [i, it] of def.items.entries()) {
    if (it.type === 'tool') {
      if (seen.has(it.id)) continue;
      // новый инструмент — за соседом по умолчанию (новый ластик — за обычным), иначе в конец
      const prev = def.items[i - 1];
      const at = prev?.type === 'tool' ? cfg.items.findIndex(x => x.type === 'tool' && x.id === prev.id) : -1;
      if (at >= 0) cfg.items.splice(at + 1, 0, it);
      else cfg.items.push(it);
      continue;
    }
    const home = allGroups(cfg).find(g => g.id === it.id);
    for (const [j, t] of it.tools.entries()) {
      if (seen.has(t)) continue;
      if (home) { home.tools.push(t); continue; }
      // группы в сохранённой настройке нет (её разобрали или она появилась позже): инструмент — за соседом по группе
      const prev = it.tools[j - 1];
      const at = prev ? cfg.items.findIndex(x => x.type === 'tool' && x.id === prev) : -1;
      if (at >= 0) cfg.items.splice(at + 1, 0, { type: 'tool', id: t });
      else cfg.items.push({ type: 'tool', id: t });
    }
  }
  // сохранённые клавиши — первыми: клавиша по умолчанию нового инструмента не отнимет уже назначенную
  const rawKeys = r.keys && typeof r.keys === 'object' ? { ...r.keys } as Record<string, unknown> : {};
  if (!Object.hasOwn(rawKeys, 'stikyNote') && Object.hasOwn(rawKeys, 'note')) rawKeys.stikyNote = rawKeys.note;
  const used = new Set<string>();
  for (const { id } of TOOL_DEFS) {
    if (!Object.hasOwn(rawKeys, id)) continue;
    const k = rawKeys[id];
    if (typeof k === 'string' && !keyProblem(k) && !used.has(k)) { cfg.keys[id] = k; used.add(k); }
  }
  for (const { id } of TOOL_DEFS) {
    const k = DEFAULT_KEYS[id];
    if (!Object.hasOwn(rawKeys, id) && k && !used.has(k)) { cfg.keys[id] = k; used.add(k); }
  }
  cfg.presets = readNumber(r.presets, 0, 3) ?? 0;
  cfg.dividers = Array.isArray(r.dividers) ? r.dividers.flatMap(entry => {
    if (!entry || (entry.type !== 'separator' && entry.type !== 'island')) return [];
    const before = readNumber(entry.before, 0, cfg.items.length);
    return before === undefined ? [] : [{ type: entry.type, before }];
  }) : applyDefaultIslands(cfg.items);
  return cfg;
}

/** Для хранения: снятая клавиша — явный null, чтобы при загрузке не вернулась клавиша по умолчанию. */
function serializeToolbar(cfg: ToolbarConfig): unknown {
  return { ...cfg, keys: Object.fromEntries(TOOL_DEFS.map(t => [t.id, cfg.keys[t.id] ?? null])) };
}

// ----- Операции над настройкой -----

function sameRef(a: EntryRef, b: EntryRef): boolean {
  if ('divider' in a) return 'divider' in b && a.divider === b.divider && a.inGroup === b.inGroup;
  if ('tool' in a) return 'tool' in b && a.tool === b.tool;
  return 'group' in b && a.group === b.group;
}

export function rowRef(row: ToolbarRow): EntryRef {
  if (row.type === 'tool') return { tool: row.id };
  if (row.type === 'group') return { group: row.id };
  return { divider: row.index, inGroup: row.inGroup };
}

/** Вынимает инструмент (из списка или группы) или группу; возвращает вынутое как элемент панели. */
function detach(cfg: ToolbarConfig, ref: EntryRef): ToolbarItem | null {
  for (const list of [cfg.items, cfg.hidden]) {
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (sameRef(rowRef(it), ref)) {
        if (list === cfg.items) {
          for (const divider of cfg.dividers ?? []) if (divider.before > i) divider.before--;
        }
        return list.splice(i, 1)[0];
      }
      if ('tool' in ref && it.type === 'group') {
        const j = it.tools.indexOf(ref.tool);
        if (j >= 0) {
          it.tools.splice(j, 1);
          it.separators = it.separators?.map(before => before > j ? before - 1 : before);
          return { type: 'tool', id: ref.tool };
        }
      }
    }
  }
  return null;
}

/** Куда положить перетаскиваемое: в список или в группу, перед before (null — в конец). */
export interface EntryDrop { list: ToolbarList; group?: string; before: EntryRef | null }

interface RowList { list: ToolbarList; rows: ToolbarRow[]; group?: ToolbarGroup }

function findRowList(cfg: ToolbarConfig, ref: EntryRef): RowList | undefined {
  for (const list of ['items', 'hidden'] as const) {
    const rows = toolbarRows(cfg, list);
    if (rows.some(row => sameRef(rowRef(row), ref))) return { list, rows };
    for (const group of cfg[list]) {
      if (group.type !== 'group') continue;
      const children = toolbarRows(cfg, list, group);
      if (children.some(row => sameRef(rowRef(row), ref))) return { list, group, rows: children };
    }
  }
}

function saveRows(cfg: ToolbarConfig, { list, group, rows }: RowList): void {
  const items: ToolbarItem[] = [];
  const dividers: ToolbarDivider[] = [];
  for (const row of rows) {
    if (row.type === 'tool' || row.type === 'group') items.push(row);
    else dividers.push({ type: row.type, before: items.length });
  }
  if (group) {
    group.tools = items.flatMap(item => item.type === 'tool' ? [item.id] : []);
    if (dividers.length || group.separators) group.separators = dividers.map(divider => divider.before);
  } else {
    cfg[list] = items;
    if (list === 'items') cfg.dividers = dividers;
  }
}

export function moveEntry(cfg: ToolbarConfig, ref: EntryRef, drop: EntryDrop): ToolbarConfig {
  if (drop.before && sameRef(drop.before, ref)) return cfg;
  if (drop.group && 'group' in ref) return cfg;
  const next = structuredClone(cfg);
  const from = findRowList(next, ref);
  if (!from) return cfg;
  const index = from.rows.findIndex(row => sameRef(rowRef(row), ref));
  const item = from.rows[index];
  if (item.type === 'island' && drop.group) return cfg;
  if ('divider' in ref && drop.list === 'hidden' && !drop.group) return cfg;

  const group = drop.group ? next[drop.list].find(
    (entry): entry is ToolbarGroup => entry.type === 'group' && entry.id === drop.group,
  ) : undefined;
  if (drop.group && !group) return cfg;
  const sameList = from.list === drop.list && from.group === group;
  const to = sameList ? from : { list: drop.list, group, rows: toolbarRows(next, drop.list, group) };
  const before = drop.before;
  const at = before ? to.rows.findIndex(row => sameRef(rowRef(row), before)) : to.rows.length;
  if (at < 0 || (sameList && index + 1 === at)) return cfg;
  from.rows.splice(index, 1);
  to.rows.splice(sameList && index < at ? at - 1 : at, 0, item);
  saveRows(next, from);
  if (!sameList) saveRows(next, to);
  return next;
}

export function removeToolbarDivider(cfg: ToolbarConfig, ref: Extract<EntryRef, { divider: number }>): ToolbarConfig {
  const next = structuredClone(cfg);
  const from = findRowList(next, ref);
  if (!from) return cfg;
  from.rows = from.rows.filter(row => !sameRef(rowRef(row), ref));
  saveRows(next, from);
  return next;
}

/** Инструмент, брошенный на другой (верхнего уровня), вместе с ним становится новой группой. */
export function combineTools(cfg: ToolbarConfig, target: ToolId, dragged: ToolId, name: string): { cfg: ToolbarConfig; group: string | null } {
  if (target === dragged) return { cfg, group: null };
  const next = structuredClone(cfg);
  if (!detach(next, { tool: dragged })) return { cfg, group: null };
  for (const list of [next.items, next.hidden]) {
    const i = list.findIndex(it => it.type === 'tool' && it.id === target);
    if (i < 0) continue;
    const id = newGroupId(next);
    list[i] = { type: 'group', id, name: name.trim().slice(0, GROUP_NAME_MAX) || 'Группа', tools: [target, dragged] };
    return { cfg: next, group: id };
  }
  return { cfg, group: null };
}

/** Пустая группа в конце панели — в неё перетаскивают инструменты. */
export function addGroup(cfg: ToolbarConfig, name: string): { cfg: ToolbarConfig; group: string } {
  const next = structuredClone(cfg);
  const id = newGroupId(next);
  next.items.push({ type: 'group', id, name: name.trim().slice(0, GROUP_NAME_MAX) || 'Группа', tools: [] });
  return { cfg: next, group: id };
}

export function renameGroup(cfg: ToolbarConfig, id: string, name: string): ToolbarConfig {
  const v = name.trim().slice(0, GROUP_NAME_MAX);
  const g = allGroups(cfg).find(x => x.id === id);
  if (!v || !g || g.name === v) return cfg;
  const next = structuredClone(cfg);
  allGroups(next).find(x => x.id === id)!.name = v;
  return next;
}

/** Группа распадается: её инструменты встают на её место. */
export function ungroup(cfg: ToolbarConfig, id: string): ToolbarConfig {
  const next = structuredClone(cfg);
  for (const list of [next.items, next.hidden]) {
    const i = list.findIndex(it => it.type === 'group' && it.id === id);
    if (i < 0) continue;
    const g = list[i] as ToolbarGroup;
    const location: ToolbarList = list === next.items ? 'items' : 'hidden';
    const rows = toolbarRows(next, location);
    const index = rows.indexOf(g);
    const children = toolbarRows(next, location, g).filter(row => location === 'items' || row.type === 'tool');
    rows.splice(index, 1, ...children);
    saveRows(next, { list: location, rows });
    return next;
  }
  return cfg;
}

/** Убрать с панели (или вернуть на неё): в конец другого списка; инструмент при этом покидает свою группу. */
export function setEntryHidden(cfg: ToolbarConfig, ref: EntryRef, hidden: boolean): ToolbarConfig {
  const to = hidden ? cfg.hidden : cfg.items;
  if (to.some(it => sameRef(rowRef(it), ref))) return cfg;
  return moveEntry(cfg, ref, { list: hidden ? 'hidden' : 'items', before: null });
}

/** Назначает клавишу (null — снять); у инструмента, которому она принадлежала, клавиша снимается. */
export function setToolKey(cfg: ToolbarConfig, tool: ToolId, code: string | null): { cfg: ToolbarConfig; displaced: ToolId | null } {
  if (code && keyProblem(code)) return { cfg, displaced: null };
  const keys = { ...cfg.keys };
  let displaced: ToolId | null = null;
  for (const [id, k] of Object.entries(keys) as [ToolId, string][]) {
    if (k === code && id !== tool) { delete keys[id]; displaced = id; }
  }
  if (code) keys[tool] = code;
  else delete keys[tool];
  return { cfg: { ...cfg, keys }, displaced };
}

// ----- Текущая настройка -----

const TOOLBAR_KEY = 'doska.toolbar';
let current: ToolbarConfig = defaultToolbar();
const listeners = new Set<() => void>();

export function toolbarConfig(): ToolbarConfig {
  return visibleToolbar();
}

/** Видимые профессиональные наборы в сохранённой раскладке до персонализации. */
export function legacyProfessionalTools(config = current): string[] {
  const visible = new Set(config.items.flatMap(item => item.type === 'group' ? item.tools : [item.id]));
  return Object.entries(PROFESSIONAL_TOOLS)
    .filter(([, def]) => def.tools.some(tool => visible.has(tool)))
    .map(([id]) => id);
}

/** При смене наборов сохраняем положение и видимость уже настроенных инструментов. */
export function visibleToolbar(config = current): ToolbarConfig {
  const prefs = professionalPreferences();
  if (!prefs) return config;
  const sets = Object.entries(PROFESSIONAL_TOOLS);
  const enabled = sets.filter(([id]) => prefs.tools.includes(id));
  const previous = config.professionalSets;
  const added = enabled.filter(([id]) => !previous?.includes(id));
  const removed = sets.filter(([id]) => !previous || (previous.includes(id) && !prefs.tools.includes(id)));
  if (!added.length && !removed.length) return config;

  const discard = new Set<ToolId>();
  for (const [, def] of removed) for (const tool of def.tools) discard.add(tool);
  function keep(row: ToolbarItem): ToolbarItem | null {
    if (row.type === 'tool') return discard.has(row.id) ? null : row;
    const tools = row.tools.filter(tool => !discard.has(tool));
    if (tools.length === row.tools.length) return row;
    if (!tools.length) return null;
    const separators = row.separators?.map(index => row.tools.slice(0, index).filter(tool => !discard.has(tool)).length);
    return { ...row, tools, separators: [...new Set(separators)].filter(index => index > 0 && index < tools.length) };
  }
  const hidden = config.hidden.map(keep).filter(item => item !== null);
  const items: ToolbarItem[] = [];
  const dividers: ToolbarDivider[] = [];
  let divider: ToolbarDivider['type'] | undefined;
  for (const row of toolbarRows(config, 'items')) {
    if (row.type !== 'tool' && row.type !== 'group') {
      if (divider !== 'island') divider = row.type;
      continue;
    }
    const item = keep(row);
    if (!item) continue;
    if (divider && items.length) dividers.push({ type: divider, before: items.length });
    items.push(item);
    divider = undefined;
  }
  if (added.length && items.length && !previous?.some(id => prefs.tools.includes(id))) {
    dividers.push({ type: 'island', before: items.length });
  }
  for (const [id, def] of added) {
    if (def.tools.length === 1) items.push({ type: 'tool', id: def.tools[0] });
    else {
      const layout = { ...config, items, hidden };
      const preferred = 'professional-' + id;
      const groupId = allGroups(layout).some(g => g.id === preferred) ? newGroupId(layout) : preferred;
      items.push({ type: 'group', id: groupId, name: def.label, tools: [...def.tools] });
    }
  }
  return { ...config, items, hidden, dividers, professionalSets: enabled.map(([id]) => id) };
}

export function restoreToolbar(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(TOOLBAR_KEY) || 'null');
    current = sanitizeToolbar(saved);
    if (saved && Array.isArray(saved.items) && !Array.isArray(saved.dividers)) {
      try {
        localStorage.setItem(TOOLBAR_KEY, JSON.stringify(serializeToolbar(current)));
      } catch { /* Раскладка уже доступна в этой сессии. */ }
    }
  } catch {
    current = defaultToolbar();
  }
}

export function setToolbarConfig(cfg: ToolbarConfig): void {
  if (cfg === current) return;
  current = cfg;
  localStorage.setItem(TOOLBAR_KEY, JSON.stringify(serializeToolbar(cfg)));
  for (const fn of listeners) fn();
}

export function onToolbarChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Инструмент по нажатой клавише (в том числе скрытый с панели). */
export function toolByKey(code: string): ToolId | null {
  for (const [id, k] of Object.entries(current.keys) as [ToolId, string][]) {
    if (k === code) return id;
  }
  return null;
}

/** Подсказка кнопки: «Перо (P)» или просто «Куб»; с пояснением — «Раздвинуть: нажмите… (S)». */
export function toolTip(id: ToolId): string {
  const { title, hint } = toolDef(id);
  const text = hint ? `${title}: ${hint}` : title;
  const k = current.keys[id];
  return k ? `${text} (${keyLabel(k)})` : text;
}
