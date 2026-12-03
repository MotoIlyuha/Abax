import type { ModelStatus } from './local-model';

export function createMathModelPrompt(actions: { download: () => void; close: () => void; stop: () => void }) {
  const setup = document.createElement('section');
  setup.className = 'math-model-popup';
  setup.hidden = true;
  const title = document.createElement('h2');
  title.textContent = 'Рукописные формулы используют локальную модель для распознавания. Скачать модель?';
  const storage = document.createElement('p');
  const desktop = !!(window as Window & { doskaAPI?: { mathModelStatus?: unknown } }).doskaAPI?.mathModelStatus;
  storage.textContent =
    'Модель будет скачана один раз и будет храниться ' +
    (desktop ? 'в папке данных Abax (Doska/math-model).' : 'в локальном хранилище браузера (IndexedDB).');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const controls = document.createElement('div');
  controls.className = 'math-input-actions';
  function button(label: string, action: () => void) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.addEventListener('click', action);
    controls.append(control);
    return control;
  }
  const download = button('Скачать', actions.download);
  download.className = 'math-convert';
  const cancel = button('Отмена', actions.close);
  const stop = button('Отменить загрузку', actions.stop);
  setup.append(title, storage, status, controls);

  function sync(model: ModelStatus, active: boolean) {
    const phase = model.phase;
    const busy = phase === 'downloading' || phase === 'initializing';
    setup.hidden = !active || (phase !== 'missing' && phase !== 'error' && !busy);
    if (setup.hidden) return;
    const text =
      phase === 'downloading'
        ? model.progress === undefined
          ? 'Загрузка модели…'
          : 'Загрузка модели: ' + Math.floor(model.progress * 100) + '%'
        : phase === 'initializing'
          ? 'Запуск модели…'
          : phase === 'error'
            ? (model.message ?? 'Не удалось подготовить модель распознавания.')
            : '';
    if (status.textContent !== text) status.textContent = text;
    status.hidden = !text;
    download.hidden = cancel.hidden = busy;
    stop.hidden = !busy;
  }

  return { setup, title, storage, sync };
}
