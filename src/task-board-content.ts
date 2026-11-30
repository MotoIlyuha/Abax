import { isTaskBoardContent, TASK_BOARD_IMAGE, TASK_BOARD_IMAGE_BUDGET, TASK_IMAGE_FILE,
  type TaskBlock, type TaskBoardAsset, type TaskBoardContent, type TaskMathNode, type TaskRichContent } from '../shared/task-content';
import { prepareChatImage } from './chat-image';
import { richTaskStatement } from './task-rich-view';
import { TASK_FOOT_H, TASK_HEAD_H, TASK_H } from './task-element';

export const RICH_TASK_W = 440;
export const RICH_TASK_BODY_TOP = TASK_HEAD_H + 31;

/** Снимаем копии изображений, чтобы условие читалось после сохранения и без локального каталога. */
export async function snapshotTaskContent(task: TaskRichContent, readDataUrl: (blob: Blob) => Promise<string | null>): Promise<TaskBoardContent> {
  const files = task.assets.filter(asset => asset.file?.startsWith('images/') && !asset.missing);
  const perImage = Math.min(200_000, Math.floor(TASK_BOARD_IMAGE_BUDGET / Math.max(files.length, 1)));
  const images = new Map<string, Promise<Pick<TaskBoardAsset, 'src' | 'width' | 'height'>>>();
  const assets = await Promise.all(task.assets.map(async ({ file, url, width, height, missing }): Promise<TaskBoardAsset> => {
    if (!file?.startsWith('images/') || missing) return { url, ...(missing ? { missing } : {}) };
    const name = file.slice('images/'.length);
    if (!TASK_IMAGE_FILE.test(name)) throw new Error('Не удалось прочитать рисунок задания');
    let pending = images.get(name);
    if (!pending) {
      pending = (async () => {
        const response = await fetch('/api/task-catalog/fipi-images/' + name);
        if (!response.ok) throw new Error('Не удалось загрузить рисунок задания');
        const blob = await response.blob();
        if (width && height && blob.size * 4 / 3 + 32 <= perImage) {
          const src = await readDataUrl(blob);
          if (src && TASK_BOARD_IMAGE.test(src)) return { src, width, height };
        }
        const compact = await prepareChatImage(blob, perImage);
        return { src: compact.src, width: compact.w, height: compact.h };
      })();
      images.set(name, pending);
    }
    return { url, ...await pending };
  }));
  const snapshot = { hint: task.hint, content: task.content, shared: task.shared, assets };
  if (!isTaskBoardContent(snapshot)) throw new Error('Не удалось сохранить условие задания');
  return snapshot;
}

function mathText(node: TaskMathNode | string): string {
  if (typeof node === 'string') return node;
  const children = node.children.map(mathText);
  if (node.tag === 'mfrac') return '(' + children[0] + ')/(' + children[1] + ')';
  if (node.tag === 'msup') return children[0] + '^(' + children[1] + ')';
  if (node.tag === 'msub') return children[0] + '_(' + children[1] + ')';
  if (node.tag === 'msqrt') return '√(' + children.join('') + ')';
  return children.join('');
}

function blockText(node: TaskBlock): string {
  switch (node.type) {
    case 'paragraph': return node.content.map(item => item.type === 'text' ? item.text
      : item.type === 'math' ? mathText(item.mathml) : item.type === 'break' ? '\n' : '').join('');
    case 'table': return node.rows.map(row => row.map(cell => cell.content.map(blockText).join(' ')).join(' | ')).join('\n');
    case 'options': return node.items.map(item => [item.label, ...item.content.map(blockText)].join(' ').trim()).join('\n');
    case 'list': return node.items.map(item => item.map(blockText).join(' ')).join('\n');
    case 'image': return node.alt || 'Рисунок к заданию';
    case 'attachment': return node.label || 'Вложение ФИПИ';
  }
}

export function plainTaskStatement(task: TaskBoardContent): string {
  return [task.shared?.hint, ...(task.shared?.blocks.map(blockText) ?? []), task.hint, ...task.content.blocks.map(blockText)]
    .filter(Boolean).join('\n\n');
}

export function richTaskHeight(task: TaskBoardContent): number {
  const probe = richTaskStatement(task);
  probe.classList.add('task-rich-measure');
  probe.style.width = `${RICH_TASK_W - 28}px`;
  document.body.append(probe);
  try {
    return Math.max(TASK_H, Math.min(720, Math.ceil(probe.offsetHeight + RICH_TASK_BODY_TOP + TASK_FOOT_H + 12)));
  } finally { probe.remove(); }
}
