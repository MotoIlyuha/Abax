import { CLOSE_ICON, COMMENT_ICON, ICONS, NOTIFY_ICON, TOOL_ICONS } from './icons';
import { DRAW_SERIES_TIP, TIPS, tipAvailable, type Tip, type TipAction, type TipContext, type TipDemo } from './tips-catalog';
import { createToggleSwitch } from './toggle-switch';
import { S, atRest, reduceMotion, register, snap, step, tune, uiAnimOff, wake } from './motion';
import { createCornerConfirmation } from './analytics-cookie';
import { isNativeApp, isTauriApp } from './native';
import type { SectionView } from './settings-dialog';

const DISABLED_KEY = 'abax.tips-disabled';
const DISMISSED_KEY = 'abax.tips-dismissed';
const ORDER_KEY = 'abax.tips-order';
const LAST_TIP_KEY = 'abax.tips-last-shown';
const STUDIED_PREFIX = 'abax.tip-studied.';
const SERIES_SHOWN_KEY = 'abax.tip-shown.draw-series';
const media = import.meta.glob<string>('./tip-media/*.{webm,png}', { eager: true, query: '?url', import: 'default' });
const PLAY_ICON = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5 2.8v10.4L13 8z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 3h2.5v10H4zm5.5 0H12v10H9.5z"/></svg>';

export type TipInput = Pick<TipContext, 'mouse' | 'touch' | 'keyboard'>;
interface TipsHooks {
  context(input: TipInput): TipContext;
  canShowPanel(): boolean;
  openCatalog(): void;
  perform(action: TipAction): void;
}
interface DemoView { stop(): void; dispose(): void }

function storedFlag(storage: 'localStorage' | 'sessionStorage', key: string): boolean {
  try { return window[storage].getItem(key) === '1'; } catch { return false; }
}

function saveFlag(storage: 'localStorage' | 'sessionStorage', key: string, on: boolean): void {
  try {
    if (on) window[storage].setItem(key, '1');
    else window[storage].removeItem(key);
  } catch { /* при недоступном хранилище выбор действует до перезагрузки */ }
}

function sessionTipOrder(catalog: readonly Tip[]): Tip[] {
  const byId = new Map(catalog.map(tip => [tip.id, tip]));
  try {
    const ids = sessionStorage.getItem(ORDER_KEY)?.split(' ');
    if (ids?.length === catalog.length && new Set(ids).size === catalog.length) {
      const saved = ids.map(id => byId.get(id));
      if (saved.every(tip => tip !== undefined)) return saved;
    }
  } catch { /* порядок сохранится в памяти текущей страницы */ }

  const tips = [...catalog];
  for (let i = tips.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [tips[i], tips[j]] = [tips[j], tips[i]];
  }
  try { sessionStorage.setItem(ORDER_KEY, tips.map(tip => tip.id).join(' ')); } catch { /* хранилище недоступно */ }
  return tips;
}

function firstTip(tips: readonly Tip[]): string {
  let last: string | null = null;
  try { last = sessionStorage.getItem(LAST_TIP_KEY); } catch { /* хранилище недоступно */ }
  const candidates = tips.length > 1 ? tips.filter(tip => tip.id !== last) : tips;
  return candidates[Math.floor(Math.random() * candidates.length)].id;
}

function showTipsCompletion(): void {
  const card = document.createElement('div');
  card.className = 'tips-completion';
  const { el } = createCornerConfirmation('Вы изучили все советы!');
  card.append(el);
  document.body.append(card);
  window.setTimeout(() => card.remove(), 3000);
}

function button(label: string, className: string, icon?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  if (icon) {
    b.innerHTML = icon;
    b.setAttribute('aria-label', label);
    b.title = label;
  } else b.textContent = label;
  return b;
}

function mountDemo(host: HTMLElement, name: TipDemo, autoplay: boolean, onPlay: () => void): DemoView {
  const poster = media[`./tip-media/${name}.png`];
  const source = media[`./tip-media/${name}.webm`];
  const box = document.createElement('div');
  box.className = 'tip-demo';
  const image = document.createElement('img');
  image.src = poster;
  image.alt = '';
  image.loading = autoplay ? 'eager' : 'lazy';
  const video = document.createElement('video');
  video.poster = poster;
  video.preload = 'none';
  video.muted = video.defaultMuted = true;
  video.playsInline = true;
  video.loop = true;
  video.hidden = true;
  video.setAttribute('aria-hidden', 'true');
  const control = button('Смотреть демонстрацию', 'tip-demo-control', PLAY_ICON);
  box.append(image, video, control);
  host.append(box);

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  let requested = autoplay;
  let visible = false;
  let failed = false;
  function sync(): void {
    const playing = requested && !reduce.matches && visible && !document.hidden && !failed;
    if (playing) {
      if (!video.getAttribute('src')) video.src = source;
      if (video.paused) void video.play().catch(error => {
        if (error.name === 'AbortError') return;
        requested = false;
        sync();
      });
    } else if (!video.paused) video.pause();
    const showVideo = !reduce.matches && !failed && video.hasAttribute('src');
    image.hidden = showVideo;
    video.hidden = !showVideo;
    control.hidden = reduce.matches || failed;
    const label = requested ? 'Пауза' : 'Смотреть демонстрацию';
    if (control.getAttribute('aria-label') !== label) {
      control.setAttribute('aria-label', label);
      control.dataset.tip = label;
      control.removeAttribute('title');
      control.innerHTML = requested ? PAUSE_ICON : PLAY_ICON;
    }
  }
  control.addEventListener('click', () => {
    requested = !requested;
    if (requested) {
      if (!autoplay) box.scrollIntoView({ block: 'nearest' });
      onPlay();
    }
    sync();
  });
  video.addEventListener('error', () => { failed = true; sync(); });
  const observer = new IntersectionObserver(entries => {
    const entry = entries[entries.length - 1];
    visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
    sync();
  }, { threshold: 0.25 });
  observer.observe(box);
  reduce.addEventListener('change', sync, { signal: listeners.signal });
  document.addEventListener('visibilitychange', sync, { signal: listeners.signal });
  sync();

  return {
    stop() { requested = false; sync(); },
    dispose() {
      observer.disconnect();
      listeners.abort();
      if (!video.paused) video.pause();
      if (video.getAttribute('src')) {
        video.removeAttribute('src');
        video.load();
      }
    },
  };
}

function actionLabel(action: TipAction): string {
  return typeof action === 'object' && 'setting' in action ? 'Открыть настройку' : 'Попробовать';
}

const INLINE_ICONS = new Map([
  ['Лазерная указка', TOOL_ICONS.laser],
  ['Исчезающий маркер', TOOL_ICONS.fadePen],
  ['Раздвинуть', TOOL_ICONS.spread],
  ['Комментировать', TOOL_ICONS.comment],
  ['Кадрировать', ICONS.crop],
  ['Показать всё', ICONS.fit],
  ['Страницы', ICONS.pages],
  ['Чат, комментарии и уведомления', NOTIFY_ICON],
  ['Комментарии', COMMENT_ICON],
  ['Демонстрация экрана', ICONS.present],
  ['Фигуры', TOOL_ICONS.rect],
  ['Тригонометрическая окружность', TOOL_ICONS.trigonometricCircle],
]);

/** Названия кнопок в тексте каталога выделены парой звёздочек с каждой стороны. */
function appendTipText(element: HTMLElement, copy: string): void {
  for (const part of copy.split(/(\*\*[^*]+\*\*)/)) {
    if (!part.startsWith('**')) {
      element.append(part);
      continue;
    }
    const label = part.slice(2, -2);
    if (label === '+') {
      const icon = document.createElement('span');
      icon.className = 'tip-inline-icon';
      icon.setAttribute('role', 'img');
      icon.setAttribute('aria-label', 'Увеличить масштаб');
      icon.innerHTML = ICONS.zoomIn;
      element.append(icon);
      continue;
    }
    const emphasis = document.createElement('strong');
    const glyph = INLINE_ICONS.get(label);
    if (glyph) {
      const icon = document.createElement('span');
      icon.className = 'tip-inline-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = glyph;
      emphasis.append(icon, '\u00a0');
    }
    emphasis.append(label);
    element.append(emphasis);
  }
}

function mountTip(
  host: HTMLElement, tip: Tip, context: TipContext, inPanel: boolean,
  onPlay: () => void,
): DemoView | undefined {
  if (!inPanel) {
    const title = document.createElement('h3');
    title.textContent = tip.title;
    host.append(title);
  }
  const text = document.createElement('p');
  appendTipText(text, typeof tip.text === 'function' ? tip.text(context) : tip.text);
  host.append(text);
  const demo = tip.demo ? mountDemo(host, tip.demo, inPanel, onPlay) : undefined;
  if (!inPanel && tip.hint) {
    const hint = document.createElement('p');
    hint.className = 'tip-hint';
    appendTipText(hint, tip.hint);
    host.append(hint);
  }
  return demo;
}

const DOT_SLOT = 22;

function mountTipDots(card: HTMLElement, select: (id: string) => void) {
  const viewport = document.createElement('div');
  viewport.className = 'tips-dots-viewport';
  const track = document.createElement('div');
  track.className = 'tips-dots';
  track.style.setProperty('--tips-dot-slot', `${DOT_SLOT}px`);
  const indicator = document.createElement('span');
  indicator.className = 'tips-dot-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  viewport.append(track);
  let dots: HTMLButtonElement[] = [];
  let ids = '';
  let active = -1;
  const left = S(0);
  const right = S(0);
  const slide = S(0, 170, 22);
  const springs = [left, right, slide];
  const instant = () => uiAnimOff() || reduceMotion();
  const settled = () => springs.every(s => s.x === s.t && s.v === 0);
  let needsPaint = false;
  function paint(): void {
    needsPaint = false;
    indicator.style.transform = `translateX(${left.x}px)`;
    indicator.style.width = `${Math.max(8, right.x - left.x)}px`;
    card.style.translate = slide.x ? `${slide.x}px` : '';
  }
  register({
    frame(dt) {
      if (settled()) return;
      const immediately = instant();
      for (const s of springs) {
        if (immediately || atRest(s)) snap(s);
        else step(s, dt);
      }
      needsPaint = true;
    },
    render() { if (needsPaint) paint(); },
    settled,
  });
  function reveal(): void {
    const dot = dots[active];
    if (!dot || !viewport.clientWidth) return;
    const start = dot.offsetLeft;
    const end = start + dot.offsetWidth;
    if (start < viewport.scrollLeft) viewport.scrollLeft = start;
    else if (end > viewport.scrollLeft + viewport.clientWidth) viewport.scrollLeft = end - viewport.clientWidth;
  }
  new ResizeObserver(reveal).observe(viewport);
  return {
    el: viewport,
    update(tips: readonly Tip[], index: number) {
      const key = tips.map(tip => tip.id).join(' ');
      const changed = ids !== key;
      if (!changed && active === index) return;
      if (changed) {
        const focused = dots.includes(document.activeElement as HTMLButtonElement);
        ids = key;
        dots = tips.map((tip, i) => {
          const dot = button('', 'tips-dot');
          dot.setAttribute('aria-label', `Совет ${i + 1}: ${tip.title}`);
          dot.addEventListener('click', () => select(tip.id));
          return dot;
        });
        track.replaceChildren(...dots, indicator);
        if (focused) dots[index].focus({ preventScroll: true });
      }
      // Pagination dots: передний край опережает задний в направлении движения.
      const forward = index > active;
      tune(forward ? right : left, 520, 34);
      tune(forward ? left : right, 140, 18);
      active = index;
      dots.forEach((dot, i) => {
        if (i === active) dot.setAttribute('aria-current', 'true');
        else dot.removeAttribute('aria-current');
      });
      const center = (index + 0.5) * DOT_SLOT;
      left.t = center - 10;
      right.t = center + 10;
      if (changed || instant()) springs.forEach(snap);
      else {
        slide.x = forward ? 12 : -12;
        slide.v = 0;
        wake();
      }
      paint();
      reveal();
    },
  };
}

export function initTips(hooks: TipsHooks): {
  refresh(): void;
  showSeriesTip(): void;
  renderSettings(host: HTMLElement): SectionView;
} {
  const panel = document.getElementById('tips-panel')!;
  const card = panel.querySelector<HTMLElement>('.tips-current')!;
  const nav = panel.querySelector<HTMLElement>('.tips-navigation')!;
  const actions = panel.querySelector<HTMLElement>('.tips-actions')!;
  const count = panel.querySelector<HTMLElement>('.tips-count')!;
  const heading = panel.querySelector<HTMLElement>('.tips-heading h3')!;
  const close = button('Скрыть советы до конца сеанса', 'tips-icon', CLOSE_ICON);
  const previous = button('Предыдущий совет', 'tips-icon', ICONS.chevronLeft);
  const next = button('Следующий совет', 'tips-icon', ICONS.chevron);
  const catalog = button('Все советы', 'tips-catalog-link');
  const activate = button('', 'tip-action');
  const dots = mountTipDots(card, id => {
    selected = id;
    refresh();
  });
  panel.querySelector('.tips-heading')!.append(close);
  panel.querySelector('.tips-actions')!.append(activate, catalog);
  nav.prepend(previous, dots.el, next);

  const fine = window.matchMedia('(any-pointer: fine) and (any-hover: hover)');
  const touch = window.matchMedia('(any-pointer: coarse)');
  let mouseUsed = false;
  let keyboardUsed = false;
  const context = () => hooks.context({
    mouse: fine.matches || mouseUsed,
    touch: touch.matches || navigator.maxTouchPoints > 0,
    keyboard: keyboardUsed || (fine.matches && navigator.maxTouchPoints === 0 && !touch.matches),
  });
  let disabled = storedFlag('localStorage', DISABLED_KEY);
  let dismissed = storedFlag('sessionStorage', DISMISSED_KEY);
  let seriesRequested = false;
  let index = 0;
  let selected = '';
  // iPadOS в настольном режиме выдаёт себя за Mac, но сообщает о мультитаче.
  const mobile = isNativeApp() || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const deviceTips = TIPS.filter(tip => (!tip.platform || tip.platform === (mobile ? 'mobile' : 'desktop'))
    && (!isTauriApp() || tip.id !== 'present'));
  const sessionTips = sessionTipOrder(deviceTips);
  const studied = new Set(deviceTips.filter(tip => storedFlag('localStorage', STUDIED_PREFIX + tip.id)).map(tip => tip.id));
  const tried = new Set<string>();
  let syncCatalog: (() => void) | undefined;
  let visibleTips: Tip[] = [];
  let rendered = '';
  let activeAction: TipAction | undefined;
  let demo: DemoView | undefined;
  let scheduled = 0;
  let heightAnimation: Animation | undefined;
  let footerAnimations: Animation[] = [];
  let cardClipAnimation: Animation | undefined;

  function nextAction(tip: Tip, current: TipContext): TipAction | undefined {
    return tried.has(tip.id) || !tipAvailable(tip, current) ? undefined : tip.action;
  }

  function useTip(tip: Tip, action: TipAction | undefined): void {
    if (studied.has(tip.id)) return;
    if (action) {
      if (!tipAvailable(tip, context())) {
        syncCatalog?.();
        refresh();
        return;
      }
      tried.add(tip.id);
      selected = tip.id;
      syncCatalog?.();
      refresh();
      hooks.perform(action);
      return;
    }

    studied.add(tip.id);
    saveFlag('localStorage', STUDIED_PREFIX + tip.id, true);
    tried.delete(tip.id);
    syncCatalog?.();
    refresh();
    if (studied.size === deviceTips.length) showTipsCompletion();
  }

  function refresh(): void {
    if (disabled || dismissed || !hooks.canShowPanel() || document.getElementById('analytics-banner')) {
      panel.hidden = true;
      return;
    }
    const current = context();
    visibleTips = sessionTips.filter(tip => !studied.has(tip.id)
      && (tip.id !== DRAW_SERIES_TIP || seriesRequested)
      && (tipAvailable(tip, current) || (tip.id === selected && tried.has(tip.id))));
    if (!visibleTips.length) {
      if (panel.contains(document.activeElement)) document.getElementById('btn-help')?.focus({ preventScroll: true });
      panel.hidden = true;
      return;
    }
    if (!selected) selected = firstTip(visibleTips);
    const found = visibleTips.findIndex(tip => tip.id === selected);
    index = found < 0 ? Math.min(index, visibleTips.length - 1) : found;
    const tip = visibleTips[index];
    selected = tip.id;
    const previousHeight = !panel.hidden && rendered ? panel.getBoundingClientRect().height : 0;
    const footerPositions = [nav, actions].map(element => element.getBoundingClientRect().top);
    panel.hidden = false;
    activeAction = nextAction(tip, current);
    const actionText = activeAction ? actionLabel(activeAction) : 'Теперь я знаю';
    if (activate.textContent !== actionText) activate.textContent = actionText;
    activate.classList.toggle('is-known-action', !activeAction);
    const key = typeof tip.text === 'function' ? tip.id + tip.text(current) : tip.id;
    if (key !== rendered) {
      heightAnimation?.cancel();
      heightAnimation = undefined;
      footerAnimations.forEach(animation => animation.cancel());
      footerAnimations = [];
      cardClipAnimation?.cancel();
      cardClipAnimation = undefined;
      demo?.dispose();
      card.replaceChildren();
      if (card.dataset.tipId !== tip.id) {
        try { sessionStorage.setItem(LAST_TIP_KEY, tip.id); } catch { /* хранилище недоступно */ }
        if (tip.id === DRAW_SERIES_TIP) saveFlag('sessionStorage', SERIES_SHOWN_KEY, true);
      }
      card.dataset.tipId = tip.id;
      heading.textContent = tip.title;
      demo = mountTip(card, tip, current, true, () => {});
      rendered = key;
      const nextHeight = panel.getBoundingClientRect().height;
      if (previousHeight && Math.abs(previousHeight - nextHeight) > 1 && !uiAnimOff() && !reduceMotion()) {
        heightAnimation = panel.animate([
          { height: `${previousHeight}px`, overflowY: 'hidden' },
          { height: `${nextHeight}px`, overflowY: 'hidden' },
        ], {
          duration: 240, easing: 'ease-in-out',
        });
        footerAnimations = [nav, actions].map((element, i) => {
          const offset = footerPositions[i] - element.getBoundingClientRect().top;
          return element.animate([{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }], {
            duration: 240, easing: 'ease-in-out',
          });
        });
        const overlap = Math.max(0, card.getBoundingClientRect().bottom - footerPositions[0] + 8);
        if (overlap > 0) {
          cardClipAnimation = card.animate([
            { clipPath: `inset(0 0 ${overlap}px 0)` },
            { clipPath: 'inset(0 0 0 0)' },
          ], { duration: 240, easing: 'ease-in-out' });
        }
      }
    }
    const position = `${index + 1} / ${visibleTips.length}`;
    if (count.textContent !== position) count.textContent = position;
    const description = `${tip.title}. Совет ${index + 1} из ${visibleTips.length}`;
    if (count.getAttribute('aria-label') !== description) count.setAttribute('aria-label', description);
    previous.disabled = next.disabled = visibleTips.length < 2;
    dots.update(visibleTips, index);
  }

  function schedule(): void {
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      refresh();
    });
  }

  function shift(step: number): void {
    if (!visibleTips.length) return;
    index = (index + step + visibleTips.length) % visibleTips.length;
    selected = visibleTips[index].id;
    refresh();
  }

  previous.addEventListener('click', () => shift(-1));
  next.addEventListener('click', () => shift(1));
  activate.addEventListener('click', () => {
    const tip = visibleTips[index];
    if (tip) useTip(tip, activeAction);
  });
  panel.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const backward = event.key === 'ArrowLeft';
      (backward ? previous : next).focus();
      shift(backward ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close.click();
    }
  });
  catalog.addEventListener('click', hooks.openCatalog);
  close.addEventListener('click', () => {
    dismissed = true;
    saveFlag('sessionStorage', DISMISSED_KEY, true);
    document.getElementById('btn-help')?.focus({ preventScroll: true });
    refresh();
  });
  fine.addEventListener('change', schedule);
  touch.addEventListener('change', schedule);
  window.addEventListener('storage', event => {
    if (!event.key?.startsWith(STUDIED_PREFIX) && event.key !== null) return;
    studied.clear();
    for (const tip of deviceTips) {
      if (storedFlag('localStorage', STUDIED_PREFIX + tip.id)) studied.add(tip.id);
    }
    syncCatalog?.();
    refresh();
  });
  window.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && !mouseUsed) { mouseUsed = true; schedule(); }
  }, { capture: true });
  window.addEventListener('keydown', event => {
    if (event.isTrusted && !keyboardUsed && event.key !== 'Unidentified') { keyboardUsed = true; schedule(); }
  }, { capture: true });
  // Баннер Cookie и советы используют один угол. Ждём фактического удаления баннера после анимации.
  new MutationObserver(refresh).observe(panel.parentElement!, { childList: true });
  refresh();

  return {
    refresh: schedule,
    showSeriesTip() {
      if (disabled || dismissed || seriesRequested || studied.has(DRAW_SERIES_TIP)
        || storedFlag('sessionStorage', SERIES_SHOWN_KEY) || !context().edit) return;
      seriesRequested = true;
      selected = DRAW_SERIES_TIP;
      refresh();
    },
    renderSettings(host) {
      const list = document.createElement('div');
      list.className = 'tips-library';
      host.append(createToggleSwitch({
        className: 'grid-switch tips-setting',
        label: 'Больше не показывать советы',
        checked: disabled,
        onChange: on => {
          disabled = on;
          saveFlag('localStorage', DISABLED_KEY, on);
          if (!on) {
            dismissed = false;
            saveFlag('sessionStorage', DISMISSED_KEY, false);
          }
          refresh();
        },
      }), list);
      const current = context();
      const demos: DemoView[] = [];
      const syncEntries: Array<(current: TipContext) => void> = [];
      let playing: DemoView | undefined;
      for (const tip of deviceTips) {
        const item = document.createElement('article');
        item.className = 'tips-library-card';
        item.dataset.tipId = tip.id;
        item.setAttribute('aria-label', tip.title);
        item.tabIndex = -1;
        const preview = mountTip(item, tip, current, false, () => {
          if (playing !== preview) playing?.stop();
          playing = preview;
        });
        const action = button('', 'tip-action');
        const badge = document.createElement('span');
        badge.className = 'tip-study-badge';
        badge.textContent = 'Изучено';
        let available: TipAction | undefined;
        action.addEventListener('click', () => useTip(tip, available));
        item.append(action, badge);
        syncEntries.push(current => {
          const known = studied.has(tip.id);
          item.classList.toggle('is-studied', known);
          badge.hidden = !known;
          if (known && action === document.activeElement) item.focus({ preventScroll: true });
          action.hidden = known;
          available = nextAction(tip, current);
          action.textContent = available ? actionLabel(available) : 'Теперь я знаю';
          action.classList.toggle('is-known-action', !available);
        });
        if (preview) demos.push(preview);
        list.append(item);
      }
      syncCatalog = () => {
        const current = context();
        syncEntries.forEach(sync => sync(current));
      };
      syncCatalog();
      return { dispose() { syncCatalog = undefined; demos.forEach(preview => preview.dispose()); } };
    },
  };
}
