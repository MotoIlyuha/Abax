import { svg } from '../icons';
import { button, el } from './board-controls';
import type { CallController } from './call-controller';
import type { CallParticipantView, CallRaisedHand, CallSnapshot } from './types';

const handIcon = svg(
  '<path d="M9 11V6a1.5 1.5 0 0 1 3 0v4M12 10V4.5a1.5 1.5 0 0 1 3 0V10M15 10V6a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-12 0v-3a1.5 1.5 0 0 1 3 0v1"/>',
);

export interface OrderedCallParticipant {
  participant: CallParticipantView;
  handOrder: number | null;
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

function panelSignature(s: CallSnapshot): string {
  return JSON.stringify({
    state: s.state,
    callId: s.call?.id ?? null,
    isHost: Boolean(s.role === 'host' && s.call?.isHost),
    localIdentity: s.localIdentity,
    admissionMode: s.admissionMode,
    entryLocked: s.entryLocked,
    admissionStatus: s.admissionStatus,
    handRaised: s.handRaised,
    waitingRequests: s.waitingRequests.map((r) => [r.identity, r.displayName, r.requestedAt]),
    raisedHands: s.raisedHands.map((h) => [h.identity, h.displayName, h.raisedAt]),
    participants: s.participants.map((p) => [p.identity, p.name, p.isLocal, p.isHost, p.micEnabled, p.raisedHandAt]),
    error: s.state === 'failed' ? (s.lastError?.message ?? s.disconnectReason ?? '') : '',
  });
}

export function mountCallSidePanel(host: HTMLElement, ctrl: CallController): { render(s: CallSnapshot): void } {
  const root = el('div', 'bc bc-side');
  host.replaceChildren(root);
  let lastKey = '';

  function render(s: CallSnapshot): void {
    const key = panelSignature(s);
    if (key === lastKey) return;
    lastKey = key;

    const nodes: HTMLElement[] = [];
    const isHost = Boolean(s.role === 'host' && s.call?.isHost);

    if (s.state === 'waiting') {
      const card = el('div', 'bc-side-card');
      card.dataset.section = 'waiting-self';
      card.append(
        el('strong', 'bc-side-title', 'Ожидание подтверждения ведущего'),
        el('p', 'bc-side-hint', 'Вы попадёте в звонок сразу после того, как ведущий примет ваш запрос.'),
      );
      const cancel = button('Отменить запрос', () => ctrl.leave());
      cancel.className = 'bc-side-btn';
      card.append(cancel);
      nodes.push(card);
      root.replaceChildren(...nodes);
      return;
    }

    if (s.state === 'connecting') {
      nodes.push(el('p', 'bc-side-empty', 'Подключение к звонку...'));
      root.replaceChildren(...nodes);
      return;
    }

    if (s.state !== 'connected' && s.state !== 'reconnecting') {
      const msg = s.state === 'failed' && s.lastError ? s.lastError.message : 'Нет участников звонка';
      nodes.push(el('p', 'bc-side-empty', msg));
      root.replaceChildren(...nodes);
      return;
    }

    // Личное действие участника: поднять или опустить руку
    const handWrap = el('div', 'bc-side-actions');
    const handText = s.handRaised ? 'Опустить руку' : 'Поднять руку';
    const handBtn = button(handText, () => ctrl.toggleHandRaised());
    handBtn.className = 'bc-side-btn bc-hand-btn';
    handBtn.ariaPressed = String(s.handRaised);
    const iconBox = el('span', 'bc-btn-icon');
    iconBox.setAttribute('aria-hidden', 'true');
    iconBox.innerHTML = handIcon;
    handBtn.replaceChildren(iconBox, document.createTextNode(handText));
    handWrap.append(handBtn);
    nodes.push(handWrap);

    // Блок управления допуском (только для ведущего)
    if (isHost) {
      const admissionSection = el('section', 'bc-side-section');
      admissionSection.dataset.section = 'admission';
      admissionSection.append(el('strong', 'bc-side-title', 'Допуск в звонок'));

      const modeGroup = el('div', 'bc-seg-group');
      modeGroup.role = 'group';
      modeGroup.ariaLabel = 'Режим входа в звонок';

      const autoBtn = button('Автоматический вход', () => ctrl.setAdmissionMode('auto'));
      autoBtn.className = 'bc-seg-btn';
      autoBtn.ariaPressed = String(s.admissionMode === 'auto');

      const manualBtn = button('После подтверждения', () => ctrl.setAdmissionMode('manual'));
      manualBtn.className = 'bc-seg-btn';
      manualBtn.ariaPressed = String(s.admissionMode === 'manual');

      modeGroup.append(autoBtn, manualBtn);

      const lockBtn = button(s.entryLocked ? 'Открыть вход' : 'Закрыть вход', () =>
        ctrl.setEntryLocked(!s.entryLocked),
      );
      lockBtn.className = 'bc-side-btn bc-lock-btn';
      lockBtn.ariaPressed = String(s.entryLocked);

      const hintText = s.entryLocked
        ? 'Вход закрыт для новых участников. Уже подключённые остаются в звонке.'
        : s.admissionMode === 'manual'
          ? 'Новые участники ждут подтверждения ведущего.'
          : 'Новые участники подключаются автоматически.';
      admissionSection.append(modeGroup, lockBtn, el('p', 'bc-side-hint', hintText));
      nodes.push(admissionSection);

      if (s.waitingRequests.length > 0 || (s.admissionMode === 'manual' && !s.entryLocked)) {
        const waitSection = el('section', 'bc-side-section');
        waitSection.dataset.section = 'waiting';
        const waitTitle =
          s.waitingRequests.length > 0 ? 'Ожидают входа · ' + s.waitingRequests.length : 'Ожидают входа';
        waitSection.append(el('strong', 'bc-side-title', waitTitle));

        if (s.waitingRequests.length === 0) {
          waitSection.append(el('p', 'bc-side-hint', 'Ожидающих сейчас нет.'));
        } else {
          const waitList = el('ul', 'bc-side-list');
          for (const req of s.waitingRequests) {
            const item = el('li', 'bc-waiting-item');
            item.dataset.identity = req.identity;
            const nameEl = el('span', 'bc-waiting-name', req.displayName);
            const actions = el('div', 'bc-waiting-actions');
            const approve = button('Принять', () => ctrl.approveWaitingParticipant(req.identity));
            approve.className = 'bc-approve-btn';
            const reject = button('Отклонить', () => ctrl.rejectWaitingParticipant(req.identity));
            reject.className = 'bc-reject-btn';
            actions.append(approve, reject);
            item.append(nameEl, actions);
            waitList.append(item);
          }
          waitSection.append(waitList);
        }
        nodes.push(waitSection);
      }

      if (s.raisedHands.length > 0) {
        const handsSection = el('section', 'bc-side-section');
        handsSection.dataset.section = 'hands-queue';
        handsSection.append(el('strong', 'bc-side-title', 'Очередь поднятых рук · ' + s.raisedHands.length));
        const queue = el('ol', 'bc-hands-queue');
        s.raisedHands.forEach((h, idx) => {
          const li = el('li', 'bc-hand-queue-item');
          li.dataset.identity = h.identity;
          li.append(
            el('span', 'bc-hand-order', String(idx + 1)),
            el('span', 'bc-hand-name', h.displayName + (h.identity === s.localIdentity ? ' (Вы)' : '')),
          );
          queue.append(li);
        });
        handsSection.append(queue);
        nodes.push(handsSection);
      }
    }

    // Список участников (виден всем участникам, поднятые руки упорядочены по времени)
    const rosterSection = el('section', 'bc-side-section');
    rosterSection.dataset.section = 'participants';
    const rosterHead = el('div', 'bc-side-head');
    rosterHead.append(el('strong', 'bc-side-title', 'Участники · ' + s.participants.length));
    if (s.entryLocked) {
      rosterHead.append(el('span', 'bc-side-pill bc-pill-locked', 'Вход закрыт'));
    } else if (s.admissionMode === 'manual') {
      rosterHead.append(el('span', 'bc-side-pill', 'По подтверждению'));
    }
    rosterSection.append(rosterHead);

    const rosterList = el('ul', 'bc-side-list');
    const ordered = orderCallParticipants(s.participants, s.raisedHands);
    for (const { participant: p, handOrder } of ordered) {
      const item = el('li', 'bc-person');
      item.dataset.identity = p.identity;
      item.dataset.handRaised = String(handOrder !== null);

      const row = el('div', 'bc-person-row');
      row.append(el('span', 'bc-person-name', p.name + (p.isLocal ? ' (Вы)' : '')));
      const meta = el('div', 'bc-person-meta');
      if (p.isHost) meta.append(el('span', 'bc-side-pill', 'Ведущий'));
      if (!p.micEnabled) meta.append(el('span', 'bc-side-pill', 'Без звука'));
      if (handOrder !== null) {
        meta.append(el('span', 'bc-side-pill bc-pill-hand', 'Рука поднята · #' + handOrder));
      }
      row.append(meta);
      item.append(row);
      rosterList.append(item);
    }
    rosterSection.append(rosterList);
    nodes.push(rosterSection);

    root.replaceChildren(...nodes);
  }

  return { render };
}
