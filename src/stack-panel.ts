import { reduceMotion, uiAnimOff } from './motion';

// Движение по образцу Stack Panel, Dorian Baffier / Kokonut UI (MIT).
const PUSH = 420;
const POP = 340;
const HEIGHT = 380;
const EASE = 'cubic-bezier(.23, 1, .32, 1)';
const PARALLAX = 0.3;

/** Два уровня навигации внутри прокручиваемой панели. */
export function createStackPanel(
  viewport: HTMLElement, root: HTMLElement, title: HTMLElement, back: HTMLButtonElement, onBack: () => void,
  { labelSelector = '.view-text', swipeIgnore }: { labelSelector?: string; swipeIgnore?: string } = {},
) {
  const rootTitle = title.textContent;
  const events = new AbortController();
  const options = { signal: events.signal };
  const animations: Animation[] = [];
  let top: HTMLElement | null = null;
  let finishPop: (() => void) | null = null;
  let opener: HTMLElement | null = null;
  let distance = 0;
  let gesture: { x: number; y: number; lastX: number; time: number; velocity: number } | null = null;

  viewport.replaceChildren(root);
  back.hidden = true;
  back.addEventListener('click', onBack, options);

  function animate(el: HTMLElement, frames: Keyframe[], duration: number): Animation | undefined {
    if (uiAnimOff() || reduceMotion()) return;
    const animation = el.animate(frames, { duration, easing: EASE });
    animations.push(animation);
    return animation;
  }

  function settle(): void {
    for (const animation of animations.splice(0)) animation.cancel();
    finishPop?.();
  }

  const shift = (x: number): Keyframe => ({ translate: `${x}px` });
  const underX = (width: number, x: number): number => -PARALLAX * (width - x);
  const under = (width: number, x: number): Keyframe => shift(underX(width, x));
  function move(x: number): void {
    if (!top) return;
    distance = x;
    const width = viewport.clientWidth;
    top.style.translate = `${x}px`;
    root.style.translate = `${underX(width, x)}px`;
  }

  function resize(from: number): void {
    const to = viewport.getBoundingClientRect().height;
    if (from !== to) animate(viewport, [{ height: `${from}px` }, { height: `${to}px` }], HEIGHT);
  }

  function push(next: HTMLElement, name: string, from: HTMLElement | null, motion = true): void {
    const height = viewport.getBoundingClientRect().height;
    const label = from?.querySelector<HTMLElement>(labelSelector);
    const source = label?.getBoundingClientRect();
    const fontSize = label ? Number.parseFloat(getComputedStyle(label).fontSize) : 0;
    settle();
    gesture = null;
    top?.remove();
    next.style.removeProperty('translate');
    opener = from;
    top = next;
    root.inert = true;
    root.setAttribute('aria-hidden', 'true');
    root.classList.add('stack-under');
    root.style.removeProperty('translate');
    viewport.append(next);
    viewport.classList.add('stack-nested');
    viewport.scrollTop = 0;
    title.textContent = name;
    back.hidden = false;
    distance = 0;
    if (motion) {
      const width = viewport.clientWidth;
      animate(next, [shift(width), shift(0)], PUSH);
      animate(root, [shift(0), under(width, 0)], PUSH);
      const target = title.getBoundingClientRect();
      if (source) {
        // Нижняя панель закреплена у края экрана: изменение высоты сдвигает и заголовок.
        const heightShift = viewport.getBoundingClientRect().height - height;
        const scale = fontSize / Number.parseFloat(getComputedStyle(title).fontSize);
        animate(title, [
          { translate: `${source.left - target.left}px ${source.top + (source.height - target.height) / 2 - target.top - heightShift}px`, scale, transformOrigin: 'left center' },
          { translate: '0px 0px', scale: 1, transformOrigin: 'left center' },
        ], PUSH);
      }
      animate(back, [{ opacity: 0 }, { opacity: 1 }], 180);
      resize(height);
    }
    back.focus({ preventScroll: true });
  }

  function pop(onExit?: () => void): void {
    if (!top) return;
    const height = viewport.getBoundingClientRect().height;
    const from = top.getBoundingClientRect().left - viewport.getBoundingClientRect().left - viewport.clientLeft;
    const leaving = top;
    settle();
    gesture = null;
    top = null;
    leaving.inert = true;
    leaving.setAttribute('aria-hidden', 'true');
    leaving.style.removeProperty('translate');
    leaving.classList.add('stack-leaving');
    leaving.style.top = `${-viewport.scrollTop}px`;
    root.inert = false;
    root.removeAttribute('aria-hidden');
    root.classList.remove('stack-under');
    root.style.removeProperty('translate');
    viewport.classList.remove('stack-nested');
    viewport.scrollTop = 0;
    title.textContent = rootTitle;
    back.hidden = true;
    const width = viewport.clientWidth;
    animate(root, [under(width, from), shift(0)], POP);
    animate(title, [{ opacity: 0, translate: '-24px' }, { opacity: 1, translate: '0px' }], 280);
    const exit = animate(leaving, [shift(from), shift(width)], POP);
    const remove = () => {
      if (finishPop !== remove) return;
      finishPop = null;
      leaving.remove();
      leaving.classList.remove('stack-leaving');
      leaving.style.removeProperty('top');
      leaving.inert = false;
      leaving.removeAttribute('aria-hidden');
      onExit?.();
    };
    finishPop = remove;
    if (exit) void exit.finished.then(remove, remove);
    else remove();
    resize(height);
    distance = 0;
    opener?.focus({ preventScroll: true });
  }

  function release(accept: boolean): void {
    const x = distance;
    const velocity = gesture && performance.now() - gesture.time < 80 ? gesture.velocity : 0;
    gesture = null;
    if (!top || !x) return;
    const width = viewport.clientWidth;
    if (accept && (x > width * 0.35 || velocity > 500)) {
      onBack();
    } else {
      move(0);
      animate(top, [shift(x), shift(0)], PUSH);
      animate(root, [under(width, x), under(width, 0)], PUSH);
    }
  }

  viewport.addEventListener('touchstart', event => {
    if (!top || event.touches.length !== 1) { release(false); return; }
    if (swipeIgnore && event.target instanceof Element && event.target.closest(swipeIgnore)) return;
    const { clientX: x, clientY: y } = event.touches[0];
    gesture = { x, y, lastX: x, time: performance.now(), velocity: 0 };
  }, { ...options, passive: true });
  viewport.addEventListener('touchmove', event => {
    if (!top || !gesture || event.touches.length !== 1) { release(false); return; }
    const { clientX, clientY } = event.touches[0];
    const dx = clientX - gesture.x;
    const dy = Math.abs(clientY - gesture.y);
    if (!distance) {
      if ((dy > 8 && dy >= Math.abs(dx)) || dx < -8) { gesture = null; return; }
      if (dx <= 8 || dx <= dy || !event.cancelable) return;
      settle();
    }
    event.preventDefault();
    const now = performance.now();
    gesture.velocity = 1000 * (clientX - gesture.lastX) / Math.max(1, now - gesture.time);
    gesture.lastX = clientX;
    gesture.time = now;
    move(Math.min(viewport.clientWidth, Math.max(0, dx)));
  }, { ...options, passive: false });
  viewport.addEventListener('touchend', () => release(true), options);
  viewport.addEventListener('touchcancel', () => release(false), options);

  return {
    push, pop,
    destroy() {
      events.abort();
      settle();
      root.inert = false;
      root.removeAttribute('aria-hidden');
      root.classList.remove('stack-under');
      root.style.removeProperty('translate');
      top?.style.removeProperty('translate');
      viewport.classList.remove('stack-nested');
      viewport.replaceChildren();
    },
  };
}
