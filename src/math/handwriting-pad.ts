import { distToSeg } from '../geom';
import { ICONS, TOOL_ICONS } from '../icons';
import type { Pt } from '../types';
import { MAX_MATH_POINTS, MAX_MATH_STROKES } from './data';
import type { ModelStatus } from './local-model';
import { createMathModelPrompt } from './model-prompt';
import { createMathRecognition } from './recognition';

const HISTORY_LIMIT = 32;

export function createHandwritingPad(options: {
  onExpression: (latex: string) => void;
  onCancel: () => void;
  onLayout: () => void;
}) {
  const el = document.createElement('div');
  el.className = 'plane-graph-handwriting';
  const surface = document.createElement('div');
  surface.className = 'plane-graph-ink-surface';
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 240;
  canvas.setAttribute('aria-label', 'Поле для рукописной формулы');
  const context = canvas.getContext('2d')!;
  const status = document.createElement('p');
  status.className = 'plane-graph-status';
  status.setAttribute('role', 'status');
  const footer = document.createElement('div');
  footer.className = 'plane-graph-ink-footer';
  const toolbar = document.createElement('div');
  toolbar.className = 'plane-graph-ink-tools';
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', 'Инструменты рукописного ввода');

  function control(label: string, icon: string, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'plane-graph-icon';
    button.innerHTML = icon;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', action);
    toolbar.append(button);
    return button;
  }

  type Ink = Pt[][];
  const previous: Ink[] = [];
  const following: Ink[] = [];
  let strokes: Ink = [];
  let gesture: { pointer: number; before: Ink; last: Pt; stroke?: Pt[] } | undefined;
  let tool: 'pen' | 'eraser' = 'pen';
  let model: typeof import('./local-model') | undefined;
  let disconnect: (() => void) | undefined;
  let modelStatus: ModelStatus = { phase: 'checking' };
  let disposed = false;
  let requestedDownload = false;
  const pen = control('Карандаш', ICONS.pen, () => chooseTool('pen'));
  const eraser = control('Ластик', TOOL_ICONS.eraser, () => chooseTool('eraser'));
  const undo = control('Отменить действие', ICONS.undo, () => restore(previous, following));
  const redo = control('Повторить действие', ICONS.redo, () => restore(following, previous));
  const clear = control('Очистить', ICONS.trash, () => {
    if (gesture || !strokes.length) return;
    remember(strokes);
    strokes = [];
    done();
  });

  function chooseTool(next: typeof tool) {
    if (gesture) return;
    tool = next;
    pen.setAttribute('aria-pressed', String(tool === 'pen'));
    eraser.setAttribute('aria-pressed', String(tool === 'eraser'));
    canvas.classList.toggle('plane-graph-ink-eraser', tool === 'eraser');
  }

  const prompt = createMathModelPrompt({
    download: () => {
      requestedDownload = true;
      void model?.prepareModel(true).catch(() => {});
    },
    close: options.onCancel,
    stop: () => {
      model?.cancelModel();
      options.onCancel();
    },
  });
  footer.append(status, toolbar);
  surface.append(canvas, footer);
  el.append(prompt.setup, surface);

  function report(message: string) {
    status.textContent = message;
    status.hidden = !message;
    options.onLayout();
  }

  const recognition = createMathRecognition(
    { recognize: (ink, signal) => model!.localMathRecognizer.recognize(ink, signal) },
    async (latex) => latex,
    (preview) => {
      if (preview.status === 'ready') {
        options.onExpression(preview.value);
        report('Формула подставлена в поле ввода.');
      } else if (preview.status === 'pending') report('Распознаём формулу…');
      else if (preview.status === 'error') report('Не удалось распознать формулу. Очистите поле или добавьте штрихи.');
      else if (preview.status === 'none') report('Формула не распознана. Добавьте штрихи или начните заново.');
      else report('Напишите формулу в поле.');
    },
  );

  function syncModel(next: ModelStatus) {
    modelStatus = next;
    prompt.sync(next, true);
    surface.hidden = next.phase !== 'ready';
    if (next.phase === 'ready') {
      if (!gesture) recognition.schedule(strokes);
    } else {
      recognition.cancel();
      options.onLayout();
    }
    if (next.phase === 'stored') void model?.prepareModel(false).catch(() => {});
  }

  void import('./local-model').then(
    (module) => {
      if (disposed) return;
      model = module;
      disconnect = module.watchModel(syncModel);
      void module.inspectModelStorage();
    },
    () => {
      if (!disposed) {
        surface.hidden = true;
        const error = document.createElement('p');
        error.className = 'plane-graph-status plane-graph-error';
        error.setAttribute('role', 'status');
        error.textContent = 'Не удалось загрузить распознавание формул.';
        el.replaceChildren(error);
        options.onLayout();
      }
    },
  );

  function redraw() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = context.fillStyle = getComputedStyle(canvas).color;
    context.lineWidth = 5;
    context.lineJoin = context.lineCap = 'round';
    for (const stroke of strokes) {
      const first = stroke[0];
      context.beginPath();
      if (stroke.length === 1) {
        context.arc(first.x, first.y, context.lineWidth / 2, 0, Math.PI * 2);
        context.fill();
      } else {
        context.moveTo(first.x, first.y);
        for (const p of stroke) context.lineTo(p.x, p.y);
        context.stroke();
      }
    }
    undo.disabled = !previous.length || !!gesture;
    redo.disabled = !following.length || !!gesture;
    clear.disabled = !strokes.length || !!gesture;
  }

  function remember(before: Ink) {
    previous.push(before);
    if (previous.length > HISTORY_LIMIT) previous.shift();
    following.length = 0;
  }

  function done() {
    redraw();
    if (!strokes.length) options.onExpression('');
    if (modelStatus.phase === 'ready') recognition.schedule(strokes);
  }

  function restore(from: Ink[], to: Ink[]) {
    if (gesture) return;
    const next = from.pop();
    if (!next) return;
    to.push(strokes);
    strokes = next;
    done();
  }

  function point(event: PointerEvent): Pt {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
      p: event.pressure || 0.5,
    };
  }

  let pointCount = 0;
  function erase(from: Pt, to: Pt) {
    const radius = (8 * canvas.width) / Math.max(1, canvas.clientWidth) + context.lineWidth / 2;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / radius));
    const remaining = strokes.filter(
      (stroke) =>
        !stroke.some((p, index) => {
          const prior = stroke[Math.max(0, index - 1)];
          for (let step = 1; step <= steps; step++) {
            const x = from.x + ((to.x - from.x) * step) / steps;
            const y = from.y + ((to.y - from.y) * step) / steps;
            if (distToSeg(x, y, prior.x, prior.y, p.x, p.y) <= radius) return true;
          }
          return false;
        }),
    );
    if (remaining.length !== strokes.length) strokes = remaining;
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (gesture || event.button !== 0 || modelStatus.phase !== 'ready') return;
    pointCount = strokes.reduce((count, stroke) => count + stroke.length, 0);
    if (tool === 'pen' && (pointCount >= MAX_MATH_POINTS || strokes.length >= MAX_MATH_STROKES)) return;
    event.preventDefault();
    recognition.cancel();
    const next = point(event);
    gesture = { pointer: event.pointerId, before: strokes, last: next };
    canvas.setPointerCapture(event.pointerId);
    if (tool === 'pen') {
      gesture.stroke = [next];
      strokes = [...strokes, gesture.stroke];
      pointCount++;
    } else erase(next, next);
    redraw();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== gesture?.pointer) return;
    const next = point(event);
    if (gesture.stroke) {
      if (pointCount >= MAX_MATH_POINTS || Math.hypot(next.x - gesture.last.x, next.y - gesture.last.y) < 1.5) return;
      gesture.stroke.push(next);
      pointCount++;
    } else erase(gesture.last, next);
    gesture.last = next;
    redraw();
  });
  function end(event: PointerEvent) {
    if (event.pointerId !== gesture?.pointer) return;
    if (event.type !== 'pointerup') strokes = gesture.before;
    else if (strokes !== gesture.before) remember(gesture.before);
    gesture = undefined;
    done();
  }
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  chooseTool('pen');
  syncModel(modelStatus);
  redraw();

  return {
    el,
    dispose() {
      disposed = true;
      disconnect?.();
      recognition.cancel();
      if (requestedDownload && (modelStatus.phase === 'downloading' || modelStatus.phase === 'initializing'))
        model?.cancelModel();
    },
  };
}
