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
import { MAX_MATH_POINTS, MAX_MATH_STROKES, inkBounds, mathInkPoint } from './data';
import { mathLayer } from './layer';
import type { ModelStatus } from './local-model';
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
  strokes: Pt[][];
  active: Pt[] | null;
  preview: MathPreview<MathPicture>;
  points: number;
}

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
  let model: ModelStatus = { phase: 'checking' };
  let modelModule: typeof import('./local-model') | undefined;
  let observedModel = false;
  let wasActive = false;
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
  const download = button('Повторить загрузку', () => void startModel(true));
  const retry = button('Повторить', () => schedule());
  const stop = button('Отменить загрузку', () => {
    modelModule?.cancelModel();
    cancelTool();
  });
  actions.append(clear, retry, download, stop, convert, cancel);
  panel.append(previewNode, status, actions);
  canvas.parentElement!.append(panel);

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

  function position(cam = state.camera) {
    if (!setup.hidden) {
      const toolbar = document.getElementById('toolbar');
      const anchor = toolbar?.querySelector('[data-tool="handwrittenMath"], [data-tools~="handwrittenMath"]');
      const rect = anchor?.getBoundingClientRect();
      const margin = 10;
      const width = setup.offsetWidth;
      const height = setup.offsetHeight;
      const right = rect ? rect.right + margin : (innerWidth - width) / 2;
      const x = rect && right + width + margin > innerWidth ? rect.left - width - margin : right;
      const y = rect?.top ?? (innerHeight - height) / 2;
      setup.style.left = clamp(x, margin, Math.max(margin, innerWidth - width - margin)) + 'px';
      setup.style.top = clamp(y, margin, Math.max(margin, innerHeight - height - margin)) + 'px';
    }
    if (panel.hidden) return;
    const bounds = mathLayer.current?.bounds;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const panelWidth = panel.offsetWidth;
    const panelHeight = panel.offsetHeight;
    const margin = 10;
    const x = bounds ? (bounds.x0 + (bounds.x1 - bounds.x0) / 2 - cam.x) * cam.zoom : width / 2;
    const pad = 16 + ((session?.width ?? 0) * cam.zoom) / 2;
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
    if (!animationEl) mathLayer.current = draft && bounds ? { ...draft, bounds } : null;
    const active = activeTool();
    const phase = model.phase;
    const loading = phase === 'downloading' || phase === 'initializing';
    const showSetup = active && phase === 'missing';
    if (showSetup === setup.hidden) {
      setup.hidden = !showSetup;
      if (showSetup) setupCancel.focus({ preventScroll: true });
    }
    const canShow = active && !showSetup && (bounds !== null || !!draft?.original || loading || phase === 'error');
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
      convert.disabled = !picture || !!draft?.active;
      clear.disabled = !bounds;
      clear.hidden = !draft;
      convert.hidden = !draft;
      download.hidden = phase !== 'error';
      stop.hidden = !loading;
      cancel.hidden = loading;
      retry.hidden = preview?.status !== 'error' || phase !== 'ready';
      const text =
        phase === 'downloading'
          ? model.progress === undefined
            ? 'Загрузка модели…'
            : 'Загрузка модели: ' + Math.floor(model.progress * 100) + '%'
          : phase === 'initializing'
            ? 'Запуск модели…'
            : phase === 'error'
              ? (model.message ?? 'Не удалось подготовить модель распознавания')
              : preview?.status === 'pending'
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
    if (!modelModule) {
      await inspectModel();
      return;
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
    if (originalId && state.hideElId === originalId) {
      state.hideElId = null;
      update();
    }
    refresh();
    return true;
  }

  function clearAll() {
    if (!session) return;
    recognition.cancel();
    session.strokes = [];
    session.active = null;
    session.points = 0;
    session.preview = { status: 'empty' };
    refresh();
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
    if (!draft || draft.active || draft.preview.status !== 'ready' || !activeTool() || !stillCurrent(draft)) return;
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

  function begin(point: Pt) {
    if (!activeTool() || model.phase === 'missing') return false;
    finishAnimation();
    session ??= {
      project: state.project.id,
      page: state.pageId,
      color: state.style.color,
      width: state.style.width,
      opacity: state.style.opacity ?? 1,
      strokes: [],
      active: null,
      points: 0,
      preview: { status: 'empty' },
    };
    if (session.strokes.length >= MAX_MATH_STROKES || session.points >= MAX_MATH_POINTS) return false;
    recognition.cancel();
    session.preview = { status: 'empty' };
    session.active = [point];
    refresh();
    return true;
  }

  function move(point: Pt) {
    const draft = session;
    if (!draft?.active || draft.points + draft.active.length >= MAX_MATH_POINTS) return;
    const prev = draft.active[draft.active.length - 1];
    if (Math.hypot(point.x - prev.x, point.y - prev.y) * state.camera.zoom < 0.75) return;
    draft.active.push(point);
  }

  function end(keep: boolean) {
    if (!session?.active) return;
    if (keep) {
      session.points += session.active.length;
      session.strokes.push(session.active);
    }
    session.active = null;
    schedule();
    refresh();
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
      strokes,
      active: null,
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
    const active = activeTool();
    if (session && (!active || !stillCurrent(session))) discard();
    const entered = active && !wasActive;
    if (active !== wasActive) {
      wasActive = active;
      refresh();
    }
    if (entered) void inspectModel();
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
  return { begin, move, end, edit, refresh, position, discard, cancelTool };
}
