// Окно «Все настройки»: модальное, слева разделы, справа содержимое выбранного.
// Пока окно открыто, клавиатура доске не достаётся: горячие клавиши инструментов,
// Delete и т.п. не должны срабатывать за спиной у диалога.

import { CLOSE_ICON } from './icons';
import { attachOverlayScroll, type OverlayScroll } from './overlay-scroll';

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
  heading: HTMLElement;
  content: HTMLElement;
  scroll: OverlayScroll;
  sections: SettingsSection[];
  view: SectionView | null;
  /** Фокус до открытия — вернём его при закрытии. */
  prevFocus: Element | null;
}

let dialog: Dialog | null = null;
/** Раздел, открытый последним: окно открывается на нём же. */
let lastSection = '';

/** Раздел, открытый последним ('' — окно ещё не открывали). */
export function lastSettingsSection(): string {
  return lastSection;
}

export function settingsDialogOpen(): boolean {
  return !!dialog;
}

export function openSettingsDialog(sections: SettingsSection[], section?: string): void {
  if (dialog) {
    showSection(section ?? lastSection);
    dialog.nav.querySelector<HTMLElement>('.sd-nav-item.active')?.focus();
    return;
  }
  closeSettingsDialog();
  const el = document.createElement('div');
  el.id = 'settings-dialog';
  const win = document.createElement('div');
  win.className = 'sd-window';
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-modal', 'true');
  win.setAttribute('aria-labelledby', 'sd-title');

  const nav = document.createElement('nav');
  nav.className = 'sd-nav';
  const navTitle = document.createElement('div');
  navTitle.className = 'sd-nav-title';
  navTitle.textContent = 'Настройки';
  nav.appendChild(navTitle);
  for (const s of sections) nav.appendChild(navItem(s));
  nav.appendChild(versionButton());

  const main = document.createElement('div');
  main.className = 'sd-main';
  const head = document.createElement('div');
  head.className = 'sd-head';
  const heading = document.createElement('h2');
  heading.id = 'sd-title';
  const close = document.createElement('button');
  close.className = 'sd-close';
  close.title = 'Закрыть (Esc)';
  close.innerHTML = CLOSE_ICON;
  close.addEventListener('click', closeSettingsDialog);
  head.append(heading, close);
  const content = document.createElement('div');
  content.className = 'sd-content';
  content.tabIndex = 0;
  content.setAttribute('role', 'region');
  content.setAttribute('aria-labelledby', heading.id);
  main.append(head, content);

  win.append(nav, main);
  el.appendChild(win);
  document.body.appendChild(el);
  // клик по затемнению мимо окна закрывает его
  el.addEventListener('pointerdown', e => { if (e.target === el) closeSettingsDialog(); });
  window.addEventListener('keydown', onKey, true);

  const scroll = attachOverlayScroll(content, { axis: 'y', host: main });
  dialog = { el, win, nav, heading, content, scroll, sections, view: null, prevFocus: document.activeElement };
  const first = sections.find(s => s.id === section) ?? sections.find(s => s.id === lastSection) ?? sections[0];
  showSection(first.id);
  nav.querySelector<HTMLElement>('.sd-nav-item.active')?.focus();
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
  b.className = 'sd-nav-item';
  b.dataset.section = s.id;
  b.innerHTML = s.icon;
  const label = document.createElement('span');
  label.textContent = s.title;
  b.appendChild(label);
  b.addEventListener('click', () => showSection(s.id));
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
  if (lastSection === id) showSection((d.sections.find(x => x.id === 'general') ?? d.sections[0]).id);
}

function showSection(id: string): void {
  const d = dialog;
  if (!d) return;
  const s = d.sections.find(x => x.id === id) ?? d.sections[0];
  d.view?.dispose?.();
  d.view = null;
  lastSection = s.id;
  for (const b of d.nav.querySelectorAll<HTMLElement>('.sd-nav-item')) {
    const on = b.dataset.section === s.id;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  d.heading.textContent = '';
  if (s.headIcon) {
    const icon = document.createElement('span');
    icon.className = 'sd-head-icon';
    icon.innerHTML = s.headIcon();
    d.heading.appendChild(icon);
  }
  d.heading.append(s.title);
  d.content.textContent = '';
  d.content.dataset.section = s.id;
  d.view = s.render(d.content, () => showSection(s.id)) || null;
  d.scroll.sync();
}

export function closeSettingsDialog(): void {
  const d = dialog;
  if (!d) return;
  dialog = null;
  d.view?.dispose?.();
  d.scroll.destroy();
  window.removeEventListener('keydown', onKey, true);
  d.el.remove();
  if (d.prevFocus instanceof HTMLElement && d.prevFocus.isConnected) d.prevFocus.focus();
  // то, что ждало закрытия окна (превращение тарифа в шапке), может начаться
  document.dispatchEvent(new CustomEvent('doska:settings-closed'));
}

/** Tab не выпускает фокус из окна. */
function trapFocus(e: KeyboardEvent, win: HTMLElement): void {
  const items = [...win.querySelectorAll<HTMLElement>('button, a[href], input, select, [tabindex]:not([tabindex="-1"])')]
    .filter(x => !(x as HTMLButtonElement).disabled && x.offsetParent !== null);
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
    closeSettingsDialog();
    return;
  }
  if (e.key === 'Tab') trapFocus(e, d.win);
  // Счётчик обрабатывает свои клавиши и останавливает событие до доски.
  if (e.target instanceof Element && e.target.matches('.stp-num')
    && /^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End)$/.test(e.key)) return;
  // ввод в полях окна работает (действие по умолчанию), а доске клавиши не достаются
  e.stopPropagation();
}
