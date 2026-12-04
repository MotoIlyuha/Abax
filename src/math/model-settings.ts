import { createSpoiler } from '../spoiler';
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

const formatMegabytes = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

function size(bytes: number) {
  return formatMegabytes.format(bytes / 1_000_000) + '\u00a0МБ';
}

const localResources = [renderMathModelResource];

export function renderLocalResourceSettings(host: HTMLElement) {
  const box = document.createElement('div');
  box.className = 'sd-local-resources';
  const subtitle = document.createElement('p');
  subtitle.className = 'sd-local-resources-subtitle';
  subtitle.textContent = 'Дополнительные ресурсы, хранящиеся на вашем устройстве';
  const resources = document.createElement('div');
  resources.className = 'sd-local-resources-list';
  const total = document.createElement('p');
  total.className = 'sd-local-resources-total';
  const totalSize = document.createElement('strong');
  totalSize.textContent = '…';
  total.append('Всего скачано', totalSize);
  box.append(subtitle, resources, total);
  host.append(box);

  const stored = new Map<(typeof localResources)[number], number | undefined>();
  const dispose = localResources.map((render) =>
    render(resources, (bytes) => {
      stored.set(render, bytes);
      if (stored.size < localResources.length) return;
      const sizes = [...stored.values()];
      totalSize.textContent = sizes.some((value) => value === undefined)
        ? 'Объём неизвестен'
        : size(sizes.reduce<number>((sum, value) => sum + (value ?? 0), 0));
    }),
  );

  return { dispose: () => dispose.forEach((cleanup) => cleanup()) };
}

function renderMathModelResource(host: HTMLElement, onStoredBytes: (bytes: number | undefined) => void) {
  let disposed = false;
  let unsubscribe: (() => void) | undefined;
  const card = document.createElement('section');
  card.className = 'sd-local-resource';
  card.setAttribute('aria-labelledby', 'sd-math-model-title');

  const header = document.createElement('div');
  header.className = 'sd-local-resource-header';
  const copy = document.createElement('div');
  const title = document.createElement('h3');
  title.id = 'sd-math-model-title';
  title.textContent = 'Распознавание рукописных формул';
  const modelInfo = document.createElement('p');
  modelInfo.className = 'sd-local-resource-meta';
  modelInfo.textContent = 'UniMERNet';
  const status = document.createElement('p');
  status.className = 'sd-local-resource-status';
  status.tabIndex = -1;
  status.setAttribute('role', 'status');
  status.textContent = labels.checking;
  copy.append(title, modelInfo, status);

  const actions = document.createElement('div');
  actions.className = 'sd-local-resource-actions';
  header.append(copy, actions);

  const progressRow = document.createElement('div');
  progressRow.className = 'sd-local-resource-progress';
  progressRow.hidden = true;
  const bar = document.createElement('progress');
  bar.max = 100;
  bar.setAttribute('aria-label', 'Загрузка модели UniMERNet');
  const percent = document.createElement('span');
  percent.setAttribute('aria-hidden', 'true');
  progressRow.append(bar, percent);

  const confirmation = document.createElement('div');
  confirmation.className = 'sd-local-resource-confirmation';
  confirmation.hidden = true;
  const question = document.createElement('p');
  question.textContent = 'Удалить локальную модель? Формулы на досках и рукописные штрихи сохранятся.';
  const confirmationActions = document.createElement('div');
  confirmationActions.className = 'sd-local-resource-actions';
  confirmation.append(question, confirmationActions);

  card.append(header, progressRow, confirmation);
  host.append(card);

  function button(group: HTMLElement, label: string, action: () => void) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'sd-btn';
    control.textContent = label;
    control.addEventListener('click', action);
    group.append(control);
    return control;
  }

  void import('./local-model').then(
    (model) => {
      if (disposed) return;
      modelInfo.textContent = 'UniMERNet · ' + size(model.modelBytes);
      const version = document.createElement('p');
      version.append('Хеш версии: ');
      const hash = document.createElement('code');
      hash.textContent = model.modelVersion;
      version.append(hash);
      const details = createSpoiler({
        className: 'sd-local-resource-details',
        summary: 'Техническая информация',
        content: version,
      });
      details.querySelector('summary')!.tabIndex = 0;
      card.append(details);

      const download = button(actions, 'Скачать', () => void model.prepareModel(true).catch(() => {}));
      download.classList.add('sd-local-resource-download');
      const stop = button(actions, 'Отменить загрузку', () => model.cancelModel());
      const remove = button(actions, 'Удалить модель', () => {
        actions.hidden = true;
        confirmation.hidden = false;
        keep.focus();
      });
      const keep = button(confirmationActions, 'Отмена', () => {
        confirmation.hidden = true;
        actions.hidden = false;
        remove.focus();
      });
      const confirmRemoval = button(confirmationActions, 'Удалить', () => {
        status.focus();
        confirmation.hidden = true;
        actions.hidden = false;
        void model.removeModel().catch(() => {});
      });
      confirmRemoval.classList.add('sd-local-resource-delete');
      unsubscribe = model.watchModel(({ phase, storedBytes, progress, message }) => {
        const focused = document.activeElement;
        const text = message ?? labels[phase];
        if (status.textContent !== text) status.textContent = text;
        status.classList.toggle('is-error', phase === 'error');
        if (phase !== 'checking' && phase !== 'removing') onStoredBytes(storedBytes);

        const busy = phase === 'downloading' || phase === 'initializing';
        const canRemove =
          phase === 'stored' ||
          phase === 'ready' ||
          (phase === 'error' && storedBytes === undefined) ||
          (!busy && phase !== 'removing' && Boolean(storedBytes));
        download.hidden = phase !== 'missing' && phase !== 'error';
        download.textContent = phase === 'error' ? 'Повторить загрузку' : 'Скачать';
        stop.hidden = !busy;
        remove.hidden = !canRemove;
        if (!canRemove && !confirmation.hidden) {
          confirmation.hidden = true;
          actions.hidden = false;
        }

        progressRow.hidden = phase !== 'downloading';
        if (progress === undefined) {
          bar.removeAttribute('value');
          percent.textContent = '';
        } else {
          bar.value = Math.floor(progress * 100);
          percent.textContent = bar.value + '%';
        }

        if (focused && card.contains(focused) && focused.closest('[hidden]')) {
          (actions.querySelector<HTMLButtonElement>('button:not([hidden])') ?? status).focus();
        }
      });
      void model.inspectModelStorage();
    },
    () => {
      if (disposed) return;
      status.textContent = 'Не удалось открыть настройки модели';
      status.classList.add('is-error');
      onStoredBytes(undefined);
    },
  );

  return () => {
    disposed = true;
    unsubscribe?.();
  };
}
