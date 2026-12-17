// Подсказка аватара пользователя: из аватара анимацией масштабирования и сдвига вниз появляется
// цветной бейдж профиля, а под ним каскадом выходят плашки статусов с иконками.
// При быстром переходе между аватарами бейдж не пропадает: плавно переезжает к следующему аватару,
// подгоняет ширину и цвет профиля, а текст внутри мягко сменяется; статусы обновляются без мигания.
// Три режима анимаций доски (menuMotion):
//  • «Улучшенные» — пружины motion.ts;
//  • «Обычные» — CSS-переходы с каскадной задержкой;
//  • «Выкл» и системное «уменьшить движение» — без движения.
// Безопасность (Strict CSP): имя, роль и тексты статусов — только через textContent;
// через innerHTML вставляются лишь статические SVG-константы этого модуля и src/icons.ts.

import type { AvatarConnection } from './avatar';
import { HAND_UP_ICON, MIC_OFF_ICON, ICONS, svg } from './icons';
import { menuMotion } from './menu-motion';
import { S, atRest, clamp, register, snap, spring, step, tune, wake, type Spring } from './motion';

export type AvatarTooltipTone = 'neutral' | 'muted' | 'away' | 'hand' | 'ok' | 'warn' | 'info' | 'danger';

export interface AvatarTooltipStatus {
  /** Стабильный ключ статуса (page, away, hand, speaking, connection, cursor-hidden). */
  id: string;
  /** Текст статуса (только textContent). */
  text: string;
  /** Статическая SVG-иконка из констант кода. */
  icon: string;
  tone?: AvatarTooltipTone;
}

export interface AvatarTooltipData {
  name: string;
  /** Необязательная короткая пометка рядом с именем («Вы», «Автор»). */
  role?: string;
  /** Цвет плашки профиля (hex или rgb). */
  bg: string;
  /** Цвет текста на плашке профиля (hex или rgb). */
  fg: string;
  /** Статусы, которые появляются каскадом под бейджем. */
  statuses: readonly AvatarTooltipStatus[];
}

export interface AvatarTooltipStatusInput {
  self?: boolean;
  pageName?: string | null;
  hiddenPage?: boolean;
  away?: boolean;
  raisedHand?: boolean;
  speaking?: boolean;
  muted?: boolean;
  connection?: AvatarConnection;
  cursorHidden?: boolean;
}

type Side = 'bottom' | 'top';

// Статические SVG-иконки статусов аватара (пользовательские данные сюда не попадают).
const AWAY_MOON_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="currentColor"/></svg>';
const SPEAKING_ICON = svg('<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>');
const PEOPLE_ICON = svg(
  '<path d="M5 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 19a6 6 0 0 1 12 0M15 5a3 3 0 0 1 0 6M16 14q5 0 5 5"/>',
);

function signalBarsIcon(active: 0 | 1 | 2 | 3, extra = ''): string {
  const bar = (x: number, y: number, h: number, on: boolean) =>
    `<rect x="${x}" y="${y}" width="3.4" height="${h}" rx="1.4" fill="currentColor"${on ? '' : ' opacity="0.28"'}/>`;
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    bar(4, 14, 6, active >= 1) +
    bar(10.3, 9.5, 10.5, active >= 2) +
    bar(16.6, 5, 15, active >= 3) +
    extra +
    '</svg>'
  );
}

const SIGNAL_EXCELLENT_ICON = signalBarsIcon(3);
const SIGNAL_GOOD_ICON = signalBarsIcon(2);
const SIGNAL_POOR_ICON = signalBarsIcon(1);
const SIGNAL_UNKNOWN_ICON = signalBarsIcon(0);
const SIGNAL_LOST_ICON = signalBarsIcon(
  1,
  '<path d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
);
const SIGNAL_RECONNECT_ICON = svg(
  '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5"/><path d="M20 4v4.5h-4.5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5"/><path d="M4 20v-4.5h4.5"/>',
);

const CONNECTION_META: Record<
  Exclude<AvatarConnection, 'unknown'>,
  { text: string; icon: string; tone: AvatarTooltipTone }
> = {
  excellent: { text: 'Отличная связь', icon: SIGNAL_EXCELLENT_ICON, tone: 'ok' },
  good: { text: 'Хорошая связь', icon: SIGNAL_GOOD_ICON, tone: 'ok' },
  poor: { text: 'Слабая связь', icon: SIGNAL_POOR_ICON, tone: 'warn' },
  reconnecting: { text: 'Переподключение', icon: SIGNAL_RECONNECT_ICON, tone: 'info' },
  lost: { text: 'Потеряна связь', icon: SIGNAL_LOST_ICON, tone: 'danger' },
};

/** Собирает упорядоченный список статусов с иконками для подсказки аватара. */
export function buildAvatarStatuses(input: AvatarTooltipStatusInput): AvatarTooltipStatus[] {
  const out: AvatarTooltipStatus[] = [];
  if (input.hiddenPage) {
    out.push({ id: 'page', text: 'На скрытой странице', icon: ICONS.eyeOff, tone: 'muted' });
  } else if (!input.self && input.pageName) {
    out.push({ id: 'page', text: `Страница «${input.pageName}»`, icon: ICONS.pages, tone: 'neutral' });
  }
  if (input.away) {
    out.push({ id: 'away', text: 'Отошёл', icon: AWAY_MOON_ICON, tone: 'away' });
  }
  if (input.raisedHand) {
    out.push({ id: 'hand', text: 'Рука поднята', icon: HAND_UP_ICON, tone: 'hand' });
  }
  if (input.muted) {
    out.push({ id: 'muted', text: 'Микрофон выключен', icon: MIC_OFF_ICON });
  } else if (input.speaking) {
    out.push({ id: 'speaking', text: 'Говорит', icon: SPEAKING_ICON, tone: 'ok' });
  }
  if (input.connection && input.connection !== 'unknown') {
    const meta = CONNECTION_META[input.connection];
    out.push({ id: 'connection', text: meta.text, icon: meta.icon, tone: meta.tone });
  }
  if (input.cursorHidden) {
    out.push({ id: 'cursor-hidden', text: 'Курсор скрыт', icon: ICONS.eyeOff, tone: 'muted' });
  }
  return out;
}

export interface CallButtonTooltipInput {
  /** Количество участников в звонке; 0 или undefined — звонок не активен. */
  count?: number;
  /** Текущее качество соединения. */
  quality?: AvatarConnection;
  /** Показывать ли статус качества связи (когда мы в звонке или переподключаемся). */
  showQuality?: boolean;
}

/** Собирает подсказку для кнопки «Звонки»: цветной бейдж и каскад (участники и качество связи). */
export function buildCallButtonTooltip(input: CallButtonTooltipInput): AvatarTooltipData {
  const count = input.count && input.count > 0 ? input.count : 0;
  const activeCall = !!input.showQuality || count > 0;
  const statuses: AvatarTooltipStatus[] = [];
  if (count > 0) {
    statuses.push({
      id: 'participants',
      text: `Участников: ${count}`,
      icon: PEOPLE_ICON,
      tone: 'neutral',
    });
  }
  if (input.showQuality) {
    if (input.quality && input.quality !== 'unknown') {
      const meta = CONNECTION_META[input.quality];
      statuses.push({ id: 'connection', text: meta.text, icon: meta.icon, tone: meta.tone });
    } else {
      statuses.push({ id: 'connection', text: 'Нет замера связи', icon: SIGNAL_UNKNOWN_ICON, tone: 'muted' });
    }
  }
  return {
    name: 'Звонки',
    bg: activeCall ? '#3273f5' : '#2b2f36',
    fg: '#ffffff',
    statuses,
  };
}

// ----- Константы анимации и геометрии -----

const MARGIN = 8;
const STATUS_TOP_GAP = 6;
const STATUS_GAP = 5;
const SLIDE_X = 11;
const STATUS_SLIDE_Y = 10;
const INTENT_DELAY = 80; // мс до первого появления: быстро и без ложных миганий при пролёте курсора
const HIDE_DELAY = 180; // мс до скрытия при уходе: зазор между аватарами не разрывает анимацию
const COLD_CASCADE_BASE = 0.055; // с: первый статус выходит, когда бейдж уже вынырнул из аватара
const SWITCH_CASCADE_BASE = 0.016; // с: при переключении между аватарами каскад подхватывается сразу
const CASCADE_STEP = 0.036; // с: интервал между статусами
const CASCADE_CAP = 0.14; // с: верхний предел суммарной задержки каскада

let EMERGE: [number, number] = [340, 29]; // появление бейджа из точки под аватаром (плавная интерполяция)
let CLOSE: [number, number] = [520, 42]; // мягкое сворачивание обратно в точку под аватаром
let GLIDE: [number, number] = [340, 31]; // переезд бейджа между аватарами
let SIZE: [number, number] = [320, 30]; // изменение ширины/высоты бейджа
let COLOR: [number, number] = [260, 28]; // плавная смена цвета профиля
let TEXT_IN: [number, number] = [380, 32]; // въезд нового имени
let TEXT_OUT: [number, number] = [560, 38]; // уход прежнего имени
let STATUS_IN: [number, number] = [380, 30]; // каскадное появление статуса
let STATUS_MOVE: [number, number] = [360, 32]; // плавный сдвиг оставшегося статуса
let STATUS_OUT: [number, number] = [760, 50]; // быстрый мягкий уход лишнего статуса (под новыми плашками)

interface RGB {
  r: number;
  g: number;
  b: number;
}

function parseColor(raw: string): RGB | null {
  const s = raw.trim();
  const hex6 = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex6) {
    const n = parseInt(hex6[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  const hex3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (hex3) {
    const h = hex3[1];
    return { r: parseInt(h[0] + h[0], 16), g: parseInt(h[1] + h[1], 16), b: parseInt(h[2] + h[2], 16) };
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  }
  return null;
}

function rgbCss(r: number, g: number, b: number): string {
  return `rgb(${Math.round(clamp(r, 0, 255))}, ${Math.round(clamp(g, 0, 255))}, ${Math.round(clamp(b, 0, 255))})`;
}

// ----- Состояние -----

const dataMap = new WeakMap<HTMLElement, AvatarTooltipData>();

interface BadgeLabel {
  key: string;
  el: HTMLSpanElement;
  o: Spring;
  dir: number;
  w: number;
  h: number;
}

interface StatusSlot {
  id: string;
  el: HTMLDivElement;
  iconEl: HTMLSpanElement;
  textEl: HTMLSpanElement;
  text: string;
  icon: string;
  tone: AvatarTooltipTone;
  w: number;
  h: number;
  y: Spring;
  p: Spring;
  textFade: Spring;
  wait: number;
  leaving: boolean;
  index: number;
}

let layer: HTMLDivElement | null = null;
let badgeEl: HTMLDivElement;
let statusesEl: HTMLDivElement;
let registered = false;

const X = S(0, ...GLIDE);
const Y = S(0, ...GLIDE);
const W = S(0, ...SIZE);
const H = S(0, ...SIZE);
const P = S(0, ...EMERGE);
const BGR = S(33, ...COLOR);
const BGG = S(96, ...COLOR);
const BGB = S(221, ...COLOR);
const FGR = S(255, ...COLOR);
const FGG = S(255, ...COLOR);
const FGB = S(255, ...COLOR);

let bgFallback: string | null = null;
let fgFallback: string | null = null;
let originY = 0;
let side: Side = 'bottom';
let hoverEl: HTMLElement | null = null;
let activeEl: HTMLElement | null = null;
let activeCenterX = 0;
let activeLabelKey = '';
let intentTimer = 0;
let hideTimer = 0;
let cssMode = false;
let trackUntil = 0;

const labels = new Map<string, BadgeLabel>();
const statusSlots = new Map<string, StatusSlot>();

function ensure(): void {
  if (layer) return;
  EMERGE = spring('--avatar-tip-emerge', EMERGE);
  GLIDE = spring('--avatar-tip-glide', GLIDE);
  layer = document.createElement('div');
  layer.id = 'avatar-tip';
  layer.setAttribute('role', 'tooltip');
  layer.dataset.state = 'hidden';
  layer.dataset.side = 'bottom';
  badgeEl = document.createElement('div');
  badgeEl.className = 'at-badge';
  statusesEl = document.createElement('div');
  statusesEl.className = 'at-statuses';
  layer.append(badgeEl, statusesEl);
  document.body.appendChild(layer);
  if (!registered) {
    registered = true;
    register({ frame, render, settled });
  }
}

function labelKey(data: AvatarTooltipData): string {
  return `${data.name}\u0000${data.role ?? ''}`;
}

function measureLabel(lab: BadgeLabel): void {
  const w = lab.el.offsetWidth;
  const h = lab.el.offsetHeight;
  if (w > 0) lab.w = w;
  if (h > 0) lab.h = h;
  if (lab.w <= 0) lab.w = Math.max(48, (lab.el.textContent?.length ?? 4) * 7 + 24);
  if (lab.h <= 0) lab.h = 28;
}

function measureStatus(sl: StatusSlot): void {
  const w = sl.el.offsetWidth;
  const h = sl.el.offsetHeight;
  if (w > 0) sl.w = w;
  if (h > 0) sl.h = h;
  if (sl.w <= 0) sl.w = Math.max(56, sl.text.length * 7 + 34);
  if (sl.h <= 0) sl.h = 24;
}

function ensureLabel(data: AvatarTooltipData): BadgeLabel {
  const key = labelKey(data);
  const existing = labels.get(key);
  if (existing) {
    measureLabel(existing);
    return existing;
  }
  const el = document.createElement('span');
  el.className = 'at-label';
  const nameEl = document.createElement('span');
  nameEl.className = 'at-name';
  nameEl.textContent = data.name || 'Участник';
  el.appendChild(nameEl);
  if (data.role) {
    const roleEl = document.createElement('span');
    roleEl.className = 'at-role';
    roleEl.textContent = data.role;
    el.appendChild(roleEl);
  }
  badgeEl.appendChild(el);
  const lab: BadgeLabel = { key, el, o: S(0, ...TEXT_IN), dir: 0, w: 0, h: 0 };
  measureLabel(lab);
  labels.set(key, lab);
  return lab;
}

function setColorTargets(bg: string, fg: string, immediate: boolean): void {
  const parsedBg = parseColor(bg);
  const parsedFg = parseColor(fg);
  if (parsedBg) {
    bgFallback = null;
    BGR.t = parsedBg.r;
    BGG.t = parsedBg.g;
    BGB.t = parsedBg.b;
    tune(BGR, ...COLOR);
    tune(BGG, ...COLOR);
    tune(BGB, ...COLOR);
    if (immediate) {
      snap(BGR);
      snap(BGG);
      snap(BGB);
    }
  } else {
    bgFallback = bg;
  }
  if (parsedFg) {
    fgFallback = null;
    FGR.t = parsedFg.r;
    FGG.t = parsedFg.g;
    FGB.t = parsedFg.b;
    tune(FGR, ...COLOR);
    tune(FGG, ...COLOR);
    tune(FGB, ...COLOR);
    if (immediate) {
      snap(FGR);
      snap(FGG);
      snap(FGB);
    }
  } else {
    fgFallback = fg;
  }
}

interface AnchorGeo {
  cx: number;
  cy: number;
  targetY: number;
  originY: number;
  side: Side;
}

function computeAnchorGeo(el: HTMLElement, badgeH: number, statusCount: number): AnchorGeo {
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const gap = Math.max(8, Math.round(r.height * 0.24));
  const estStatusesH = statusCount > 0 ? STATUS_TOP_GAP + statusCount * (25 + STATUS_GAP) : 0;
  const totalH = badgeH + estStatusesH;
  const vh = window.innerHeight || 900;
  const fitsBottom = r.bottom + gap + totalH <= vh - MARGIN;
  const fitsTop = r.top - gap - totalH >= MARGIN;
  const nextSide: Side = !fitsBottom && fitsTop ? 'top' : 'bottom';
  const targetY = nextSide === 'bottom' ? r.bottom + gap : r.top - gap - badgeH;
  return {
    cx,
    cy,
    targetY,
    originY: cy - badgeH / 2,
    side: nextSide,
  };
}

function syncStatuses(list: readonly AvatarTooltipStatus[], coldOpen: boolean, instant: boolean): void {
  const incomingIds = new Set(list.map((s) => s.id));

  // Уходящие статусы: те, что ещё не успели показаться, убираем сразу без фантомного мигания.
  for (const [id, sl] of [...statusSlots]) {
    if (incomingIds.has(id)) continue;
    if (instant || sl.p.x <= 0.02) {
      sl.el.remove();
      statusSlots.delete(id);
      continue;
    }
    sl.leaving = true;
    sl.el.classList.add('at-leaving');
    sl.wait = 0;
    sl.p.t = 0;
    tune(sl.p, ...STATUS_OUT);
  }

  // Создаём/обновляем активные статусы и замеряем их высоту для точной раскладки.
  const ordered: { sl: StatusSlot; isNew: boolean }[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const tone: AvatarTooltipTone = item.tone ?? 'neutral';
    let sl = statusSlots.get(item.id);
    if (!sl) {
      const el = document.createElement('div');
      el.className = 'at-status';
      el.dataset.statusId = item.id;
      el.dataset.tone = tone;
      const iconEl = document.createElement('span');
      iconEl.className = 'at-status-icon';
      iconEl.setAttribute('aria-hidden', 'true');
      iconEl.innerHTML = item.icon; // статическая константа кода
      const textEl = document.createElement('span');
      textEl.className = 'at-status-text';
      textEl.textContent = item.text;
      el.append(iconEl, textEl);
      statusesEl.appendChild(el);
      sl = {
        id: item.id,
        el,
        iconEl,
        textEl,
        text: item.text,
        icon: item.icon,
        tone,
        w: 0,
        h: 0,
        y: S(0, ...STATUS_MOVE),
        p: S(0, ...STATUS_IN),
        textFade: S(1, ...TEXT_IN),
        wait: 0,
        leaving: false,
        index: i,
      };
      measureStatus(sl);
      statusSlots.set(item.id, sl);
      ordered.push({ sl, isNew: true });
    } else {
      const wasLeaving = sl.leaving;
      sl.leaving = false;
      sl.el.classList.remove('at-leaving');
      sl.index = i;
      if (sl.tone !== tone) {
        sl.tone = tone;
        sl.el.dataset.tone = tone;
      }
      if (sl.icon !== item.icon) {
        sl.icon = item.icon;
        sl.iconEl.innerHTML = item.icon; // статическая константа кода
      }
      if (sl.text !== item.text) {
        sl.text = item.text;
        sl.textEl.textContent = item.text;
        if (!instant && sl.p.x > 0.25) {
          sl.textFade.x = 0.25;
          sl.textFade.v = 0;
          sl.textFade.t = 1;
          tune(sl.textFade, ...TEXT_IN);
        }
      }
      measureStatus(sl);
      sl.p.t = 1;
      tune(sl.p, ...STATUS_IN);
      if (wasLeaving) sl.wait = 0;
      ordered.push({ sl, isNew: false });
    }
  }

  // Считаем вертикальные позиции каскада от края бейджа.
  const newItems = ordered.filter((o) => o.isNew);
  const stepWait = Math.min(CASCADE_STEP, CASCADE_CAP / Math.max(1, newItems.length - 1));
  const baseWait = coldOpen ? COLD_CASCADE_BASE : SWITCH_CASCADE_BASE;
  let newIdx = 0;
  let acc = STATUS_TOP_GAP;

  for (let i = 0; i < ordered.length; i++) {
    const { sl, isNew } = ordered[i];
    sl.el.style.setProperty('--at-i', String(i));
    let targetY: number;
    if (side === 'bottom') {
      targetY = acc;
      acc += sl.h + STATUS_GAP;
    } else {
      acc += sl.h;
      targetY = -acc;
      acc += STATUS_GAP;
    }
    sl.y.t = targetY;
    tune(sl.y, ...STATUS_MOVE);
    if (isNew) {
      sl.y.x = targetY;
      sl.y.v = 0;
      sl.p.t = 1;
      sl.wait = instant ? 0 : baseWait + newIdx * stepWait;
      newIdx++;
    }
    if (instant) {
      snap(sl.y);
      sl.p.x = sl.p.t = 1;
      sl.p.v = 0;
      sl.wait = 0;
      snap(sl.textFade);
      if (cssMode && isNew) {
        sl.el.classList.remove('at-st-enter');
        void sl.el.offsetWidth;
        sl.el.classList.add('at-st-enter');
      }
    }
  }
}

function underZ(from: HTMLElement): string {
  let z = NaN;
  for (let a: HTMLElement | null = from; a && a !== document.body; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (cs.position !== 'static' && cs.zIndex !== 'auto') {
      const n = Number(cs.zIndex);
      if (Number.isFinite(n)) z = n;
    }
  }
  return Number.isFinite(z) ? String(z - 1) : '9';
}

function showFor(el: HTMLElement, fromLiveUpdate = false): void {
  const data = dataMap.get(el);
  if (!data || !el.isConnected || el.getAttribute('aria-expanded') === 'true') {
    hideNow(false);
    return;
  }
  ensure();
  // Подавляем нативный title, если он успел обновиться поверх data-tip
  const nativeTitle = el.getAttribute('title');
  if (nativeTitle !== null) {
    el.removeAttribute('title');
    if (nativeTitle) el.setAttribute('data-tip', nativeTitle);
  }

  const mode = menuMotion();
  const instant = mode !== 'enhanced';
  cssMode = mode === 'normal';
  layer!.classList.toggle('at-css', cssMode);
  // Слой подсказки — строго под плашкой аватара (#topbar / #pages-dock), чтобы бейдж выходил из-под него.
  layer!.style.zIndex = underZ(el);

  const lab = ensureLabel(data);
  const geo = computeAnchorGeo(el, lab.h, data.statuses.length);
  const coldOpen =
    layer!.dataset.state === 'hidden' || (layer!.dataset.state === 'closing' && P.x < 0.08) || geo.side !== side;
  const switching = !coldOpen && activeEl !== null && activeEl !== el;
  const dir = switching ? Math.sign(geo.cx - activeCenterX) : 0;

  side = geo.side;
  layer!.dataset.side = side;
  originY = geo.originY;

  X.t = geo.cx;
  Y.t = geo.targetY;
  W.t = lab.w;
  H.t = lab.h;
  P.t = 1;

  if (coldOpen || instant) {
    if (coldOpen) {
      // Холодный старт: бейдж вырастает из аватара и опускается вниз.
      snap(X);
      snap(Y);
      snap(W);
      snap(H);
      setColorTargets(data.bg, data.fg, true);
      if (instant) {
        P.x = P.t = 1;
        P.v = 0;
      } else {
        P.x = 0;
        P.v = 0;
        tune(P, ...EMERGE);
      }
    } else {
      // Режим «Обычные» или «Выкл» при переключении: ставим цель сразу (в «Обычных» сгладит CSS).
      snap(X);
      snap(Y);
      snap(W);
      snap(H);
      P.x = P.t = 1;
      P.v = 0;
      setColorTargets(data.bg, data.fg, true);
    }
  } else {
    tune(X, ...GLIDE);
    tune(Y, ...GLIDE);
    tune(W, ...SIZE);
    tune(H, ...SIZE);
    tune(P, ...EMERGE);
    setColorTargets(data.bg, data.fg, false);
  }

  // Плавная смена текста на бейдже.
  if (coldOpen || instant) {
    for (const [k, l] of [...labels]) {
      if (l === lab) {
        l.o.x = l.o.t = 1;
        l.o.v = 0;
        l.dir = 0;
        l.el.classList.add('cur');
      } else {
        l.el.remove();
        labels.delete(k);
      }
    }
  } else if (lab.key !== activeLabelKey) {
    for (const l of labels.values()) {
      if (l === lab) {
        l.dir = dir;
        l.o.t = 1;
        tune(l.o, ...TEXT_IN);
        l.el.classList.add('cur');
      } else {
        if (l.o.t === 1) l.dir = -dir;
        l.o.t = 0;
        tune(l.o, ...TEXT_OUT);
        l.el.classList.remove('cur');
      }
    }
  }

  activeLabelKey = lab.key;
  activeEl = el;
  activeCenterX = geo.cx;
  // Пока группа аватаров раскрывается после наведения, держим цикл слежения живым ~300 мс.
  if (coldOpen) trackUntil = performance.now() + 300;

  syncStatuses(data.statuses, coldOpen && !fromLiveUpdate, instant);

  layer!.style.visibility = 'visible';
  layer!.dataset.state = 'shown';

  if (instant) {
    if (cssMode && coldOpen) {
      badgeEl.classList.remove('at-enter');
      void badgeEl.offsetWidth;
      badgeEl.classList.add('at-enter');
      const grp = el.closest('.avatar-group');
      grp?.addEventListener(
        'transitionend',
        () => {
          if (activeEl === el && layer?.dataset.state === 'shown') showFor(el, true);
        },
        { once: true },
      );
    } else {
      badgeEl.classList.remove('at-enter');
    }
    render();
    return;
  }
  badgeEl.classList.remove('at-enter');
  render();
  wake();
}

function hideNow(instant: boolean): void {
  window.clearTimeout(intentTimer);
  intentTimer = 0;
  window.clearTimeout(hideTimer);
  hideTimer = 0;
  hoverEl = null;
  if (!layer || layer.dataset.state === 'hidden') return;
  activeEl = null;
  activeLabelKey = '';
  const mode = menuMotion();
  if (instant || mode !== 'enhanced') {
    P.x = P.t = 0;
    P.v = 0;
    for (const l of labels.values()) l.el.remove();
    labels.clear();
    for (const sl of statusSlots.values()) sl.el.remove();
    statusSlots.clear();
    layer.dataset.state = 'hidden';
    layer.style.visibility = 'hidden';
    return;
  }
  P.t = 0;
  tune(P, ...CLOSE);
  for (const sl of statusSlots.values()) {
    sl.leaving = true;
    sl.el.classList.add('at-leaving');
    sl.wait = 0;
    sl.p.t = 0;
    tune(sl.p, ...STATUS_OUT);
  }
  layer.dataset.state = 'closing';
  wake();
}

// ----- Цикл анимации -----

function trackAnchor(): void {
  if (!activeEl || P.t !== 1) return;
  if (!activeEl.isConnected || activeEl.getAttribute('aria-expanded') === 'true') {
    hideNow(true);
    return;
  }
  const data = dataMap.get(activeEl);
  const geo = computeAnchorGeo(activeEl, H.t || 28, data?.statuses.length ?? 0);
  if (Math.abs(geo.cx - X.t) > 0.25) {
    X.t = geo.cx;
    activeCenterX = geo.cx;
    tune(X, ...GLIDE);
  }
  if (Math.abs(geo.targetY - Y.t) > 0.25) {
    Y.t = geo.targetY;
    originY = geo.originY;
    tune(Y, ...GLIDE);
  }
}

function frame(dt: number): void {
  if (!layer || layer.dataset.state === 'hidden') return;
  trackAnchor();
  if (menuMotion() !== 'enhanced') {
    [X, Y, W, H, P, BGR, BGG, BGB, FGR, FGG, FGB].forEach(snap);
    for (const l of labels.values()) snap(l.o);
    for (const sl of statusSlots.values()) {
      sl.wait = 0;
      snap(sl.y);
      snap(sl.p);
      snap(sl.textFade);
    }
    return;
  }
  step(X, dt);
  step(Y, dt);
  step(W, dt);
  step(H, dt);
  step(P, dt);
  step(BGR, dt);
  step(BGG, dt);
  step(BGB, dt);
  step(FGR, dt);
  step(FGG, dt);
  step(FGB, dt);
  for (const l of labels.values()) step(l.o, dt);
  for (const sl of statusSlots.values()) {
    step(sl.y, dt);
    step(sl.textFade, dt);
    if (sl.wait > 0) sl.wait = Math.max(0, sl.wait - dt);
    else step(sl.p, dt);
  }
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  const inv = 1 - c;
  return 1 - inv * inv * inv;
}

function render(): void {
  if (!layer || layer.dataset.state === 'hidden') return;
  const vw = window.innerWidth || 1280;
  const t = clamp(P.x, 0, 1);
  const over = Math.max(0, P.x - 1);
  // Сдвиг вниз опережает раскрытие ширины, а масштаб начинается с точки (0) с плавной интерполяцией,
  // чтобы даже длинное имя не выглядывало по бокам аватара в начале появления.
  const yProg = easeOutCubic(t) + over * 0.45;
  const scaleProg = smoothstep(t) + over * 0.35;
  const badgeOp = smoothstep(t * 1.45);
  const w = Math.max(36, W.x);
  const h = Math.max(22, H.x);
  const badgeLeft = clamp(X.x - w / 2, MARGIN, Math.max(MARGIN, vw - w - MARGIN));
  const badgeCenterX = badgeLeft + w / 2;
  const badgeTop = originY + (Y.x - originY) * yProg;
  const badgeScale = Math.max(0, scaleProg);

  badgeEl.style.width = `${w.toFixed(2)}px`;
  badgeEl.style.height = `${h.toFixed(2)}px`;
  badgeEl.style.opacity = badgeOp.toFixed(3);
  badgeEl.style.backgroundColor = bgFallback ?? rgbCss(BGR.x, BGG.x, BGB.x);
  badgeEl.style.color = fgFallback ?? rgbCss(FGR.x, FGG.x, FGB.x);
  badgeEl.style.transform = `translate3d(${badgeLeft.toFixed(2)}px, ${badgeTop.toFixed(2)}px, 0) scale(${badgeScale.toFixed(4)})`;

  for (const [k, lab] of [...labels]) {
    if (lab.o.t === 0 && lab.o.x <= 0.02) {
      lab.el.remove();
      labels.delete(k);
      continue;
    }
    const o = smoothstep(lab.o.x);
    const shift = lab.dir * (1 - o) * SLIDE_X;
    lab.el.style.opacity = o.toFixed(3);
    lab.el.style.transform = `translate3d(calc(-50% + ${shift.toFixed(2)}px), -50%, 0)`;
    lab.el.style.filter = o > 0.02 && o < 0.96 ? `blur(${((1 - o) * 1.8).toFixed(2)}px)` : 'none';
  }

  const stackAnchorY = side === 'bottom' ? badgeTop + h : badgeTop;
  const slideDir = side === 'bottom' ? -1 : 1;
  const parentAlpha = smoothstep(t * 1.45);

  for (const [id, sl] of [...statusSlots]) {
    if (sl.leaving && sl.p.x <= 0.02) {
      sl.el.remove();
      statusSlots.delete(id);
      continue;
    }
    const st = clamp(sl.p.x, 0, 1);
    const sOver = Math.max(0, sl.p.x - 1);
    const sp = smoothstep(st) + sOver * 0.3;
    const so = smoothstep(st * 1.4) * parentAlpha;
    const pillLeft = clamp(badgeCenterX - sl.w / 2, MARGIN, Math.max(MARGIN, vw - sl.w - MARGIN));
    const pillTop = stackAnchorY + sl.y.x + slideDir * (1 - sp) * STATUS_SLIDE_Y;
    const pillScale = 0.78 + 0.22 * sp;
    sl.el.style.opacity = so.toFixed(3);
    sl.el.style.transform = `translate3d(${pillLeft.toFixed(2)}px, ${pillTop.toFixed(2)}px, 0) scale(${pillScale.toFixed(4)})`;
    sl.textEl.style.opacity = clamp(sl.textFade.x, 0, 1).toFixed(3);
  }

  if (P.t === 0 && P.x <= 0.015 && statusSlots.size === 0) {
    for (const l of labels.values()) l.el.remove();
    labels.clear();
    layer.dataset.state = 'hidden';
    layer.style.visibility = 'hidden';
  }
}

function settled(): boolean {
  if (!layer || layer.dataset.state === 'hidden') return true;
  if (menuMotion() !== 'enhanced') return true;
  if (activeEl && performance.now() < trackUntil) return false;
  const geomStill =
    atRest(X, 0.15) &&
    atRest(Y, 0.15) &&
    atRest(W, 0.15) &&
    atRest(H, 0.15) &&
    atRest(P, 0.003) &&
    atRest(BGR, 0.4) &&
    atRest(BGG, 0.4) &&
    atRest(BGB, 0.4) &&
    atRest(FGR, 0.4) &&
    atRest(FGG, 0.4) &&
    atRest(FGB, 0.4);
  if (!geomStill) return false;
  for (const l of labels.values()) if (!atRest(l.o, 0.004)) return false;
  for (const sl of statusSlots.values()) {
    if (sl.wait > 0 || !atRest(sl.y, 0.15) || !atRest(sl.p, 0.004) || !atRest(sl.textFade, 0.005)) return false;
  }
  return true;
}

// ----- Публичное API -----

/** Привязать (или обновить) структурированную подсказку к узлу аватара. */
export function setAvatarTooltip(el: HTMLElement, data: AvatarTooltipData): void {
  dataMap.set(el, data);
  el.dataset.avatarTip = '1';
  // Если курсор уже на этом аватаре — обновляем бейдж и статусы на месте без закрытия.
  if (activeEl === el && layer && layer.dataset.state === 'shown') {
    showFor(el, true);
  }
}

/** Найти ближайший узел аватара, которому назначена новая подсказка. */
export function avatarTipTarget(start: EventTarget | null): HTMLElement | null {
  const el = start instanceof Element ? start.closest<HTMLElement>('[data-avatar-tip="1"]') : null;
  if (!el || el.classList.contains('more') || !dataMap.has(el)) return null;
  return el;
}

/** Курсор (или фокус с клавиатуры) перешёл на аватар. */
export function avatarTipOver(el: HTMLElement): void {
  if (!dataMap.has(el)) return;
  if (el.getAttribute('aria-expanded') === 'true') {
    hideNow(true);
    return;
  }
  window.clearTimeout(hideTimer);
  hideTimer = 0;
  hoverEl = el;
  window.clearTimeout(intentTimer);
  intentTimer = 0;

  // Бейдж уже показан или ещё не успел полностью свернуться — переключаемся сразу, не пропадая!
  const warm = layer !== null && (layer.dataset.state === 'shown' || (layer.dataset.state === 'closing' && P.x > 0.08));
  if (warm || activeEl === el) {
    showFor(el);
    return;
  }
  intentTimer = window.setTimeout(() => {
    intentTimer = 0;
    if (hoverEl === el && el.isConnected && el.getAttribute('aria-expanded') !== 'true') {
      showFor(el);
    }
  }, INTENT_DELAY);
}

/** Курсор ушёл с аватара; now — скрыть сразу (клик, прокрутка, Escape, открытие меню). */
export function avatarTipLeave(now = false): void {
  window.clearTimeout(intentTimer);
  intentTimer = 0;
  window.clearTimeout(hideTimer);
  hideTimer = 0;
  if (now) {
    hideNow(true);
    return;
  }
  hoverEl = null;
  if (!layer || layer.dataset.state === 'hidden') return;
  hideTimer = window.setTimeout(() => {
    hideTimer = 0;
    if (!hoverEl) hideNow(false);
  }, HIDE_DELAY);
}

/** Показывается ли (или ждёт ли показа) подсказка аватара сейчас. */
export function avatarTipActive(): boolean {
  return hoverEl !== null || activeEl !== null || (layer !== null && layer.dataset.state !== 'hidden');
}

/** Сброс состояния для модульных тестов. */
export function resetAvatarTooltip(): void {
  hideNow(true);
  if (layer) {
    layer.remove();
    layer = null;
  }
}
