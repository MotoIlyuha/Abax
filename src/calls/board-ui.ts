import { ApiError, currentSession, type ApiClient } from '../api-client';
import { state, onChange } from '../state';
import { profileName, myAvatar } from '../profile';
import { createUserAvatar } from '../avatar';
import { callInvite } from '../cloud-room';
import { getSyncedRev } from '../sync-state';
import { registerPanelMode, openSidePanel, onSidePanel } from '../side-panel';
import { pushNotice, reviseNotice } from '../notify-center';
import { scheduleTopbarFit } from '../topbar-fit';
import { svg } from '../icons';
import type { SettingsSection } from '../settings-dialog';
import { createCallsApiClient } from './auth-client';
import { createCallController } from './call-controller';
import type { CallConfigResponse, CallSnapshot } from './types';
import { el, button, label } from './board-controls';
import { restorePreferences, deviceForm } from './board-devices';
import { mountCallSidePanel } from './board-panel';

const path = (d: string) => svg('<path d="' + d + '"/>');
const phone = path('M4 3h4l2 5-3 2q2 5 7 7l2-3 5 2v4q0 2-4 1A19 19 0 0 1 3 7Q2 3 4 3Z');
const micIcon = path('M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10a7 7 0 0 0 14 0M12 17v5M9 22h6');
const camIcon = path('M3 6h12v12H3ZM15 10l6-3v10l-6-3');
const people = path('M5 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 19a6 6 0 0 1 12 0M15 5a3 3 0 0 1 0 6M16 14q5 0 5 5');

type Room = { id: string; isHost: boolean; initiator: string; count?: number };
export function mountCalls(
  api: ApiClient,
  config: CallConfigResponse,
  settings: () => void,
  register: (check: () => boolean) => void,
): SettingsSection {
  const client = createCallsApiClient({ api }),
    ctrl = createCallController({ api: client });
  restorePreferences(ctrl);
  const top = button('Звонки', menu, phone);
  top.className = 'notify-btn bc-top';
  top.id = 'btn-calls';
  document.getElementById('btn-notify')!.after(top);
  scheduleTopbarFit();
  const panel = el('section', 'bc bc-panel'),
    bar = el('div', 'bc-bar'),
    grid = el('div', 'bc-grid'),
    status = el('div', 'bc-status'),
    head = el('div', 'bc-head');
  panel.hidden = true;
  panel.ariaLabel = 'Звонок';
  status.role = 'status';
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
    cleanup = () => {},
    focus: HTMLElement = top,
    callPanel: ReturnType<typeof mountCallSidePanel> | undefined,
    opening = false;
  const snap = () => ctrl.getSnapshot();
  const active = () => ['waiting', 'connecting', 'connected', 'reconnecting', 'disconnecting'].includes(snap().state);
  register(active);
  const name = () => profileName() || 'Участник';
  function close() {
    cleanup();
    cleanup = () => {};
    popup.hidden = true;
    popup.replaceChildren();
    if (focus.isConnected) focus.focus({ preventScroll: true });
  }
  function show(title: string) {
    if (!popup.hidden) close();
    focus = document.activeElement instanceof HTMLElement ? document.activeElement : top;
    const h = el('div', 'bc-head');
    h.append(
      el('strong', '', title),
      el('small', 'bc-beta', 'Бета'),
      button('Закрыть', close, path('M6 6l12 12M18 6L6 18')),
    );
    popup.append(h, el('small', '', 'Возможны перебои со связью.'));
    popup.hidden = false;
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
  let noticeBoard = '';
  function change(next: Room | null) {
    if (room?.id === next?.id) {
      room = next;
      return;
    }
    if (notice) reviseNotice(notice, { title: 'Звонок завершён', body: noticeBoard });
    notice = '';
    room = next;
    if (next && !next.isHost) {
      const id = next.id;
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
  let session = currentSession();
  async function refresh() {
    if (checking || state.view !== 'board') return;
    const version = epoch;
    if (currentSession() !== session) {
      checking = true;
      try {
        const next = await client.getConfig();
        if (version !== epoch) return;
        config = next;
        session = currentSession();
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
        { invite },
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
  function menu() {
    if (!popup.hidden) {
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
      popup.append(button('Присоединиться' + (room.count == null ? '' : ' · ' + room.count), () => prepare(false)));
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
  }
  function prepare(video: boolean) {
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
    const join = button(target ? 'Присоединиться' : 'Начать звонок', async () => {
      if (opening || active() || version !== epoch) return;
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
        await refresh();
      } finally {
        opening = false;
      }
    });
    join.className = 'bc-primary';
    popup.append(join);
  }
  const mic = button('Микрофон', () => ctrl.toggleMicrophone(), micIcon),
    cam = button('Камера', () => ctrl.toggleCamera(), camIcon);
  const mini = button('Свернуть', minimize, path('M5 12h14')),
    back = button('Открыть звонок', restore, phone);
  function minimize() {
    panel.classList.add('bc-mini');
    panel.classList.remove('bc-wide');
    label(expand, 'Развернуть');
    place();
    back.focus();
  }
  function restore() {
    if (!popup.hidden) close();
    panel.classList.remove('bc-mini');
    place();
    mic.focus();
  }
  const expand = button(
    'Развернуть',
    () => {
      const wide = panel.classList.toggle('bc-wide');
      label(expand, wide ? 'Уменьшить' : 'Развернуть');
      place();
    },
    path('M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6'),
  );
  const leave = button('Выйти', () => ctrl.leave(), phone);
  leave.className = 'bc-leave';
  const more = button(
    'Ещё',
    () => {
      show('Звонок');
      popup.append(
        button('Настройки звонков', () => {
          close();
          settings();
        }),
      );
      if (snap().role === 'host')
        popup.append(
          button('Завершить для всех', async () => {
            if (snap().role === 'host' && confirm('Завершить звонок для всех участников?')) {
              close();
              await ctrl.endCall();
              change(null);
            }
          }),
        );
    },
    path('M5 12h1M12 12h1M19 12h1'),
  );
  const quick = (audio: boolean) =>
    button(
      audio ? 'Выбрать микрофон' : 'Выбрать камеру',
      () => {
        show('Устройства');
        cleanup = deviceForm(ctrl, popup, false, false, audio ? 'audio' : 'video').dispose;
      },
      path('M6 9l6 6 6-6'),
    );
  const unlock = button('Включить звук', async () => {
    await ctrl.unlockAudioPlayback();
    await Promise.all([...tiles.values()].map((t) => (t.audio.srcObject ? t.audio.play() : undefined)));
    blocked = false;
    unlock.hidden = true;
  });
  const participants = button('Участники звонка', () => openSidePanel('call'), people);
  bar.append(mic, quick(true), cam, quick(false), participants, more, leave, back);
  head.append(status, expand, mini);
  panel.append(head, grid, unlock, bar);
  registerPanelMode({
    id: 'call',
    label: 'Звонок',
    icon: people,
    mount(host) {
      callPanel = mountCallSidePanel(host, ctrl);
      return {
        show() {
          callPanel?.render(snap());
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
      avatar = el('b');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    audio.autoplay = true;
    const pin = button(
      'Закрепить',
      () => {
        pinned = pinned === id ? '' : id;
        draw(snap());
      },
      path('M8 3h8l-1 8 4 4H5l4-4ZM12 15v6'),
    );
    box.append(video, audio, avatar, caption, pin);
    grid.append(box);
    return { box, video, audio, avatar, caption, pin };
  }
  const tiles = new Map<string, ReturnType<typeof tile>>();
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
    callPanel?.render(s);
    for (const [id, t] of tiles)
      if (!s.participants.some((p) => p.identity === id) || !active()) {
        media(t.audio, null);
        media(t.video, null);
        t.box.remove();
        tiles.delete(id);
        if (pinned === id) pinned = '';
      }
    const wasOpen = !panel.hidden;
    panel.hidden = !active();
    if (wasOpen && panel.hidden) {
      if (!popup.hidden) close();
      if (panel.contains(document.activeElement)) top.focus();
      label(expand, 'Развернуть');
    }
    if (panel.hidden) {
      blocked = false;
      panel.classList.remove('bc-mini', 'bc-wide');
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
      const caption =
        p.name +
        (p.isLocal ? ' (Вы)' : '') +
        (!p.micEnabled ? ' · Без звука' : p.isSpeaking ? ' · Говорит' : '') +
        (p.raisedHandAt != null ? ' · Рука поднята' : '') +
        (p.connectionQuality === 'poor' ? ' · Слабая связь' : '');
      if (t.caption.textContent !== caption) t.caption.textContent = caption;
      t.box.classList.toggle('bc-pin', pinned === p.identity);
      t.pin.ariaPressed = String(pinned === p.identity);
      label(t.pin, pinned === p.identity ? 'Открепить' : 'Закрепить');
    }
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
            : 'В звонке · ' + s.participants.length
          : s.state === 'reconnecting'
            ? 'Восстанавливаем связь'
            : s.state === 'connecting'
              ? 'Подключение'
              : 'Выходим';
    const quality =
      s.state === 'waiting'
        ? 'Ведущий рассматривает запрос'
        : s.participants.some((p) => p.connectionQuality === 'poor')
          ? 'Слабая связь'
          : s.participants.some((p) => p.connectionQuality === 'good' || p.connectionQuality === 'excellent')
            ? 'Связь хорошая'
            : 'Нет замера связи';
    status.title = quality;
    status.dataset.quality = quality;
    const ready = s.state === 'connected' || s.state === 'reconnecting';
    mic.disabled = cam.disabled = !ready;
    label(leave, s.state === 'waiting' ? 'Отменить' : 'Выйти');
    leave.disabled = s.state === 'disconnecting';
    if (status.textContent !== msg) status.textContent = msg;
  }
  let errorTime = 0;
  let prevState = snap().state;
  let waitingCallId = '';
  const notifiedWaiting = new Set<string>();
  ctrl.subscribe((s) => {
    draw(s);
    if (s.state === 'waiting' && prevState !== 'waiting') {
      openSidePanel('call');
    }
    prevState = s.state;
    if (s.role === 'host' && s.call?.isHost && s.state === 'connected') {
      if (waitingCallId !== s.call.id) {
        waitingCallId = s.call.id;
        notifiedWaiting.clear();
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
      notifiedWaiting.clear();
    }
    if (s.lastError && s.state !== 'reconnecting' && s.lastError.timestamp !== errorTime) {
      errorTime = s.lastError.timestamp;
      pushNotice({ title: s.lastError.message, level: 'warn', action: { label: 'Настройки', run: settings } });
    }
  });
  let x = Infinity,
    y = 72;
  function place() {
    if (panel.hidden) return;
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
    panel.style.maxWidth = Math.max(0, right - left) + 'px';
    const px = Math.max(left, Math.min(x, right - panel.offsetWidth));
    panel.style.left = px + 'px';
    const toast = document.querySelector('#notify-stack:not([hidden]) .ns-card:not(.ns-leaving)');
    if (toast && toast.getBoundingClientRect().right > px)
      upper = Math.max(upper, toast.getBoundingClientRect().bottom + 8);
    const mobile = innerWidth <= 600;
    grid.style.maxHeight = Math.max(50, lower - upper - 116) + 'px';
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
  status.onpointerdown = (e) => {
    status.setPointerCapture(e.pointerId);
    const r = panel.getBoundingClientRect(),
      dx = e.clientX - r.left,
      dy = e.clientY - r.top;
    status.onpointermove = (m) => {
      if (status.hasPointerCapture(m.pointerId)) {
        x = m.clientX - dx;
        y = m.clientY - dy;
        place();
      }
    };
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
  onSidePanel(() => requestAnimationFrame(place));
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
      return deviceForm(ctrl, host, true, false);
    },
  };
}
