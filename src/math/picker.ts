import { claimMenu, closeMenu, menuShown, openMenu, releaseMenu } from '../menu-motion';
import { morphHideTip } from '../morph-tooltip';
import { hideHeldTooltip } from '../tooltip';
import { clamp } from '../motion';
import { onChange, state } from '../state';

interface FormulaPickerOptions {
  canEdit: () => boolean;
  keyboard: () => void;
  handwritten: () => void;
}

export function createFormulaPicker(options: FormulaPickerOptions) {
  const panel = document.createElement('section');
  panel.id = 'formula-picker';
  panel.className = 'popup-menu formula-picker';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'formula-picker-title');
  panel.setAttribute('aria-describedby', 'formula-picker-description');
  panel.hidden = true;

  const title = document.createElement('h2');
  title.id = 'formula-picker-title';
  title.textContent = 'Добавить формулу';
  const description = document.createElement('p');
  description.id = 'formula-picker-description';
  description.textContent = 'Выберите удобный способ ввода';
  panel.append(title, description);

  let anchor: HTMLElement | undefined;
  let location: { project: string; page: string } | undefined;
  let revision = 0;
  let unwatch: (() => void) | undefined;

  function option(label: string, detail: string, sample: string, handwritten: boolean, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('strong');
    name.textContent = label;
    const example = document.createElement('span');
    example.className = 'formula-picker-example';
    example.setAttribute('aria-hidden', 'true');
    if (handwritten) {
      const ink = document.createElement('i');
      ink.textContent = 'x²';
      example.append(ink);
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 16 16');
      const path = document.createElementNS(icon.namespaceURI, 'path');
      path.setAttribute('d', 'M2 8h11m-4-4 4 4-4 4');
      icon.append(path);
      example.append(icon);
    }
    example.append(sample);
    const text = document.createElement('span');
    text.textContent = detail;
    button.append(name, example, text);
    button.addEventListener('click', () => {
      close(false, true);
      if (options.canEdit()) action();
    });
    panel.append(button);
    return button;
  }

  const keyboard = option(
    'Клавиатурный ввод',
    'Создавайте формулы с помощью обычной или виртуальной математической клавиатуры. Не требует скачивания модели.',
    '√(x² + 1)',
    false,
    options.keyboard,
  );
  const handwriting = option(
    'Рукописный ввод',
    'Пишите формулы мышью, пальцем или стилусом. Локальная модель преобразует рукописный ввод в математическое выражение.',
    'x²',
    true,
    options.handwritten,
  );
  const modelNote = document.createElement('small');
  handwriting.append(modelNote);
  document.body.append(panel);

  function position() {
    if (panel.hidden) return;
    const rect = anchor?.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const margin = 10;
    let x = rect ? rect.right + margin : (innerWidth - width) / 2;
    let y = rect ? rect.top : (innerHeight - height) / 2;
    if (rect && x + width + margin > innerWidth) {
      x = rect.left - width - margin;
      if (x < margin) {
        x = rect.left;
        y = rect.bottom + height + margin <= innerHeight ? rect.bottom + margin : rect.top - height - margin;
      }
    }
    panel.style.left = clamp(x, margin, Math.max(margin, innerWidth - width - margin)) + 'px';
    panel.style.top = clamp(y, margin, Math.max(margin, innerHeight - height - margin)) + 'px';
  }

  function close(restoreFocus: boolean, instant = !restoreFocus) {
    if (!menuShown(panel)) return;
    const target = anchor;
    anchor?.setAttribute('aria-expanded', 'false');
    anchor = location = undefined;
    revision++;
    unwatch?.();
    unwatch = undefined;
    panel.inert = true;
    releaseMenu('formula');
    closeMenu(panel, instant);
    if (restoreFocus) target?.focus();
  }

  function open(trigger?: HTMLElement) {
    if (state.view !== 'board' || !options.canEdit()) return;
    if (menuShown(panel)) return close(true);
    anchor =
      trigger ??
      document.querySelector<HTMLElement>(
        '#toolbar [data-tool="handwrittenMath"], #toolbar [data-tools~="handwrittenMath"]',
      ) ??
      undefined;
    location = { project: state.project.id, page: state.pageId };
    anchor?.setAttribute('aria-expanded', 'true');
    hideHeldTooltip();
    morphHideTip();
    claimMenu('formula', () => close(false));
    panel.inert = false;
    modelNote.textContent = 'Проверяем наличие модели…';
    openMenu(panel, { from: anchor ?? document.getElementById('toolbar') ?? panel, place: position });
    keyboard.focus({ preventScroll: true });
    const token = ++revision;
    void import('./local-model').then(
      (model) => {
        if (token !== revision) return;
        unwatch = model.watchModel(({ phase }) => {
          if (phase === 'checking') return;
          modelNote.textContent =
            phase === 'stored' || phase === 'ready'
              ? 'Доступно офлайн'
              : phase === 'downloading'
                ? 'Модель скачивается'
                : phase === 'initializing'
                  ? 'Модель запускается'
                  : phase === 'error'
                    ? 'Модель недоступна'
                    : 'Требуется однократное скачивание модели';
        });
        void model.inspectModelStorage();
      },
      () => {
        if (token === revision) modelNote.textContent = 'Хранилище модели недоступно';
      },
    );
  }

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      (document.activeElement === keyboard ? handwriting : keyboard).focus();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === keyboard ? handwriting : keyboard).focus();
    }
    event.stopPropagation();
  });
  window.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target;
      if (!menuShown(panel) || !(target instanceof Node) || panel.contains(target) || anchor?.contains(target)) return;
      close(false);
      if (target instanceof HTMLCanvasElement && target.id === 'board') {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    { capture: true },
  );
  window.addEventListener('resize', position);
  onChange(() => {
    if (
      location &&
      (state.view !== 'board' ||
        !options.canEdit() ||
        state.project.id !== location.project ||
        state.pageId !== location.page ||
        (anchor && !anchor.isConnected))
    )
      close(false);
  });

  return {
    open,
    escape() {
      if (!menuShown(panel)) return false;
      close(true);
      return true;
    },
  };
}
