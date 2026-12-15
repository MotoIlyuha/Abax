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
  } as unknown as CallController & {
    leave: ReturnType<typeof vi.fn>;
    setAdmissionMode: ReturnType<typeof vi.fn>;
    setEntryLocked: ReturnType<typeof vi.fn>;
    approveWaitingParticipant: ReturnType<typeof vi.fn>;
    rejectWaitingParticipant: ReturnType<typeof vi.fn>;
    toggleHandRaised: ReturnType<typeof vi.fn>;
  };
}

describe('Панель «Звонок»: допуск, ожидающие и очередь поднятых рук', () => {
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
});
