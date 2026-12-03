import type { Pt } from '../types';
import { MAX_MATH_POINTS, MAX_MATH_STROKES } from './data';
import type { ModelStatus } from './local-model';
import { createMathModelPrompt } from './model-prompt';
import { createMathRecognition } from './recognition';

export function createHandwritingPad(options: {
  onExpression: (latex: string) => void;
  onCancel: () => void;
  onLayout: () => void;
}) {
  const el = document.createElement('div');
  el.className = 'plane-graph-handwriting';
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 240;
  canvas.setAttribute('aria-label', 'Поле для рукописной формулы');
  const context = canvas.getContext('2d')!;
  const status = document.createElement('p');
  status.className = 'plane-graph-status';
  status.setAttribute('role', 'status');
  const toolbar = document.createElement('div');
  toolbar.className = 'plane-graph-ink-footer';
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'plane-menu-button';
  clear.textContent = 'Очистить';
  toolbar.append(status, clear);

  let model: typeof import('./local-model') | undefined;
  let disconnect: (() => void) | undefined;
  let modelStatus: ModelStatus = { phase: 'checking' };
  let disposed = false;
  let requestedDownload = false;
  let pointer: number | undefined;
  let strokes: Pt[][] = [];
  let pointCount = 0;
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
  el.append(prompt.setup, canvas, toolbar);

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
        report('Распознано. Выражение можно исправить ниже.');
      } else if (preview.status === 'pending') report('Распознаём формулу…');
      else if (preview.status === 'error') report('Не удалось распознать формулу. Очистите поле или добавьте штрихи.');
      else if (preview.status === 'none') report('Формула не распознана. Добавьте штрихи или начните заново.');
      else report('Напишите формулу в поле.');
    },
  );

  function syncModel(next: ModelStatus) {
    modelStatus = next;
    prompt.sync(next, true);
    canvas.hidden = clear.hidden = next.phase !== 'ready';
    const waiting = next.phase === 'checking' || next.phase === 'stored' || next.phase === 'removing';
    if (next.phase === 'ready') {
      // После повторного запуска модели сохранённые в этой ПП штрихи можно распознать снова.
      if (pointer === undefined) recognition.schedule(strokes);
    } else {
      recognition.cancel();
      report(waiting ? 'Проверяем модель распознавания…' : '');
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
      if (!disposed) report('Не удалось загрузить распознавание формул.');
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
    clear.disabled = !strokes.length;
  }

  function point(event: PointerEvent): Pt {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
      p: event.pressure || 0.5,
    };
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (pointer !== undefined || event.button !== 0 || modelStatus.phase !== 'ready') return;
    if (pointCount >= MAX_MATH_POINTS || strokes.length >= MAX_MATH_STROKES) return;
    event.preventDefault();
    recognition.cancel();
    options.onExpression('');
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    strokes.push([point(event)]);
    pointCount++;
    report('');
    redraw();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer || pointCount >= MAX_MATH_POINTS) return;
    const stroke = strokes.at(-1)!;
    const next = point(event);
    const last = stroke.at(-1)!;
    if (Math.hypot(next.x - last.x, next.y - last.y) < 1.5) return;
    stroke.push(next);
    pointCount++;
    redraw();
  });
  function end(event: PointerEvent) {
    if (event.pointerId !== pointer) return;
    pointer = undefined;
    if (event.type !== 'pointerup') pointCount -= strokes.pop()!.length;
    redraw();
    recognition.schedule(strokes);
  }
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('lostpointercapture', end);
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  clear.addEventListener('click', () => {
    if (pointer !== undefined) return;
    strokes = [];
    pointCount = 0;
    options.onExpression('');
    redraw();
    recognition.schedule(strokes);
  });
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
