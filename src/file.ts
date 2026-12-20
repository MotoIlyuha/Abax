import { GRAPH_LIMITS, readPlaneGraphs, readPlanePointOptions } from './coordinate-plane-graphs';
import { readPlaneParameters } from './coordinate-plane-parameters';
import { readTableFields } from './tables/file';
import { readPlaneSettings, validPlaneFrame } from './coordinate-plane';
import {
  TRIG_LIMITS,
  readTrigCircleAnimation,
  readTrigCircleSettings,
  validTrigCircleFrame,
} from './trigonometric-circle';
import { MAX_MATH_LATEX, MAX_MATH_XML, readMathInk } from './math/data';
import { isAvatarEmoji, isAvatarPhoto } from './avatar-value';
import { isReactionStampKind } from './reaction-stamp';
import { MAX_GUESTS_LIMIT } from './limits';
import { isPrincipal } from './access';
import type { TaskAttempt, CommentMessage, CommentThread, Element, GridMode, Page, PageRight, Project, ProjectPermissions, Pt } from './types';
import { MAX_AUTHOR_NAME, MAX_COMMENT_TEXT, MAX_REACTION_LEN } from './comments';
import { EXAM_TYPES, MAX_ATTEMPTS, MAX_DRAFT, SUBJECTS, fipiUrl } from './task-element';
import { isPageRight, isPlanTier } from './limits';
import { isLineCap, isLineCurve, isLineDash, sanitizeLinePts } from './line';
import { sanitizeRuns } from './text-runs';
import { isTaskIllustrations } from './task-illustration';
import { isTaskBoardContent } from '../shared/task-content';

// Проверка данных на границе: файл, localStorage, сеть. Неизвестные поля сохраняются (проект из
// более новой версии не теряет данные), поля известных имён с неверным типом отбрасываются.

type Rec = Record<string, unknown>;

const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isLegacyStikyNote = (type: unknown): boolean => type === 'note';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

type Check = (v: unknown) => boolean;

const GRIDS: readonly GridMode[] = ['none', 'dots', 'square', 'coord'];
const SHAPES = ['rect', 'ellipse', 'triangle', 'line'];
const SOLIDS = ['cube', 'box', 'prism', 'pyramid', 'truncPyramid', 'cylinder', 'cone', 'truncCone', 'sphere'];
const ALIGNS = ['left', 'center', 'right'];
const VALIGNS = ['top', 'middle', 'bottom'];
const codeSnippetCheck: Check = v => isObj(v) && (v.lang === 'python' || v.lang === 'cpp' || v.lang === 'text') && isStr(v.code);
const baseIdCheck: Check = v => v === null || isStr(v);
const cropCheck: Check = v => isObj(v) && isNum(v.x) && isNum(v.y) && isNum(v.w) && isNum(v.h);

/** Реакции: эмодзи → список id. Пустые списки и не-строки пропускаются. */
export function sanitizeReactions(raw: unknown): Record<string, string[]> | undefined {
  if (!isObj(raw)) return undefined;
  const out: Record<string, string[]> = {};
  for (const [emoji, users] of Object.entries(raw)) {
    if (!Array.isArray(users) || emoji === '' || emoji.length > MAX_REACTION_LEN) continue;
    const ids = [...new Set(users.filter(isStr))];
    if (ids.length > 0) out[emoji] = ids;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Необязательные поля, общие для всех элементов. */
const COMMON_OPTIONAL: Record<string, Check> = {
  groupId: isStr,
  layerPin: v => v === 'top' || v === 'bottom',
  // автор элемента (SPEC_NIGHT6 §2.6): неверное значение отбрасывается — элемент считается элементом владельца
  by: isPrincipal,
};

/** Обязательные и необязательные поля известных элементов: имя → проверка. */
const SPECS: Record<string, { req: Record<string, Check>; opt: Record<string, Check> }> = {
  coordinatePlane: { req: { x: isNum, y: isNum, w: isNum, h: isNum }, opt: {} },
  trigonometricCircle: { req: { x: isNum, y: isNum, w: isNum, h: isNum, angle: isNum }, opt: {} },
  reactionStamp: {
    req: {
      x: isNum, y: isNum, w: v => isNum(v) && v > 0, h: v => isNum(v) && v > 0,
      stamp: isReactionStampKind,
      authorName: v => isStr(v) && v.trim().length > 0 && v.length <= 120,
    },
    opt: { rot: isNum, authorAvatar: v => isAvatarEmoji(v) || isAvatarPhoto(v) },
  },
  table: { req: { x: isNum, y: isNum }, opt: { radius: v => isNum(v) && v >= 0, locked: isBool } },
  stroke: {
    req: { tool: v => v === 'pen' || v === 'highlighter', color: isStr, width: isNum },
    opt: { opacity: isNum, baseId: baseIdCheck, planeId: isStr },
  },
  shape: {
    req: { shape: v => SHAPES.includes(v as string), x: isNum, y: isNum, w: isNum, h: isNum, color: isStr, width: isNum },
    opt: {
      font: isStr, vertical: isBool, list: v => v === 'bullet' || v === 'number',
      fill: isStr, fillOpacity: isNum, opacity: isNum, rot: isNum, radius: isNum, text: isStr, textSize: isNum,
      bold: isBool, italic: isBool, underline: isBool, strike: isBool, runs: Array.isArray, align: v => ALIGNS.includes(v as string), valign: v => VALIGNS.includes(v as string),
      startCap: isLineCap, endCap: isLineCap, lineCurve: isLineCurve, lineDash: isLineDash, orthoAngle: isNum, pts: Array.isArray,
    },
  },
  poly: {
    req: { closed: isBool, color: isStr, width: isNum },
    opt: { opacity: isNum },
  },
  text: {
    req: { x: isNum, y: isNum, text: isStr, size: isNum, color: isStr },
    opt: { font: isStr, vertical: isBool, list: v => v === 'bullet' || v === 'number', align: v => ALIGNS.includes(v as string), w: isNum, opacity: isNum, bold: isBool, italic: isBool, underline: isBool, strike: isBool, runs: Array.isArray },
  },
  math: {
    req: {
      x: isNum, y: isNum, w: v => isNum(v) && v > 0, h: v => isNum(v) && v > 0,
      color: v => isStr(v) && /^#[0-9a-f]{6}$/i.test(v),
      latex: v => isStr(v) && v.trim().length > 0 && v.length <= MAX_MATH_LATEX,
      math: v => isStr(v) && v.length > 0 && v.length <= MAX_MATH_XML,
      source: v => v === 'handwritten' || v === 'keyboard',
    },
    opt: {
      opacity: v => isNum(v) && v >= 0 && v <= 1, rot: isNum,
      inkWidth: v => isNum(v) && v > 0 && v <= 100,
      mathml: v => isStr(v) && v.length <= MAX_MATH_XML,
    },
  },
  stikyNote: {
    req: { x: isNum, y: isNum, w: isNum, h: isNum, text: isStr, color: isStr },
    opt: { font: isStr, vertical: isBool, list: v => v === 'bullet' || v === 'number', baseId: baseIdCheck, runs: Array.isArray, align: v => ALIGNS.includes(v as string), valign: v => VALIGNS.includes(v as string) },
  },
  image: {
    req: { x: isNum, y: isNum, w: isNum, h: isNum, src: isStr },
    opt: { crop: cropCheck, rot: isNum, color: isStr, width: isNum, opacity: isNum, radius: isNum, page: isStr },
  },
  task: {
    req: {
      x: isNum, y: isNum, w: isNum, h: isNum, taskId: isStr, examType: v => EXAM_TYPES.includes(v as never), topic: isStr,
      statementMd: isStr, answer: isStr,
    },
    opt: {
      title: isStr, solutionMd: isStr, studentDraft: isStr, attempts: Array.isArray, markedHard: isBool, solutionVisibleToStudent: isBool,
      subjectLabel: v => isStr(v) && v.length <= 240, statementImages: isTaskIllustrations,
      statementContent: isTaskBoardContent, manualReview: isBool, catalogTaskId: v => isStr(v) && v.length <= 160,
      fipiSource: v => isObj(v) && isStr(v.code) && v.code.length > 0 && v.code.length <= 80
        && isStr(v.url) && v.url.length <= 2048 && !!fipiUrl(v.url),
      subject: v => SUBJECTS.includes(v as never), answerUnit: isStr, codeSnippet: codeSnippetCheck,
    },
  },
  solid: {
    req: { solid: v => SOLIDS.includes(v as string), x: isNum, y: isNum, w: isNum, d: isNum, h: isNum, color: isStr, width: isNum },
    opt: { n: isNum, t: isNum, opacity: isNum },
  },
};

function sanitizePts(raw: unknown): Pt[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Pt[] = [];
  for (const p of raw) {
    if (!isObj(p) || !isNum(p.x) || !isNum(p.y)) return null;
    out.push({ x: p.x, y: p.y, p: isNum(p.p) ? p.p : 0.5 });
  }
  return out;
}

/** Попытки ученика: негодные записи отбрасываются, число и длина ограничены. */
function sanitizeAttempts(raw: unknown): TaskAttempt[] {
  if (!Array.isArray(raw)) return [];
  const out: TaskAttempt[] = [];
  for (const a of raw) {
    if (isObj(a) && isStr(a.value) && isNum(a.timestamp) && isBool(a.isCorrect)) {
      out.push({ value: a.value.slice(0, MAX_DRAFT), timestamp: a.timestamp, isCorrect: a.isCorrect });
    }
  }
  return out.slice(-MAX_ATTEMPTS);
}

/** Элемент доски из непроверенных данных; null — элемент негодный (неизвестный тип, нет обязательных полей). */
export function sanitizeElement(rawInput: unknown): Element | null {
  if (!isObj(rawInput) || !isStr(rawInput.id) || rawInput.id === '' || !isStr(rawInput.type)) return null;
  let raw: Rec = isLegacyStikyNote(rawInput.type) ? { ...rawInput, type: 'stikyNote' } : rawInput;
  if (raw.type === 'shape' && raw.shape === 'arrow') {
    raw = { ...raw, shape: 'line', ...(raw.endCap === undefined ? { endCap: 'arrow' } : {}) };
  }
  if (raw.type === 'task') {
    // у задания из старой или чужой версии тип экзамена и тема восстанавливаются, а не отбрасывают задание
    raw = { ...raw };
    if (!EXAM_TYPES.includes(raw.examType as never)) raw.examType = 'custom';
    if (!isStr(raw.topic)) raw.topic = '';
  }
  const spec = SPECS[raw.type as string];
  if (!spec) return null;
  for (const [k, check] of Object.entries(spec.req)) if (!check(raw[k])) return null;
  const out: Rec = { ...raw };
  for (const [k, check] of Object.entries({ ...spec.opt, ...COMMON_OPTIONAL })) {
    if (k in out && !check(out[k])) delete out[k];
  }
  if (raw.type === 'coordinatePlane') {
    const frame = { x: raw.x as number, y: raw.y as number, w: raw.w as number, h: raw.h as number };
    const settings = readPlaneSettings(raw.settings);
    const graphs = readPlaneGraphs(raw.graphs);
    if (!graphs) return null;
    if (raw.graphLegend !== undefined && (raw.graphLegend !== true || !graphs.length)) return null;
    if (raw.graphLegendScale !== undefined) {
      const [min, max] = GRAPH_LIMITS.legendScale;
      if (!graphs.length || !isNum(raw.graphLegendScale) || raw.graphLegendScale < min || raw.graphLegendScale > max) return null;
    }
    const significantPoints = readPlanePointOptions(raw.significantPoints, graphs);
    if (significantPoints === null) return null;
    if (raw.parameters !== undefined) {
      const parameters = readPlaneParameters(raw.parameters, graphs);
      if (!parameters || !graphs.length) return null;
      out.parameters = parameters;
    } else delete out.parameters;
    if (!validPlaneFrame(frame) || !settings || (raw.locked !== undefined && !isBool(raw.locked))) return null;
    // У плоскости сохраняются параметры, из которых Canvas восстанавливает изображение.
    for (const key of Object.keys(out)) {
      if (!Object.hasOwn(frame, key) && !Object.hasOwn(COMMON_OPTIONAL, key)
        && !['id', 'type', 'settings', 'locked', 'reactions', 'color', 'width', 'graphs', 'graphLegend', 'graphLegendScale', 'significantPoints', 'parameters'].includes(key)) delete out[key];
    }
    if ('color' in out && (!isStr(out.color) || !/^#[\da-f]{6}$/i.test(out.color))) delete out.color;
    if ('width' in out && (!isNum(out.width) || out.width < 0.25 || out.width > 100)) delete out.width;
    out.settings = settings;
    if (graphs.length) out.graphs = graphs;
    else delete out.graphs;
    if (significantPoints) out.significantPoints = significantPoints;
    else delete out.significantPoints;
  }
  if (raw.type === 'trigonometricCircle') {
    const frame = { x: raw.x as number, y: raw.y as number, w: raw.w as number, h: raw.h as number };
    const angle = raw.angle as number;
    const settings = readTrigCircleSettings(raw.settings);
    const animation = raw.animation !== undefined ? readTrigCircleAnimation(raw.animation) : undefined;
    if (
      !validTrigCircleFrame(frame) ||
      angle < TRIG_LIMITS.angle[0] ||
      angle > TRIG_LIMITS.angle[1] ||
      !settings ||
      (raw.animation !== undefined && !animation) ||
      (raw.locked !== undefined && !isBool(raw.locked))
    ) {
      return null;
    }
    for (const key of Object.keys(out)) {
      if (
        !Object.hasOwn(frame, key) &&
        !Object.hasOwn(COMMON_OPTIONAL, key) &&
        !['id', 'type', 'angle', 'settings', 'animation', 'locked', 'reactions', 'color', 'width'].includes(key)
      ) {
        delete out[key];
      }
    }
    if ('color' in out && (!isStr(out.color) || !/^#[\da-f]{6}$/i.test(out.color))) delete out.color;
    if (
      'width' in out &&
      (!isNum(out.width) || out.width < TRIG_LIMITS.borderWidth[0] || out.width > TRIG_LIMITS.borderWidth[1])
    ) {
      delete out.width;
    }
    out.settings = settings;
    if (animation) out.animation = animation;
    else delete out.animation;
  }
  if (raw.type === 'table') {
    const fields = readTableFields(raw);
    if (!fields) return null;
    Object.assign(out, fields);
  }
  if (raw.type === 'math') {
    const strokes = raw.source === 'handwritten' ? readMathInk(raw.strokes) : null;
    if (strokes) out.strokes = strokes;
    else {
      if (raw.source === 'handwritten' && raw.strokes !== undefined) return null;
      delete out.strokes;
      delete out.inkWidth;
    }
  }
  if (raw.type === 'stroke' || raw.type === 'poly') {
    const pts = sanitizePts(raw.pts);
    if (!pts) return null;
    out.pts = pts;
  }
  if (raw.type === 'shape') {
    if (out.shape === 'line') {
      if (out.startCap === 'none') delete out.startCap;
      if (out.endCap === 'none') delete out.endCap;
      if (out.lineCurve === 'straight') delete out.lineCurve;
      if (out.lineCurve !== 'ortho') delete out.orthoAngle;
      if (out.lineDash === 'solid') delete out.lineDash;
      if ('pts' in out) {
        const pts = sanitizeLinePts(out.pts);
        if (pts) out.pts = pts;
        else delete out.pts;
      }
    } else {
      delete out.startCap;
      delete out.endCap;
      delete out.lineCurve;
      delete out.orthoAngle;
      delete out.lineDash;
      delete out.pts;
    }
  }
  if ((raw.type === 'text' || raw.type === 'shape' || raw.type === 'stikyNote') && 'runs' in out) {
    const runs = sanitizeRuns(out.runs, isStr(out.text) ? out.text.length : 0);
    if (runs) out.runs = runs;
    else delete out.runs;
  }
  if (raw.type === 'task') {
    if ('attempts' in out) {
      const attempts = sanitizeAttempts(out.attempts);
      if (attempts.length > 0) out.attempts = attempts;
      else delete out.attempts;
    }
    if (isStr(out.studentDraft)) {
      if (out.studentDraft === '') delete out.studentDraft;
      else out.studentDraft = out.studentDraft.slice(0, MAX_DRAFT);
    }
  }
  if ('reactions' in out) {
    const reactions = sanitizeReactions(out.reactions);
    if (reactions) out.reactions = reactions;
    else delete out.reactions;
  }
  if ((raw.type === 'stroke' || raw.type === 'shape' || raw.type === 'poly') && 'planeId' in raw) {
    if (!isStr(raw.planeId) || !raw.planeId || raw.planeId.length > 128 || raw.planeId === raw.id) return null;
    if (raw.type === 'stroke') out.baseId = null;
    if (raw.type === 'shape') delete out.rot;
  }
  return out as unknown as Element;
}

function sanitizeMessage(raw: unknown): CommentMessage | null {
  if (!isObj(raw) || !isStr(raw.id) || !isStr(raw.authorId) || raw.authorId === '' || !isStr(raw.text) || !isNum(raw.createdAt)) return null;
  const text = raw.text.trim().slice(0, MAX_COMMENT_TEXT);
  if (!text) return null;
  const authorName = isStr(raw.authorName) ? Array.from(raw.authorName).slice(0, MAX_AUTHOR_NAME).join('') : '';
  return { id: raw.id, authorId: raw.authorId, authorName, text, createdAt: raw.createdAt };
}

/** Ветки комментариев страницы: негодные сообщения и ветки без сообщений отбрасываются. */
export function sanitizeComments(raw: unknown): CommentThread[] {
  if (!Array.isArray(raw)) return [];
  const out: CommentThread[] = [];
  for (const t of raw) {
    if (!isObj(t) || !isStr(t.id) || t.id === '' || !isNum(t.x) || !isNum(t.y) || !Array.isArray(t.messages)) continue;
    const messages = t.messages.map(sanitizeMessage).filter((m): m is CommentMessage => m !== null);
    if (messages.length === 0) continue;
    out.push({
      id: t.id, x: t.x, y: t.y,
      ...(isStr(t.targetElementId) && t.targetElementId !== '' ? { targetElementId: t.targetElementId } : {}),
      ...(isStr(t.targetElementId) && t.targetElementId !== '' && isObj(t.offset) && isNum(t.offset.x) && isNum(t.offset.y)
        ? { offset: { x: t.offset.x, y: t.offset.y } } : {}),
      ...(t.resolved === true ? { resolved: true } : {}),
      messages,
    });
  }
  return out;
}

function sanitizePage(raw: unknown): Page | null {
  if (!isObj(raw) || !isStr(raw.id) || raw.id === '') return null;
  const out: Rec = { ...raw };
  out.name = isStr(raw.name) ? raw.name : 'Страница';
  out.grid = GRIDS.includes(raw.grid as GridMode) ? raw.grid : 'square';
  if ('backgroundColor' in out && !isStr(out.backgroundColor)) delete out.backgroundColor;
  if (out.coordLabels !== false) delete out.coordLabels;
  const elements: Element[] = [];
  if (Array.isArray(raw.elements)) {
    for (const el of raw.elements) {
      const clean = sanitizeElement(el);
      if (clean) elements.push(clean);
      else console.warn('Элемент отброшен при загрузке', isObj(el) ? el.type : el);
    }
  }
  out.elements = elements;
  if ('comments' in out) {
    const comments = sanitizeComments(out.comments);
    if (comments.length > 0) out.comments = comments;
    else delete out.comments;
  }
  return out as unknown as Page;
}

/** Права проекта: известные поля проверяются, прочее отбрасывается. undefined — прав нет или они испорчены. */
export function sanitizePermissions(raw: unknown): ProjectPermissions | undefined {
  if (!isObj(raw)) return undefined;
  const out: ProjectPermissions = {};
  if (isBool(raw.forbidClone)) out.forbidClone = raw.forbidClone;
  if (isBool(raw.allowCopy)) out.allowCopy = raw.allowCopy;
  if (isObj(raw.pageRights)) {
    const pageRights: Record<string, PageRight> = {};
    for (const [id, r] of Object.entries(raw.pageRights)) if (isPageRight(r)) pageRights[id] = r;
    out.pageRights = pageRights;
  }
  if (raw.maxGuests === null) out.maxGuests = null;
  else if (typeof raw.maxGuests === 'number' && Number.isInteger(raw.maxGuests) && raw.maxGuests >= 0 && raw.maxGuests <= MAX_GUESTS_LIMIT) out.maxGuests = raw.maxGuests;
  if (isBool(raw.protectElements)) out.protectElements = raw.protectElements;
  if (isBool(raw.linkView)) out.linkView = raw.linkView;
  if (raw.summon === 'owner' || raw.summon === 'editors') out.summon = raw.summon;
  return out;
}

/**
 * Проект из непроверенных данных. Старая доска без страниц оборачивается в проект с одной страницей.
 * null — это не проект. Права проекта хранятся как есть: поправку на тариф вносят места их применения.
 */
export function parseProject(raw: unknown): Project | null {
  if (!isObj(raw)) return null;
  let pagesRaw: unknown[];
  let legacy: Rec | null = null;
  if (Array.isArray(raw.pages)) pagesRaw = raw.pages;
  else if (Array.isArray(raw.elements) && isStr(raw.id)) {
    legacy = raw;
    pagesRaw = [{ id: `pg-${raw.id}`, name: 'Страница 1', grid: isStr(raw.grid) ? raw.grid : 'square', elements: raw.elements }];
  } else return null;
  if (!isStr(raw.id) || raw.id === '') return null;

  const pages: Page[] = [];
  const seen = new Set<string>();
  for (const pr of pagesRaw) {
    const page = sanitizePage(pr);
    if (!page || seen.has(page.id)) continue;
    seen.add(page.id);
    pages.push(page);
  }
  if (pages.length === 0) pages.push({ id: `pg-${raw.id}`, name: 'Страница 1', grid: 'square', elements: [] });

  const now = Date.now();
  const out: Rec = { ...raw };
  if (legacy) { delete out.elements; delete out.grid; }
  out.name = isStr(raw.name) ? raw.name : 'Без названия';
  out.createdAt = isNum(raw.createdAt) ? raw.createdAt : now;
  out.updatedAt = isNum(raw.updatedAt) ? raw.updatedAt : out.createdAt;
  out.pages = pages;
  if ('pinned' in out && !isBool(out.pinned)) delete out.pinned;
  if ('icon' in out && !isStr(out.icon)) delete out.icon;
  if ('ownerPlan' in out && !isPlanTier(out.ownerPlan)) delete out.ownerPlan;
  if ('permissions' in out) {
    const perms = sanitizePermissions(out.permissions);
    if (perms) out.permissions = perms;
    else delete out.permissions;
  }
  return out as unknown as Project;
}

const SMALL_ELEMENT_JSON_LIMIT = 64 * 1024;
const LARGE_ELEMENT_CACHE_MAX_ITEMS = 64;
const LARGE_ELEMENT_CACHE_MAX_CHARS = 32 * 1024 * 1024;
const ELEMENTS_ARRAY_CACHE_MAX_ITEMS = 16;
const ELEMENTS_ARRAY_CACHE_MAX_CHARS = 32 * 1024 * 1024;

class BoundedJsonCache<K> {
  private readonly map = new Map<K, string>();
  private totalChars = 0;

  constructor(private readonly maxItems: number, private readonly maxChars: number) {}

  get(key: K): string | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: string): void {
    if (value.length > this.maxChars) return;
    const prev = this.map.get(key);
    if (prev !== undefined) {
      this.totalChars -= prev.length;
      this.map.delete(key);
    }
    while (this.map.size >= this.maxItems || this.totalChars + value.length > this.maxChars) {
      const oldest = this.map.entries().next().value;
      if (!oldest) break;
      this.map.delete(oldest[0]);
      this.totalChars -= oldest[1].length;
    }
    this.map.set(key, value);
    this.totalChars += value.length;
  }
}

const smallElementJsonCache = new WeakMap<Element, string>();
const largeElementJsonCache = new BoundedJsonCache<Element>(LARGE_ELEMENT_CACHE_MAX_ITEMS, LARGE_ELEMENT_CACHE_MAX_CHARS);
const elementsArrayJsonCache = new BoundedJsonCache<readonly Element[]>(ELEMENTS_ARRAY_CACHE_MAX_ITEMS, ELEMENTS_ARRAY_CACHE_MAX_CHARS);

function serializeElement(el: Element): string {
  if (!el || typeof el !== 'object') return JSON.stringify(el) ?? 'null';
  let json = smallElementJsonCache.get(el) ?? largeElementJsonCache.get(el);
  if (json === undefined) {
    json = JSON.stringify(el);
    if (json.length <= SMALL_ELEMENT_JSON_LIMIT) smallElementJsonCache.set(el, json);
    else largeElementJsonCache.set(el, json);
  }
  return json;
}

function serializeElements(elements: readonly Element[]): string {
  let json = elementsArrayJsonCache.get(elements);
  if (json === undefined) {
    const parts = new Array<string>(elements.length);
    for (let i = 0; i < elements.length; i++) parts[i] = serializeElement(elements[i]);
    json = `[${parts.join(',')}]`;
    elementsArrayJsonCache.set(elements, json);
  }
  return json;
}

function serializeObjectWithOverrides(obj: Rec, overrides: Record<string, () => string>): string {
  const parts: string[] = [];
  for (const key of Object.keys(obj)) {
    const serialized = Object.prototype.hasOwnProperty.call(overrides, key)
      ? overrides[key]()
      : JSON.stringify(obj[key]);
    if (serialized !== undefined) parts.push(`${JSON.stringify(key)}:${serialized}`);
  }
  return `{${parts.join(',')}}`;
}

function serializePage(page: Page): string {
  if (!page || typeof page !== 'object') return JSON.stringify(page) ?? 'null';
  return serializeObjectWithOverrides(page as unknown as Rec, {
    elements: () => (Array.isArray(page.elements) ? serializeElements(page.elements) : JSON.stringify(page.elements)),
  });
}

/**
 * Проект как текст JSON (без служебных полей: undefined в JSON не попадает).
 * Элементы доски иммутабельны, поэтому их JSON кэшируется по ссылке: на больших досках
 * автосохранение сериализует только новые/изменённые объекты.
 */
export function serializeProject(project: Project, pretty = false): string {
  if (pretty) return JSON.stringify(project, null, 2);
  return serializeObjectWithOverrides(project as unknown as Rec, {
    pages: () => (Array.isArray(project.pages) ? `[${project.pages.map(serializePage).join(',')}]` : JSON.stringify(project.pages)),
  });
}

/** Из базы или комнаты проект может прийти уже проверенным, но со старым типом липких стикеров. */
export function migrateStikyNotes(project: Project): Project {
  const pages = project.pages.map(page => page.elements.some(el => isLegacyStikyNote(el.type)) ? {
    ...page,
    elements: page.elements.map(el => isLegacyStikyNote(el.type) ? { ...el, type: 'stikyNote' } as Element : el),
  } : page);
  return pages.some((page, i) => page !== project.pages[i]) ? { ...project, pages } : project;
}
