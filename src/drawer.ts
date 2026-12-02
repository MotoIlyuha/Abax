import { reduceMotion, uiAnimOff } from './motion';
import { attachOverlayScroll } from './overlay-scroll';

export interface DrawerOptions {
  label: string;
  side?: 'left' | 'right';
  scrollArea?: HTMLElement;
  background?: readonly HTMLElement[];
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
  close: (instant?: boolean, restoreFocus?: boolean) => void;
}

/** Монтирует панель с подложкой и управлением фокусом. */
export function openDrawer(panel: HTMLElement, options: DrawerOptions): Drawer {
  const { side, scrollArea, onDismiss } = options;
  const background = options.background?.filter(el => !el.inert) ?? [];
  const previous = new Map(
    (side ? ['role', 'aria-modal', 'aria-label', 'tabindex', 'data-own-keys'] : [])
      .map(name => [name, panel.getAttribute(name)]),
  );
  const returnFocus = options.returnFocus ?? document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  panel.classList.add('drawer');
  if (side) panel.classList.add(`drawer-${side}`);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', options.label);
  panel.tabIndex = -1;
  panel.dataset.ownKeys = '';
  const gestureArea = side ? undefined : scrollArea;
  scrollArea?.classList.add('drawer-scroll');
  const scroll = scrollArea && attachOverlayScroll(scrollArea, { axis: 'y', host: panel });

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
    scroll?.destroy();
    if (side) {
      panel.classList.remove('drawer', `drawer-${side}`);
      for (const [name, value] of previous) {
        if (value === null) panel.removeAttribute(name);
        else panel.setAttribute(name, value);
      }
    } else panel.remove();
    backdrop.remove();
    panel.inert = false;
    panel.classList.remove('drawer-closing');
    panel.style.removeProperty('--drawer-close-start');
    options.onClosed?.();
  }

  function onAnimationEnd(event: AnimationEvent): void {
    if (event.target === panel && event.animationName === (side ? 'drawer-side-out' : 'drawer-out')) finish();
  }

  function close(instant = false, focus = true): void {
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
    for (const el of background) el.inert = false;
    if (focus && restoreFocus && returnFocus instanceof HTMLElement && returnFocus.isConnected) {
      returnFocus.focus({ preventScroll: true });
    }
    if (instant || uiAnimOff() || reduceMotion() || (!side && document.body.classList.contains('no-motion'))) {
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
    if (!side && event.key === 'Escape') {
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
  if (side) {
    panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      (options.onEscape ?? onDismiss)();
    }, { signal });
  }

  function resetGesture(): void {
    start = null;
    dragging = false;
    distance = 0;
    panel.style.removeProperty('translate');
  }

  gestureArea?.addEventListener('touchstart', event => {
    resetGesture();
    if (event.touches.length === 1) start = event.touches[0];
  }, { passive: true, signal });
  gestureArea?.addEventListener('touchmove', event => {
    if (event.defaultPrevented) { resetGesture(); return; }
    if (!start || event.touches.length !== 1) { resetGesture(); return; }
    const touch = event.touches[0];
    if (!dragging && gestureArea.scrollTop > 0) {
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
  gestureArea?.addEventListener('touchend', () => {
    const dismiss = dragging && distance >= 90;
    if (dismiss) panel.style.setProperty('--drawer-close-start', `${distance}px`);
    resetGesture();
    if (dismiss) onDismiss();
  }, { signal });
  gestureArea?.addEventListener('touchcancel', resetGesture, { signal });

  if (side && panel.isConnected) panel.before(backdrop);
  else document.body.append(backdrop, panel);
  for (const el of background) el.inert = true;
  panel.focus({ preventScroll: true });
  scroll?.sync();
  return { close, syncScroll: () => scroll?.sync() };
}
