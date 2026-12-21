// Раздел «О проекте» окна всех настроек: название, версия, обновления, ссылки на репозиторий.

import { logoSrc } from './app-icon';
import { renderUpdateSettings } from './update-notice';
import { REPO_URL } from './updates';
import { publicInfoUrl } from './public-info';
import { isTauriApp } from './native';

const FEATURES = [
  'перо, маркер, фигуры, текст и лазерная указка',
  'сетки и координатная плоскость',
  'стереометрия: призмы, пирамиды, тела вращения',
  'страницы и проекты, импорт PDF и картинок',
  'окно демонстрации для видеозвонка',
  'совместная работа по локальной сети',
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Ссылка во внешний браузер: в Electron её перехватывает main-процесс (shell.openExternal). */
function link(href: string, text: string): HTMLAnchorElement {
  const a = el('a', 'sd-btn sd-about-link', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

const HOLD_MS = 800;
const TOAST_MS = 4000;
/** Тост со ссылкой живёт дольше: ссылку нужно успеть заметить и нажать. */
const TOAST_ACTION_MS = 8000;
const SECRET = 'Сделано для Инны с любовью от Ильи 💚';

/** Пасхалка: логотип нажали и держат — внизу окна всплывает тост (и открывается раздел «Экспериментальные»). */
function holdToReveal(logo: HTMLElement, onHold?: () => void): void {
  let timer = 0;
  const cancel = () => { clearTimeout(timer); timer = 0; };
  logo.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    cancel();
    timer = window.setTimeout(() => { timer = 0; showToast(SECRET); onHold?.(); }, HOLD_MS);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel'] as const) logo.addEventListener(ev, cancel);
  // долгое нажатие пальцем иначе открывает системное меню картинки
  logo.addEventListener('contextmenu', e => e.preventDefault());
}

let toastTimer = 0;

/** Действие в тосте: ссылка (href) или кнопка (run). */
export type ToastAction = { label: string; href: string } | { label: string; run: () => void };

/** Тост внизу окна на несколько секунд; action — необязательная ссылка (например, «Скачать»). */
export function showToast(text: string, action?: ToastAction): void {
  let t = document.getElementById('toast');
  if (!t) {
    t = el('div', '');
    t.id = 'toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.classList.toggle('has-action', !!action);
  if (action && 'href' in action) {
    const a = el('a', '', action.label);
    a.href = action.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    t.append(' ', a);
  } else if (action) {
    const b = el('button', 'toast-action', action.label);
    b.type = 'button';
    const toast = t;
    b.addEventListener('click', () => {
      toast.hidden = true;
      toast.classList.remove('show');
      clearTimeout(toastTimer);
      action.run();
    });
    t.append(' ', b);
  }
  t.hidden = false;
  // перезапуск анимации появления, если тост уже на экране
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t!.hidden = true; t!.classList.remove('show'); }, action ? TOAST_ACTION_MS : TOAST_MS);
}

/** onLogoHold — логотип задержали (показать скрытый раздел настроек). */
export function renderAbout(host: HTMLElement, onLogoHold?: () => void): void {
  const box = el('div', 'sd-about');
  const head = el('div', 'sd-about-head');
  // логотип лежит в public/ — рядом с index.html и в Electron, и у гостей совместной работы;
  // свои цвета иконки (раздел «Экспериментальные») — SVG на лету
  const logo = el('img', 'sd-about-logo app-logo');
  logo.src = logoSrc();
  logo.alt = '';
  logo.draggable = false;
  holdToReveal(logo, onLogoHold);
  const title = el('div', 'sd-about-title');
  const name = el('div', 'sd-about-name');
  name.append(el('span', '', 'Abax'), el('span', 'sd-about-greek', 'ἄβαξ'));
  title.append(name, el('div', 'sd-about-version', `Версия ${__APP_VERSION__}`));
  head.append(logo, title);
  box.appendChild(head);
  box.appendChild(el('p', 'sd-about-desc', 'Локальная доска для занятий по математике. Доски хранятся на этом компьютере - интернет для работы не нужен.'));

  box.appendChild(el('div', 'ctx-label', 'Возможности'));
  const list = el('ul', 'sd-about-features');
  for (const f of FEATURES) {
    if (isTauriApp() && f === 'окно демонстрации для видеозвонка') continue;
    list.appendChild(el('li', '', f));
  }
  box.appendChild(list);
  renderUpdateSettings(box);

  const links = el('div', 'sd-about-links');
  links.append(link(REPO_URL, 'Исходный код на GitHub'), link(`${REPO_URL}/issues`, 'Сообщить о проблеме'));
  links.append(
    link(publicInfoUrl('plans'), 'Тарифы Abax'),
    link(publicInfoUrl('offer'), 'Публичная оферта'),
    link(publicInfoUrl('privacy'), 'Обработка персональных данных'),
    link(publicInfoUrl('contacts'), 'Контакты и реквизиты'),
  );
  box.appendChild(links);
  host.appendChild(box);
}
