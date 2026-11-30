import type { ModelStatus } from './local-model';

const labels: Record<ModelStatus['phase'], string> = {
  checking: 'Проверяем хранилище…',
  missing: 'Модель не скачана',
  stored: 'Модель скачана',
  downloading: 'Скачиваем модель…',
  initializing: 'Запускаем модель…',
  ready: 'Модель готова к распознаванию',
  error: 'Модель недоступна',
  removing: 'Удаляем модель…',
};

function size(bytes: number) {
  return (bytes / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' МБ';
}

export function renderMathModelSettings(host: HTMLElement) {
  let disposed = false;
  let unsubscribe: (() => void) | undefined;
  const box = document.createElement('div');
  box.className = 'sd-general';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = labels.checking;
  const version = document.createElement('p');
  const storage = document.createElement('p');
  const actions = document.createElement('div');
  actions.className = 'math-input-actions math-model-settings-actions';
  const confirmation = document.createElement('div');
  confirmation.className = 'math-input-actions math-model-settings-actions';
  confirmation.hidden = true;
  const question = document.createElement('p');
  question.textContent = 'Удалить локальную модель? Формулы на досках и рукописные штрихи сохранятся.';
  confirmation.append(question);
  box.append(status, version, storage, actions, confirmation);
  host.append(box);

  function button(group: HTMLElement, label: string, action: () => void) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.addEventListener('click', action);
    group.append(control);
    return control;
  }

  void import('./local-model').then(
    (model) => {
      if (disposed) return;
      version.textContent = 'Версия: ' + model.modelVersion;
      const download = button(actions, 'Скачать', () => void model.prepareModel(true).catch(() => {}));
      const stop = button(actions, 'Отменить загрузку', () => model.cancelModel());
      const remove = button(actions, 'Удалить модель', () => {
        confirmation.hidden = false;
        keep.focus();
      });
      const keep = button(confirmation, 'Отмена', () => {
        confirmation.hidden = true;
        remove.focus();
      });
      button(confirmation, 'Удалить', () => {
        confirmation.hidden = true;
        void model.removeModel().catch(() => {});
      });
      unsubscribe = model.watchModel(({ phase, storedBytes, progress, message }) => {
        status.textContent =
          message ??
          (phase === 'downloading' && progress !== undefined
            ? 'Загрузка модели: ' + Math.floor(progress * 100) + '%'
            : labels[phase]);
        storage.textContent =
          storedBytes === undefined
            ? 'Размер загрузки: ' + size(model.modelBytes)
            : 'Сохранено: ' + size(storedBytes) + ' из ' + size(model.modelBytes);
        const busy = phase === 'downloading' || phase === 'initializing';
        download.hidden = phase !== 'missing' && phase !== 'error';
        download.textContent = phase === 'error' ? 'Повторить загрузку' : 'Скачать';
        stop.hidden = !busy;
        remove.hidden = busy || phase === 'removing' || phase === 'checking' || (phase === 'missing' && !storedBytes);
      });
      void model.inspectModelStorage();
    },
    () => {
      if (!disposed) status.textContent = 'Не удалось открыть настройки модели';
    },
  );

  return {
    dispose() {
      disposed = true;
      unsubscribe?.();
    },
  };
}
