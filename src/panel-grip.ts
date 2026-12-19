import { DEFAULT_BAR_SELECTORS } from './floating-bounds';
import { dismissControlTooltip, scheduleControlTooltip, showHeldTooltip } from './tooltip';

const TITLE_HINT = 'Нажмите на заголовок, чтобы панель можно было перетащить';
const GRIP_HINT = 'Потяните за ручку, чтобы переместить панель. Нажмите, чтобы вернуть на место';
const TOUCH_HINT_KEY = 'abax.panel-grip-touch-hint';
let touchHintShown = false;
let touchInput = false;

interface GripOptions {
  panel: HTMLElement;
  title: string;
  detached: () => boolean;
  move: (left: number, top: number) => void;
  dock: () => void;
}

export function createPanelGrip({ panel, title, detached, move, dock }: GripOptions): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'ctx-bar panel-grip-bar';
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'panel-grip';
  grip.dataset.tipSide = 'top';
  const label = document.createElement('span');
  label.textContent = title;
  grip.append(label);
  bar.append(grip);

  let revealed = false;
  let hovered = false;
  let timer = 0;
  let hintTimer = 0;
  let drag: { id: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null;
  let suppressClick = false;

  function sync() {
    const fits = label.scrollWidth <= grip.clientWidth - 8;
    const showTitle = !!title && fits && !revealed && !detached();
    grip.classList.toggle('shows-title', showTitle);
    const hint = showTitle ? TITLE_HINT : GRIP_HINT;
    if (grip.dataset.tip && grip.dataset.tip !== hint) {
      dismissControlTooltip(grip);
      if (hovered) scheduleControlTooltip(grip, showTitle ? 450 : 1400);
    }
    grip.dataset.tip = hint;
    grip.dataset.tipDelay = showTitle ? '' : '1400';
    grip.setAttribute('aria-label', showTitle ? title + '. ' + TITLE_HINT : 'Вернуть панель на место');
    if (!showTitle && !touchHintShown && touchInput && panel.getBoundingClientRect().width) {
      touchHintShown = true;
      try {
        localStorage.setItem(TOUCH_HINT_KEY, '1');
      } catch {
        /* Хранилище недоступно. */
      }
      grip.dataset.tip = 'Потяните за ручку, чтобы переместить панель. Коснитесь, чтобы вернуть на место';
      showHeldTooltip(grip, grip, 'top');
      grip.dataset.tip = hint;
      clearTimeout(hintTimer);
      hintTimer = window.setTimeout(() => dismissControlTooltip(grip), 4000);
    }
  }

  function scheduleTitle() {
    clearTimeout(timer);
    if (!revealed || detached() || hovered || grip.matches(':focus-visible') || drag) return;
    timer = window.setTimeout(() => {
      revealed = false;
      sync();
    }, 2000);
  }

  grip.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return;
    hovered = true;
    scheduleTitle();
  });
  grip.addEventListener('pointerleave', () => {
    hovered = false;
    scheduleTitle();
  });
  grip.addEventListener('focus', scheduleTitle);
  grip.addEventListener('blur', () => queueMicrotask(scheduleTitle));
  grip.addEventListener('pointerdown', (event) => {
    suppressClick = false;
    if (event.button !== 0 || !event.isPrimary || grip.classList.contains('shows-title')) return;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: panel.offsetLeft,
      top: panel.offsetTop,
      moved: false,
    };
    grip.setPointerCapture(event.pointerId);
    scheduleTitle();
  });
  grip.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    move(drag.left + dx, drag.top + dy);
    sync();
  });
  grip.addEventListener('lostpointercapture', () => {
    suppressClick = !!drag?.moved;
    drag = null;
    scheduleTitle();
  });
  grip.addEventListener('pointerup', (event) => {
    if (drag?.id === event.pointerId) suppressClick = drag.moved;
  });
  grip.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) grip.click();
  });
  grip.addEventListener('click', (event) => {
    if (suppressClick && event.detail) return;
    if (grip.classList.contains('shows-title')) {
      revealed = true;
      sync();
    } else if (detached()) {
      revealed = false;
      dock();
      sync();
    }
    scheduleTitle();
  });

  // Меню выделения может пересобирать панель; наблюдаем только пока ручка подключена.
  const observer = new ResizeObserver(sync);
  observer.observe(grip);
  const lifecycle = new MutationObserver(() => {
    if (bar.isConnected) return;
    lifecycle.disconnect();
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(hintTimer);
    dismissControlTooltip(grip);
  });
  queueMicrotask(() => {
    if (!bar.isConnected) {
      observer.disconnect();
      return;
    }
    lifecycle.observe(panel, { childList: true });
    lifecycle.observe(panel.parentElement!, { childList: true });
    sync();
  });
  return bar;
}

export function initPanelGrips(): void {
  try {
    touchHintShown = localStorage.getItem(TOUCH_HINT_KEY) === '1';
  } catch {
    /* Подсказка действует в этой сессии. */
  }
  document.addEventListener(
    'pointerdown',
    (event) => {
      touchInput = event.pointerType === 'touch';
    },
    true,
  );
}

interface FreeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function subtract(rect: FreeRect, obstacle: FreeRect): FreeRect[] {
  if (
    rect.left >= obstacle.right ||
    rect.right <= obstacle.left ||
    rect.top >= obstacle.bottom ||
    rect.bottom <= obstacle.top
  )
    return [rect];
  return [
    { ...rect, right: Math.min(rect.right, obstacle.left) },
    { ...rect, left: Math.max(rect.left, obstacle.right) },
    { ...rect, bottom: Math.min(rect.bottom, obstacle.top) },
    { ...rect, top: Math.max(rect.top, obstacle.bottom) },
  ].filter((area) => area.right > area.left && area.bottom > area.top);
}

/** Подбирает ближайшее положение панели вне защищённых участков доски. */
export function placeFloatingPanel(panel: HTMLElement, wrap: HTMLElement, left: number, top: number): void {
  const margin = 8;
  const bounds = wrap.getBoundingClientRect();
  let areas: FreeRect[] = [{ left: margin, top: margin, right: bounds.width - margin, bottom: bounds.height - margin }];
  for (const obstacle of document.querySelectorAll(DEFAULT_BAR_SELECTORS.join(', '))) {
    if (panel.contains(obstacle) || !obstacle.getClientRects().length) continue;
    const box = obstacle.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    areas = areas.flatMap((area) =>
      subtract(area, {
        left: box.left - bounds.left - margin,
        top: box.top - bounds.top - margin,
        right: box.right - bounds.left + margin,
        bottom: box.bottom - bounds.top + margin,
      }),
    );
  }
  const internal = panel.querySelector<HTMLElement>('.ctx-scroll');
  const natural = internal
    ? panel.offsetHeight + internal.scrollHeight - internal.clientHeight
    : panel.offsetHeight + panel.scrollHeight - panel.clientHeight;
  let width = panel.offsetWidth;
  const widest = Math.max(
    0,
    ...areas.filter((area) => area.bottom - area.top >= 48).map((area) => area.right - area.left),
  );
  if (widest && width > widest) {
    panel.style.maxWidth = widest + 'px';
    width = panel.offsetWidth;
  }
  const fitting = areas.filter((area) => area.right - area.left >= width && area.bottom - area.top >= 48);
  const full = fitting.filter((area) => area.bottom - area.top >= natural);
  const candidates = full.length ? full : fitting;
  let best: { x: number; y: number; height: number; distance: number } | undefined;
  for (const area of candidates) {
    const height = area.bottom - area.top;
    const x = Math.max(area.left, Math.min(left, area.right - width));
    const y = Math.max(area.top, Math.min(top, area.bottom - Math.min(natural, height)));
    const distance = Math.hypot(x - left, y - top);
    if (!best || distance < best.distance) best = { x, y, height, distance };
  }
  if (!best) return;
  panel.style.maxHeight = best.height + 'px';
  panel.style.left = best.x + 'px';
  panel.style.top = best.y + 'px';
}
