import { configureMathfield } from './field';
import type { MathfieldElement } from 'mathlive';
import { clamp } from '../motion';
import {
  addElement,
  canTouchElement,
  onChange,
  pushHistory,
  replaceElements,
  selectInserted,
  setTool,
  state,
  uid,
  update,
} from '../state';
import type { Camera, MathEl } from '../types';
import { MAX_MATH_LATEX } from './data';
import { keyboardRevision, mathExpression } from './expression';
import type { MathPicture } from './typeset';

interface KeyboardOptions {
  canEdit: () => boolean;
  picture: (latex: string, color: string) => { promise: Promise<MathPicture> };
}

interface Draft {
  project: string;
  page: string;
  x: number;
  y: number;
  color: string;
  opacity?: number;
  height: number;
  original?: MathEl;
  initialValue?: string;
  field?: MathfieldElement;
  picture?: MathPicture;
  timer?: number;
  revision: number;
}

const QUICK_INPUT = [
  [
    { label: 'Дробь', symbol: 'a⁄b', latex: String.raw`\frac{#0}{#?}` },
    { label: 'Степень', symbol: 'xⁿ', latex: '^{#?}' },
    { label: 'Квадратный корень', symbol: '√x', latex: String.raw`\sqrt{#0}` },
    { label: 'Логарифм', symbol: 'log', latex: String.raw`\log_{#?}\left(#?\right)` },
    { label: 'Нижний индекс', symbol: 'xₙ', latex: '_{#?}' },
  ],
  [
    { label: 'Синус', symbol: 'sin', latex: String.raw`\sin\left(#0\right)` },
    { label: 'Косинус', symbol: 'cos', latex: String.raw`\cos\left(#0\right)` },
    { label: 'Тангенс', symbol: 'tg', latex: String.raw`\operatorname{tg}\left(#0\right)` },
    { label: 'Котангенс', symbol: 'ctg', latex: String.raw`\operatorname{ctg}\left(#0\right)` },
  ],
];

let keyboard: ReturnType<typeof createKeyboardInput> | undefined;

export function initMathKeyboard(canvas: HTMLCanvasElement, options: KeyboardOptions) {
  return (keyboard = createKeyboardInput(canvas, options));
}

export function editKeyboardMath(element: MathEl): void {
  keyboard?.edit(element);
}

export function mathKeyboardEditorOpen(): boolean {
  return keyboard?.editorOpen() ?? false;
}

export function mathEditorTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('.math-keyboard-editor, .ML__keyboard');
}

function createKeyboardInput(canvas: HTMLCanvasElement, options: KeyboardOptions) {
  let placement: { project: string; page: string } | undefined;
  let draft: Draft | undefined;

  const panel = document.createElement('section');
  panel.className = 'math-keyboard-editor';
  panel.setAttribute('aria-label', 'Редактор формулы');
  panel.hidden = true;
  const frame = document.createElement('div');
  frame.className = 'math-keyboard-frame';
  const shortcuts = document.createElement('div');
  shortcuts.className = 'math-input-actions math-keyboard-shortcuts';
  shortcuts.setAttribute('role', 'group');
  shortcuts.setAttribute('aria-label', 'Быстрый ввод формул');
  shortcuts.hidden = true;
  for (const inputs of QUICK_INPUT) {
    const row = document.createElement('div');
    row.className = 'math-keyboard-shortcut-row';
    for (const { label, symbol, latex } of inputs) {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = symbol;
      control.title = label;
      control.setAttribute('aria-label', label);
      control.addEventListener('mousedown', (event) => event.preventDefault());
      control.addEventListener('click', () => {
        draft?.field?.insert(latex, { mode: 'math', selectionMode: 'placeholder', focus: true });
      });
      row.append(control);
    }
    shortcuts.append(row);
  }
  const status = document.createElement('div');
  status.className = 'math-input-status';
  status.setAttribute('role', 'status');
  const preview = document.createElement('figure');
  preview.className = 'math-keyboard-preview';
  preview.hidden = true;
  const caption = document.createElement('figcaption');
  caption.textContent = 'На холсте';
  const previewImage = document.createElement('div');
  previewImage.className = 'math-input-preview';
  preview.append(caption, previewImage);
  const actions = document.createElement('div');
  actions.className = 'math-input-actions';

  function button(label: string, action: () => void) {
    const result = document.createElement('button');
    result.type = 'button';
    result.textContent = label;
    result.addEventListener('click', action);
    actions.append(result);
    return result;
  }

  const toggle = button('Клавиатура', () => {
    const field = draft?.field;
    if (!field) return;
    const virtual = window.mathVirtualKeyboard;
    const wasVisible = virtual.visible;
    if (wasVisible) virtual.hide();
    field.focus();
    if (!wasVisible) virtual.show();
  });
  toggle.setAttribute('aria-pressed', 'false');
  const clear = button('Очистить', () => {
    const field = draft?.field;
    if (!field) return;
    field.executeCommand('selectAll');
    field.executeCommand('deleteBackward');
    refresh();
    field.focus();
  });
  for (const control of [toggle, clear]) {
    control.addEventListener('mousedown', (event) => {
      if (draft?.field === document.activeElement) event.preventDefault();
    });
  }
  const cancelButton = button('Отмена', () => cancel());
  const insert = button('Вставить', () => commit());
  insert.className = 'math-convert';
  panel.append(frame, shortcuts, status, preview, actions);
  canvas.parentElement!.append(panel);

  function position(cam: Camera = state.camera) {
    const current = draft;
    if (!current) return;
    const margin = 10;
    const virtual = current.field && window.mathVirtualKeyboard;
    const height = virtual?.visible
      ? Math.min(canvas.clientHeight, virtual.boundingRect.top - canvas.getBoundingClientRect().top)
      : canvas.clientHeight;
    panel.style.maxHeight = Math.max(0, height - 2 * margin) + 'px';
    const x = (current.x - cam.x) * cam.zoom;
    const y = (current.y - cam.y) * cam.zoom;
    const available = Math.max(margin, height - panel.offsetHeight - margin);
    panel.style.left = clamp(x, margin, Math.max(margin, canvas.clientWidth - panel.offsetWidth - margin)) + 'px';
    panel.style.top = clamp(y <= available ? y : y - panel.offsetHeight, margin, available) + 'px';
  }

  function currentPage(value: { project: string; page: string }) {
    return state.project.id === value.project && state.pageId === value.page;
  }

  function active() {
    return !!(placement || draft);
  }

  function valid(current: Draft) {
    return (
      state.view === 'board' &&
      state.tool === 'handwrittenMath' &&
      options.canEdit() &&
      currentPage(current) &&
      (!current.original || (state.board.elements.includes(current.original) && canTouchElement(current.original)))
    );
  }

  function report(message: string, picture?: MathPicture) {
    status.hidden = !message;
    status.textContent = message;
    insert.disabled = !picture;
    preview.hidden = !picture;
    const image = picture?.image.cloneNode() as HTMLImageElement | undefined;
    if (image && picture) {
      image.alt = picture.math;
      image.style.opacity = String(draft?.opacity ?? 1);
    }
    previewImage.replaceChildren(...(image ? [image] : []));
    position();
  }

  function refresh() {
    const current = draft;
    const field = current?.field;
    if (!current || !field) return;
    clearTimeout(current.timer);
    const revision = ++current.revision;
    current.picture = undefined;
    const value = field.getValue('latex');
    const latex = value === current.initialValue && current.original ? mathExpression(current.original) : value;
    clear.disabled = !value;
    if (!latex.trim()) return report('');
    if (field.errors.length || /\\placeholder\b/.test(latex) || latex.length > MAX_MATH_LATEX) {
      return report('Проверьте выражение');
    }
    report('Готовим предварительный просмотр…');
    current.timer = window.setTimeout(async () => {
      try {
        const picture = await options.picture(latex, current.color).promise;
        if (draft === current && current.revision === revision) {
          current.picture = picture;
          report('', picture);
        }
      } catch {
        if (draft === current && current.revision === revision) report('Формулу не удалось отобразить');
      }
    }, 100);
  }

  function syncKeyboard() {
    toggle.setAttribute('aria-pressed', String(window.mathVirtualKeyboard.visible));
    position();
  }

  function discard() {
    const current = draft;
    draft = placement = undefined;
    if (!current) return;
    clearTimeout(current.timer);
    if (current.field) {
      const virtual = window.mathVirtualKeyboard;
      virtual.removeEventListener('geometrychange', syncKeyboard);
      virtual.hide();
    }
    frame.replaceChildren();
    shortcuts.hidden = true;
    panel.hidden = true;
    if (current.original && state.hideElId === current.original.id) {
      state.hideElId = null;
      update();
    }
  }

  function cancel() {
    const original = draft?.original;
    discard();
    setTool('select');
    if (original && state.board.elements.includes(original)) selectInserted(original.id);
  }

  function commit() {
    const current = draft;
    const picture = current?.picture;
    if (!current || !picture || !valid(current)) return;
    const original = current.original;
    const element: MathEl = original
      ? keyboardRevision(original, picture, picture.ratio)
      : {
          id: uid(),
          type: 'math',
          source: 'keyboard',
          x: current.x,
          y: current.y,
          w: current.height * picture.ratio,
          h: current.height,
          color: current.color,
          opacity: current.opacity,
          latex: picture.latex,
          math: picture.math,
          mathml: picture.mathml,
        };
    discard();
    if (!original) addElement(element);
    else if (element !== original) {
      pushHistory(state.board.elements);
      replaceElements(state.board.elements.map((item) => (item === original ? element : item)));
    }
    selectInserted(element.id);
  }

  async function open(x: number, y: number, original?: MathEl, touch = false) {
    const current: Draft = {
      project: state.project.id,
      page: state.pageId,
      x,
      y,
      original,
      color: original?.color ?? state.style.color,
      opacity: original ? original.opacity : state.style.opacity,
      height: 32 / state.camera.zoom,
      revision: 0,
    };
    draft = current;
    placement = undefined;
    if (original) state.hideElId = original.id;
    panel.hidden = false;
    toggle.disabled = clear.disabled = true;
    insert.textContent = original ? 'Сохранить' : 'Вставить';
    report('Открываем клавиатурный редактор…');
    if (original) update();
    cancelButton.focus({ preventScroll: true });
    try {
      const { MathfieldElement } = await import('./mathlive');
      if (draft !== current || !valid(current)) return;
      const field = new MathfieldElement();
      current.field = field;
      configureMathfield(field, 'Математическое выражение');
      if (original) field.value = mathExpression(original);
      frame.append(field);
      shortcuts.hidden = false;
      current.initialValue = field.getValue('latex');
      field.addEventListener('input', refresh);
      window.mathVirtualKeyboard.addEventListener('geometrychange', syncKeyboard);
      toggle.disabled = false;
      field.focus();
      if (touch || matchMedia('(pointer: coarse)').matches) window.mathVirtualKeyboard.show();
      syncKeyboard();
      refresh();
    } catch (error) {
      console.warn('Не удалось открыть редактор формул', error);
      if (draft === current) report('Клавиатурный редактор недоступен');
    }
  }

  panel.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        if (draft?.field?.mode === 'latex') return;
        event.preventDefault();
        event.stopPropagation();
        if (draft?.field && window.mathVirtualKeyboard.visible) window.mathVirtualKeyboard.hide();
        else cancel();
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && draft?.field?.mode !== 'latex') {
        event.preventDefault();
        event.stopPropagation();
        commit();
      }
    },
    { capture: true },
  );
  for (const event of ['keydown', 'copy', 'cut', 'paste', 'contextmenu']) {
    panel.addEventListener(event, (e) => e.stopPropagation());
  }

  function activate() {
    if (state.view !== 'board' || !options.canEdit()) return;
    discard();
    placement = { project: state.project.id, page: state.pageId };
    if (state.tool === 'handwrittenMath') update();
    else setTool('handwrittenMath');
  }

  function edit(original: MathEl) {
    if (
      state.view !== 'board' ||
      !options.canEdit() ||
      !canTouchElement(original) ||
      !state.board.elements.includes(original)
    )
      return;
    activate();
    void open(original.x, original.y, original);
  }

  onChange(() => {
    if (draft && !valid(draft)) discard();
    if (
      placement &&
      (state.view !== 'board' || state.tool !== 'handwrittenMath' || !currentPage(placement) || !options.canEdit())
    ) {
      discard();
    }
  });

  return {
    active,
    editorOpen: () => !!draft,
    activate,
    edit,
    place(x: number, y: number, touch: boolean) {
      if (placement) void open(x, y, undefined, touch);
    },
    position,
    discard,
    cancel,
  };
}
