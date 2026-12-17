import { ApiError, currentSession, type ApiClient } from '../api-client';
import { state, onChange } from '../state';
import { profileName, myAvatar } from '../profile';
import { createUserAvatar, type AvatarConnection } from '../avatar';
import { avatarTipLeave, buildCallButtonTooltip, setAvatarTooltip } from '../avatar-tooltip';
import { callInvite } from '../cloud-room';
import { getSyncedRev } from '../sync-state';
import { registerPanelMode, openSidePanel, onSidePanel } from '../side-panel';
import { pushNotice, reviseNotice } from '../notify-center';
import { scheduleTopbarFit } from '../topbar-fit';
import { HAND_UP_ICON, MIC_OFF_ICON, svg } from '../icons';
import { collabUsers, PRESENCE_EVENT, setCollabCallIdentity } from '../collab';
import { callHandWaves, setCallParticipantIndicators } from '../collab-presence';
import { devModeEnabled } from '../plan';
import { claimMenu, closeMenu, openMenu, releaseMenu } from '../menu-motion';
import type { SettingsSection } from '../settings-dialog';
import { createCallsApiClient } from './auth-client';
import { createCallController } from './call-controller';
import type { CallConfigResponse, CallSnapshot } from './types';
import { el, button, label } from './board-controls';
import { createSpringSelect } from '../spring-select';
import { restorePreferences, deviceForm, syncDeviceSelect } from './board-devices';
import { phoneCanvas, phoneLink, phoneOrigin, phoneQr } from './phone-qr';
import { mountCallSidePanel } from './board-panel';
import { animateTilesFlip, nextStackTopId, orderStackParticipants, proportionalPanelWidth } from './board-panel-layout';

const path = (d: string) => svg('<path d="' + d + '"/>');
const phone = path('M4 3h4l2 5-3 2q2 5 7 7l2-3 5 2v4q0 2-4 1A19 19 0 0 1 3 7Q2 3 4 3Z');
const micIcon = path('M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10a7 7 0 0 0 14 0M12 17v5M9 22h6');
const camIcon = path('M3 6h12v12H3ZM15 10l6-3v10l-6-3');
const people = path('M5 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 19a6 6 0 0 1 12 0M15 5a3 3 0 0 1 0 6M16 14q5 0 5 5');

type Room = { id: string; isHost: boolean; initiator: string; count?: number; participants?: string[] };
export function mountCalls(
  api: ApiClient,
  config: CallConfigResponse,
  settings: () => void,
  register: (check: () => boolean) => void,
): SettingsSection {
  const phoneBase = phoneOrigin(
    location.origin,
    import.meta.env.DEV ? import.meta.env.VITE_ABAX_PHONE_ORIGIN : undefined,
  );
  const client = createCallsApiClient({ api }),
    ctrl = createCallController({ api: client });
  restorePreferences(ctrl);
  const top = button(
    'Звонки',
    async () => {
      if (popup.hidden && !active() && (access || session !== currentSession())) await refresh();
      menu();
    },
    phone,
  );
  top.className = 'notify-btn bc-top';
  top.id = 'btn-calls';
  const qualityMark = el('span', 'bc-quality');
  qualityMark.setAttribute('aria-hidden', 'true');
  qualityMark.hidden = true;
  qualityMark.append(el('i'), el('i'), el('i'));
  top.append(qualityMark);
  const badge = el('span', 'bc-top-count');
  badge.setAttribute('aria-hidden', 'true');
  badge.hidden = true;
  top.append(badge);
  setAvatarTooltip(top, buildCallButtonTooltip({}));
  document.getElementById('collab-presence')?.after(top);
  scheduleTopbarFit();
  const panel = el('section', 'bc bc-panel'),
    bar = el('div', 'bc-bar'),
    grid = el('div', 'bc-grid'),
    status = el('div', 'bc-status'),
    head = el('div', 'bc-head'),
    panelQuality = el('span', 'bc-quality bc-panel-quality'),
    resizeHandle = el('button', 'bc-resize-handle');
  panel.hidden = true;
  panel.ariaLabel = 'Звонок';
  status.role = 'status';
  head.dataset.tipSide = 'top';
  head.dataset.tip = 'Потяните, чтобы перетащить панель';
  panelQuality.dataset.tipSide = 'top';
  panelQuality.setAttribute('aria-hidden', 'true');
  panelQuality.hidden = true;
  panelQuality.append(el('i'), el('i'), el('i'));
  resizeHandle.type = 'button';
  label(resizeHandle, 'Изменить размер панели');
  resizeHandle.title = 'Потяните для изменения размера, нажмите для сброса';
  resizeHandle.innerHTML = path('M5 13V7a2 2 0 0 1 2-2h6');
  const popup = el('section', 'bc bc-popup');
  popup.hidden = true;
  popup.role = 'dialog';
  popup.ariaLabel = 'Звонки';
  document.body.append(panel, popup);
  let room: Room | null = null,
    notice = '',
    board = state.project.id,
    invite = callInvite(),
    epoch = 0,
    checking = false,
    access = '',
    pinned = '',
    stackTopId = '',
    customWidth: number | null = null,
    cleanup = () => {},
    focus: HTMLElement = top,
    callPanel: ReturnType<typeof mountCallSidePanel> | undefined,
    opening = false,
    participantsOpen = false,
    previewRequested = false;
  let popupOpening = 0;
  let popupOpenTimer = 0;
  let popupOpenFinish: ((event?: AnimationEvent) => void) | null = null;
  const snap = () => ctrl.getSnapshot();
  function syncTopLabel(
    count: number | undefined,
    quality: AvatarConnection | undefined,
    showQuality: boolean,
    qualityLabel: string,
  ) {
    const text =
      (count ? 'Звонки, участников: ' + count : 'Звонки') + (showQuality && qualityLabel ? '. ' + qualityLabel : '');
    if (top.dataset.tip !== undefined) top.dataset.tip = text;
    else top.title = text;
    top.setAttribute('aria-label', text);
    setAvatarTooltip(top, buildCallButtonTooltip({ count, quality, showQuality }));
  }
  function updateParticipants() {
    const s = snap();
    const connected = (s.state === 'connected' || s.state === 'reconnecting') && s.call?.projectId === board;
    const count = connected ? s.participants.length : room?.count;
    badge.hidden = !count;
    if (count) badge.textContent = String(count);
    const qualityLabel = qualityMark.hidden ? '' : (top.dataset.qualityLabel ?? '');
    const quality = top.dataset.quality as AvatarConnection | undefined;
    syncTopLabel(count, quality, !qualityMark.hidden, qualityLabel);
    callPanel?.render(s, previewRequested && room ? { names: room.participants } : undefined);
  }
  const active = () => ['waiting', 'connecting', 'connected', 'reconnecting', 'disconnecting'].includes(snap().state);
  register(active);
  const name = () => profileName() || 'Участник';
  let sharedCallIdentity: string | null = null;
  function syncCallIdentity(s: CallSnapshot) {
    const next = active() ? s.localIdentity : null;
    if (sharedCallIdentity === next) return;
    sharedCallIdentity = next;
    setCollabCallIdentity(next);
  }
  function syncTopVisibility() {
    const visible = config.projectCalls && (config.devMode || devModeEnabled() || collabUsers().length > 1 || active());
    if (top.hidden !== !visible) {
      top.hidden = !visible;
      scheduleTopbarFit();
    }
  }
  function close() {
    popupOpening++;
    window.clearTimeout(popupOpenTimer);
    if (popupOpenFinish) popup.removeEventListener('animationend', popupOpenFinish);
    popupOpenFinish = null;
    popup.classList.remove('bc-opening');
    popup.classList.add('bc-closing');
    cleanup();
    cleanup = () => {};
    releaseMenu('calls');
    closeMenu(popup);
    top.setAttribute('aria-expanded', 'false');
    if (focus.isConnected) focus.focus({ preventScroll: true });
  }
  function placePopup() {
    const margin = 8;
    const side = document.querySelector<HTMLElement>('#side-panel:not([hidden])')?.getBoundingClientRect();
    const rightEdge = Math.max(margin, Math.min(innerWidth - margin, (side?.left ?? innerWidth) - margin));
    const anchor = top.getBoundingClientRect();
    const minWidth = Math.min(280, Math.max(0, innerWidth - margin * 2));
    const width = Math.max(minWidth, Math.min(328, rightEdge - anchor.left));
    const left = Math.max(margin, Math.min(anchor.left, rightEdge - width));
    popup.style.width = width + 'px';
    const maxHeight = Math.max(0, innerHeight - margin * 2);
    popup.style.maxHeight = maxHeight + 'px';
    popup.style.left = left + 'px';
    popup.style.right = 'auto';
    popup.style.top = Math.max(margin, Math.min(anchor.bottom + 6, innerHeight - popup.offsetHeight - margin)) + 'px';
  }
  function openPopup() {
    avatarTipLeave(true);
    claimMenu('calls', close);
    const openingId = ++popupOpening;
    window.clearTimeout(popupOpenTimer);
    if (popupOpenFinish) popup.removeEventListener('animationend', popupOpenFinish);
    popup.classList.remove('bc-closing');
    popup.classList.add('bc-opening');
    const finishOpening = (event?: AnimationEvent) => {
      if (event && event.target !== popup) return;
      if (openingId !== popupOpening) return;
      popup.removeEventListener('animationend', finishOpening);
      window.clearTimeout(popupOpenTimer);
      popupOpenTimer = 0;
      popupOpenFinish = null;
      popup.classList.remove('bc-opening');
    };
    popupOpenFinish = finishOpening;
    openMenu(popup, {
      from: top,
      items: () => [...popup.children].filter((node): node is HTMLElement => node instanceof HTMLElement),
      place: placePopup,
      onSettled: () => {
        if (popup.hidden) {
          popup.classList.remove('bc-closing');
          return;
        }
        placePopup();
        if (popup.classList.contains('mm-in')) {
          popup.addEventListener('animationend', finishOpening);
          popupOpenTimer = window.setTimeout(() => finishOpening(), 250);
        } else finishOpening();
      },
    });
    top.setAttribute('aria-expanded', 'true');
  }
  function show(title: string) {
    if (!popup.hidden) close();
    popup.replaceChildren();
    focus = document.activeElement instanceof HTMLElement ? document.activeElement : top;
    const h = el('div', 'bc-head');
    h.append(
      el('strong', '', title),
      el('small', 'bc-beta', 'Бета'),
      button('Закрыть', close, path('M6 6l12 12M18 6L6 18')),
    );
    popup.append(h, el('small', '', 'Возможны перебои со связью.'));
    openPopup();
    popup.querySelector('button')!.focus();
  }
  document.addEventListener('pointerdown', (e) => {
    if (!popup.hidden && !popup.contains(e.target as Node) && !top.contains(e.target as Node)) close();
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !popup.hidden && (popup.contains(e.target as Node) || e.target === document.body)) {
        e.stopImmediatePropagation();
        close();
      }
    },
    true,
  );
  for (const box of [panel, popup]) {
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        if (!popup.hidden) close();
        else minimize();
      }
    });
    for (const evt of ['pointerdown', 'wheel', 'dblclick']) box.addEventListener(evt, (e) => e.stopPropagation());
  }
  window.addEventListener('resize', placePopup);
  onSidePanel(() => requestAnimationFrame(placePopup));
  document.addEventListener(PRESENCE_EVENT, syncTopVisibility);
  let noticeBoard = '';
  function change(next: Room | null) {
    if (room?.id === next?.id) {
      room = next;
      updateParticipants();
      updateParticipants();
      return;
    }
    if (notice) reviseNotice(notice, { title: 'Звонок завершён', body: noticeBoard });
    notice = '';
    room = next;
    if (next && !next.isHost) {
      const id = next.id;
      if (config.devMode && invite && new URLSearchParams(location.hash.slice(1)).get('phone') === invite) {
        prepare(false);
        return;
      }
      noticeBoard = state.project.name;
      notice = pushNotice({
        title: next.initiator + ' приглашает на звонок',
        body: state.project.name,
        action: {
          label: 'Присоединиться',
          run: () => {
            if (room?.id === id) {
              if (active()) restore();
              else prepare(false);
            }
          },
        },
        actions: [
          {
            label: 'Скрыть',
            run: () => {
              if (room?.id === id) {
                reviseNotice(notice, null);
                notice = '';
              }
            },
          },
        ],
      }).id;
    }
  }
  let session: string | null | undefined = currentSession();
  // При повышении анонимной сессии токен может остаться прежним.
  document.addEventListener('doska:account-changed', () => {
    session = undefined;
    void refresh();
  });
  async function refresh() {
    if (checking || state.view !== 'board') return;
    const version = epoch;
    if (currentSession() !== session) {
      checking = true;
      try {
        const requestedSession = currentSession();
        const next = await client.getConfig();
        if (version !== epoch || requestedSession !== currentSession()) return;
        config = next;
        session = requestedSession;
        syncTopVisibility();
      } catch {
        access = 'Сервис звонков недоступен';
        return;
      } finally {
        checking = false;
      }
    }
    access = !config.mediaConfigured
      ? 'Сервис звонков не настроен'
      : !invite && !config.canCreate
        ? config.reason === 'auth-required'
          ? 'Войдите в аккаунт'
          : 'Звонки недоступны для аккаунта'
        : !invite && (state.collabRole === 'guest' || state.linkMode || getSyncedRev(board) === null)
          ? 'Откройте облачную доску'
          : '';
    if (access) return;
    const startedWith = snap().call?.id;
    checking = true;
    try {
      const res = await api.request<{ call: Room | null }>(
        'POST',
        '/api/projects/' + encodeURIComponent(board) + '/call/status',
        { invite, includeParticipants: participantsOpen && previewRequested },
        { optionalAuth: true },
      );
      if (version !== epoch) return;
      change(res.call);
      if (startedWith && startedWith === snap().call?.id && snap().state === 'connected' && startedWith !== room?.id)
        await ctrl.leave();
    } catch (e) {
      if (version !== epoch) return;
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        access = invite
          ? 'Приглашение недействительно. Запросите новую ссылку.'
          : 'Нет доступа к звонкам на этой доске.';
        change(null);
        if (active()) await ctrl.leave();
      } else access = 'Не удалось проверить звонок. Повторите попытку.';
    } finally {
      checking = false;
    }
  }
  // Ссылка принадлежит только текущей комнате. Не сохраняем её в настройках или DOM.
  function mountPhone(host: HTMLElement) {
    if (!config.devMode || !config.canCreate || invite) return () => {};
    const box = el('div', 'bc-phone');
    host.append(box);
    let current = '';
    let revision = 0;
    const stop = ctrl.subscribe((s) => {
      const id = s.role === 'host' && s.call?.projectId === board && s.state === 'connected' ? s.call.id : '';
      box.hidden = !id;
      if (id === current) return;
      current = id;
      const request = ++revision;
      box.replaceChildren();
      if (!id) return;
      const message = el('small', '', 'Готовим QR-код…');
      box.append(el('strong', '', 'Подключить телефон'), message);
      if (!phoneBase) {
        message.textContent = 'Для QR-кода откройте мастерскую по HTTPS в сети Wi-Fi.';
        return;
      }
      const version = epoch;
      const ownerSession = currentSession();
      void api
        .request<{ token: string }>('POST', '/api/projects/' + encodeURIComponent(board) + '/call/phone', {
          callId: id,
        })
        .then(({ token }) => {
          if (request !== revision || version !== epoch || ownerSession !== currentSession()) return;
          const link = phoneLink(token, phoneBase);
          const grid = link && phoneQr(link);
          if (!grid) {
            message.textContent = 'Для этого звонка нет доступной ссылки для телефона.';
            return;
          }
          box.insertBefore(phoneCanvas(grid), message);
          message.textContent =
            'Любой, кто отсканирует код в сети Wi-Fi, сможет редактировать доску до завершения звонка.';
          if (host === popup) placePopup();
        })
        .catch(() => {
          if (request === revision) message.textContent = 'Не удалось получить ссылку. Откройте настройки снова.';
        });
    });
    return () => {
      revision++;
      stop();
      box.remove();
    };
  }

  function menu() {
    if (!popup.hidden && !popup.classList.contains('bc-closing')) {
      close();
      return;
    }
    show('Звонки');
    if (opening) {
      popup.append(el('p', '', 'Подключение'));
      return;
    }
    if (active())
      popup.append(
        el('small', '', snap().micEnabled ? 'Микрофон включён' : 'Микрофон выключен'),
        button('Открыть звонок', restore),
        button(snap().micEnabled ? 'Выключить микрофон' : 'Включить микрофон', () => {
          close();
          return ctrl.toggleMicrophone();
        }),
      );
    else if (access)
      popup.append(
        el('p', '', access),
        button('Проверить снова', async () => {
          await refresh();
          close();
          menu();
        }),
      );
    else if (room)
      popup.append(
        button('Подключиться', () => prepare(false)),
        button('Участники звонка', () => {
          previewRequested = true;
          close();
          openSidePanel('call', { returnFocus: top });
          updateParticipants();
          void refresh();
        }),
      );
    else if (invite) popup.append(el('p', '', 'На доске пока нет звонка'));
    else
      popup.append(
        button('Начать аудиозвонок', () => prepare(false)),
        button('Начать видеозвонок', () => prepare(true)),
      );
    popup.append(
      button('Настройки звонков', () => {
        close();
        settings();
      }),
    );
    if (active() && snap().role === 'host')
      popup.append(
        button('Завершить для всех', async () => {
          if (active() && snap().role === 'host' && confirm('Завершить звонок для всех участников?')) {
            close();
            await ctrl.endCall();
            change(null);
          }
        }),
      );
    if (active()) cleanup = mountPhone(popup);
    else if (config.devMode && config.canCreate && !invite && !room) {
      if (phoneBase && !access) popup.append(button('Звонок с QR-кодом', () => prepare(false, true)));
      popup.append(
        el(
          'small',
          '',
          phoneBase
            ? 'QR-код подключает телефон к этой доске с правом редактирования.'
            : 'QR-код для телефона доступен в HTTPS-версии мастерской по Wi-Fi. Откройте её на компьютере.',
        ),
      );
    }
  }
  function prepare(video: boolean, withPhone = false) {
    const target = room?.id,
      version = epoch;
    show(state.project.name);
    const user = el('div', 'bc-head');
    user.append(
      createUserAvatar({ name: name(), avatar: myAvatar(), bg: '#4356be', fg: '#fff', status: 'online' }),
      el('strong', '', name()),
    );
    popup.append(user);
    const form = deviceForm(ctrl, popup, false, video);
    cleanup = form.dispose;
    async function start(withPhone: boolean) {
      if (opening || active() || version !== epoch) return;
      previewRequested = false;
      opening = true;
      const opts = form.options();
      if (notice)
        reviseNotice(notice, {
          title: 'Звонок на доске',
          body: noticeBoard,
          action: {
            label: 'Открыть звонок',
            run: () => {
              if (target === room?.id) {
                if (active()) restore();
                else prepare(false);
              }
            },
          },
        });
      close();
      try {
        if (target && room?.id !== target) throw new Error('Звонок завершён');
        const id = target ?? (await client.createCall({ projectId: board, title: state.project.name })).call.id;
        if (version !== epoch) return;
        await ctrl.join({ callId: id, invite, displayName: name(), ...opts });
        if (withPhone && version === epoch && snap().state === 'connected' && popup.hidden) {
          show('Тестовый звонок');
          cleanup = mountPhone(popup);
        }
        await refresh();
      } finally {
        opening = false;
      }
    }
    const join = button(target ? 'Подключиться' : withPhone ? 'Начать звонок с QR-кодом' : 'Начать звонок', () =>
      start(withPhone),
    );
    join.className = 'bc-primary';
    popup.append(join);
    if (!withPhone && config.devMode && config.canCreate && !invite && !target && phoneBase) {
      popup.append(button('Начать звонок с QR-кодом', () => start(true)));
    }
  }
  const mic = button('Микрофон', () => ctrl.toggleMicrophone(), micIcon),
    cam = button('Камера', () => ctrl.toggleCamera(), camIcon);
  const mini = button('Свернуть', minimize, path('M5 12h14'));
  mini.classList.add('bc-mini-hide');
  function minimize() {
    microphone.select.close();
    camera.select.close();
    stackTopId = '';
    animateTilesFlip(
      [...tiles.values()].map((t) => t.box),
      () => {
        panel.classList.add('bc-mini');
        panel.classList.remove('bc-wide');
        label(expand, 'Развернуть');
        syncGridLayout(snap());
        place();
      },
    );
    expand.focus();
  }
  function restore() {
    if (!popup.hidden) close();
    animateTilesFlip(
      [...tiles.values()].map((t) => t.box),
      () => {
        panel.classList.remove('bc-mini');
        syncGridLayout(snap());
        place();
      },
    );
    mic.focus();
  }
  const expand = button(
    'Развернуть',
    () => {
      if (panel.classList.contains('bc-mini')) {
        restore();
        return;
      }
      customWidth = null;
      panel.style.width = '';
      const wide = panel.classList.toggle('bc-wide');
      label(expand, wide ? 'Уменьшить' : 'Развернуть');
      place();
    },
    path('M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6'),
  );
  expand.classList.add('bc-expand');
  const leave = button('Выйти', () => ctrl.leave(), phone);
  leave.className = 'bc-leave';
  const preferences = button(
    'Настройки',
    settings,
    path(
      'M10 3h4l.6 2.4 2 .9 2.2-1.2 2 3.5-1.8 1.7v3.4l1.8 1.7-2 3.5-2.2-1.2-2 .9L14 21h-4l-.6-2.4-2-.9-2.2 1.2-2-3.5L5 13.7v-3.4L3.2 8.6l2-3.5 2.2 1.2 2-.9ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    ),
  );
  preferences.classList.add('bc-bar-hide');
  preferences.append(el('span', 'bc-settings-label', 'Настройки'));
  function split(toggle: HTMLButtonElement, audio: boolean) {
    const group = el('div', 'bc-split');
    const title = audio ? 'Выбрать микрофон' : 'Выбрать камеру';
    let switching = false;
    const select = createSpringSelect({
      className: 'bc-input-trigger',
      menuClassName: 'bc-input-list',
      label: audio ? 'Микрофон' : 'Камера',
      title,
      align: 'start',
      originAtTrigger: true,
      scrollable: true,
      value: '',
      options: [],
      async onChange(id) {
        switching = true;
        try {
          if (audio) await ctrl.selectAudioInput(id);
          else await ctrl.selectVideoInput(id);
        } catch {
          pushNotice({ title: 'Не удалось переключить устройство', level: 'warn' });
        } finally {
          switching = false;
          const d = snap().devices;
          select.setValue(audio ? d.activeAudioInputId : d.activeVideoInputId, true);
        }
      },
    });
    select.el.ariaLabel = title;
    group.append(toggle, select.el);
    return {
      group,
      select,
      get switching() {
        return switching;
      },
    };
  }
  const microphone = split(mic, true);
  const camera = split(cam, false);
  const unlock = button('Включить звук', async () => {
    await ctrl.unlockAudioPlayback();
    await Promise.all([...tiles.values()].map((t) => (t.audio.srcObject ? t.audio.play() : undefined)));
    blocked = false;
    unlock.hidden = true;
  });
  const hand = button('Поднять руку', () => ctrl.toggleHandRaised(), HAND_UP_ICON);
  const participants = button('Участники звонка', () => openSidePanel('call'), people);
  participants.classList.add('bc-bar-hide');
  bar.append(microphone.group, camera.group, hand, participants, preferences, leave);
  head.append(panelQuality, status, expand, mini);
  panel.append(resizeHandle, head, grid, unlock, bar);
  registerPanelMode({
    id: 'call',
    label: 'Звонок',
    icon: phone,
    mount(host) {
      callPanel = mountCallSidePanel(host, ctrl, {
        isPinned: (identity) => pinned === identity,
        togglePin: (identity) => {
          animateTilesFlip(
            [...tiles.values()].map((t) => t.box),
            () => {
              pinned = pinned === identity ? '' : identity;
              stackTopId = '';
              if (pinned && panel.classList.contains('bc-mini')) panel.classList.remove('bc-mini');
              draw(snap());
            },
          );
        },
      });
      return {
        show() {
          updateParticipants();
          callPanel?.show?.();
          void ctrl.refreshRoomState();
        },
      };
    },
  });
  let blocked = false;
  function tile(id: string) {
    const box = el('div', 'bc-tile'),
      video = el('video'),
      audio = el('audio'),
      caption = el('span'),
      captionName = document.createTextNode(''),
      muted = el('i', 'bc-muted'),
      avatar = el('b');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    audio.autoplay = true;
    const pin = button(
      'Закрепить',
      () => {
        animateTilesFlip(
          [...tiles.values()].map((t) => t.box),
          () => {
            pinned = pinned === id ? '' : id;
            stackTopId = '';
            draw(snap());
          },
        );
      },
      path('M8 3h8l-1 8 4 4H5l4-4ZM12 15v6'),
    );
    muted.innerHTML = MIC_OFF_ICON;
    muted.title = 'Микрофон выключен';
    caption.append(muted, captionName);
    box.append(video, audio, avatar, caption, pin);
    grid.append(box);
    return { box, video, audio, avatar, captionName, muted, pin };
  }
  const tiles = new Map<string, ReturnType<typeof tile>>();
  const speakingTimers = new Map<string, number>();
  const speakingLevels = new Map<string, number>();
  const connectionQualities = new Map<
    string,
    CallSnapshot['participants'][number]['connectionQuality'] | 'reconnecting'
  >();
  let mutedIdentities = new Set<string>();
  let raisedIdentities = new Set<string>();
  function avatarHandAction(identity: string | null) {
    const s = snap();
    const callId = s.call?.id;
    const target = identity ?? s.localIdentity;
    if (!callId || !target || (s.state !== 'connected' && s.state !== 'reconnecting')) return;
    if (identity === null && !s.handRaised) {
      if (s.handBlocked) return;
      return {
        raise: true,
        run() {
          const current = snap();
          if (
            current.call?.id !== callId ||
            current.localIdentity !== target ||
            current.handRaised ||
            current.handBlocked
          )
            return;
          void ctrl.setHandRaised(true).catch(() => pushNotice({ title: 'Не удалось поднять руку', level: 'warn' }));
        },
      };
    }
    if (identity !== null && (s.role !== 'host' || !s.call?.isHost)) return;
    const raisedAt = s.raisedHands.find((h) => h.identity === target)?.raisedAt;
    if (raisedAt === undefined) return;
    return {
      raise: false,
      run() {
        // Меню могло остаться открытым после повторного поднятия руки.
        const current = snap();
        if (
          current.call?.id !== callId ||
          !current.raisedHands.some((h) => h.identity === target && h.raisedAt === raisedAt)
        )
          return;
        if (identity === null && current.localIdentity !== target) return;
        const request =
          identity === null ? ctrl.setHandRaised(false) : ctrl.lowerParticipantHand(callId, target, raisedAt);
        void request.catch(() => pushNotice({ title: 'Не удалось опустить руку', level: 'warn' }));
      },
    };
  }
  function renderParticipantIndicators() {
    setCallParticipantIndicators(
      speakingLevels,
      connectionQualities,
      raisedIdentities,
      mutedIdentities,
      avatarHandAction,
    );
  }
  function syncSpeaking(id: string, speaking: boolean, tileNode: HTMLElement, muted: boolean) {
    const old = speakingTimers.get(id);
    if (muted) {
      if (old !== undefined) clearTimeout(old);
      speakingTimers.delete(id);
      speakingLevels.delete(id);
      tileNode.classList.remove('bc-speaking');
      return;
    }
    if (speaking) {
      if (old !== undefined) clearTimeout(old);
      speakingTimers.delete(id);
      speakingLevels.set(id, 0.12);
      tileNode.classList.add('bc-speaking');
      return;
    }
    if (old !== undefined || !speakingLevels.has(id)) return;
    const timer = window.setTimeout(() => {
      speakingTimers.delete(id);
      speakingLevels.delete(id);
      renderParticipantIndicators();
      tileNode.classList.remove('bc-speaking');
    }, 300);
    speakingTimers.set(id, timer);
  }
  function syncGridLayout(s: CallSnapshot) {
    const isMini = panel.classList.contains('bc-mini');
    if (pinned && !s.participants.some((p) => p.identity === pinned)) pinned = '';
    const hasPinLayout = !isMini && Boolean(pinned) && s.participants.length > 1;
    grid.classList.toggle('bc-has-pin', hasPinLayout);
    if (hasPinLayout) grid.style.setProperty('--bc-side-count', String(Math.max(1, s.participants.length - 1)));
    else grid.style.removeProperty('--bc-side-count');
    if (isMini) {
      const stackInput = s.participants.map((p) => ({
        identity: p.identity,
        hasVideo: Boolean(p.cameraEnabled && p.videoTrack),
      }));
      if (stackTopId && !stackInput.some((p) => p.identity === stackTopId)) stackTopId = '';
      const order = orderStackParticipants(stackInput, pinned, stackTopId);
      order.forEach((id, idx) => {
        const t = tiles.get(id);
        if (t) t.box.dataset.stackPos = idx < 3 ? String(idx) : 'hidden';
      });
      grid.dataset.stackCount = String(Math.min(order.length, 3));
    } else {
      for (const t of tiles.values()) delete t.box.dataset.stackPos;
      delete grid.dataset.stackCount;
    }
  }
  function media(node: HTMLMediaElement, t: MediaStreamTrack | null) {
    if (((node.srcObject as MediaStream | null)?.getTracks()[0] ?? null) === t) return;
    node.srcObject = t ? new MediaStream([t]) : null;
    if (t)
      void node.play().catch(() => {
        if (!node.muted && node.srcObject && node.isConnected) {
          blocked = true;
          unlock.hidden = false;
        }
      });
  }
  function draw(s: CallSnapshot) {
    if (active()) previewRequested = false;
    updateParticipants();
    syncCallIdentity(s);
    syncTopVisibility();
    connectionQualities.clear();
    for (const p of s.participants) {
      connectionQualities.set(p.identity, s.state === 'reconnecting' ? 'reconnecting' : p.connectionQuality);
    }
    for (const [id, t] of tiles)
      if (!s.participants.some((p) => p.identity === id) || !active()) {
        const timer = speakingTimers.get(id);
        if (timer !== undefined) clearTimeout(timer);
        speakingTimers.delete(id);
        speakingLevels.delete(id);
        t.box.classList.remove('bc-speaking');
        media(t.audio, null);
        media(t.video, null);
        t.box.remove();
        tiles.delete(id);
        if (pinned === id) pinned = '';
      }
    const wasOpen = !panel.hidden;
    panel.hidden = !active();
    mutedIdentities = new Set(panel.hidden ? [] : s.participants.filter((p) => !p.micEnabled).map((p) => p.identity));
    raisedIdentities = new Set(panel.hidden ? [] : s.raisedHands.map((h) => h.identity));
    if (wasOpen && panel.hidden) {
      microphone.select.close(true);
      camera.select.close(true);
      if (!popup.hidden) close();
      if (panel.contains(document.activeElement)) top.focus();
      label(expand, 'Развернуть');
    }
    if (panel.hidden) {
      blocked = false;
      speakingLevels.clear();
      connectionQualities.clear();
      for (const timer of speakingTimers.values()) clearTimeout(timer);
      speakingTimers.clear();
      renderParticipantIndicators();
      panel.classList.remove('bc-mini', 'bc-wide');
      grid.classList.remove('bc-has-pin');
      panel.style.width = '';
      customWidth = null;
      stackTopId = '';
      return;
    }
    for (const p of s.participants) {
      const t = tiles.get(p.identity) ?? tile(p.identity);
      tiles.set(p.identity, t);
      media(t.video, p.cameraEnabled ? p.videoTrack : null);
      media(t.audio, p.isLocal ? null : p.audioTrack);
      const output = s.devices.activeAudioOutputId;
      if (s.devices.sinkIdSupported && t.audio.sinkId !== output && t.audio.dataset.output !== output) {
        t.audio.dataset.output = output;
        void t.audio.setSinkId(output).catch(() => {
          blocked = true;
          unlock.hidden = false;
        });
      }
      t.video.hidden = !t.video.srcObject;
      t.avatar.hidden = !t.video.hidden;
      t.video.classList.toggle('bc-mirror', p.isLocal && p.videoTrack?.getSettings().facingMode === 'user');
      const initial = p.name.slice(0, 1).toUpperCase();
      if (t.avatar.textContent !== initial) t.avatar.textContent = initial;
      const qualityTitle =
        p.connectionQuality === 'lost'
          ? 'Потеряна связь'
          : p.connectionQuality === 'poor'
            ? 'Слабая связь'
            : p.connectionQuality === 'good'
              ? 'Связь хорошая'
              : p.connectionQuality === 'excellent'
                ? 'Отличная связь'
                : 'Нет замера связи';
      t.box.dataset.callQuality = p.connectionQuality;
      t.muted.hidden = p.micEnabled;
      t.box.setAttribute(
        'aria-label',
        [p.name, qualityTitle, !p.micEnabled && 'Микрофон выключен'].filter(Boolean).join('. '),
      );
      if (t.captionName.data !== p.name) t.captionName.data = p.name;
      t.box.classList.toggle('bc-pin', pinned === p.identity);
      syncSpeaking(p.identity, p.isSpeaking, t.box, !p.micEnabled);
      if (p.isSpeaking && p.micEnabled) speakingLevels.set(p.identity, Math.max(0.12, Math.min(1, p.audioLevel)));
      t.pin.ariaPressed = String(pinned === p.identity);
      label(t.pin, pinned === p.identity ? 'Открепить' : 'Закрепить');
    }
    renderParticipantIndicators();
    unlock.hidden = !blocked && !s.audioPlaybackBlocked;
    for (const [b, on, n] of [
      [mic, s.micEnabled, 'микрофон'],
      [cam, s.cameraEnabled, 'камеру'],
    ] as const) {
      b.ariaPressed = String(on);
      label(b, (on ? 'Выключить ' : 'Включить ') + n);
    }
    const msg =
      s.state === 'waiting'
        ? 'Ожидание подтверждения'
        : s.state === 'connected'
          ? s.participants.length < 2
            ? 'Ждём собеседника'
            : 'В звонке'
          : s.state === 'reconnecting'
            ? 'Восстанавливаем связь'
            : s.state === 'connecting'
              ? 'Подключение'
              : 'Выходим';
    const quality =
      s.state === 'reconnecting'
        ? 'reconnecting'
        : s.participants.some((p) => p.connectionQuality === 'lost')
          ? 'lost'
          : s.participants.some((p) => p.connectionQuality === 'poor')
            ? 'poor'
            : s.participants.some((p) => p.connectionQuality === 'excellent')
              ? 'excellent'
              : s.participants.some((p) => p.connectionQuality === 'good')
                ? 'good'
                : 'unknown';
    const qualityLabel =
      quality === 'poor'
        ? 'Слабая связь'
        : quality === 'lost'
          ? 'Потеряна связь'
          : quality === 'good'
            ? 'Связь хорошая'
            : quality === 'excellent'
              ? 'Отличная связь'
              : quality === 'reconnecting'
                ? 'Восстанавливаем связь'
                : 'Нет замера связи';
    top.dataset.quality = quality;
    top.dataset.qualityLabel = qualityLabel;
    qualityMark.hidden = s.state !== 'connected' && s.state !== 'reconnecting';
    const count = s.participants.length;
    syncTopLabel(count, quality, !qualityMark.hidden, qualityLabel);
    status.removeAttribute('title');
    delete status.dataset.tip;
    status.dataset.quality = qualityMark.hidden ? '' : qualityLabel;
    const ready = s.state === 'connected' || s.state === 'reconnecting';
    mic.disabled = cam.disabled = !ready;
    hand.disabled = !ready || s.handBlocked;
    hand.ariaPressed = String(!s.handBlocked && s.handRaised);
    label(hand, s.handBlocked ? 'Поднятие руки запрещено' : s.handRaised ? 'Опустить руку' : 'Поднять руку');
    const d = s.devices;
    if (!microphone.switching) syncDeviceSelect(microphone.select, 'Микрофон', d.audioInputs, d.activeAudioInputId);
    if (!camera.switching) syncDeviceSelect(camera.select, 'Камера', d.videoInputs, d.activeVideoInputId);
    for (const { select } of [microphone, camera]) {
      if (select.el.disabled === ready) select.setDisabled(!ready);
    }
    label(leave, s.state === 'waiting' ? 'Отменить' : 'Выйти');
    leave.disabled = s.state === 'disconnecting';
    if (status.textContent !== msg) status.textContent = msg;
    panel.dataset.quality = quality;
    panelQuality.dataset.quality = quality;
    panelQuality.hidden = qualityMark.hidden;
    panelQuality.removeAttribute('title');
    if (qualityMark.hidden) delete panelQuality.dataset.tip;
    else panelQuality.dataset.tip = qualityLabel;
    syncGridLayout(s);
    place();
  }
  let errorTime = 0;
  let prevState = snap().state;
  let prevHandBlocked = snap().handBlocked;
  let waitingCallId = '';
  const notifiedHands = new Map<string, { raisedAt: number; noticeId: string | null }>();
  function clearHandNotices() {
    for (const { noticeId } of notifiedHands.values()) if (noticeId) reviseNotice(noticeId, null);
    notifiedHands.clear();
  }
  const notifiedWaiting = new Set<string>();
  ctrl.subscribe((s) => {
    draw(s);
    const host = s.role === 'host' && !!s.call?.isHost;
    callHandWaves.sync(active() ? s.raisedHands : [], active() ? (s.call?.id ?? null) : null, host);
    const entryLocked = s.state === 'failed' && s.lastError?.code === 'call-entry-locked';
    if (s.state !== prevState && (s.state === 'waiting' || entryLocked)) {
      openSidePanel('call');
    }
    prevState = s.state;
    if (s.state === 'connected' && s.handBlocked && !prevHandBlocked) {
      pushNotice({ title: 'Ведущий запретил поднимать руку', quiet: true });
    }
    prevHandBlocked = active() ? s.handBlocked : false;
    if (host && s.call && s.state === 'connected') {
      if (waitingCallId !== s.call.id) {
        waitingCallId = s.call.id;
        notifiedWaiting.clear();
        clearHandNotices();
      }
      const callId = s.call.id;
      for (const [id, entry] of notifiedHands) {
        if (s.raisedHands.some((h) => h.identity === id && h.raisedAt === entry.raisedAt)) continue;
        if (entry.noticeId) reviseNotice(entry.noticeId, null);
        notifiedHands.delete(id);
      }
      for (const { identity, displayName, raisedAt } of s.raisedHands) {
        if (identity === s.localIdentity || notifiedHands.has(identity)) continue;
        const entry = { raisedAt, noticeId: null as string | null };
        notifiedHands.set(identity, entry);
        void callHandWaves.landed(identity)?.then((shown) => {
          if (!shown || notifiedHands.get(identity) !== entry) return;
          const handNotice = pushNotice({
            title: 'Поднята рука: ' + displayName,
            emoji: '✋',
            action: {
              label: 'Опустить руку',
              run: () => {
                void ctrl.lowerParticipantHand(callId, identity, raisedAt).catch(() => {
                  pushNotice({ title: 'Не удалось опустить руку', level: 'warn' });
                });
              },
            },
            actions: [{ label: 'Участники звонка', run: () => openSidePanel('call') }],
          });
          entry.noticeId = handNotice.id;
        });
      }
      const currentIds = new Set(s.waitingRequests.map((r) => r.identity));
      for (const id of [...notifiedWaiting]) {
        if (!currentIds.has(id)) notifiedWaiting.delete(id);
      }
      for (const req of s.waitingRequests) {
        if (!notifiedWaiting.has(req.identity)) {
          notifiedWaiting.add(req.identity);
          pushNotice({
            title: req.displayName + ' просит войти в звонок',
            action: { label: 'Открыть панель', run: () => openSidePanel('call') },
          });
        }
      }
    } else if (!active()) {
      waitingCallId = '';
      clearHandNotices();
      notifiedWaiting.clear();
    }
    if (s.lastError && s.state !== 'reconnecting' && s.lastError.timestamp !== errorTime) {
      errorTime = s.lastError.timestamp;
      pushNotice({ title: s.lastError.message, level: 'warn', action: { label: 'Настройки', run: settings } });
    }
  });
  let x = Infinity,
    y = 72;
  function placeBounds() {
    const side = document.querySelector('#side-panel:not([hidden])')?.getBoundingClientRect();
    const tools = document.getElementById('toolbar')?.getBoundingClientRect();
    let left = 6,
      right = innerWidth - 6,
      upper = 64,
      lower = innerHeight - 68;
    if (tools?.width && tools.height) {
      if (tools.height > tools.width) {
        if (tools.left < innerWidth / 2) left = Math.max(left, tools.right + 6);
        else right = Math.min(right, tools.left - 6);
      } else if (tools.top < innerHeight / 2) upper = Math.max(upper, tools.bottom + 6);
      else lower = Math.min(lower, tools.top - 6);
    }
    if (side && side.left - left > 270) right = Math.min(right, side.left - 6);
    return { left, right, upper, lower };
  }
  function place() {
    if (panel.hidden) return;
    const { left, right, upper: baseUpper, lower } = placeBounds();
    let upper = baseUpper;
    const isMini = panel.classList.contains('bc-mini');
    const maxW = Math.max(0, right - left);
    panel.style.maxWidth = maxW + 'px';
    panel.style.width = !isMini && customWidth !== null ? Math.min(customWidth, maxW) + 'px' : '';
    const px = Math.max(left, Math.min(x, right - panel.offsetWidth));
    panel.style.left = px + 'px';
    const toast = document.querySelector('#notify-stack:not([hidden]) .ns-card:not(.ns-leaving)');
    if (toast && toast.getBoundingClientRect().right > px)
      upper = Math.max(upper, toast.getBoundingClientRect().bottom + 8);
    const mobile = innerWidth <= 600;
    grid.style.maxHeight = '';
    panel.style.top =
      Math.max(
        6,
        Math.min(
          mobile ? Infinity : Math.max(y, upper),
          lower - panel.offsetHeight,
          innerHeight - panel.offsetHeight - 6,
        ),
      ) + 'px';
  }
  function startPanelDrag(target: HTMLElement, e: PointerEvent) {
    target.setPointerCapture(e.pointerId);
    panel.classList.add('bc-dragging');
    const r = panel.getBoundingClientRect(),
      dx = e.clientX - r.left,
      dy = e.clientY - r.top;
    target.onpointermove = (m) => {
      if (target.hasPointerCapture(m.pointerId)) {
        x = m.clientX - dx;
        y = m.clientY - dy;
        place();
      }
    };
    const end = (u: PointerEvent) => {
      if (target.hasPointerCapture(u.pointerId)) target.releasePointerCapture(u.pointerId);
      target.onpointermove = null;
      target.onpointerup = null;
      target.onpointercancel = null;
      panel.classList.remove('bc-dragging');
    };
    target.onpointerup = end;
    target.onpointercancel = end;
  }
  function resetPanelSize() {
    const before = panel.getBoundingClientRect();
    customWidth = null;
    panel.classList.remove('bc-wide');
    panel.style.width = '';
    label(expand, 'Развернуть');
    const after = panel.getBoundingClientRect();
    if (Number.isFinite(x)) x = before.right - after.width;
    y = before.bottom - after.height;
    place();
  }
  head.onpointerdown = (e) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    startPanelDrag(head, e);
  };
  resizeHandle.onpointerdown = (e) => {
    if (panel.classList.contains('bc-mini') || e.button !== 0) return;
    e.stopPropagation();
    resizeHandle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const startRect = panel.getBoundingClientRect();
    const gridRect = grid.getBoundingClientRect();
    const chromeWidth = Math.max(0, startRect.width - gridRect.width);
    const chromeHeight = Math.max(0, startRect.height - gridRect.height);
    const gridRatio = gridRect.height > 0 ? gridRect.width / gridRect.height : 1.45;
    const anchorRight = startRect.right;
    const anchorBottom = startRect.bottom;
    let dragged = false;
    resizeHandle.onpointermove = (m) => {
      if (!resizeHandle.hasPointerCapture(m.pointerId)) return;
      if (!dragged && Math.hypot(m.clientX - startX, m.clientY - startY) < 4) return;
      if (!dragged) {
        dragged = true;
        panel.classList.remove('bc-wide');
        label(expand, 'Развернуть');
      }
      const { left, right, upper, lower } = placeBounds();
      const maxW = Math.max(0, right - left);
      const maxH = Math.max(0, Math.min(lower, innerHeight - 6) - Math.max(6, upper));
      const nextWidth = proportionalPanelWidth({
        startWidth: startRect.width,
        startHeight: startRect.height,
        dx: startX - m.clientX,
        dy: startY - m.clientY,
        maxWidth: maxW,
        maxHeight: maxH,
        chromeWidth,
        chromeHeight,
        gridRatio,
      });
      customWidth = nextWidth;
      panel.style.width = customWidth + 'px';
      x = anchorRight - customWidth;
      y = anchorBottom - panel.offsetHeight;
      place();
    };
    const end = (u: PointerEvent) => {
      if (resizeHandle.hasPointerCapture(u.pointerId)) resizeHandle.releasePointerCapture(u.pointerId);
      resizeHandle.onpointermove = null;
      resizeHandle.onpointerup = null;
      resizeHandle.onpointercancel = null;
      if (!dragged && u.type === 'pointerup') resetPanelSize();
    };
    resizeHandle.onpointerup = end;
    resizeHandle.onpointercancel = end;
  };
  resizeHandle.onclick = (e) => {
    if (e.detail === 0 && !panel.classList.contains('bc-mini')) resetPanelSize();
  };
  grid.onpointerdown = (e) => {
    if (!panel.classList.contains('bc-mini') || e.button !== 0) return;
    if ((e.target as Element).closest('button')) return;
    grid.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const r = panel.getBoundingClientRect();
    const dx = startX - r.left;
    const dy = startY - r.top;
    let moved = false;
    grid.onpointermove = (m) => {
      if (!grid.hasPointerCapture(m.pointerId)) return;
      if (!moved && Math.hypot(m.clientX - startX, m.clientY - startY) < 5) return;
      if (!moved) {
        moved = true;
        grid.classList.add('bc-dragging');
      }
      x = m.clientX - dx;
      y = m.clientY - dy;
      place();
    };
    const end = (u: PointerEvent) => {
      if (grid.hasPointerCapture(u.pointerId)) grid.releasePointerCapture(u.pointerId);
      grid.onpointermove = null;
      grid.onpointerup = null;
      grid.onpointercancel = null;
      grid.classList.remove('bc-dragging');
      if (!moved && u.type === 'pointerup') {
        const s = snap();
        const order = orderStackParticipants(
          s.participants.map((p) => ({
            identity: p.identity,
            hasVideo: Boolean(p.cameraEnabled && p.videoTrack),
          })),
          pinned,
          stackTopId,
        );
        stackTopId = nextStackTopId(order);
        syncGridLayout(s);
      }
    };
    grid.onpointerup = end;
    grid.onpointercancel = end;
  };
  const resize = new ResizeObserver(place);
  resize.observe(panel);
  for (const id of ['toolbar', 'notify-stack', 'side-panel']) {
    const node = document.getElementById(id);
    if (node) resize.observe(node);
  }
  const stack = document.getElementById('notify-stack');
  if (stack)
    new MutationObserver(() => {
      requestAnimationFrame(place);
      setTimeout(place, 350);
    }).observe(stack, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('transitionend', (e) => {
    if ((e.target as Element).matches('#side-panel,#toolbar')) place();
  });
  window.addEventListener('resize', place);
  onSidePanel((s) => {
    requestAnimationFrame(place);
    const open = s.open && s.mode === 'call';
    if (open !== participantsOpen) {
      participantsOpen = open;
      if (!open) previewRequested = false;
      if (open) void refresh();
    }
  });
  function sync() {
    const next = callInvite();
    if (board === state.project.id && invite === next && state.view === 'board') return;
    if (state.view !== 'board' && !board) return;
    epoch++;
    if (!popup.hidden) close();
    if (active()) {
      pushNotice({ title: 'Вы вышли из звонка при смене доски' });
      void ctrl.leave();
    }
    if (notice) {
      reviseNotice(notice, null);
      notice = '';
    }
    change(null);
    board = state.view === 'board' ? state.project.id : '';
    invite = next;
    void refresh();
  }
  onChange(sync);
  void refresh();
  window.setInterval(() => {
    sync();
    void refresh();
  }, 5000);
  window.addEventListener('beforeunload', (e) => {
    if (active()) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  window.addEventListener('pagehide', () => {
    close();
    void ctrl.leave();
  });
  return {
    id: 'calls',
    title: 'Звонки',
    icon: phone,
    render(host) {
      const removePhone = mountPhone(host);
      const form = deviceForm(ctrl, host, true, false);
      return {
        dispose() {
          removePhone();
          form.dispose();
        },
      };
    },
  };
}
