// Раздел «Звонок» в правой боковой панели: участники, поднятые руки, ожидание и допуск.
// Визуальный язык и ритм совпадают с окном «Поделиться» (src/share-dialog.ts) и видами панели (src/panel-view.ts):
// единый каркас с тонкой полосой прокрутки, плоские строки участников с аватарами, карточки настроек без вложенных рамок.
// Узлы формы и списков обновляются на месте (reconcile), чтобы не сбивать фокус и пружинные анимации.
// Безопасность (Strict CSP): имена и ошибки — только через textContent; через innerHTML вставляются лишь SVG-константы.

import { closeAvatarMenu, openAvatarMenu, type AvatarMenuEntry } from '../avatar-menu';
import { isAvatarEmoji, isAvatarPhoto } from '../avatar-value';
import { collabAvatar, collabUsers, type CollabUser } from '../collab';
import { goToParticipant } from '../collab-presence';
import { cursorPreset, isCursorId } from '../cursors';
import { HAND_UP_ICON, MIC_OFF_ICON, ICON_ARROW, ICONS, MORE_ICON, PIN_ICON, svg } from '../icons';
import { S, clamp, motionEnabled, reduceMotion, register, step, tune, uiAnimOff, wake, type Spring } from '../motion';
import { pushNotice } from '../notify-center';
import { iconEl, panelScaffold, setTip } from '../panel-view';
import { getParticipantInitials } from '../presence';
import { myAvatar, myCursorId } from '../profile';
import { button, el } from './board-controls';
import type { CallController } from './call-controller';
import { normalizeCallError } from './errors';
import type { CallAdmissionMode, CallParticipantView, CallRaisedHand, CallSnapshot, CallWaitingRequest } from './types';

const PHONE_ICON = svg('<path d="M4 3h4l2 5-3 2q2 5 7 7l2-3 5 2v4q0 2-4 1A19 19 0 0 1 3 7Q2 3 4 3Z"/>');
const CLOCK_ICON = svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>');
const ALERT_ICON = svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16.5h.01"/>');
const LOCK_CLOSED_ICON = svg(
  '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
);
const LOCK_OPEN_ICON = svg(
  '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.6"/>',
);
const MIC_ON_ICON = svg('<path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10a7 7 0 0 0 14 0M12 17v4M9 21h6"/>');
const OWNER_COLOR = { bg: '#e03131', fg: '#ffffff' };
const GUEST_COLOR = { bg: 'var(--accent-soft)', fg: 'var(--accent)' };
/** Пружина сегментного переключателя (как в src/segmented.ts). */
const SEG_SPRING: readonly [number, number] = [420, 38];

export interface OrderedCallParticipant {
  participant: CallParticipantView;
  handOrder: number | null;
}

export interface CallSidePanelActions {
  isPinned?(identity: string): boolean;
  togglePin?(identity: string): void;
}

export interface CallSidePanelHandle {
  render(s: CallSnapshot, preview?: { names?: string[] }): void;
  show?(): void;
}

/** Упорядочивает участников: сначала с поднятой рукой по времени, затем остальные. */
export function orderCallParticipants(
  participants: ReadonlyArray<CallParticipantView>,
  raisedHands: ReadonlyArray<CallRaisedHand>,
): OrderedCallParticipant[] {
  const orderByIdentity = new Map<string, number>();
  raisedHands.forEach((h, idx) => orderByIdentity.set(h.identity, idx + 1));

  return participants
    .map((participant, index) => ({
      participant,
      handOrder: orderByIdentity.get(participant.identity) ?? null,
      index,
    }))
    .sort((a, b) => {
      if (a.handOrder !== null && b.handOrder !== null) return a.handOrder - b.handOrder;
      if (a.handOrder !== null) return -1;
      if (b.handOrder !== null) return 1;
      return a.index - b.index;
    })
    .map(({ participant, handOrder }) => ({ participant, handOrder }));
}

function panelSignature(s: CallSnapshot, actions?: CallSidePanelActions): string {
  return JSON.stringify({
    state: s.state,
    callId: s.call?.id ?? null,
    isHost: Boolean(s.role === 'host' && s.call?.isHost),
    localIdentity: s.localIdentity,
    admissionMode: s.admissionMode,
    entryLocked: s.entryLocked,
    admissionStatus: s.admissionStatus,
    handRaised: s.handRaised,
    handBlocked: s.handBlocked,
    handBlockedIdentities: s.handBlockedIdentities,
    waitingRequests: s.waitingRequests.map((r) => [r.identity, r.displayName, r.requestedAt]),
    raisedHands: s.raisedHands.map((h) => [h.identity, h.displayName, h.raisedAt]),
    participants: s.participants.map((p) => [
      p.identity,
      p.name,
      p.isLocal,
      p.isHost,
      p.micEnabled,
      p.isSpeaking,
      p.raisedHandAt,
      Boolean(actions?.isPinned?.(p.identity)),
    ]),
    error: s.state === 'failed' ? (s.lastError?.message ?? s.disconnectReason ?? '') : '',
  });
}

/** Обновить список по ключам: существующие узлы правятся на месте, фокус не сбрасывается. */
function reconcile<T>(
  list: HTMLElement,
  items: readonly T[],
  keyOf: (item: T) => string,
  renderItem: (item: T, prev: HTMLElement | null, index: number) => HTMLElement,
): void {
  const prev = new Map<string, HTMLElement>();
  for (const child of [...list.children] as HTMLElement[]) {
    if (child.dataset.key) prev.set(child.dataset.key, child);
  }
  const keep = new Set<string>();
  items.forEach((item, index) => {
    const key = keyOf(item);
    keep.add(key);
    const node = renderItem(item, prev.get(key) ?? null, index);
    node.dataset.key = key;
    const at = list.children[index];
    if (at !== node) list.insertBefore(node, at ?? null);
  });
  for (const [key, node] of prev) {
    if (!keep.has(key)) node.remove();
  }
}

/** Находит участника в присутствии доски по идентификатору звонка. */
function findCollabUser(identity: string): CollabUser | undefined {
  return collabUsers().find((u) => u.callIdentity === identity);
}

/** Подбирает аватар и цвета круга участника из присутствия доски, профиля или роли. */
function participantVisual(
  p: { identity: string; name: string; isLocal?: boolean; isHost?: boolean },
  matched?: CollabUser,
): {
  avatar: string | null;
  bg: string;
  fg: string;
} {
  if (matched) {
    const avatar = p.isLocal ? myAvatar() : collabAvatar(matched);
    if (matched.cursorId && isCursorId(matched.cursorId)) {
      const preset = cursorPreset(matched.cursorId);
      return { avatar, bg: preset.badgeBg, fg: preset.badgeText };
    }
    if (/^#[0-9a-fA-F]{6}$/.test(matched.color)) {
      return { avatar, bg: matched.color, fg: '#ffffff' };
    }
    return { avatar, bg: p.isHost ? OWNER_COLOR.bg : GUEST_COLOR.bg, fg: p.isHost ? OWNER_COLOR.fg : GUEST_COLOR.fg };
  }
  if (p.isLocal) {
    const cid = myCursorId();
    const preset = isCursorId(cid) ? cursorPreset(cid) : null;
    return {
      avatar: myAvatar(),
      bg: preset ? preset.badgeBg : p.isHost ? OWNER_COLOR.bg : GUEST_COLOR.bg,
      fg: preset ? preset.badgeText : p.isHost ? OWNER_COLOR.fg : GUEST_COLOR.fg,
    };
  }
  if (p.isHost) return { avatar: null, ...OWNER_COLOR };
  return { avatar: null, ...GUEST_COLOR };
}

/** Обновляет содержимое круглого аватара (фото, смайл или инициалы) без лишних перестроек. */
function paintAvatar(node: HTMLElement, name: string, visual: { avatar: string | null; bg: string; fg: string }): void {
  const photo = isAvatarPhoto(visual.avatar) ? visual.avatar : null;
  const emoji = !photo && isAvatarEmoji(visual.avatar) ? visual.avatar : null;
  const initials = getParticipantInitials(name);
  const faceKey = photo ? `p:${photo}` : emoji ? `e:${emoji}` : `i:${initials}`;
  if (node.dataset.face !== faceKey) {
    node.dataset.face = faceKey;
    node.classList.toggle('is-photo', Boolean(photo));
    node.classList.toggle('is-emoji', Boolean(emoji));
    node.textContent = '';
    if (photo) {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      img.src = photo;
      node.append(img);
    } else {
      node.textContent = emoji ?? initials;
    }
  }
  node.style.background = visual.bg;
  node.style.color = visual.fg;
}

interface AdmissionSegControl {
  readonly el: HTMLElement;
  setMode(mode: CallAdmissionMode, animate?: boolean): void;
  measure(): void;
}

/** Сегментный переключатель режима входа со скользящей «пилюлей» (пружина / CSS / без анимации). */
function createAdmissionSegmented(onSelect: (mode: CallAdmissionMode) => unknown): AdmissionSegControl {
  const root = el('div', 'seg call-seg');
  root.role = 'group';
  root.ariaLabel = 'Режим входа в звонок';

  const pill = el('span', 'seg-pill call-seg-pill');
  pill.setAttribute('aria-hidden', 'true');

  const autoBtn = button('Автоматический вход', () => onSelect('auto'));
  autoBtn.className = 'seg-opt call-seg-opt';
  setTip(autoBtn, 'Новые участники подключаются сразу');

  const manualBtn = button('После подтверждения', () => onSelect('manual'));
  manualBtn.className = 'seg-opt call-seg-opt';
  setTip(manualBtn, 'Новые участники ждут подтверждения ведущего');

  const btns: [HTMLButtonElement, HTMLButtonElement] = [autoBtn, manualBtn];
  root.append(pill, autoBtn, manualBtn);

  let currentIndex = 0;
  let rects: Array<{ left: number; width: number }> = [];
  let moving = false;
  let loopRegistered = false;
  const spring: Spring = S(0, ...SEG_SPRING);

  const paintPill = (pos: number): void => {
    if (rects.length < 2) {
      pill.style.removeProperty('width');
      pill.style.removeProperty('transform');
      return;
    }
    const q = clamp(pos, 0, 1);
    const left = rects[0].left + (rects[1].left - rects[0].left) * q;
    const width = rects[0].width + (rects[1].width - rects[0].width) * q;
    pill.style.width = `${width.toFixed(2)}px`;
    pill.style.transform = `translateX(${left.toFixed(2)}px)`;
  };

  const measure = (): void => {
    const box = root.getBoundingClientRect();
    if (box.width <= 0) {
      rects = [];
      paintPill(spring.x);
      return;
    }
    rects = btns.map((b) => {
      const r = b.getBoundingClientRect();
      return { left: r.left - box.left, width: r.width };
    });
    paintPill(spring.x);
  };

  const ensureLoop = (): void => {
    if (loopRegistered) return;
    loopRegistered = true;
    register({
      frame(dt) {
        if (moving) step(spring, dt);
      },
      render() {
        if (!moving) return;
        const done = !root.isConnected || (Math.abs(spring.x - spring.t) < 0.001 && Math.abs(spring.v) < 0.01);
        if (done) {
          spring.x = spring.t;
          spring.v = 0;
          moving = false;
        }
        paintPill(spring.x);
      },
      settled: () => !moving,
    });
  };

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
  ro?.observe(root);

  function setMode(mode: CallAdmissionMode, animate = true): void {
    const next = mode === 'manual' ? 1 : 0;
    const changed = next !== currentIndex;
    currentIndex = next;
    root.dataset.index = String(next);
    autoBtn.ariaPressed = String(next === 0);
    manualBtn.ariaPressed = String(next === 1);

    measure();
    const shouldAnimate = animate && changed && rects.length === 2 && !uiAnimOff() && !reduceMotion();
    if (shouldAnimate && motionEnabled()) {
      root.classList.remove('seg-css');
      tune(spring, ...SEG_SPRING);
      spring.t = next;
      moving = true;
      ensureLoop();
      wake();
    } else {
      moving = false;
      spring.x = spring.t = next;
      spring.v = 0;
      root.classList.toggle('seg-css', shouldAnimate);
      paintPill(next);
    }
  }

  setMode('auto', false);
  return { el: root, setMode, measure };
}

interface RosterRowState {
  participant: CallParticipantView;
  hand: CallRaisedHand | null;
  isHost: boolean;
  handBlocked: boolean;
  lowerBtn: HTMLButtonElement;
  selfMicBtn: HTMLButtonElement;
  muteBtn: HTMLButtonElement;
  moreBtn: HTMLButtonElement;
  micOff: HTMLSpanElement;
  handBadge: HTMLElement;
}

export function mountCallSidePanel(
  host: HTMLElement,
  ctrl: CallController,
  actions?: CallSidePanelActions,
): CallSidePanelHandle {
  host.replaceChildren();
  const { root, box, body, scroll } = panelScaffold(host, 'call');
  let lastKey = '';
  let currentCallId = '';
  let currentEntryLocked = false;
  let hasMountedActive = false;

  const runModeration = async (run: () => Promise<unknown>, okTitle?: string) => {
    try {
      await run();
      if (okTitle) pushNotice({ title: okTitle, quiet: true });
    } catch (e) {
      pushNotice({ title: normalizeCallError(e).message, level: 'warn' });
    }
  };

  // ----- Верхняя закреплённая панель активного звонка: «Поднять руку» и статус переподключения -----
  const head = el('div', 'call-head');
  const handBtn = button('Поднять руку', () => ctrl.toggleHandRaised());
  handBtn.className = 'bc-hand-btn call-hand-toggle';
  const handIcon = iconEl('call-btn-icon', HAND_UP_ICON);
  const handLabel = el('span', 'call-hand-label', 'Поднять руку');
  handBtn.replaceChildren(handIcon, handLabel);

  const reconnectBanner = el('div', 'call-reconnect-banner', 'Восстанавливаем связь…');
  reconnectBanner.role = 'status';
  reconnectBanner.hidden = true;
  head.append(handBtn, reconnectBanner);

  // ----- Экран состояний вне активного звонка (пусто / ожидание / подключение / ошибка) -----
  const stateBox = el('div', 'call-state');
  const stateIcon = el('span', 'call-state-icon');
  stateIcon.setAttribute('aria-hidden', 'true');
  const stateTitle = el('strong', 'call-state-title');
  const stateHint = el('p', 'call-state-hint');
  const cancelWaitBtn = button('Отменить запрос', () => ctrl.leave());
  cancelWaitBtn.className = 'call-btn-soft call-state-action';
  stateBox.append(stateIcon, stateTitle, stateHint);

  // ----- Прокручиваемое содержимое активного звонка -----
  const activeInner = el('div', 'call-inner');

  // Секция «Допуск в звонок» (только для ведущего)
  const admissionSection = el('section', 'call-section');
  admissionSection.dataset.section = 'admission';
  const admissionHead = el('div', 'call-sec-head');
  const admissionTitle = el('h3', 'call-sec-title', 'Допуск в звонок');
  setTip(admissionTitle, 'Кто может подключиться к этому звонку');
  admissionHead.append(admissionTitle);

  const admissionCard = el('div', 'call-card call-admission-card');
  const admissionSeg = createAdmissionSegmented((mode) => ctrl.setAdmissionMode(mode));

  const lockRow = el('div', 'call-setting call-lock-row');
  const lockIcon = iconEl('call-setting-icon', LOCK_OPEN_ICON);
  const lockStatusText = el('span', 'call-setting-label', 'Вход открыт');
  const lockBtn = button('Закрыть вход', () => ctrl.setEntryLocked(!currentEntryLocked));
  lockBtn.className = 'bc-lock-btn call-btn-soft danger';
  lockRow.append(lockIcon, lockStatusText, lockBtn);

  admissionCard.append(admissionSeg.el, lockRow);
  admissionSection.append(admissionHead, admissionCard);

  // Секция «Ожидают входа» (только для ведущего)
  const waitSection = el('section', 'call-section');
  waitSection.dataset.section = 'waiting';
  const waitHead = el('div', 'call-sec-head');
  const waitTitle = el('h3', 'call-sec-title', 'Ожидают входа');
  const waitCount = el('span', 'call-sec-badge call-badge-accent');
  waitHead.append(waitTitle, waitCount);
  const waitEmpty = el('p', 'call-empty-line', 'Ожидающих сейчас нет');
  const waitCard = el('div', 'call-card');
  const waitList = el('ul', 'call-list');
  waitCard.append(waitList);
  waitSection.append(waitHead, waitEmpty, waitCard);

  // Секция «Поднятые руки» (только для ведущего)
  const handsSection = el('section', 'call-section');
  handsSection.dataset.section = 'hands-queue';
  const handsHead = el('div', 'call-sec-head');
  const handsTitle = el('h3', 'call-sec-title', 'Поднятые руки');
  const handsCount = el('span', 'call-sec-badge call-badge-warm');
  handsHead.append(handsTitle, handsCount);
  const handsCard = el('div', 'call-card');
  const handsList = el('ol', 'bc-hands-queue call-list');
  handsCard.append(handsList);
  handsSection.append(handsHead, handsCard);

  // Секция «Участники» (видна всем)
  const rosterSection = el('section', 'call-section');
  rosterSection.dataset.section = 'participants';
  const rosterHead = el('div', 'call-sec-head');
  const rosterTitle = el('h3', 'call-sec-title', 'Участники');
  const rosterCount = el('span', 'call-sec-count');
  const rosterStatus = el('span', 'call-status-chip');
  rosterHead.append(rosterTitle, rosterCount, rosterStatus);
  const rosterList = el('ul', 'call-people');
  rosterSection.append(rosterHead, rosterList);

  // Актуальные ссылки для обработчиков внутри переиспользуемых строк
  const waitingRef = new WeakMap<HTMLElement, { identity: string }>();
  const queueHandRef = new WeakMap<HTMLElement, { hand: CallRaisedHand; lowerBtn: HTMLButtonElement }>();
  const rosterRef = new WeakMap<HTMLElement, RosterRowState>();

  /** Собирает пункты меню действий для удалённого участника. */
  function buildParticipantMenuEntries(stateRef: RosterRowState): AvatarMenuEntry[] {
    const p = stateRef.participant;
    if (p.isLocal) return [];
    const entries: AvatarMenuEntry[] = [];
    const matched = findCollabUser(p.identity);
    if (matched) {
      entries.push({
        kind: 'action',
        id: 'goto',
        label: 'Перейти на доске',
        icon: ICON_ARROW,
        run: () => goToParticipant(matched, 'avatar'),
      });
    }
    if (actions?.togglePin) {
      const pinned = Boolean(actions.isPinned?.(p.identity));
      entries.push({
        kind: 'action',
        id: 'pin',
        label: pinned ? 'Открепить карточку' : 'Закрепить карточку',
        icon: PIN_ICON,
        run: () => actions.togglePin!(p.identity),
      });
    }
    if (stateRef.isHost) {
      if (p.micEnabled) {
        entries.push({
          kind: 'action',
          id: 'mute',
          label: 'Выключить микрофон',
          icon: MIC_OFF_ICON,
          run: () => void runModeration(() => ctrl.muteParticipant(p.identity), `Микрофон выключен: ${p.name}`),
        });
      }
      if (stateRef.hand) {
        const raised = stateRef.hand;
        entries.push({
          kind: 'action',
          id: 'lower-hand',
          label: 'Опустить руку',
          icon: HAND_UP_ICON,
          run: () => {
            if (!currentCallId) return;
            void runModeration(() => ctrl.lowerParticipantHand(currentCallId, raised.identity, raised.raisedAt));
          },
        });
      }
      entries.push({
        kind: 'action',
        id: 'hand-block',
        label: stateRef.handBlocked ? 'Разрешить поднимать руку' : 'Запретить поднимать руку',
        icon: stateRef.handBlocked ? HAND_UP_ICON : ICONS.ban,
        run: () => {
          const nextBlocked = !stateRef.handBlocked;
          void runModeration(
            () => ctrl.setParticipantHandBlocked(p.identity, nextBlocked),
            nextBlocked ? `Поднятие руки запрещено: ${p.name}` : `Поднятие руки разрешено: ${p.name}`,
          );
        },
      });
      if (entries.length > 0) entries.push({ kind: 'sep' });
      entries.push({
        kind: 'action',
        id: 'kick',
        label: 'Удалить из звонка',
        icon: ICONS.del,
        danger: true,
        confirm: 'Точно удалить?',
        run: () => void runModeration(() => ctrl.removeParticipant(p.identity), `${p.name} удалён из звонка`),
      });
    }
    return entries;
  }

  function renderStateScreen(
    kind: 'waiting' | 'connecting' | 'error' | 'empty',
    titleText: string,
    hintText: string,
  ): void {
    stateBox.querySelector('.bc-preview-list')?.remove();
    closeAvatarMenu(true);
    head.remove();
    activeInner.remove();
    hasMountedActive = false;

    stateBox.dataset.kind = kind;
    if (kind === 'waiting') stateBox.dataset.section = 'waiting-self';
    else delete stateBox.dataset.section;

    const svgStr = kind === 'waiting' ? CLOCK_ICON : kind === 'error' ? ALERT_ICON : PHONE_ICON;
    if (stateIcon.dataset.kind !== kind) {
      stateIcon.dataset.kind = kind;
      stateIcon.innerHTML = svgStr; // статическая SVG-константа
    }
    stateTitle.textContent = titleText;
    stateHint.textContent = hintText;
    stateHint.hidden = !hintText;

    if (kind === 'waiting') {
      if (cancelWaitBtn.parentElement !== stateBox) stateBox.append(cancelWaitBtn);
    } else {
      cancelWaitBtn.remove();
    }

    if (stateBox.parentElement !== body) body.replaceChildren(stateBox);
    scroll.sync();
  }

  function renderWaitingRows(requests: ReadonlyArray<CallWaitingRequest>): void {
    const hasRequests = requests.length > 0;
    waitCount.textContent = hasRequests ? String(requests.length) : '';
    waitCount.hidden = !hasRequests;
    waitEmpty.hidden = hasRequests;
    waitCard.hidden = !hasRequests;

    reconcile(
      waitList,
      requests,
      (r) => r.identity,
      (req, prev) => {
        let item = prev;
        if (!item) {
          item = el('li', 'bc-waiting-item');
          const av = el('span', 'call-avatar');
          av.setAttribute('aria-hidden', 'true');
          const nameEl = el('span', 'bc-waiting-name');
          const actionsWrap = el('div', 'bc-waiting-actions');
          const ref = { identity: req.identity };
          waitingRef.set(item, ref);

          const approve = button('Принять', () => ctrl.approveWaitingParticipant(ref.identity));
          approve.className = 'bc-approve-btn call-btn-primary';
          const reject = button('Отклонить', () => ctrl.rejectWaitingParticipant(ref.identity));
          reject.className = 'bc-reject-btn call-btn-ghost';
          actionsWrap.append(approve, reject);
          item.append(av, nameEl, actionsWrap);
        }
        item.dataset.identity = req.identity;
        waitingRef.get(item)!.identity = req.identity;
        paintAvatar(item.querySelector<HTMLElement>('.call-avatar')!, req.displayName, {
          avatar: null,
          ...GUEST_COLOR,
        });
        const nameEl = item.querySelector<HTMLElement>('.bc-waiting-name')!;
        nameEl.textContent = req.displayName;
        setTip(nameEl, req.displayName);
        return item;
      },
    );
  }

  function renderHandsQueue(hands: ReadonlyArray<CallRaisedHand>, localIdentity: string | null): void {
    handsCount.textContent = String(hands.length);
    reconcile(
      handsList,
      hands,
      (h) => h.identity,
      (hand, prev, idx) => {
        let item = prev;
        if (!item) {
          item = el('li', 'bc-hand-queue-item');
          const order = el('span', 'bc-hand-order');
          const nameEl = el('span', 'bc-hand-name');
          const lowerBtn = button('Опустить руку', () => {
            const stateRef = queueHandRef.get(item!);
            if (!currentCallId || !stateRef) return;
            return ctrl.lowerParticipantHand(currentCallId, stateRef.hand.identity, stateRef.hand.raisedAt);
          });
          lowerBtn.className = 'bc-lower-hand call-btn-inline';
          queueHandRef.set(item, { hand, lowerBtn });
          item.append(order, nameEl, lowerBtn);
        }
        item.dataset.identity = hand.identity;
        const ref = queueHandRef.get(item)!;
        ref.hand = hand;
        item.querySelector<HTMLElement>('.bc-hand-order')!.textContent = String(idx + 1);
        const labelText = hand.displayName + (hand.identity === localIdentity ? ' (Вы)' : '');
        const nameEl = item.querySelector<HTMLElement>('.bc-hand-name')!;
        nameEl.textContent = labelText;
        setTip(nameEl, labelText);

        const canLower = hand.identity !== localIdentity;
        if (canLower && ref.lowerBtn.parentElement !== item) item.append(ref.lowerBtn);
        else if (!canLower && ref.lowerBtn.parentElement) ref.lowerBtn.remove();
        return item;
      },
    );
  }

  function syncRowEndChildren(end: HTMLElement, desired: HTMLElement[]): void {
    for (const child of [...end.children] as HTMLElement[]) {
      if (!desired.includes(child)) child.remove();
    }
    desired.forEach((node, idx) => {
      const at = end.children[idx];
      if (at !== node) end.insertBefore(node, at ?? null);
    });
  }

  function renderRoster(s: CallSnapshot, isHost: boolean): void {
    rosterCount.textContent = String(s.participants.length);
    if (s.entryLocked) {
      rosterStatus.textContent = 'Вход закрыт';
      rosterStatus.className = 'call-status-chip is-locked';
      rosterStatus.hidden = false;
    } else if (s.admissionMode === 'manual') {
      rosterStatus.textContent = 'По подтверждению';
      rosterStatus.className = 'call-status-chip';
      rosterStatus.hidden = false;
    } else {
      rosterStatus.textContent = '';
      rosterStatus.hidden = true;
    }

    const ordered = orderCallParticipants(s.participants, s.raisedHands);
    const handBlockedSet = isHost ? new Set(s.handBlockedIdentities) : null;
    reconcile(
      rosterList,
      ordered,
      (x) => x.participant.identity,
      ({ participant: p, handOrder }, prev) => {
        let item = prev;
        if (!item) {
          item = el('li', 'bc-person');
          const av = el('span', 'call-avatar');
          av.setAttribute('aria-hidden', 'true');
          const text = el('div', 'call-person-text');
          const nameEl = el('span', 'bc-person-name');
          const metaEl = el('span', 'bc-person-meta');
          text.append(nameEl, metaEl);
          const end = el('div', 'call-person-end');

          const handBadge = el('span', 'call-hand-badge');
          handBadge.append(iconEl('call-hand-badge-icon', HAND_UP_ICON), el('span', 'call-hand-badge-num'));

          const lowerBtn = button('Опустить руку', () => {
            const stateRef = rosterRef.get(item!);
            if (!currentCallId || !stateRef?.hand) return;
            return ctrl.lowerParticipantHand(currentCallId, stateRef.hand.identity, stateRef.hand.raisedAt);
          });
          lowerBtn.className = 'bc-lower-hand call-btn-inline';

          const selfMicBtn = button('Микрофон', () => ctrl.toggleMicrophone(), MIC_ON_ICON);
          selfMicBtn.className = 'call-icon-btn bc-mic-btn';

          const muteBtn = button(
            'Выключить микрофон участника',
            async () => {
              const stateRef = rosterRef.get(item!);
              if (!stateRef) return;
              await ctrl.muteParticipant(stateRef.participant.identity);
              pushNotice({ title: `Микрофон выключен: ${stateRef.participant.name}`, quiet: true });
            },
            MIC_ON_ICON,
          );
          muteBtn.className = 'call-icon-btn bc-mute-btn';

          const micOff = iconEl('call-mic-off', MIC_OFF_ICON);
          setTip(micOff, 'Микрофон выключен');

          const moreBtn = el('button', 'call-icon-btn call-more-btn');
          moreBtn.type = 'button';
          moreBtn.setAttribute('aria-haspopup', 'menu');
          moreBtn.setAttribute('aria-expanded', 'false');
          moreBtn.innerHTML = MORE_ICON; // статическая SVG-константа
          moreBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const stateRef = rosterRef.get(item!);
            if (!stateRef) return;
            if (moreBtn.getAttribute('aria-expanded') === 'true') {
              closeAvatarMenu();
              return;
            }
            const entries = buildParticipantMenuEntries(stateRef);
            if (entries.length === 0) return;
            const part = stateRef.participant;
            const matched = findCollabUser(part.identity);
            const visual = participantVisual(part, matched);
            const subParts: string[] = [];
            if (part.isHost) subParts.push('Ведущий');
            if (stateRef.handBlocked) subParts.push('Без поднятия руки');
            if (!part.micEnabled) subParts.push('Без звука');
            openAvatarMenu({
              anchor: moreBtn,
              face: {
                name: part.name,
                bg: visual.bg,
                fg: visual.fg,
                avatar: visual.avatar,
                cursorId: matched?.cursorId,
                status: 'online',
              },
              name: part.name,
              sub: subParts.join(' · '),
              entries,
            });
          });

          rosterRef.set(item, {
            participant: p,
            hand: null,
            isHost,
            handBlocked: false,
            lowerBtn,
            selfMicBtn,
            muteBtn,
            moreBtn,
            micOff,
            handBadge,
          });
          item.append(av, text, end);
        }

        const ref = rosterRef.get(item)!;
        const raisedEntry = handOrder !== null ? (s.raisedHands[handOrder - 1] ?? null) : null;
        const isHandBlocked = Boolean(handBlockedSet?.has(p.identity));
        ref.participant = p;
        ref.hand = raisedEntry;
        ref.isHost = isHost;
        ref.handBlocked = isHandBlocked;

        item.dataset.identity = p.identity;
        item.dataset.handRaised = String(handOrder !== null);
        item.classList.toggle('is-speaking', Boolean(p.isSpeaking && p.micEnabled));

        const matched = findCollabUser(p.identity);
        const av = item.querySelector<HTMLElement>('.call-avatar')!;
        paintAvatar(av, p.name, participantVisual(p, matched));

        const fullName = p.name + (p.isLocal ? ' (Вы)' : '');
        const nameEl = item.querySelector<HTMLElement>('.bc-person-name')!;
        nameEl.textContent = fullName;
        setTip(nameEl, fullName);

        const isPinned = Boolean(actions?.isPinned?.(p.identity));
        const metaParts: string[] = [];
        if (p.isHost) metaParts.push('Ведущий');
        if (handOrder !== null) metaParts.push(`Рука #${handOrder}`);
        if (isHandBlocked) metaParts.push('Без поднятия руки');
        if (isPinned) metaParts.push('Закреплён');
        if (!p.micEnabled) metaParts.push('Без звука');
        const metaEl = item.querySelector<HTMLElement>('.bc-person-meta')!;
        metaEl.textContent = metaParts.join(' · ');
        metaEl.hidden = metaParts.length === 0;
        metaEl.classList.toggle('has-hand', handOrder !== null);

        const end = item.querySelector<HTMLElement>('.call-person-end')!;
        const desired: HTMLElement[] = [];

        if (p.isLocal) {
          if (handOrder !== null) {
            ref.handBadge.querySelector<HTMLElement>('.call-hand-badge-num')!.textContent = `#${handOrder}`;
            setTip(ref.handBadge, `Рука поднята · #${handOrder}`);
            desired.push(ref.handBadge);
          }
          const micLabel = p.micEnabled ? 'Выключить микрофон' : 'Включить микрофон';
          ref.selfMicBtn.setAttribute('aria-label', micLabel);
          ref.selfMicBtn.ariaPressed = String(p.micEnabled);
          ref.selfMicBtn.classList.toggle('is-muted', !p.micEnabled);
          setTip(ref.selfMicBtn, micLabel);
          if (ref.selfMicBtn.dataset.muted !== String(!p.micEnabled)) {
            ref.selfMicBtn.dataset.muted = String(!p.micEnabled);
            ref.selfMicBtn.innerHTML = p.micEnabled ? MIC_ON_ICON : MIC_OFF_ICON; // статическая SVG-константа
          }
          desired.push(ref.selfMicBtn);
        } else {
          const showLower = Boolean(isHost && raisedEntry);
          if (showLower) {
            desired.push(ref.lowerBtn);
          } else if (handOrder !== null) {
            ref.handBadge.querySelector<HTMLElement>('.call-hand-badge-num')!.textContent = `#${handOrder}`;
            setTip(ref.handBadge, `Рука поднята · #${handOrder}`);
            desired.push(ref.handBadge);
          }

          if (isHost && p.micEnabled) {
            const muteLabel = `Выключить микрофон: ${p.name}`;
            ref.muteBtn.setAttribute('aria-label', muteLabel);
            setTip(ref.muteBtn, 'Выключить микрофон участника');
            desired.push(ref.muteBtn);
          } else if (!p.micEnabled) {
            desired.push(ref.micOff);
          }

          const hasMenu = Boolean(isHost || matched || actions?.togglePin);
          if (hasMenu) {
            ref.moreBtn.setAttribute('aria-label', `Действия: ${p.name}`);
            setTip(ref.moreBtn, 'Действия участника');
            desired.push(ref.moreBtn);
          }
        }

        syncRowEndChildren(end, desired);
        return item;
      },
    );
  }

  function render(s: CallSnapshot, preview?: { names?: string[] }): void {
    const showPreview = Boolean(preview && ['idle', 'disconnected', 'failed'].includes(s.state));
    const key = JSON.stringify([panelSignature(s, actions), showPreview, showPreview ? preview?.names : null]);
    if (key === lastKey) return;
    lastKey = key;

    currentCallId = s.call?.id ?? '';
    currentEntryLocked = s.entryLocked;
    const isHost = Boolean(s.role === 'host' && s.call?.isHost);

    if (showPreview) {
      renderStateScreen(
        'empty',
        preview?.names
          ? preview.names.length
            ? 'Участники · ' + preview.names.length
            : 'Нет участников звонка'
          : 'Список участников пока недоступен',
        '',
      );
      if (preview?.names) {
        const list = el('ul', 'bc-side-list bc-preview-list');
        for (const name of preview.names) {
          const item = el('li', 'bc-person');
          item.append(el('span', 'bc-person-name', name));
          list.append(item);
        }
        stateBox.append(list);
      }
      return;
    }

    if (s.state === 'waiting') {
      renderStateScreen(
        'waiting',
        'Ожидание подтверждения ведущего',
        'Вы попадёте в звонок сразу после того, как ведущий примет ваш запрос.',
      );
      return;
    }

    if (s.state === 'connecting') {
      renderStateScreen('connecting', 'Подключение к звонку…', '');
      return;
    }

    if (s.state !== 'connected' && s.state !== 'reconnecting') {
      if (s.state === 'failed' && s.lastError) {
        renderStateScreen('error', s.lastError.message, '');
      } else {
        renderStateScreen('empty', 'Нет участников звонка', 'Начните или присоединитесь к звонку в шапке доски.');
      }
      return;
    }

    // Активный звонок: закреплённая кнопка руки + прокручиваемые секции
    stateBox.remove();
    if (head.parentElement !== root) root.insertBefore(head, box);
    if (activeInner.parentElement !== body) body.replaceChildren(activeInner);

    const handText = s.handBlocked ? 'Поднятие руки запрещено' : s.handRaised ? 'Опустить руку' : 'Поднять руку';
    handLabel.textContent = handText;
    handBtn.disabled = s.handBlocked;
    handBtn.ariaPressed = String(!s.handBlocked && s.handRaised);
    handBtn.setAttribute('aria-label', handText);
    setTip(
      handBtn,
      s.handBlocked
        ? 'Ведущий запретил вам поднимать руку в этом звонке'
        : s.handRaised
          ? 'Снять поднятую руку'
          : 'Подать знак ведущему',
    );
    reconnectBanner.hidden = s.state !== 'reconnecting';

    const sections: HTMLElement[] = [];

    if (isHost) {
      admissionSeg.setMode(s.admissionMode, hasMountedActive);
      const lockActionText = s.entryLocked ? 'Открыть вход' : 'Закрыть вход';
      lockBtn.textContent = lockActionText;
      lockBtn.setAttribute('aria-label', lockActionText);
      lockBtn.ariaPressed = String(s.entryLocked);
      lockBtn.classList.toggle('danger', !s.entryLocked);
      lockBtn.classList.toggle('is-locked', s.entryLocked);
      lockStatusText.textContent = s.entryLocked ? 'Вход закрыт' : 'Вход открыт';
      lockRow.classList.toggle('is-locked', s.entryLocked);
      if (lockIcon.dataset.locked !== String(s.entryLocked)) {
        lockIcon.dataset.locked = String(s.entryLocked);
        lockIcon.innerHTML = s.entryLocked ? LOCK_CLOSED_ICON : LOCK_OPEN_ICON; // статическая SVG-константа
      }
      setTip(
        lockRow,
        s.entryLocked
          ? 'Вход закрыт для новых участников. Уже подключённые остаются в звонке'
          : s.admissionMode === 'manual'
            ? 'Новые участники ждут подтверждения ведущего'
            : 'Новые участники подключаются автоматически',
      );

      const showWaiting = s.waitingRequests.length > 0 || (s.admissionMode === 'manual' && !s.entryLocked);
      if (showWaiting) renderWaitingRows(s.waitingRequests);

      const showHands = s.raisedHands.length > 0;
      if (showHands) renderHandsQueue(s.raisedHands, s.localIdentity);

      // Срочные запросы на вход и поднятые руки — выше остальных секций
      if (s.waitingRequests.length > 0) sections.push(waitSection);
      if (showHands) sections.push(handsSection);
      sections.push(admissionSection);
      if (showWaiting && s.waitingRequests.length === 0) sections.push(waitSection);
    }

    renderRoster(s, isHost);
    sections.push(rosterSection);

    // Аккуратно синхронизируем порядок секций без пересоздания существующих узлов
    for (const child of [...activeInner.children] as HTMLElement[]) {
      if (!sections.includes(child)) child.remove();
    }
    sections.forEach((sec, index) => {
      const at = activeInner.children[index];
      if (at !== sec) activeInner.insertBefore(sec, at ?? null);
    });

    hasMountedActive = true;
    scroll.sync();
  }

  return {
    render,
    show() {
      admissionSeg.measure();
      scroll.sync();
    },
  };
}
