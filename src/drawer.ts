import { reduceMotion, uiAnimOff } from './motion';
import { attachOverlayScroll } from './overlay-scroll';

export interface DrawerOptions {
  label: string;
  scrollArea: HTMLElement;
  returnFocus?: HTMLElement;
  /** Запрос закрытия с фона, по Escape или жестом. Владелец вызывает close(). */
  onDismiss: () => void;
  onEscape?: () => void;
  onClosed?: () => void;
}

export interface Drawer {
  /** Обновляет ползунок после изменения содержимого панели. */
  syncScroll: () => void;
  /** Повторный вызов с instant завершает уже начатое закрытие. */
  close: (instant?: boolean) => void;
}

/** Монтирует нижнюю панель с заданным содержимым и отдельной областью прокрутки. */
export function openDrawer(panel: HTMLElement, options: DrawerOptions): Drawer {
  const { scrollArea, onDismiss } = options;
  const returnFocus = options.returnFocus ?? document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  panel.classList.add('drawer');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', options.label);
  panel.tabIndex = -1;
  panel.dataset.ownKeys = '';
  scrollArea.classList.add('drawer-scroll');
  const scroll = attachOverlayScroll(scrollArea, { axis: 'y', host: panel });

  const events = new AbortController();
  const { signal } = events;
  let start: Touch | null = null;
  let dragging = false;
  let distance = 0;
  let closing = false;
  let finished = false;
  let timer: number | undefined;

  function finish(): void {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    panel.removeEventListener('animationend', onAnimationEnd);
    scroll.destroy();
    panel.remove();
    backdrop.remove();
    panel.inert = false;
    panel.classList.remove('drawer-closing');
    panel.style.removeProperty('--drawer-close-start');
    options.onClosed?.();
  }

  function onAnimationEnd(event: AnimationEvent): void {
    if (event.target === panel && event.animationName === 'drawer-out') finish();
  }

  function close(instant = false): void {
    if (finished) return;
    if (closing) {
      if (instant) finish();
      return;
    }
    closing = true;
    const active = document.activeElement;
    const restoreFocus = active === document.body || panel.contains(active);
    events.abort();
    panel.style.removeProperty('translate');
    panel.inert = true;
    if (restoreFocus && returnFocus instanceof HTMLElement && returnFocus.isConnected) {
      returnFocus.focus({ preventScroll: true });
    }
    if (instant || uiAnimOff() || reduceMotion() || document.body.classList.contains('no-motion')) {
      finish();
      return;
    }
    panel.classList.add('drawer-closing');
    panel.addEventListener('animationend', onAnimationEnd);
    timer = window.setTimeout(finish, 250);
  }

  backdrop.addEventListener('pointerdown', event => event.stopPropagation());
  backdrop.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    if (!closing) onDismiss();
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      (options.onEscape ?? onDismiss)();
      return;
    }
    if (event.key !== 'Tab') return;
    const stops = [...panel.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]',
    )].filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length);
    const first = stops[0] ?? panel;
    const last = stops.at(-1) ?? panel;
    if (document.activeElement === panel || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll: true });
    }
  }, { capture: true, signal });

  function resetGesture(): void {
    start = null;
    dragging = false;
    distance = 0;
    panel.style.removeProperty('translate');
  }

  scrollArea.addEventListener('touchstart', event => {
    resetGesture();
    if (event.touches.length === 1) start = event.touches[0];
  }, { passive: true, signal });
  scrollArea.addEventListener('touchmove', event => {
    if (event.defaultPrevented) { resetGesture(); return; }
    if (!start || event.touches.length !== 1) { resetGesture(); return; }
    const touch = event.touches[0];
    if (!dragging && scrollArea.scrollTop > 0) {
      start = touch;
      return;
    }
    const dy = touch.clientY - start.clientY;
    const dx = touch.clientX - start.clientX;
    if (!dragging && (dy <= 8 || dy <= Math.abs(dx))) return;
    dragging = true;
    distance = Math.max(0, dy);
    if (event.cancelable) event.preventDefault();
    panel.style.translate = `0 ${distance}px`;
  }, { passive: false, signal });
  scrollArea.addEventListener('touchend', () => {
    const dismiss = dragging && distance >= 90;
    if (dismiss) panel.style.setProperty('--drawer-close-start', `${distance}px`);
    resetGesture();
    if (dismiss) onDismiss();
  }, { signal });
  scrollArea.addEventListener('touchcancel', resetGesture, { signal });

  document.body.append(backdrop, panel);
  panel.focus({ preventScroll: true });
  scroll.sync();
  return { close, syncScroll: scroll.sync };
}
