// Окно «Все настройки»: на узком экране список и раздел открываются по очереди.
// Пока окно открыто, клавиатура доске не достаётся: горячие клавиши инструментов,
// Delete и т.п. не должны срабатывать за спиной у диалога.

import { BACK_CHEVRON_ICON, CLOSE_ICON, ICONS } from './icons';
import { attachOverlayScroll, type OverlayScroll } from './overlay-scroll';
import { createStackPanel } from './stack-panel';

const MOBILE_SETTINGS = '(max-width: 640px), (max-width: 950px) and (pointer: coarse) and (any-hover: none)';
const SETTINGS_TITLE = 'Настройки';

export function mobileSettingsLayout(): boolean {
  return matchMedia(MOBILE_SETTINGS).matches;
}

/** Что раздел отдаёт окну: свою обработку клавиш и уборку при уходе из раздела. */
export interface SectionView {
  /** true — клавиша обработана разделом (окно её больше никому не отдаёт). */
  onKey?(e: KeyboardEvent): boolean;
  dispose?(): void;
}

export interface SettingsSection {
  id: string;
  title: string;
  icon: string;
  /** Картинка (HTML) перед заголовком раздела в шапке окна. */
  headIcon?: () => string;
  /** rerender — перерисовать раздел целиком (после изменения настроек). */
  render(host: HTMLElement, rerender: () => void): SectionView | void;
}

interface Dialog {
  el: HTMLElement;
  win: HTMLElement;
  nav: HTMLElement;
  main: HTMLElement;
  head: HTMLElement;
  title: HTMLElement;
  headIcon: HTMLElement;
  back: HTMLButtonElement;
  close: HTMLButtonElement;
  viewport: HTMLElement;
  content: HTMLElement;
  scroll: OverlayScroll;
  navScroll: OverlayScroll | null;
  navScrollTop: number;
  stack: ReturnType<typeof createStackPanel> | null;
  activeSection: SettingsSection | null;
  layout: MediaQueryList;
  events: AbortController;
  sections: SettingsSection[];
  view: SectionView | null;
  /** Фокус до открытия — вернём его при закрытии. */
  prevFocus: Element | null;
}

let dialog: Dialog | null = null;
/** Раздел, открытый последним: окно открывается на нём же. */
let lastSection = '';

export function settingsDialogOpen(): boolean {
  return !!dialog;
}

export function openSettingsDialog(sections: SettingsSection[], section?: string): void {
  if (dialog) {
    if (section || !dialog.stack) showSection(dialog, section ?? desktopSection());
    if (!dialog.stack) activeNavItem(dialog)?.focus();
    return;
  }
  const prevFocus = document.activeElement;
  const el = document.createElement('div');
  el.id = 'settings-dialog';
  const win = document.createElement('div');
  win.className = 'sd-window';
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-modal', 'true');
  win.setAttribute('aria-labelledby', 'sd-title');

  const nav = document.createElement('nav');
  nav.className = 'sd-nav';
  nav.setAttribute('aria-label', 'Разделы настроек');
  const navTitle = document.createElement('div');
  navTitle.className = 'sd-nav-title';
  navTitle.textContent = SETTINGS_TITLE;
  nav.appendChild(navTitle);
  for (const s of sections) nav.appendChild(navItem(s));
  nav.appendChild(versionButton());

  const main = document.createElement('div');
  main.className = 'sd-main';
  const head = document.createElement('div');
  head.className = 'sd-head';
  const heading = document.createElement('h2');
  heading.id = 'sd-title';
  const headIcon = document.createElement('span');
  headIcon.className = 'sd-head-icon';
  headIcon.hidden = true;
  const title = document.createElement('span');
  title.className = 'sd-title-text';
  title.textContent = SETTINGS_TITLE;
  heading.append(headIcon, title);
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'sd-back';
  back.setAttribute('aria-label', 'Назад к разделам');
  back.innerHTML = BACK_CHEVRON_ICON;
  back.hidden = true;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'sd-close';
  close.setAttribute('aria-label', 'Закрыть настройки');
  close.title = 'Закрыть (Esc)';
  close.innerHTML = CLOSE_ICON;
  close.addEventListener('click', closeSettingsDialog);
  head.append(back, heading, close);
  const content = document.createElement('div');
  content.className = 'sd-content';
  content.tabIndex = 0;
  content.setAttribute('role', 'region');
  content.setAttribute('aria-labelledby', heading.id);
  main.append(head, content);

  const viewport = document.createElement('div');
  viewport.className = 'sd-stack';
  win.append(nav, main);
  el.appendChild(win);
  document.body.appendChild(el);
  // клик по затемнению мимо окна закрывает его
  el.addEventListener('pointerdown', e => { if (e.target === el) closeSettingsDialog(); });
  window.addEventListener('keydown', onKey, true);

  const scroll = attachOverlayScroll(content, { axis: 'y', host: main });
  const layout = matchMedia(MOBILE_SETTINGS);
  const events = new AbortController();
  const d: Dialog = {
    el, win, nav, main, head, title, headIcon, back, close, viewport, content, scroll, sections,
    stack: null, navScroll: null, navScrollTop: 0, activeSection: null, layout, events, view: null, prevFocus,
  };
  dialog = d;
  if (layout.matches) {
    useMobileLayout(d);
    if (section) showSection(d, section);
    else close.focus({ preventScroll: true });
  } else {
    showSection(d, section ?? desktopSection());
    activeNavItem(d)?.focus();
  }
  layout.addEventListener('change', () => syncLayout(d), { signal: events.signal });
}

const desktopSection = (): string => lastSection || 'general';
const activeNavItem = (d: Dialog): HTMLElement | null => d.nav.querySelector('.sd-nav-item.active');

function useMobileLayout(d: Dialog): void {
  d.el.classList.add('sd-mobile');
  d.win.replaceChildren(d.head, d.viewport);
  d.title.textContent = SETTINGS_TITLE;
  const navPage = document.createElement('div');
  navPage.className = 'sd-nav-page';
  navPage.append(d.nav);
  d.stack = createStackPanel(d.viewport, navPage, d.title, d.back, () => backToSections(d), {
    labelSelector: '.sd-nav-label',
    swipeIgnore: 'input, select, textarea, [contenteditable], .tbe-grip, .tbe-add-divider, .oscroll-thumb',
  });
  d.navScroll = attachOverlayScroll(d.nav, { axis: 'y', host: navPage });
}

function syncLayout(d: Dialog): void {
  const focused = document.activeElement;
  if (d.layout.matches) {
    useMobileLayout(d);
    if (d.activeSection) {
      d.stack?.push(d.main, d.activeSection.title, activeNavItem(d), false);
    }
  } else {
    d.navScroll?.destroy();
    d.navScroll = null;
    d.stack?.destroy();
    d.stack = null;
    d.el.classList.remove('sd-mobile');
    d.back.hidden = true;
    d.main.prepend(d.head);
    d.win.replaceChildren(d.nav, d.main);
    if (!d.activeSection) showSection(d, desktopSection());
  }
  d.scroll.sync();
  if (focused instanceof HTMLElement && d.win.contains(focused) && !focused.hidden && !focused.closest('[inert]')) {
    focused.focus({ preventScroll: true });
  } else if (!d.stack) {
    activeNavItem(d)?.focus();
  }
}

/** Текущая версия в левом нижнем углу; клик копирует её в буфер обмена. */
function versionButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'sd-nav-version';
  const text = `v${__APP_VERSION__}`;
  b.textContent = text;
  b.title = 'Скопировать версию';
  let timer = 0;
  b.addEventListener('click', async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(__APP_VERSION__); ok = true; } catch { /* буфер недоступен */ }
    b.textContent = ok ? 'Скопировано' : text;
    clearTimeout(timer);
    timer = window.setTimeout(() => { b.textContent = text; }, 1200);
  });
  return b;
}

function navItem(s: SettingsSection): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'sd-nav-item';
  b.dataset.section = s.id;
  b.innerHTML = s.icon;
  const label = document.createElement('span');
  label.className = 'sd-nav-label';
  label.textContent = s.title;
  b.append(label);
  b.insertAdjacentHTML('beforeend', ICONS.chevron);
  b.lastElementChild?.classList.add('sd-nav-chevron');
  b.addEventListener('click', () => { if (dialog) showSection(dialog, s.id, true); });
  return b;
}

/** Раздел появляется в открытом окне (в конце списка) и подсвечивается. */
export function addSettingsSection(s: SettingsSection): void {
  const d = dialog;
  if (!d || d.sections.some(x => x.id === s.id)) return;
  d.sections.push(s);
  const b = navItem(s);
  b.classList.add('sd-nav-new');
  b.addEventListener('animationend', () => b.classList.remove('sd-nav-new'), { once: true });
  d.nav.insertBefore(b, d.nav.querySelector('.sd-nav-version'));
}

/** Раздел пропадает из открытого окна; был открыт — открывается «Доска» (или первый). */
export function removeSettingsSection(id: string): void {
  const d = dialog;
  if (!d) return;
  d.sections = d.sections.filter(x => x.id !== id);
  d.nav.querySelector(`.sd-nav-item[data-section="${id}"]`)?.remove();
  // открытый раздел пропал — «Доска» (основной раздел), а если её нет — первый
  if (d.activeSection?.id === id) {
    if (d.stack) backToSections(d);
    else showSection(d, 'general');
  }
}

function showSection(d: Dialog, id: string, fromNav = false): void {
  const s = d.sections.find(x => x.id === id) ?? d.sections.find(x => x.id === 'general') ?? d.sections[0];
  if (!s) return;
  const previous = d.activeSection;
  d.activeSection = s;
  lastSection = s.id;
  for (const b of d.nav.querySelectorAll<HTMLElement>('.sd-nav-item')) {
    const on = b.dataset.section === s.id;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  d.headIcon.innerHTML = s.headIcon?.() ?? '';
  d.headIcon.hidden = !s.headIcon;
  if (previous !== s) {
    if (d.stack) {
      if (!previous) d.navScrollTop = d.nav.scrollTop;
      d.stack.push(d.main, s.title, activeNavItem(d), fromNav && !previous);
    }
    else d.title.textContent = s.title;
  }
  if (d.stack && previous !== s) d.content.scrollTop = 0;
  renderSection(d, s);
}

function renderSection(d: Dialog, s: SettingsSection): void {
  d.view?.dispose?.();
  d.view = null;
  d.content.textContent = '';
  d.content.dataset.section = s.id;
  d.view = s.render(d.content, () => {
    if (dialog === d && d.activeSection === s) renderSection(d, s);
  }) || null;
  d.scroll.sync();
}

function backToSections(d: Dialog): void {
  if (!d.stack || !d.activeSection) return;
  d.activeSection = null;
  d.view?.dispose?.();
  d.view = null;
  d.headIcon.hidden = true;
  const opener = activeNavItem(d);
  opener?.classList.remove('active');
  opener?.removeAttribute('aria-current');
  d.stack.pop(() => {
    d.content.replaceChildren();
    delete d.content.dataset.section;
  });
  d.nav.scrollTop = d.navScrollTop;
  d.navScroll?.sync();
  if (!opener) d.close.focus({ preventScroll: true });
}

export function closeSettingsDialog(): void {
  const d = dialog;
  if (!d) return;
  dialog = null;
  d.events.abort();
  d.view?.dispose?.();
  d.scroll.destroy();
  d.navScroll?.destroy();
  d.stack?.destroy();
  window.removeEventListener('keydown', onKey, true);
  d.el.remove();
  if (d.prevFocus instanceof HTMLElement && d.prevFocus.isConnected) d.prevFocus.focus();
  // то, что ждало закрытия окна (превращение тарифа в шапке), может начаться
  document.dispatchEvent(new CustomEvent('doska:settings-closed'));
}

/** Tab не выпускает фокус из окна. */
function trapFocus(e: KeyboardEvent, win: HTMLElement): void {
  const items = [...win.querySelectorAll<HTMLElement>('button, a[href], input, select, [tabindex]:not([tabindex="-1"])')]
    .filter(x => !(x as HTMLButtonElement).disabled && x.offsetParent !== null && !x.closest('[inert]'));
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const cur = document.activeElement;
  if (!win.contains(cur)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
}

// слушаем window на фазе перехвата: раньше доски и раньше полей ввода окна
function onKey(e: KeyboardEvent): void {
  const d = dialog;
  if (!d) return;
  // окно поверх настроек (выбор смайла, обрезка фото) разбирает свои клавиши само
  if (e.target instanceof Element && e.target.closest('[data-own-keys]')) return;
  if (d.view?.onKey?.(e)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    if (d.stack && d.activeSection) backToSections(d);
    else closeSettingsDialog();
    return;
  }
  if (e.key === 'Tab') trapFocus(e, d.win);
  // Счётчик обрабатывает свои клавиши и останавливает событие до доски.
  if (e.target instanceof Element && e.target.matches('.stp-num')
    && /^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End)$/.test(e.key)) return;
  // ввод в полях окна работает (действие по умолчанию), а доске клавиши не достаются
  e.stopPropagation();
}
