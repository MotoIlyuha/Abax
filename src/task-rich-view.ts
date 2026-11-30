import { TASK_BOARD_IMAGE, TASK_CONTENT_MARKS, TASK_IMAGE_FILE, type TaskBlock, type TaskBoardAsset, type TaskBoardContent, type TaskInline, type TaskMathNode, type TaskMediaNode, type TaskRichContent } from '../shared/task-content';
import { fipiUrl } from './task-element';

type Assets = readonly (TaskBoardAsset & { file?: string })[];

const mathTags = new Set('math mstyle semantics mrow mi mn mo mtext mspace mfrac msqrt mroot msup msub msubsup mfenced munder mover munderover mtable mtr mlabeledtr mtd mphantom mpadded mmultiscripts mprescripts none menclose merror ms malignmark maligngroup'.split(' '));
const mathAttrs = 'display displaystyle scriptlevel mathvariant open close separators width height depth linethickness bevelled stretchy symmetric fence separator form largeop movablelimits lspace rspace accent accentunder notation rowalign columnalign rowspan columnspan'.split(' ');

function math(node: TaskMathNode): Element {
  const view = document.createElementNS('http://www.w3.org/1998/Math/MathML', mathTags.has(node.tag) ? node.tag : 'mrow');
  for (const attr of mathAttrs) {
    const value = node.attrs?.[attr];
    if (typeof value === 'string') view.setAttribute(attr, value);
  }
  view.append(...node.children.map(child => typeof child === 'string' ? child : math(child)));
  return view;
}

export function fipiLink(url: string, text: string): HTMLAnchorElement | undefined {
  const source = fipiUrl(url);
  if (!source) return;
  const link = document.createElement('a');
  link.href = source.href;
  link.textContent = text;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function media(node: TaskMediaNode, assets: Assets): HTMLElement {
  const asset = assets[node.asset];
  if (node.type === 'attachment' && !asset?.missing) {
    const link = fipiLink(asset?.url ?? '', node.label || 'Вложение ФИПИ');
    if (link) return link;
  }
  const file = asset?.file?.split('/').at(-1);
  const src = asset?.src && TASK_BOARD_IMAGE.test(asset.src) ? asset.src
    : file && TASK_IMAGE_FILE.test(file) ? '/api/task-catalog/fipi-images/' + file : undefined;
  if (node.type === 'image' && asset && src && !asset.missing) {
    const image = document.createElement('img');
    image.className = 'task-rich-image';
    image.src = src;
    image.loading = 'lazy';
    image.alt = node.alt || 'Рисунок к заданию';
    if (asset.width && asset.height) { image.width = asset.width; image.height = asset.height; }
    return image;
  }
  const label = document.createElement('span');
  label.className = 'task-rich-hint';
  label.textContent = node.type === 'image' ? 'Рисунок недоступен в ФИПИ' : 'Вложение недоступно';
  return label;
}

function inline(node: TaskInline, assets: Assets): Node {
  switch (node.type) {
    case 'image':
    case 'attachment': return media(node, assets);
    case 'break': return document.createElement('br');
    case 'math': return math(node.mathml);
    case 'text': {
      let result: Node = document.createTextNode(node.text);
      for (const mark of node.marks ?? []) {
        if (!Object.hasOwn(TASK_CONTENT_MARKS, mark)) continue;
        const style = document.createElement(TASK_CONTENT_MARKS[mark]);
        style.append(result);
        result = style;
      }
      return result;
    }
  }
}

function block(node: TaskBlock, assets: Assets): HTMLElement {
  switch (node.type) {
    case 'image':
    case 'attachment': return media(node, assets);
    case 'paragraph': {
      const paragraph = document.createElement('p');
      paragraph.append(...node.content.map(item => inline(item, assets)));
      return paragraph;
    }
    case 'options':
    case 'list': {
      const list = document.createElement(node.type === 'list' && node.ordered ? 'ol' : 'ul');
      if (node.type === 'options') {
        list.className = 'task-rich-options';
        list.setAttribute('role', 'list');
      } else if (node.start !== undefined && list instanceof HTMLOListElement) list.start = node.start;
      const items = node.type === 'options' ? node.items : node.items.map(content => ({ label: '', content }));
      for (const item of items) {
        const li = document.createElement('li');
        if (item.label) {
          const label = document.createElement('strong');
          label.textContent = item.label + ' ';
          li.append(label);
        }
        const body = document.createElement('div');
        body.append(...item.content.map(child => block(child, assets)));
        li.append(body);
        list.append(li);
      }
      return list;
    }
    case 'table': {
      const region = document.createElement('div');
      region.className = 'task-bank-table';
      region.tabIndex = 0;
      region.setAttribute('role', 'region');
      region.setAttribute('aria-label', 'Таблица в условии');
      const table = document.createElement('table');
      for (const row of node.rows) {
        const tr = table.insertRow();
        for (const data of row) {
          const cell = document.createElement(data.header ? 'th' : 'td');
          if (data.header) cell.scope = 'col';
          cell.rowSpan = data.rowSpan;
          cell.colSpan = data.colSpan;
          cell.append(...data.content.map(child => block(child, assets)));
          tr.append(cell);
        }
      }
      region.append(table);
      return region;
    }
  }
}

export function richTaskStatement(task: TaskRichContent | TaskBoardContent): HTMLElement {
  const root = document.createElement('div');
  root.className = 'task-bank-statement task-rich-statement';
  function append(hint: string, blocks: TaskBlock[]): void {
    if (hint) {
      const label = document.createElement('p');
      label.className = 'task-rich-hint';
      label.textContent = hint;
      root.append(label);
    }
    root.append(...blocks.map(node => block(node, task.assets)));
  }
  if (task.shared) append(task.shared.hint, task.shared.blocks);
  append(task.hint, task.content.blocks);
  return root;
}
