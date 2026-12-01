import type { MathEl, Pt } from '../types';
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
import { clamp, reduceMotion, S, step, type Spring } from '../motion';
import { distToSeg } from '../geom';
import { ICONS, TOOL_ICONS } from '../icons';
import { MAX_MATH_POINTS, MAX_MATH_STROKES, inkBounds, mathInkPoint } from './data';
import { mathFrame, mathLayer } from './layer';
import { createMathRecognition, type MathPreview } from './recognition';
import type { MathPicture } from './typeset';

interface InputOptions {
  canEdit: () => boolean;
  keyboardActive: () => boolean;
  requestRender: () => void;
  picture: (latex: string, color: string) => { promise: Promise<MathPicture> };
}

interface Session {
  project: string;
  page: string;
  original?: MathEl;
  color: string;
  width: number;
  opacity: number;
  anchor: Pt;
  strokes: Pt[][];
  active: Pt[] | null;
  erase: { before: Pt[][]; last: Pt } | null;
  undo: Pt[][][];
  redo: Pt[][][];
  preview: MathPreview<MathPicture>;
  points: number;
}

const HISTORY_LIMIT = 64;

function button(label: string, action: () => void): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  control.addEventListener('click', action);
  return control;
}

let input: ReturnType<typeof createMathInput> | undefined;
export function initMathInput(canvas: HTMLCanvasElement, options: InputOptions) {
  input = createMathInput(canvas, options);
  return input;
}

export function editHandwrittenMath(el: MathEl): void {
  input?.edit(el);
}

function createMathInput(canvas: HTMLCanvasElement, options: InputOptions) {
  const local = () => import('./local-model');
  let session: Session | undefined;
  let inkTool: 'pen' | 'eraser' = 'pen';
  let model: 'unknown' | 'checking' | 'missing' | 'loading' | 'starting' | 'ready' | 'error' = 'unknown';
  let progress = 0;
  let animationEl: MathEl | undefined;
  let animationFrame = 0;
  const recognition = createMathRecognition<MathPicture>(
    { recognize: async (strokes, signal) => (await local()).localMathRecognizer.recognize(strokes, signal) },
    async (latex) => {
      let color = session?.color ?? state.style.color;
      let result = await options.picture(latex, color).promise;
      while (session && session.color !== color) {
        color = session.color;
        result = await options.picture(latex, color).promise;
      }
      return result;
    },
    (preview) => {
      if (session) {
        session.preview = preview;
        refresh();
      }
    },
  );
  const panel = document.createElement('div');
  panel.className = 'math-input-panel';
  panel.setAttribute('aria-label', 'Рукописная формула');
  panel.hidden = true;
  const status = document.createElement('div');
  status.className = 'math-input-status';
  status.setAttribute('role', 'status');
  const previewNode = document.createElement('div');
  previewNode.className = 'math-input-preview';
  const actions = document.createElement('div');
  actions.className = 'math-input-actions';
  const clear = button('Очистить', () => clearAll());
  const convert = button('Преобразовать', () => commit());
  convert.className = 'math-convert';
  const cancel = button('Отмена', () => cancelTool());
  const retry = button('Повторить', () => schedule());
  actions.append(clear, retry, convert, cancel);
  panel.append(previewNode, status, actions);
  const frameTools = document.createElement('div');
  frameTools.className = 'math-frame-tools';
  frameTools.hidden = true;
  const historyTools = document.createElement('div');
  historyTools.setAttribute('role', 'group');
  historyTools.setAttribute('aria-label', 'История формулы');
  const drawingTools = document.createElement('div');
  drawingTools.setAttribute('role', 'group');
  drawingTools.setAttribute('aria-label', 'Инструменты формулы');
  const undo = frameButton('Отменить действие', ICONS.undo, () => changeHistory(false));
  const redo = frameButton('Повторить действие', ICONS.redo, () => changeHistory(true));
  const pen = frameButton('Карандаш', ICONS.draft, () => selectInkTool('pen'));
  const eraser = frameButton('Ластик', TOOL_ICONS.eraser, () => selectInkTool('eraser'));
  historyTools.append(undo, redo);
  drawingTools.append(pen, eraser);
  frameTools.append(historyTools, drawingTools);
  const wrap = canvas.parentElement!;
  const setup = document.createElement('section');
  setup.className = 'math-model-popup';
  setup.setAttribute('role', 'dialog');
  setup.setAttribute('aria-labelledby', 'math-model-title');
  setup.setAttribute('aria-describedby', 'math-model-storage');
  setup.hidden = true;
  const title = document.createElement('h2');
  title.id = 'math-model-title';
  title.textContent = 'Рукописные формулы используют локальную модель для распознавания. Скачать модель?';
  const storage = document.createElement('p');
  storage.id = 'math-model-storage';
  const desktop = !!(window as Window & { doskaAPI?: { mathModelStatus?: unknown } }).doskaAPI?.mathModelStatus;
  storage.textContent =
    'Модель будет скачана один раз и будет храниться ' +
    (desktop ? 'в папке данных Abax (Doska/math-model).' : 'в локальном хранилище браузера (IndexedDB).');
  const setupStatus = document.createElement('p');
  setupStatus.setAttribute('role', 'status');
  const setupActions = document.createElement('div');
  setupActions.className = 'math-input-actions';
  const download = button('Скачать', () => void startModel(true));
  download.className = 'math-convert';
  setupActions.append(
    download,
    button('Отмена', () => cancelTool()),
  );
  setup.append(title, storage, setupStatus, setupActions);
  wrap.append(panel, frameTools, setup);

  const setup = document.createElement('section');
  setup.className = 'math-model-popup';
  setup.hidden = true;
  setup.setAttribute('role', 'dialog');
  setup.setAttribute('aria-labelledby', 'math-model-title');
  const title = document.createElement('h2');
  title.id = 'math-model-title';
  title.textContent = 'Скачать модель распознавания?';
  const description = document.createElement('p');
  const offline = document.createElement('p');
  offline.textContent = 'После скачивания распознавание будет доступно без подключения к интернету.';
  const size = document.createElement('p');
  const setupActions = document.createElement('div');
  setupActions.className = 'math-input-actions';
  const setupCancel = button('Отмена', () => cancelTool());
  const setupDownload = button('Скачать', () => void startModel(true));
  setupDownload.className = 'math-convert';
  setupActions.append(setupCancel, setupDownload);
  setup.append(title, description, offline, size, setupActions);
  document.body.append(setup);
  setup.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelTool();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === setupCancel ? setupDownload : setupCancel).focus();
    }
    event.stopPropagation();
  });

  const activeTool = () =>
    state.view === 'board' && state.tool === 'handwrittenMath' && !options.keyboardActive() && options.canEdit();
  const stillCurrent = (draft: Session) =>
    state.project.id === draft.project &&
    state.pageId === draft.page &&
    (!draft.original || (state.board.elements.includes(draft.original) && canTouchElement(draft.original)));

  function frameButton(label: string, icon: string, action: () => void) {
    const control = button(label, action);
    control.innerHTML = icon;
    control.title = label;
    control.setAttribute('aria-label', label);
    return control;
  }

  function selectInkTool(next: typeof inkTool) {
    if (!session || session.active || session.erase) return;
    inkTool = next;
    refresh();
  }

  function positionSetup() {
    if (setup.hidden) return;
    const toolbar = document.getElementById('toolbar')!;
    const anchor = toolbar.querySelector('[data-tool="handwrittenMath"], [data-tools~="handwrittenMath"]') ?? toolbar;
    const button = anchor.getBoundingClientRect();
    const bar = toolbar.getBoundingClientRect();
    const area = wrap.getBoundingClientRect();
    const gap = 10;
    const margin = 8;
    const side = toolbar.dataset.pos ?? state.settings.toolbarPos;
    const horizontal = side === 'top' || side === 'bottom';
    const leftSpace = bar.left - area.left - gap - margin;
    const rightSpace = area.right - bar.right - gap - margin;
    const preferred = side === 'left' ? rightSpace : leftSpace;
    const alternative = side === 'left' ? leftSpace : rightSpace;
    const usePreferred = preferred >= 220 || preferred >= alternative;
    const right = (side === 'left') === usePreferred;
    const available = usePreferred ? preferred : alternative;
    const maxWidth = horizontal || available < 160 ? '' : available + 'px';
    if (setup.style.maxWidth !== maxWidth) setup.style.maxWidth = maxWidth;
    const width = setup.offsetWidth;
    const height = setup.offsetHeight;
    let left = button.left + (button.width - width) / 2;
    let top = button.top + (button.height - height) / 2;
    if (horizontal) {
      const below = bar.bottom + gap;
      const above = bar.top - height - gap;
      top = side === 'top' ? below : above;
      if (top < area.top + margin && below + height <= area.bottom - margin) top = below;
      if (top + height > area.bottom - margin && above >= area.top + margin) top = above;
    } else {
      left = right ? bar.right + gap : bar.left - width - gap;
    }
    setup.style.left = clamp(left - area.left, margin, Math.max(margin, area.width - width - margin)) + 'px';
    setup.style.top = clamp(top - area.top, margin, Math.max(margin, area.height - height - margin)) + 'px';
  }

  function refreshSetup() {
    setup.hidden = !activeTool() || (model !== 'missing' && model !== 'loading' && model !== 'error');
    if (setup.hidden) return;
    const text =
      model === 'loading'
        ? progress < 1
          ? 'Загрузка модели: ' + Math.round(progress * 100) + '%'
          : 'Запуск модели…'
        : model === 'error'
          ? 'Не удалось подготовить модель распознавания.'
          : '';
    if (setupStatus.textContent !== text) setupStatus.textContent = text;
    setupStatus.hidden = !text;
    setupActions.hidden = model === 'loading';
    positionSetup();
  }

  function position(cam = state.camera) {
    positionSetup();
    const layer = mathLayer.current;
    const bounds = layer && !layer.animation ? mathFrame(layer, cam.zoom) : null;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    frameTools.hidden = !bounds || !activeTool();
    if (bounds && !frameTools.hidden) {
      const left = Math.max(0, (bounds.x0 - cam.x) * cam.zoom);
      const right = Math.min(width, (bounds.x1 - cam.x) * cam.zoom);
      const top = Math.max(0, (bounds.y0 - cam.y) * cam.zoom);
      const bottom = Math.min(height, (bounds.y1 - cam.y) * cam.zoom);
      frameTools.hidden = right - left < 128 || bottom - top < 36;
      frameTools.style.left = left + 6 + 'px';
      frameTools.style.right = width - right + 6 + 'px';
      frameTools.style.top = top + 6 + 'px';
    }
    if (panel.hidden) return;
    const panelWidth = panel.offsetWidth;
    const panelHeight = panel.offsetHeight;
    const margin = 10;
    const x = bounds ? (bounds.x0 + (bounds.x1 - bounds.x0) / 2 - cam.x) * cam.zoom : width / 2;
    const pad = 9;
    const bottom = bounds ? (bounds.y1 - cam.y) * cam.zoom + pad : height * 0.25;
    const top = bounds ? (bounds.y0 - cam.y) * cam.zoom - panelHeight - pad : bottom;
    panel.style.left = clamp(x - panelWidth / 2, margin, Math.max(margin, width - panelWidth - margin)) + 'px';
    panel.style.top =
      clamp(
        bottom + panelHeight <= height - margin ? bottom : top,
        margin,
        Math.max(margin, height - panelHeight - margin),
      ) + 'px';
  }

  function refresh() {
    const draft = session;
    const streams = draft ? (draft.active ? [...draft.strokes, draft.active] : draft.strokes) : [];
    const bounds = inkBounds(streams);
    if (!animationEl) {
      const frameBounds = draft?.erase ? inkBounds(draft.erase.before) : bounds;
      mathLayer.current = draft ? { ...draft, bounds: frameBounds } : null;
    }
    refreshSetup();
    const busy = !!(draft?.active || draft?.erase);
    undo.disabled = busy || !draft?.undo.length;
    redo.disabled = busy || !draft?.redo.length;
    pen.disabled = eraser.disabled = busy;
    pen.setAttribute('aria-pressed', String(inkTool === 'pen'));
    eraser.setAttribute('aria-pressed', String(inkTool === 'eraser'));
    const canShow = activeTool() && (bounds !== null || !!draft?.original);
    panel.hidden = !canShow;
    if (canShow) {
      const preview = draft?.preview;
      const picture = preview?.status === 'ready' ? preview.value : null;
      if (picture?.image !== previewNode.firstChild) {
        previewNode.replaceChildren(...(picture ? [picture.image] : []));
        if (picture) picture.image.alt = picture.math;
      }
      previewNode.hidden = !picture;
      if (picture && draft) picture.image.style.opacity = String(draft.opacity);
      convert.disabled = !picture || busy;
      clear.disabled = !bounds || busy;
      clear.hidden = !draft;
      convert.hidden = !draft;
      retry.hidden = preview?.status !== 'error' || model !== 'ready';
      retry.disabled = busy;
      const text =
        preview?.status === 'pending'
          ? 'Распознаём формулу…'
          : preview?.status === 'error'
            ? 'Не удалось распознать формулу.'
            : preview?.status === 'none'
              ? 'Формула не распознана. Добавьте штрихи или начните заново.'
              : !bounds && draft
                ? 'Напишите формулу на холсте.'
                : '';
      if (status.textContent !== text) status.textContent = text;
      status.hidden = !text;
    }
    position();
    options.requestRender();
  }

  async function inspectModel() {
    if (model !== 'unknown') return;
    model = 'checking';
    try {
      modelModule ??= await local();
      if (!observedModel) {
        observedModel = true;
        const native = 'doskaAPI' in window;
        description.textContent =
          'Для распознавания рукописных формул используется локальная модель. Она будет скачана один раз и сохранена ' +
          (native ? 'в папке данных Abax.' : 'в локальном хранилище браузера (IndexedDB).');
        size.textContent =
          'Размер загрузки: ' +
          (modelModule.modelBytes / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) +
          ' МБ';
        modelModule.watchModel((next) => {
          model = next;
          if (
            activeTool() &&
            next.phase === 'ready' &&
            session &&
            session.preview.status !== 'ready' &&
            !session.active
          )
            schedule();
          else refresh();
        });
      }
      const status = await modelModule.inspectModelStorage();
      if (activeTool() && status.phase === 'stored') await startModel(false);
    } catch {
      model = { phase: 'error', message: 'Не удалось загрузить средства распознавания' };
      refresh();
    }
  }

  async function startModel(downloadNeeded: boolean) {
    model = downloadNeeded ? 'loading' : 'starting';
    progress = downloadNeeded ? 0 : 1;
    refresh();
    try {
      await (
        await local()
      ).prepareModel(downloadNeeded, (value) => {
        progress = value;
        refresh();
      });
      model = 'ready';
      if (session && session.preview.status !== 'ready' && !session.active && !session.erase) schedule();
    } catch {
      model = 'error';
    }
    await modelModule.prepareModel(downloadNeeded).catch(() => {});
  }

  function schedule() {
    if (!session) return;
    if (model.phase !== 'ready') {
      session.preview = { status: 'empty' };
      refresh();
      return;
    }
    const draft = session;
    const strokes = draft.original
      ? draft.strokes.map((line) =>
          line.map((p) => {
            const local = mathInkPoint(draft.original!, p, false);
            return { ...local, x: local.x * draft.original!.w, y: local.y * draft.original!.h };
          }),
        )
      : draft.strokes;
    recognition.schedule(strokes);
  }

  function discard() {
    if (!session) return false;
    recognition.cancel();
    const originalId = session.original?.id;
    session = undefined;
    inkTool = 'pen';
    if (originalId && state.hideElId === originalId) {
      state.hideElId = null;
      update();
    }
    refresh();
    return true;
  }

  function remember(draft: Session, before: Pt[][]) {
    draft.undo.push(before);
    if (draft.undo.length > HISTORY_LIMIT) draft.undo.shift();
    draft.redo.length = 0;
  }

  function setStrokes(draft: Session, strokes: Pt[][]) {
    draft.strokes = strokes;
    draft.points = strokes.reduce((sum, line) => sum + line.length, 0);
  }

  function changeHistory(forward: boolean): boolean {
    if (!activeTool()) return false;
    const draft = session;
    if (!draft || draft.active || draft.erase) return true;
    const source = forward ? draft.redo : draft.undo;
    const strokes = source.pop();
    if (!strokes) return true;
    (forward ? draft.undo : draft.redo).push(draft.strokes);
    setStrokes(draft, strokes);
    schedule();
    return true;
  }

  function clearAll() {
    const draft = session;
    if (!draft?.strokes.length || draft.active || draft.erase) return;
    remember(draft, draft.strokes);
    setStrokes(draft, []);
    schedule();
  }

  function cancelTool() {
    const original = session?.original;
    discard();
    setTool('select');
    if (original && state.board.elements.includes(original)) selectInserted(original.id);
    return true;
  }

  function finishAnimation() {
    if (!animationEl) return;
    cancelAnimationFrame(animationFrame);
    if (state.hideElId === animationEl.id) state.hideElId = null;
    animationEl = undefined;
    mathLayer.current = null;
    update();
  }

  function animate(draft: Session, el: MathEl, picture: MathPicture) {
    const mode = state.settings.animationMode;
    if (mode === 'off' || reduceMotion()) return;
    const bounds = inkBounds(draft.strokes);
    if (!bounds) return;
    animationEl = el;
    state.hideElId = el.id;
    const enhanced = mode === 'enhanced';
    const spring: Spring = S(0, 165, 23);
    spring.t = 1;
    const start = performance.now();
    let previous = start;
    mathLayer.current = { ...draft, bounds, animation: { el, image: picture.image, progress: 0, enhanced } };
    function frame(now: number) {
      if (
        animationEl !== el ||
        !state.board.elements.includes(el) ||
        state.pageId !== draft.page ||
        state.project.id !== draft.project ||
        state.settings.animationMode === 'off' ||
        now - start >= (enhanced ? 525 : 200)
      ) {
        finishAnimation();
        return;
      }
      if (enhanced) step(spring, Math.min(0.025, Math.max(0, (now - previous) / 1000)));
      previous = now;
      if (mathLayer.current?.animation)
        mathLayer.current.animation.progress = enhanced ? clamp(spring.x, 0, 1) : (now - start) / 200;
      options.requestRender();
      animationFrame = requestAnimationFrame(frame);
    }
    animationFrame = requestAnimationFrame(frame);
  }

  function commit() {
    const draft = session;
    if (
      !draft ||
      draft.active ||
      draft.erase ||
      draft.preview.status !== 'ready' ||
      !activeTool() ||
      !stillCurrent(draft)
    )
      return;
    const bounds = inkBounds(draft.strokes);
    if (!bounds) return;
    const picture = draft.preview.value;
    const original = draft.original;
    const height = original?.h ?? Math.max(12 / state.camera.zoom, bounds.y1 - bounds.y0);
    const width = height * picture.ratio;
    const cx = original ? original.x + original.w / 2 : bounds.x0 + (bounds.x1 - bounds.x0) / 2;
    const cy = original ? original.y + original.h / 2 : bounds.y0 + (bounds.y1 - bounds.y0) / 2;
    const el: MathEl = {
      ...original,
      id: original?.id ?? uid(),
      type: 'math',
      source: 'handwritten',
      x: cx - width / 2,
      y: cy - height / 2,
      w: width,
      h: height,
      color: draft.color,
      opacity: draft.opacity,
      inkWidth: draft.width / height,
      latex: picture.latex,
      math: picture.math,
      mathml: picture.mathml,
    };
    if (draft.opacity >= 1) delete el.opacity;
    el.strokes = draft.strokes.map((line) => line.map((p) => mathInkPoint(el, p, false)));
    discard();
    if (original) {
      pushHistory(state.board.elements);
      replaceElements(state.board.elements.map((item) => (item === original ? el : item)));
    } else addElement(el);
    setTool('select');
    animate(draft, el, picture);
    selectInserted(el.id);
  }

  function begin(point: Pt, temporaryEraser = false) {
    if (!activeTool() || session?.active || session?.erase) return false;
    const erasing = temporaryEraser || inkTool === 'eraser';
    if (erasing && !session?.strokes.length) return false;
    finishAnimation();
    session ??= {
      project: state.project.id,
      page: state.pageId,
      color: state.style.color,
      width: state.style.width,
      opacity: state.style.opacity ?? 1,
      anchor: point,
      strokes: [],
      active: null,
      erase: null,
      undo: [],
      redo: [],
      points: 0,
      preview: { status: 'empty' },
    };
    if (erasing) {
      session.erase = { before: session.strokes, last: point };
      eraseTo(session, session.erase, point);
      refresh();
      return true;
    }
    if (session.strokes.length >= MAX_MATH_STROKES || session.points >= MAX_MATH_POINTS) return false;
    recognition.cancel();
    session.preview = { status: 'empty' };
    session.active = [point];
    refresh();
    return true;
  }

  function eraseTo(draft: Session, gesture: NonNullable<Session['erase']>, point: Pt) {
    const { last } = gesture;
    gesture.last = point;
    if (!draft.strokes.length) return;
    const radius = 8 / state.camera.zoom + draft.width / 2;
    const dx = point.x - last.x;
    const dy = point.y - last.y;
    const steps = Math.max(1, Math.ceil((Math.hypot(dx, dy) * state.camera.zoom) / 6));
    const strokes = draft.strokes.filter((line) => {
      for (let step = 1; step <= steps; step++) {
        const x = last.x + (dx * step) / steps;
        const y = last.y + (dy * step) / steps;
        let previous = line[0];
        for (const p of line) {
          if (distToSeg(x, y, previous.x, previous.y, p.x, p.y) <= radius) return false;
          previous = p;
        }
      }
      return true;
    });
    if (strokes.length === draft.strokes.length) return;
    if (draft.strokes === gesture.before) {
      recognition.cancel();
      draft.preview = { status: 'empty' };
    }
    setStrokes(draft, strokes);
  }

  function move(point: Pt) {
    const draft = session;
    if (draft?.erase) {
      eraseTo(draft, draft.erase, point);
      return;
    }
    if (!draft?.active || draft.points + draft.active.length >= MAX_MATH_POINTS) return;
    const prev = draft.active[draft.active.length - 1];
    if (Math.hypot(point.x - prev.x, point.y - prev.y) * state.camera.zoom < 0.75) return;
    draft.active.push(point);
  }

  function end(keep: boolean) {
    const draft = session;
    if (!draft) return;
    if (draft.erase) {
      const { before } = draft.erase;
      draft.erase = null;
      if (before === draft.strokes) {
        refresh();
        return;
      }
      if (keep) remember(draft, before);
      else setStrokes(draft, before);
      schedule();
      return;
    }
    if (!draft.active) return;
    if (keep) {
      remember(draft, draft.strokes);
      draft.points += draft.active.length;
      draft.strokes = [...draft.strokes, draft.active];
    }
    draft.active = null;
    schedule();
  }

  function edit(el: MathEl) {
    if (!el.strokes?.length || !options.canEdit() || !canTouchElement(el) || !state.board.elements.includes(el)) return;
    discard();
    finishAnimation();
    setTool('handwrittenMath');
    const strokes = el.strokes.map((line) => line.map((p) => mathInkPoint(el, p, true)));
    const draft: Session = {
      project: state.project.id,
      page: state.pageId,
      original: el,
      color: el.color,
      width: (el.inkWidth ?? 0.07) * el.h,
      opacity: el.opacity ?? 1,
      anchor: strokes[0][0],
      strokes,
      active: null,
      erase: null,
      undo: [],
      redo: [],
      points: strokes.reduce((sum, line) => sum + line.length, 0),
      preview: { status: 'pending' },
    };
    session = draft;
    state.hideElId = el.id;
    refresh();
    update();
    const initialPreview = draft.preview;
    void options.picture(el.latex, el.color).promise.then(
      (value) => {
        if (session === draft && draft.preview === initialPreview) {
          draft.preview = { status: 'ready', value: { ...value, math: el.math, mathml: el.mathml ?? value.mathml } };
          refresh();
        }
      },
      () => {
        if (session === draft && draft.preview === initialPreview) {
          draft.preview = { status: 'error', error: undefined };
          refresh();
        }
      },
    );
  }

  onChange(() => {
    if (session && (!activeTool() || !stillCurrent(session))) discard();
    if (activeTool() && model === 'unknown') void inspectModel();
    refreshSetup();
    if (!panel.hidden && !activeTool()) refresh();
    if (!session || session.original) return;
    const { color, width, opacity = 1 } = state.style;
    const colorChanged = session.color !== color;
    if (!colorChanged && session.width === width && session.opacity === opacity) return;
    session.color = color;
    session.width = width;
    session.opacity = opacity;
    if (colorChanged && session.preview.status === 'ready') {
      const draft = session;
      const { latex } = session.preview.value;
      const pending: MathPreview<MathPicture> = { status: 'pending' };
      draft.preview = pending;
      void options.picture(latex, draft.color).promise.then(
        (value) => {
          if (session === draft && draft.preview === pending) {
            draft.preview = { status: 'ready', value };
            refresh();
          }
        },
        () => {
          if (session === draft && draft.preview === pending) {
            draft.preview = { status: 'error', error: undefined };
            refresh();
          }
        },
      );
    }
    refresh();
  });
  return { begin, move, end, edit, refresh, position, discard, cancelTool, changeHistory };
}
