// Аватар пользователя: круг с инициалами, смайлом или фото, у правого нижнего края — его курсор из каталога,
// у правого верхнего — значок скрытой страницы. Имя, смайл, фото и цвета приходят
// от других участников — только textContent, setAttribute и свойства (фото — проверенный data:image,
// src/avatar-value.ts); SVG курсора и значков — константы кода.

import { DEFAULT_CURSOR_ID, cursorSvg, isCursorId } from './cursors';
import { getParticipantInitials } from './presence';
import { svg } from './icons';
import { isAvatarEmoji, isAvatarPhoto } from './avatar-value';

export type AvatarStatus = 'online' | 'away' | 'hidden-page';

export type AvatarConnection = 'unknown' | 'excellent' | 'good' | 'poor' | 'lost' | 'reconnecting';

/** Цвет и заполнение одной рамки, без изменения размера аватара. */
export function updateAvatarFrame(node: HTMLElement, connection?: AvatarConnection, level?: number): void {
  if (connection) node.dataset.callQuality = connection;
  else delete node.dataset.callQuality;
  const speaking = level !== undefined && Number.isFinite(level) && connection !== 'reconnecting' && connection !== 'lost';
  node.classList.toggle('call-speaking', speaking);
  if (speaking) node.style.setProperty('--ua-speech', `${3 + 2 * Math.max(0, Math.min(1, level))}px`);
  else node.style.removeProperty('--ua-speech');
}

export interface AvatarData {
  name: string;
  /** Цвета круга (плашка курсора). */
  bg: string;
  fg: string;
  /** Курсор каталога; неизвестный — стандартный. */
  cursorId?: string | null;
  /** Смайл или фото (data:image) вместо инициалов; нет — инициалы имени. */
  avatar?: string | null;
  status: AvatarStatus;
  /** Мой аватар. */
  self?: boolean;
  /** Курсор этого участника я скрыл: на аватаре он бледный и перечёркнут. */
  cursorHidden?: boolean;
  /** Подсказка и подпись для чтения с экрана; по умолчанию — имя. */
  title?: string;
}

/** Подпись статуса (для меню и подсказок); у «в сети» — пусто. */
export const STATUS_TEXT: Record<AvatarStatus, string> = {
  online: '',
  away: 'Отошёл',
  'hidden-page': 'На скрытой странице',
};

const HIDDEN_PAGE_ICON = svg('<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><path d="M4 4l16 16"/>');

interface Parts { circle: HTMLElement; cursor: HTMLElement; status: HTMLElement }
const parts = new WeakMap<HTMLElement, Parts & { cursorId: string; statusId: AvatarStatus | null; face: string }>();

function span(cls: string): HTMLSpanElement {
  const n = document.createElement('span');
  n.className = cls;
  return n;
}

/** Содержимое круга: фото, смайл или инициалы (перерисовывается, только если сменилось). */
function paintAvatarFace(p: { circle: HTMLElement; face: string }, d: AvatarData): void {
  const photo = isAvatarPhoto(d.avatar) ? d.avatar : null;
  const emoji = !photo && isAvatarEmoji(d.avatar) ? d.avatar : null;
  const face = photo ? `p:${photo}` : emoji ? `e:${emoji}` : `i:${getParticipantInitials(d.name)}`;
  if (p.face === face) return;
  p.face = face;
  p.circle.classList.toggle('ua-photo', !!photo);
  p.circle.classList.toggle('ua-emoji', !!emoji);
  p.circle.textContent = '';
  if (photo) {
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = photo;
    p.circle.appendChild(img);
  } else {
    p.circle.textContent = emoji ?? getParticipantInitials(d.name);
  }
}

/** Аватар-кнопка; cls — дополнительные классы (например, 'presence-avatar'). */
export function createUserAvatar(d: AvatarData, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  const circle = span('ua-circle');
  const cursor = span('ua-cursor');
  cursor.setAttribute('aria-hidden', 'true');
  const status = span('ua-status');
  status.setAttribute('aria-hidden', 'true');
  b.append(circle, cursor, status);
  parts.set(b, { circle, cursor, status, cursorId: '', statusId: null, face: '' });
  b.dataset.extraClass = cls;
  updateUserAvatar(b, d);
  return b;
}

/** Обновить аватар на месте (узлы не пересоздаются: наведение и фокус не сбрасываются). */
export function updateUserAvatar(b: HTMLElement, d: AvatarData): void {
  const p = parts.get(b);
  if (!p) return;
  const extra = b.dataset.extraClass ?? '';
  const cls = ['user-avatar', extra, d.self ? 'self' : '', d.status === 'away' ? 'away' : '', d.status === 'hidden-page' ? 'on-hidden' : '', d.cursorHidden ? 'cursor-off' : '']
    .filter(Boolean).join(' ');
  // классы анимации группы (ag-*) живут своей жизнью
  const keep = [...b.classList].filter(c => c.startsWith('ag-') || c === 'call-speaking');
  b.className = [cls, ...keep].join(' ');
  paintAvatarFace(p, d);
  p.circle.style.background = d.bg;
  p.circle.style.color = d.fg;
  const id = d.cursorId && isCursorId(d.cursorId) ? d.cursorId : DEFAULT_CURSOR_ID;
  if (p.cursorId !== id) {
    p.cursor.innerHTML = cursorSvg(id, { size: 14 }); // разметка каталога курсоров — только константы
    p.cursorId = id;
  }
  if (p.statusId !== d.status) {
    p.statusId = d.status;
    p.status.hidden = d.status !== 'hidden-page';
    p.status.innerHTML = d.status === 'hidden-page' ? HIDDEN_PAGE_ICON : ''; // константы модуля
    p.status.dataset.status = d.status;
  }
  const title = d.title ?? (String(d.name ?? '') || 'Участник');
  b.title = title;
  b.setAttribute('aria-label', title);
}
