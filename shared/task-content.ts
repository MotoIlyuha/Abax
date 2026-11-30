export const TASK_CONTENT_MARKS = {
  bold: 'strong', italic: 'em', underline: 'u', strike: 's', superscript: 'sup', subscript: 'sub',
} as const;

export interface TaskMathNode {
  tag: string;
  attrs?: Record<string, string>;
  children: (TaskMathNode | string)[];
}

export interface TaskMediaNode { type: 'image' | 'attachment'; asset: number; alt?: string; label?: string }
export type TaskInline = TaskMediaNode | { type: 'text'; text: string; marks?: (keyof typeof TASK_CONTENT_MARKS)[] }
  | { type: 'break' } | { type: 'math'; mathml: TaskMathNode };
export type TaskBlock = TaskMediaNode | { type: 'paragraph'; content: TaskInline[] }
  | { type: 'options'; items: { label: string; content: TaskBlock[] }[] }
  | { type: 'list'; ordered: boolean; start?: number; items: TaskBlock[][] }
  | { type: 'table'; rows: { header: boolean; rowSpan: number; colSpan: number; content: TaskBlock[] }[][] };

export interface TaskRichContent {
  hint: string;
  content: { version: 1; blocks: TaskBlock[] };
  shared?: { hint: string; blocks: TaskBlock[] } | null;
  assets: { file?: string; url: string; width?: number; height?: number; missing?: boolean }[];
}

export interface TaskBoardAsset {
  url: string;
  src?: string;
  width?: number;
  height?: number;
  missing?: boolean;
}

export type TaskBoardContent = Omit<TaskRichContent, 'assets'> & { assets: TaskBoardAsset[] };
export const TASK_IMAGE_FILE = /^[a-f0-9]{64}\.(?:png|jpg|gif|webp)$/;
export const TASK_BOARD_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const TASK_BOARD_IMAGE_BUDGET = 900_000;

type Obj = Record<string, unknown>;
const object = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (x: unknown, max = 20_000): x is string => typeof x === 'string' && x.length <= max;
const integer = (x: unknown, min: number, max: number): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;

/** Проверка снимка условия из файла или комнаты перед отрисовкой. */
export function isTaskBoardContent(value: unknown): value is TaskBoardContent {
  if (!object(value) || !text(value.hint) || !object(value.content) || value.content.version !== 1
    || !Array.isArray(value.assets) || value.assets.length > 64) return false;
  const assets = value.assets;
  let imageSize = 0;
  for (const asset of assets) {
    if (!object(asset) || !text(asset.url, 2048) || asset.file !== undefined
      || (asset.missing !== undefined && typeof asset.missing !== 'boolean')) return false;
    if (asset.src !== undefined) {
      if (!text(asset.src, TASK_BOARD_IMAGE_BUDGET - imageSize) || !TASK_BOARD_IMAGE.test(asset.src)
        || !integer(asset.width, 1, 12000) || !integer(asset.height, 1, 12000)) return false;
      imageSize += asset.src.length;
    }
  }
  let remaining = 6000;
  const array = (x: unknown, check: (item: unknown) => boolean): boolean =>
    Array.isArray(x) && x.length <= 400 && x.every(check);
  const media = (x: Obj): boolean => integer(x.asset, 0, assets.length - 1)
    && (x.alt === undefined || text(x.alt, 2048)) && (x.label === undefined || text(x.label, 2048));
  function math(x: unknown, depth: number): boolean {
    if (depth > 48 || --remaining < 0) return false;
    if (typeof x === 'string') return text(x);
    return object(x) && text(x.tag, 30)
      && (x.attrs === undefined || object(x.attrs) && Object.values(x.attrs).every(attr => text(attr, 200)))
      && array(x.children, child => math(child, depth + 1));
  }
  function inline(x: unknown): boolean {
    if (--remaining < 0 || !object(x)) return false;
    switch (x.type) {
      case 'text': return text(x.text) && (x.marks === undefined
        || array(x.marks, mark => typeof mark === 'string' && Object.hasOwn(TASK_CONTENT_MARKS, mark)));
      case 'break': return true;
      case 'math': return math(x.mathml, 0);
      case 'image':
      case 'attachment': return media(x);
      default: return false;
    }
  }
  function blocks(x: unknown, depth: number): boolean {
    return depth <= 16 && array(x, node => {
      if (--remaining < 0 || !object(node)) return false;
      const children = (content: unknown): boolean => blocks(content, depth + 1);
      switch (node.type) {
        case 'image':
        case 'attachment': return media(node);
        case 'paragraph': return array(node.content, inline);
        case 'options': return array(node.items, item => object(item) && text(item.label, 300) && children(item.content));
        case 'list': return typeof node.ordered === 'boolean'
          && (node.start === undefined || integer(node.start, -10000, 10000)) && array(node.items, children);
        case 'table': return array(node.rows, row => array(row, cell => object(cell) && typeof cell.header === 'boolean'
          && integer(cell.rowSpan, 0, 400) && integer(cell.colSpan, 1, 400) && children(cell.content)));
        default: return false;
      }
    });
  }
  return blocks(value.content.blocks, 0) && (value.shared == null
    || object(value.shared) && text(value.shared.hint) && blocks(value.shared.blocks, 0));
}
