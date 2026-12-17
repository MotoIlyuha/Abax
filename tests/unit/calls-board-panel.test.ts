// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { mountCallSidePanel, orderCallParticipants } from '../../src/calls/board-panel';
import type { CallController } from '../../src/calls/call-controller';
import { emptyDiagnosticsSnapshot } from '../../src/calls/diagnostics';
import type { CallParticipantView, CallSnapshot } from '../../src/calls/types';

function makeParticipant(
  overrides: Partial<CallParticipantView> & { identity: string; name: string },
): CallParticipantView {
  return {
    sid: overrides.identity,
    isLocal: false,
    isHost: false,
    isSpeaking: false,
    audioLevel: 0,
    micEnabled: true,
    cameraEnabled: false,
    connectionQuality: 'good',
    videoTrack: null,
    audioTrack: null,
    raisedHandAt: null,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<CallSnapshot> = {}): CallSnapshot {
  return {
    state: 'connected',
    call: {
      id: 'call-panel-1',
      roomName: 'abax-call-panel-1',
      kind: 'project',
      projectId: 'proj-1',
      title: 'Урок',
      status: 'active',
      maxParticipants: 6,
      isHost: true,
      admissionMode: 'auto',
      entryLocked: false,
      createdAt: 1,
      endedAt: null,
    },
    localIdentity: 'u:host',
    role: 'host',
    admissionMode: 'auto',
    entryLocked: false,
    admissionStatus: 'approved',
    waitingRequests: [],
    raisedHands: [],
    handRaised: false,
    handBlocked: false,
    handBlockedIdentities: [],
    micEnabled: true,
    cameraEnabled: false,
    localAudioLevel: 0,
    audioPlaybackBlocked: false,
    permissions: { microphone: 'granted', camera: 'prompt' },
    devices: {
      audioInputs: [],
      videoInputs: [],
      audioOutputs: [],
      sinkIdSupported: false,
      activeAudioInputId: '',
      activeVideoInputId: '',
      activeAudioOutputId: '',
    },
    audioSettings: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
    audioProcessorId: 'standard',
    audioProcessorFallbackReason: null,
    videoQualityPreset: 'auto',
    participants: [
      makeParticipant({ identity: 'u:host', name: 'Анна', isLocal: true, isHost: true }),
      makeParticipant({ identity: 'u:p1', name: 'Мария' }),
      makeParticipant({ identity: 'u:p2', name: 'Иван' }),
    ],
    diagnostics: emptyDiagnosticsSnapshot(0),
    lastError: null,
    reconnectCount: 0,
    disconnectReason: null,
    tokenExpiresAt: null,
    ...overrides,
  };
}

function makeMockController() {
  return {
    leave: vi.fn(async () => {}),
    setAdmissionMode: vi.fn(async () => {}),
    setEntryLocked: vi.fn(async () => {}),
    approveWaitingParticipant: vi.fn(async () => {}),
    rejectWaitingParticipant: vi.fn(async () => {}),
    toggleHandRaised: vi.fn(async () => true),
    lowerParticipantHand: vi.fn(async () => {}),
    setParticipantHandBlocked: vi.fn(async () => {}),
    toggleMicrophone: vi.fn(async () => false),
    muteParticipant: vi.fn(async () => {}),
    removeParticipant: vi.fn(async () => {}),
  } as unknown as CallController & {
    leave: ReturnType<typeof vi.fn>;
    setAdmissionMode: ReturnType<typeof vi.fn>;
    setEntryLocked: ReturnType<typeof vi.fn>;
    approveWaitingParticipant: ReturnType<typeof vi.fn>;
    rejectWaitingParticipant: ReturnType<typeof vi.fn>;
    toggleHandRaised: ReturnType<typeof vi.fn>;
    lowerParticipantHand: ReturnType<typeof vi.fn>;
    setParticipantHandBlocked: ReturnType<typeof vi.fn>;
    toggleMicrophone: ReturnType<typeof vi.fn>;
    muteParticipant: ReturnType<typeof vi.fn>;
    removeParticipant: ReturnType<typeof vi.fn>;
  };
}

describe('Панель «Звонок»: допуск, ожидающие и очередь поднятых рук', () => {
  it('показывает подключённых до входа без элементов управления и безопасно обновляет имена', () => {
    const host = document.createElement('div');
    const panel = mountCallSidePanel(host, makeMockController());
    const idle = makeSnapshot({ state: 'idle', participants: [] });
    panel.render(idle, {});
    expect(host.textContent).toContain('Список участников пока недоступен');
    panel.render(idle, { names: ['Анна', '<b>Иван</b>'] });
    expect([...host.querySelectorAll('.bc-person-name')].map((n) => n.textContent)).toEqual(['Анна', '<b>Иван</b>']);
    expect(host.querySelector('b, button')).toBeNull();
    panel.render(idle, { names: [] });
    expect(host.textContent).toContain('Нет участников звонка');
    panel.render(
      makeSnapshot({
        state: 'failed',
        lastError: {
          code: 'call-entry-locked',
          message: 'Вход в звонок закрыт ведущим.',
          recoverable: true,
          timestamp: 1,
        },
      }),
    );
    expect(host.textContent).toContain('Вход в звонок закрыт ведущим.');
  });

  it('упорядочивает участников с поднятой рукой по времени раньше остальных', () => {
    const participants = [
      makeParticipant({ identity: 'u:host', name: 'Анна', isLocal: true, isHost: true }),
      makeParticipant({ identity: 'u:p1', name: 'Мария' }),
      makeParticipant({ identity: 'u:p2', name: 'Иван' }),
    ];
    const ordered = orderCallParticipants(participants, [
      { identity: 'u:p2', displayName: 'Иван', raisedAt: 100 },
      { identity: 'u:p1', displayName: 'Мария', raisedAt: 200 },
    ]);
    expect(ordered.map((x) => [x.participant.name, x.handOrder])).toEqual([
      ['Иван', 1],
      ['Мария', 2],
      ['Анна', null],
    ]);
  });

  it('показывает ведущему управление допуском, ожидающих и очередь поднятых рук по времени', async () => {
    const hostEl = document.createElement('div');
    const ctrl = makeMockController();
    const panel = mountCallSidePanel(hostEl, ctrl);

    panel.render(
      makeSnapshot({
        admissionMode: 'manual',
        waitingRequests: [{ identity: 'g:1111222233334444', displayName: '<b>Олег</b>', requestedAt: 500 }],
        raisedHands: [
          { identity: 'u:p2', displayName: 'Иван', raisedAt: 100 },
          { identity: 'u:p1', displayName: 'Мария', raisedAt: 200 },
        ],
      }),
    );

    // Имена выводятся через textContent, без XSS
    expect(hostEl.querySelector('b')).toBeNull();
    expect(hostEl.querySelector('.bc-waiting-name')?.textContent).toBe('<b>Олег</b>');

    // Ведущий видит очередь поднятых рук по времени
    const queueNames = [...hostEl.querySelectorAll('.bc-hand-name')].map((n) => n.textContent);
    expect(queueNames).toEqual(['Иван', 'Мария']);

    // Кнопки управления допуском и ожидающими вызывают контроллер
    const buttons = [...hostEl.querySelectorAll('button')];
    const findBtn = (text: string) => buttons.find((b) => b.textContent === text)!;

    findBtn('Автоматический вход').click();
    expect(ctrl.setAdmissionMode).toHaveBeenCalledWith('auto');

    findBtn('Закрыть вход').click();
    expect(ctrl.setEntryLocked).toHaveBeenCalledWith(true);

    findBtn('Принять').click();
    expect(ctrl.approveWaitingParticipant).toHaveBeenCalledWith('g:1111222233334444');

    findBtn('Отклонить').click();
    expect(ctrl.rejectWaitingParticipant).toHaveBeenCalledWith('g:1111222233334444');

    findBtn('Поднять руку').click();
    expect(ctrl.toggleHandRaised).toHaveBeenCalledTimes(1);
  });

  it('скрывает управление допуском от обычного участника и показывает ему список с поднятыми руками', () => {
    const hostEl = document.createElement('div');
    const ctrl = makeMockController();
    const panel = mountCallSidePanel(hostEl, ctrl);

    panel.render(
      makeSnapshot({
        role: 'participant',
        localIdentity: 'u:p1',
        call: {
          ...makeSnapshot().call!,
          isHost: false,
          entryLocked: true,
        },
        entryLocked: true,
        handRaised: true,
        raisedHands: [
          { identity: 'u:p2', displayName: 'Иван', raisedAt: 100 },
          { identity: 'u:p1', displayName: 'Мария', raisedAt: 200 },
        ],
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isHost: true }),
          makeParticipant({ identity: 'u:p1', name: 'Мария', isLocal: true, raisedHandAt: 200 }),
          makeParticipant({ identity: 'u:p2', name: 'Иван', raisedHandAt: 100 }),
        ],
      }),
    );

    expect(hostEl.querySelector('[data-section="admission"]')).toBeNull();
    expect(hostEl.querySelector('[data-section="waiting"]')).toBeNull();
    expect(hostEl.querySelector('.bc-hand-btn')?.textContent).toContain('Опустить руку');

    const rosterNames = [...hostEl.querySelectorAll('.bc-person-name')].map((n) => n.textContent);
    expect(rosterNames).toEqual(['Иван', 'Мария (Вы)', 'Анна']);
  });

  it('показывает состояние ожидания и кнопку отмены при ручном допуске', () => {
    const hostEl = document.createElement('div');
    const ctrl = makeMockController();
    const panel = mountCallSidePanel(hostEl, ctrl);

    panel.render(
      makeSnapshot({
        state: 'waiting',
        role: 'guest',
        admissionMode: 'manual',
        admissionStatus: 'pending',
        participants: [],
        call: { ...makeSnapshot().call!, isHost: false, admissionMode: 'manual' },
      }),
    );

    expect(hostEl.textContent).toContain('Ожидание подтверждения ведущего');
    const cancelBtn = hostEl.querySelector('button')!;
    expect(cancelBtn.textContent).toBe('Отменить запрос');
    cancelBtn.click();
    expect(ctrl.leave).toHaveBeenCalledTimes(1);
  });

  it('разрешает ведущему опускать чужую руку и не пересоздаёт узлы списка при обновлении', () => {
    const hostEl = document.createElement('div');
    const ctrl = makeMockController();
    const panel = mountCallSidePanel(hostEl, ctrl);

    panel.render(
      makeSnapshot({
        raisedHands: [{ identity: 'u:p2', displayName: 'Иван', raisedAt: 100 }],
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isLocal: true, isHost: true }),
          makeParticipant({ identity: 'u:p2', name: 'Иван', raisedHandAt: 100 }),
        ],
      }),
    );

    const ivanRowBefore = hostEl.querySelector<HTMLElement>('.bc-person[data-identity="u:p2"]')!;
    const admissionBtnBefore = [...hostEl.querySelectorAll('button')].find(
      (b) => b.textContent === 'После подтверждения',
    )!;

    // Повторный рендер с обновлённым статусом речи и новым временем поднятия руки сохраняет узлы на месте
    panel.render(
      makeSnapshot({
        raisedHands: [{ identity: 'u:p2', displayName: 'Иван', raisedAt: 250 }],
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isLocal: true, isHost: true }),
          makeParticipant({ identity: 'u:p2', name: 'Иван', isSpeaking: true, raisedHandAt: 250 }),
        ],
      }),
    );

    const ivanRowAfter = hostEl.querySelector<HTMLElement>('.bc-person[data-identity="u:p2"]')!;
    const admissionBtnAfter = [...hostEl.querySelectorAll('button')].find(
      (b) => b.textContent === 'После подтверждения',
    )!;
    expect(ivanRowAfter).toBe(ivanRowBefore);
    expect(admissionBtnAfter).toBe(admissionBtnBefore);
    expect(ivanRowAfter.classList.contains('is-speaking')).toBe(true);

    // Нажатие «Опустить руку» в строке участника использует актуальное время raisedAt
    ivanRowAfter.querySelector<HTMLButtonElement>('.bc-lower-hand')!.click();
    expect(ctrl.lowerParticipantHand).toHaveBeenCalledWith('call-panel-1', 'u:p2', 250);
  });

  it('показывает пустое состояние, ошибку входа и не показывает кнопки сброса руки обычному участнику', () => {
    const hostEl = document.createElement('div');
    const ctrl = makeMockController();
    const panel = mountCallSidePanel(hostEl, ctrl);

    panel.render(makeSnapshot({ state: 'idle', participants: [] }));
    expect(hostEl.textContent).toContain('Нет участников звонка');

    panel.render(
      makeSnapshot({
        state: 'failed',
        participants: [],
        lastError: {
          code: 'call-entry-locked',
          message: 'Вход в звонок закрыт ведущим.',
          recoverable: false,
          timestamp: 1,
        },
      }),
    );
    expect(hostEl.textContent).toContain('Вход в звонок закрыт ведущим.');

    panel.render(
      makeSnapshot({
        role: 'participant',
        localIdentity: 'u:p1',
        call: { ...makeSnapshot().call!, isHost: false },
        raisedHands: [{ identity: 'u:p2', displayName: 'Иван', raisedAt: 100 }],
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isHost: true }),
          makeParticipant({ identity: 'u:p1', name: 'Мария', isLocal: true }),
          makeParticipant({ identity: 'u:p2', name: 'Иван', raisedHandAt: 100 }),
        ],
      }),
    );
    expect(hostEl.querySelectorAll('.bc-lower-hand')).toHaveLength(0);
    expect(hostEl.querySelector('[data-section="hands-queue"]')).toBeNull();
  });

  it('показывает быстрый микрофон на своей строке, кнопку глушения и меню действий ведущему', () => {
    const hostEl = document.createElement('div');
    document.body.append(hostEl);
    const ctrl = makeMockController();
    let pinnedId = '';
    const panel = mountCallSidePanel(hostEl, ctrl, {
      isPinned: (id) => pinnedId === id,
      togglePin: (id) => {
        pinnedId = pinnedId === id ? '' : id;
      },
    });

    panel.render(
      makeSnapshot({
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isLocal: true, isHost: true, micEnabled: true }),
          makeParticipant({ identity: 'u:p1', name: 'Мария', micEnabled: true }),
          makeParticipant({ identity: 'u:p2', name: 'Иван', micEnabled: false }),
        ],
      }),
    );

    // Своя строка: переключение микрофона
    const selfMicBtn = hostEl.querySelector<HTMLButtonElement>('.bc-person[data-identity="u:host"] .bc-mic-btn')!;
    expect(selfMicBtn.ariaPressed).toBe('true');
    selfMicBtn.click();
    expect(ctrl.toggleMicrophone).toHaveBeenCalledTimes(1);

    // Удалённый участник с включённым микрофоном: ведущий может выключить микрофон кнопкой
    const mariaRow = hostEl.querySelector<HTMLElement>('.bc-person[data-identity="u:p1"]')!;
    const muteBtn = mariaRow.querySelector<HTMLButtonElement>('.bc-mute-btn')!;
    muteBtn.click();
    expect(ctrl.muteParticipant).toHaveBeenCalledWith('u:p1');

    // У участника с выключенным микрофоном кнопки глушения нет
    const ivanRow = hostEl.querySelector<HTMLElement>('.bc-person[data-identity="u:p2"]')!;
    expect(ivanRow.querySelector('.bc-mute-btn')).toBeNull();

    // Меню действий ведущего: закрепление видео и удаление с двухшаговым подтверждением
    mariaRow.querySelector<HTMLButtonElement>('.call-more-btn')!.click();
    const menu = document.getElementById('avatar-menu')!;
    expect(menu).not.toBeNull();
    const pinBtn = menu.querySelector<HTMLButtonElement>('[data-action="pin"]')!;
    expect(pinBtn.textContent).toContain('Закрепить карточку');
    pinBtn.click();
    expect(pinnedId).toBe('u:p1');

    // Повторное открытие меню и удаление из звонка: первый клик вооружает, второй удаляет
    mariaRow.querySelector<HTMLButtonElement>('.call-more-btn')!.click();
    const unpinBtn = document.getElementById('avatar-menu')!.querySelector<HTMLButtonElement>('[data-action="pin"]')!;
    expect(unpinBtn.textContent).toContain('Открепить карточку');
    const kickBtn = document.getElementById('avatar-menu')!.querySelector<HTMLButtonElement>('[data-action="kick"]')!;
    kickBtn.click();
    expect(ctrl.removeParticipant).not.toHaveBeenCalled();
    expect(kickBtn.textContent).toContain('Точно удалить?');
    kickBtn.click();
    expect(ctrl.removeParticipant).toHaveBeenCalledWith('u:p1');

    hostEl.remove();
    document.getElementById('avatar-menu')?.remove();
  });

  it('не показывает обычному участнику кнопку глушения и пункты модерации в меню', () => {
    const hostEl = document.createElement('div');
    document.body.append(hostEl);
    const ctrl = makeMockController();
    const togglePin = vi.fn();
    const panel = mountCallSidePanel(hostEl, ctrl, { isPinned: () => false, togglePin });

    panel.render(
      makeSnapshot({
        role: 'participant',
        localIdentity: 'u:p1',
        call: { ...makeSnapshot().call!, isHost: false },
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isHost: true, micEnabled: true }),
          makeParticipant({ identity: 'u:p1', name: 'Мария', isLocal: true, micEnabled: false }),
        ],
      }),
    );

    expect(hostEl.querySelector('.bc-mute-btn')).toBeNull();
    const selfMicBtn = hostEl.querySelector<HTMLButtonElement>('.bc-person[data-identity="u:p1"] .bc-mic-btn')!;
    expect(selfMicBtn.classList.contains('is-muted')).toBe(true);

    hostEl.querySelector<HTMLButtonElement>('.bc-person[data-identity="u:host"] .call-more-btn')!.click();
    const menu = document.getElementById('avatar-menu')!;
    expect(menu.querySelector('[data-action="pin"]')).not.toBeNull();
    expect(menu.querySelector('[data-action="mute"]')).toBeNull();
    expect(menu.querySelector('[data-action="hand-block"]')).toBeNull();
    expect(menu.querySelector('[data-action="kick"]')).toBeNull();

    hostEl.remove();
    document.getElementById('avatar-menu')?.remove();
  });

  it('позволяет ведущему запретить и разрешить поднятие руки и блокирует кнопку у ограниченного участника', () => {
    const hostEl = document.createElement('div');
    document.body.append(hostEl);
    const ctrl = makeMockController();
    const panel = mountCallSidePanel(hostEl, ctrl);

    panel.render(
      makeSnapshot({
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isLocal: true, isHost: true }),
          makeParticipant({ identity: 'u:p1', name: 'Мария' }),
        ],
      }),
    );

    const mariaRow = hostEl.querySelector<HTMLElement>('.bc-person[data-identity="u:p1"]')!;
    mariaRow.querySelector<HTMLButtonElement>('.call-more-btn')!.click();
    const blockBtn = document
      .getElementById('avatar-menu')!
      .querySelector<HTMLButtonElement>('[data-action="hand-block"]')!;
    expect(blockBtn.textContent).toContain('Запретить поднимать руку');
    blockBtn.click();
    expect(ctrl.setParticipantHandBlocked).toHaveBeenCalledWith('u:p1', true);

    // После запрета в строке участника видна пометка, а пункт меню меняется на «Разрешить поднимать руку»
    panel.render(
      makeSnapshot({
        handBlockedIdentities: ['u:p1'],
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isLocal: true, isHost: true }),
          makeParticipant({ identity: 'u:p1', name: 'Мария' }),
        ],
      }),
    );
    expect(mariaRow.querySelector('.bc-person-meta')?.textContent).toContain('Без поднятия руки');
    mariaRow.querySelector<HTMLButtonElement>('.call-more-btn')!.click();
    const unblockBtn = document
      .getElementById('avatar-menu')!
      .querySelector<HTMLButtonElement>('[data-action="hand-block"]')!;
    expect(unblockBtn.textContent).toContain('Разрешить поднимать руку');
    unblockBtn.click();
    expect(ctrl.setParticipantHandBlocked).toHaveBeenCalledWith('u:p1', false);

    // У самого ограниченного участника кнопка поднятия руки отключена
    panel.render(
      makeSnapshot({
        role: 'participant',
        localIdentity: 'u:p1',
        call: { ...makeSnapshot().call!, isHost: false },
        handBlocked: true,
        participants: [
          makeParticipant({ identity: 'u:host', name: 'Анна', isHost: true }),
          makeParticipant({ identity: 'u:p1', name: 'Мария', isLocal: true }),
        ],
      }),
    );
    const handBtn = hostEl.querySelector<HTMLButtonElement>('.bc-hand-btn')!;
    expect(handBtn.disabled).toBe(true);
    expect(handBtn.textContent).toContain('Поднятие руки запрещено');

    hostEl.remove();
    document.getElementById('avatar-menu')?.remove();
  });
});
