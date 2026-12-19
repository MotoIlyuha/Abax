// Кастомные подсказки вместо нативных title: тёмный пузырь со стрелкой.
// Работает через делегирование — подхватывает любой элемент с атрибутом title,
// включая созданные динамически. title переносится в data-tip, чтобы браузер
// не показывал свою подсказку поверх нашей.
// Кнопки панели инструментов (#toolbar) и переключатели подменю «Взаимодействия» в МВВ обслуживает «морфящаяся» подсказка — morph-tooltip.ts:
// одна на всю панель, перетекает от кнопки к кнопке. Остальные элементы — обычный пузырь ниже.

import { avatarTipActive, avatarTipLeave, avatarTipOver, avatarTipTarget } from './avatar-tooltip';
import { MORPH_MENU, MORPH_MENU_ROW, MORPH_SCOPE, morphActive, morphHideTip, morphLeave, morphOver, morphPop, splitTipText } from './morph-tooltip';

type Side = 'top' | 'bottom' | 'left' | 'right';

const SHOW_DELAY = 450;   // первая подсказка
const WARM_DELAY = 40;    // при переходе между соседними кнопками
const WARM_WINDOW = 500;  // сколько держится «тёплый» режим после скрытия
const GAP = 8;            // зазор между элементом и пузырём
const MARGIN = 6;         // отступ от края окна

let tipEl: HTMLDivElement | null = null;
let target: HTMLElement | null = null;
let showTimer = 0;
let hiddenAt = -Infinity;
let visible = false;

function ensureEl(): HTMLDivElement {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.id = 'tooltip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  return tipEl;
}

/** Забирает title у элемента (и всех предков), возвращает ближайший элемент с подсказкой. */
function findTarget(start: EventTarget | null): HTMLElement | null {
  let el = start instanceof Element ? start : null;
  let found: HTMLElement | null = null;
  while (el && el !== document.body) {
    if (el instanceof HTMLElement || el instanceof SVGElement) {
      const t = el.getAttribute('title');
      if (t !== null) {
        el.removeAttribute('title');
        if (t) el.setAttribute('data-tip', t);
      }
      if (!found && el instanceof HTMLElement && el.dataset.tip) found = el;
    }
    el = el.parentElement;
  }
  return found;
}

/** «Отменить (Ctrl+Z)» → текст + хоткей отдельным приглушённым фрагментом. */
function render(el: HTMLDivElement, text: string): void {
  el.textContent = '';
  const { label: text1, key } = splitTipText(text);
  const label = document.createElement('span');
  label.textContent = text1;
  el.appendChild(label);
  if (key) {
    const kbd = document.createElement('span');
    kbd.className = 'tooltip-kbd';
    kbd.textContent = key;
    el.appendChild(kbd);
  }
}

function preferredSide(el: HTMLElement): Side {
  const explicit = el.closest<HTMLElement>('[data-tip-side]')?.dataset.tipSide;
  if (explicit === 'top' || explicit === 'bottom' || explicit === 'left' || explicit === 'right') return explicit;
  // кнопки панели инструментов (при выключенных Motion-анимациях): пузырь со стороны, противоположной краю экрана
  const toolbar = el.closest<HTMLElement>('#toolbar');
  if (toolbar) {
    const pos = toolbar.dataset.pos;
    if (pos === 'left') return 'right';
    if (pos === 'right') return 'left';
    if (pos === 'bottom') return 'top';
  }
  return 'bottom';
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

function place(el: HTMLDivElement, anchor: HTMLElement, preferred?: Side): void {
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fits = (s: Side): boolean =>
    s === 'right' ? r.right + GAP + w <= vw - MARGIN
    : s === 'left' ? r.left - GAP - w >= MARGIN
    : s === 'bottom' ? r.bottom + GAP + h <= vh - MARGIN
    : r.top - GAP - h >= MARGIN;
  let side = preferred ?? preferredSide(anchor);
  if (!fits(side) && fits(OPPOSITE[side])) side = OPPOSITE[side];

  let left: number;
  let top: number;
  if (side === 'left' || side === 'right') {
    left = side === 'right' ? r.right + GAP : r.left - GAP - w;
    top = r.top + r.height / 2 - h / 2;
  } else {
    left = r.left + r.width / 2 - w / 2;
    top = side === 'bottom' ? r.bottom + GAP : r.top - GAP - h;
  }
  const cl = Math.max(MARGIN, Math.min(left, vw - w - MARGIN));
  const ct = Math.max(MARGIN, Math.min(top, vh - h - MARGIN));
  // стрелка остаётся напротив центра элемента, даже если пузырь прижат к краю
  if (side === 'left' || side === 'right') {
    el.style.setProperty('--arrow', `${Math.max(8, Math.min(h - 8, r.top + r.height / 2 - ct))}px`);
  } else {
    el.style.setProperty('--arrow', `${Math.max(8, Math.min(w - 8, r.left + r.width / 2 - cl))}px`);
  }
  el.dataset.side = side;
  el.style.left = `${Math.round(cl)}px`;
  el.style.top = `${Math.round(ct)}px`;
}

function show(): void {
  if (!target || !target.isConnected || !target.dataset.tip) return;
  // меню кнопки открыто — подсказка закрыла бы его (например, шапку меню аватара)
  if (target.getAttribute('aria-expanded') === 'true') return;
  const el = ensureEl();
  render(el, target.dataset.tip);
  el.classList.remove('show');
  el.style.left = '-9999px';
  el.style.top = '-9999px';
  el.hidden = false;
  place(el, target);
  el.classList.add('show');
  visible = true;
}

function hide(): void {
  clearTimeout(showTimer);
  if (visible) hiddenAt = performance.now();
  visible = false;
  target = null;
  if (tipEl) {
    tipEl.classList.remove('show');
    tipEl.hidden = true;
  }
}

/** Подсказка для выбора жестом: размещается снаружи панели, не закрывая её кнопки. */
export function showHeldTooltip(item: HTMLElement, panel: HTMLElement, side: Side): void {
  hide();
  const t = findTarget(item);
  if (!t?.dataset.tip) return;
  target = t;
  const el = ensureEl();
  render(el, t.dataset.tip);
  el.hidden = false;
  place(el, panel, side);
  el.classList.add('show');
  visible = true;
}

export function scheduleControlTooltip(control: HTMLElement, delay: number): void {
  hide();
  target = control;
  showTimer = window.setTimeout(show, delay);
}

export function dismissControlTooltip(control: HTMLElement): void {
  if (target === control) hide();
}

export function hideHeldTooltip(): void { hide(); }

export function initTooltips(): void {
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const t = findTarget(e.target);
    // При удержании кнопки (например, выборе инструмента из группы) подсказка
    // не должна перекрывать панель. title уже снят, чтобы не всплыла нативная.
    if (e.buttons) { hide(); morphLeave(true); avatarTipLeave(true); return; }
    // аватары участников: цветной бейдж профиля и каскад статусов с иконками (src/avatar-tooltip.ts)
    const avatar = avatarTipTarget(e.target);
    if (avatar) {
      hide();
      morphLeave();
      avatarTipOver(avatar);
      return;
    }
    avatarTipLeave();
    // панель инструментов: своя подсказка; в щели между кнопками остаётся предыдущая
    // (если «Motion анимации» выключены в настройках — обычный пузырь, как у остальных кнопок)
    // ручка откреплённой панели (.tb-grip) — обычный пузырь: подсветка кнопок легла бы поверх неё и спрятала
    if (!document.body.classList.contains('no-motion') && e.target instanceof Element && e.target.closest(MORPH_SCOPE)
      && !e.target.closest('.tb-grip, .qm-font, .panel-grip')) { // поле кегля в меню выделения — со своим наведением, обычная подсказка
      // меню аватара и «Настройки доступа»: морфятся только свои строки; пункт без подсказки — только подсветка
      const row = e.target.closest<HTMLElement>(MORPH_MENU_ROW);
      if (row) {
        hide();
        morphOver(row, t && row.contains(t) ? t.dataset.tip ?? '' : '');
        return;
      }
      if (!e.target.closest('#avatar-menu, #share-dialog')) {
        hide();
        // панель размера текста: морфятся только готовые значения (ползунок — обычная подсказка)
        if (e.target.closest('.ctx-panel[data-kind="font"]') && !t?.classList.contains('ctx-font-chip')) { morphLeave(); return; }
        if (t) morphOver(t, t.dataset.tip ?? '');
        // в меню щелей между пунктами нет: курсор на пункте без подсказки («назад») — подсветка уходит
        else if (e.target.closest(MORPH_MENU)) morphLeave();
        return;
      }
    }
    morphLeave();
    if (t === target) return;
    const warm = visible || performance.now() - hiddenAt < WARM_WINDOW;
    hide();
    if (!t) return;
    target = t;
    showTimer = window.setTimeout(show, Number(t.dataset.tipDelay) || (warm ? WARM_DELAY : SHOW_DELAY));
  });
  document.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    const out = e.relatedTarget;
    if (morphActive() && !(out instanceof Element && out.closest(MORPH_SCOPE))) morphLeave();
    if (avatarTipActive() && !avatarTipTarget(out)) avatarTipLeave();
    if (!target) return;
    const to = e.relatedTarget;
    if (to instanceof Node && target.contains(to)) return;
    hide();
  });
  // фокус с клавиатуры по аватару: показываем ту же подсказку, если меню закрыто
  document.addEventListener('focusin', (e) => {
    const avatar = avatarTipTarget(e.target);
    if (avatar && avatar.matches(':focus-visible')) {
      hide();
      morphLeave();
      avatarTipOver(avatar);
    }
  });
  document.addEventListener('focusout', (e) => {
    if (avatarTipActive() && !avatarTipTarget(e.relatedTarget)) avatarTipLeave();
  });
  // нажатие, прокрутка, клавиатура — подсказка больше не нужна
  document.addEventListener('pointerdown', () => { hide(); morphHideTip(); avatarTipLeave(true); hiddenAt = -Infinity; }, true);
  document.addEventListener('click', (e) => { if (!document.body.classList.contains('no-motion')) morphPop(e.target); }, true);
  const hideAll = (): void => { hide(); morphLeave(true); avatarTipLeave(true); };
  document.addEventListener('wheel', hideAll, { capture: true, passive: true });
  document.addEventListener('keydown', () => { hide(); morphHideTip(); avatarTipLeave(true); }, true);
  window.addEventListener('blur', hideAll);
  window.addEventListener('resize', hideAll);
}
