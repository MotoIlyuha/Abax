import { createApiClient, getApi, type ApiClient, type MeResponse } from '../../src/api-client';
import { authProviders, startEmail, verifyEmail } from '../../src/auth';
import {
  createCallController,
  createCallsApiClient,
  type AudioProcessorId,
  type CallConfigResponse,
  type CallLifecycleState,
  type CallParticipantView,
  type CallSnapshot,
  type VideoQualityPreset,
} from '../../src/calls';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function stateLabel(state: CallLifecycleState): string {
  switch (state) {
    case 'idle':
      return 'Ожидание (Idle)';
    case 'waiting':
      return 'Ожидание допуска (Waiting)';
    case 'connecting':
      return 'Подключение (Connecting)';
    case 'connected':
      return 'Подключено (Connected)';
    case 'reconnecting':
      return 'Переподключение (Reconnecting)';
    case 'disconnecting':
      return 'Отключение (Disconnecting)';
    case 'disconnected':
      return 'Отключено (Disconnected)';
    case 'failed':
      return 'Ошибка (Failed)';
  }
}

function stateTone(state: CallLifecycleState): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (state === 'connected') return 'ok';
  if (state === 'connecting' || state === 'waiting' || state === 'reconnecting' || state === 'disconnecting')
    return 'warn';
  if (state === 'failed') return 'danger';
  return 'neutral';
}

function fmtNum(value: number | null, suffix = ''): string {
  return value === null ? '-' : `${value}${suffix}`;
}

function fmtRes(w: number | null, h: number | null, fps: number | null): string {
  if (!w || !h) return '-';
  return fps !== null ? `${w}x${h} @ ${fps} fps` : `${w}x${h}`;
}

function resolveLabApiClient(): ApiClient | null {
  const existing = getApi();
  if (existing) return existing;
  if (typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:')) {
    return createApiClient({ base: location.origin });
  }
  return null;
}

const NAME_STORAGE_KEY = 'abax.callsLab.displayName';

function readStoredName(fallback: string): string {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) || fallback;
  } catch {
    return fallback;
  }
}

function writeStoredName(name: string): void {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    /* хранилище недоступно */
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback ниже */
  }
  return false;
}

function main(): void {
  const root = document.getElementById('calls-lab-root');
  if (!root) return;

  const query = new URLSearchParams(window.location.search);
  const initialCallId = new URLSearchParams(location.hash.slice(1)).get('call') ?? query.get('call') ?? '';
  const fragment = new URLSearchParams(location.hash.slice(1));
  const initialJoin = fragment.get('join') ?? query.get('join') ?? '';
  const initialInvite = fragment.get('invite') ?? query.get('invite') ?? '';
  const initialName = query.get('name') ?? '';

  // Сразу убираем секреты join/invite из адресной строки после чтения
  if (initialJoin || initialInvite) {
    const clean = new URL(window.location.href);
    clean.searchParams.delete('join');
    clean.searchParams.delete('invite');
    if (fragment.has('join') || fragment.has('invite')) clean.hash = '';
    window.history.replaceState(null, '', clean.toString());
  }

  const rawApi = resolveLabApiClient();
  const callsApi = createCallsApiClient({ api: rawApi });
  const controller = createCallController({ api: callsApi });
  controller.registerAudioProcessor({
    id: 'rnnoise-wasm',
    label: 'RNNoise WASM',
    async create(track, context) {
      const { createWasmAudioTrackProcessor } = await import('../../src/audio-lab/calls-adapter');
      const processor = createWasmAudioTrackProcessor({
        kind: 'rnnoise',
        async loadAssets() {
          const response = await fetch('/preview-models/rnnoise.wasm');
          if (!response.ok) throw new Error('Модель RNNoise недоступна');
          return { wasmBuffer: await response.arrayBuffer() };
        },
      });
      const handle = await processor.create(track, context);
      return { ...handle, id: 'rnnoise-wasm' };
    },
  });

  let config: CallConfigResponse | null = null;
  let me: MeResponse | null = null;
  let activeJoinUrl =
    initialCallId && initialJoin
      ? `${window.location.origin}/labs/calls/#call=${encodeURIComponent(initialCallId)}&join=${encodeURIComponent(initialJoin)}`
      : '';
  let ownedCallId = '';
  let switchingProcessor = false;
  let statusNotice: { tone: 'ok' | 'warn' | 'danger' | 'neutral'; text: string } | null = null;
  let emailOpen = false;
  let emailStep: 'email' | 'code' = 'email';
  let pendingEmail = '';
  let latestSnapshot: CallSnapshot = controller.getSnapshot();

  // Хранилище привязанных DOM-элементов видео/аудио, чтобы не мигали при перерисовке метаданных
  const videoElements = new Map<string, HTMLVideoElement>();
  const audioElements = new Map<string, HTMLAudioElement>();
  const audioSinkContainer = el('div', 'cl-audio-sink');
  document.body.appendChild(audioSinkContainer);

  // Шапка
  const header = el('header', 'cl-header');
  const titleGroup = el('div', 'cl-title-group');
  titleGroup.append(
    el('h1', undefined, 'Abax Labs - Стенд голосовых и видеозвонков'),
    el(
      'p',
      'cl-subtitle',
      'Техническая диагностическая страница. Захват микрофона и камеры запускается только по явному действию.',
    ),
  );
  const badges = el('div', 'cl-badges');
  const flagBadge = el('span', 'cl-badge', 'Feature Flag: проверка...');
  flagBadge.dataset.testid = 'flag-badge';
  const authBadge = el('span', 'cl-badge', 'Аккаунт: гость');
  authBadge.dataset.testid = 'auth-badge';
  const connBadge = el('span', 'cl-badge', stateLabel(latestSnapshot.state));
  connBadge.dataset.testid = 'connection-state';
  badges.append(flagBadge, authBadge, connBadge);
  header.append(titleGroup, badges);
  if (__ABAX_PREVIEW__) {
    const build = el('p', 'cl-subtitle');
    titleGroup.append(build);
    void import('../preview-version').then(({ showPreviewVersion }) => showPreviewVersion(build));
  }

  const globalBanner = el('div', 'cl-banner');
  globalBanner.hidden = true;
  globalBanner.dataset.testid = 'global-banner';

  // Блок входа (только при необходимости, без привязки к интерфейсу доски)
  const authCard = el('section', 'cl-card');
  authCard.hidden = true;
  const authTitle = el('h2', undefined, 'Доступ тестировщика');
  const authDesc = el(
    'p',
    'cl-subtitle',
    'Для создания комнаты нужен аккаунт с доступом к программе тестирования. Гость по ссылке может подключаться без аккаунта.',
  );
  const authRow = el('div', 'cl-row');
  const emailInput = el('input', 'cl-input');
  emailInput.type = 'email';
  emailInput.placeholder = 'Email тестировщика';
  const emailBtn = el('button', 'cl-btn cl-btn-primary', 'Отправить код');
  emailBtn.type = 'button';
  const codeInput = el('input', 'cl-input');
  codeInput.placeholder = '6-значный код';
  codeInput.hidden = true;
  const verifyBtn = el('button', 'cl-btn cl-btn-primary', 'Войти');
  verifyBtn.type = 'button';
  verifyBtn.hidden = true;
  const authHint = el('div', 'cl-subtitle');
  authRow.append(emailInput, emailBtn, codeInput, verifyBtn);
  authCard.append(authTitle, authDesc, authRow, authHint);

  // Сетка: управление комнатой + подключение + устройства
  const topGrid = el('div', 'cl-grid');

  // Карточка создания / комнаты
  const roomCard = el('section', 'cl-card');
  roomCard.appendChild(el('h2', undefined, 'Комната звонка'));

  const nameField = el('div', 'cl-field');
  const nameLabel = el('label', undefined, 'Имя участника');
  nameLabel.htmlFor = 'cl-display-name';
  const displayNameInput = el('input', 'cl-input');
  displayNameInput.id = 'cl-display-name';
  displayNameInput.dataset.testid = 'display-name-input';
  displayNameInput.value = initialName || readStoredName('Участник');
  displayNameInput.addEventListener('change', () => writeStoredName(displayNameInput.value.trim()));
  nameField.append(nameLabel, displayNameInput);

  const roomTitleField = el('div', 'cl-field');
  const roomTitleLabel = el('label', undefined, 'Название новой комнаты');
  roomTitleLabel.htmlFor = 'cl-room-title';
  const roomTitleInput = el('input', 'cl-input');
  roomTitleInput.id = 'cl-room-title';
  roomTitleInput.dataset.testid = 'room-title-input';
  roomTitleInput.value = 'Тестовое занятие Abax';
  roomTitleField.append(roomTitleLabel, roomTitleInput);

  const createRow = el('div', 'cl-row');
  const createBtn = el('button', 'cl-btn cl-btn-primary', 'Создать тестовую комнату');
  createBtn.type = 'button';
  createBtn.dataset.testid = 'create-room-btn';
  const copyLinkBtn = el('button', 'cl-btn', 'Скопировать ссылку подключения');
  copyLinkBtn.type = 'button';
  copyLinkBtn.dataset.testid = 'copy-join-link-btn';
  copyLinkBtn.hidden = true;
  const endRoomBtn = el('button', 'cl-btn cl-btn-danger', 'Завершить комнату');
  endRoomBtn.type = 'button';
  endRoomBtn.dataset.testid = 'end-room-btn';
  endRoomBtn.hidden = true;
  createRow.append(createBtn, copyLinkBtn, endRoomBtn);

  const linkPreview = el('input', 'cl-input cl-mono');
  linkPreview.readOnly = true;
  linkPreview.hidden = true;
  linkPreview.dataset.testid = 'join-url-input';

  const joinCallIdField = el('div', 'cl-field');
  const joinCallIdLabel = el('label', undefined, 'ID комнаты');
  joinCallIdLabel.htmlFor = 'cl-call-id';
  const callIdInput = el('input', 'cl-input cl-mono');
  callIdInput.id = 'cl-call-id';
  callIdInput.dataset.testid = 'call-id-input';
  callIdInput.value = initialCallId;
  callIdInput.placeholder = 'UUID комнаты';
  joinCallIdField.append(joinCallIdLabel, callIdInput);

  const joinCodeField = el('div', 'cl-field');
  const joinCodeLabel = el('label', undefined, 'Код подключения (join) или токен приглашения доски');
  joinCodeLabel.htmlFor = 'cl-join-code';
  const joinCodeInput = el('input', 'cl-input cl-mono');
  joinCodeInput.id = 'cl-join-code';
  joinCodeInput.dataset.testid = 'join-code-input';
  joinCodeInput.value = initialJoin || initialInvite;
  joinCodeInput.placeholder = 'Секретный код подключения';
  joinCodeField.append(joinCodeLabel, joinCodeInput);

  const joinButtonsRow = el('div', 'cl-row');
  const joinMicBtn = el('button', 'cl-btn cl-btn-primary', 'Подключиться с микрофоном');
  joinMicBtn.type = 'button';
  joinMicBtn.dataset.testid = 'join-with-mic-btn';
  const joinNoMicBtn = el('button', 'cl-btn', 'Подключиться без микрофона');
  joinNoMicBtn.type = 'button';
  joinNoMicBtn.dataset.testid = 'join-without-mic-btn';
  const leaveBtn = el('button', 'cl-btn cl-btn-danger', 'Выйти из звонка');
  leaveBtn.type = 'button';
  leaveBtn.dataset.testid = 'leave-call-btn';
  leaveBtn.hidden = true;
  joinButtonsRow.append(joinMicBtn, joinNoMicBtn, leaveBtn);

  roomCard.append(nameField, roomTitleField, createRow, linkPreview, joinCallIdField, joinCodeField, joinButtonsRow);

  // Карточка управления медиа, устройствами и аудиопроцессором
  const mediaCard = el('section', 'cl-card');
  mediaCard.appendChild(el('h2', undefined, 'Микрофон, камера и устройства'));

  const mediaControlsRow = el('div', 'cl-row');
  const micBtn = el('button', 'cl-btn', 'Включить микрофон');
  micBtn.type = 'button';
  micBtn.dataset.testid = 'toggle-mic-btn';
  const camBtn = el('button', 'cl-btn', 'Включить камеру');
  camBtn.type = 'button';
  camBtn.dataset.testid = 'toggle-camera-btn';
  const unlockAudioBtn = el('button', 'cl-btn cl-btn-primary', 'Разблокировать воспроизведение звука');
  unlockAudioBtn.type = 'button';
  unlockAudioBtn.hidden = true;
  unlockAudioBtn.dataset.testid = 'unlock-audio-btn';
  mediaControlsRow.append(micBtn, camBtn, unlockAudioBtn);

  const meterWrap = el('div', 'cl-field');
  const meterLabel = el('span', 'cl-field-label', 'Уровень локального микрофона: 0%');
  const meterBar = el('progress', 'cl-meter');
  meterBar.max = 100;
  meterBar.value = 0;
  meterWrap.append(meterLabel, meterBar);

  const permSummary = el('div', 'cl-subtitle', 'Разрешения: микрофон - ?, камера - ?');
  permSummary.dataset.testid = 'permissions-summary';

  const micSelectField = el('div', 'cl-field');
  const micSelectLabel = el('label', undefined, 'Устройство ввода (микрофон)');
  micSelectLabel.htmlFor = 'cl-mic-select';
  const micSelect = el('select', 'cl-select');
  micSelect.id = 'cl-mic-select';
  micSelect.dataset.testid = 'mic-select';
  micSelectField.append(micSelectLabel, micSelect);

  const camSelectField = el('div', 'cl-field');
  const camSelectLabel = el('label', undefined, 'Камера');
  camSelectLabel.htmlFor = 'cl-cam-select';
  const camSelect = el('select', 'cl-select');
  camSelect.id = 'cl-cam-select';
  camSelect.dataset.testid = 'camera-select';
  camSelectField.append(camSelectLabel, camSelect);

  const outSelectField = el('div', 'cl-field');
  const outSelectLabel = el('label', undefined, 'Устройство вывода (динамики)');
  outSelectLabel.htmlFor = 'cl-out-select';
  const outSelect = el('select', 'cl-select');
  outSelect.id = 'cl-out-select';
  outSelect.dataset.testid = 'output-select';
  const outNote = el('span', 'cl-subtitle');
  outSelectField.append(outSelectLabel, outSelect, outNote);

  const audioProcField = el('div', 'cl-field');
  const audioProcLabel = el('label', undefined, 'Аудиопроцессор (смена без переподключения)');
  audioProcLabel.htmlFor = 'cl-audio-processor';
  const audioProcSelect = el('select', 'cl-select');
  audioProcSelect.id = 'cl-audio-processor';
  audioProcSelect.dataset.testid = 'audio-processor-select';
  audioProcSelect.append(
    new Option('Стандартный WebRTC', 'standard'),
    new Option('Исходный звук', 'raw'),
    new Option('RNNoise WASM', 'rnnoise-wasm'),
  );
  audioProcField.append(audioProcLabel, audioProcSelect);

  const videoQualityField = el('div', 'cl-field');
  const videoQualityLabel = el('label', undefined, 'Ограничение качества видео');
  videoQualityLabel.htmlFor = 'cl-video-quality';
  const videoQualitySelect = el('select', 'cl-select');
  videoQualitySelect.id = 'cl-video-quality';
  videoQualitySelect.dataset.testid = 'video-quality-select';
  videoQualitySelect.append(
    new Option('Авто (AdaptiveStream + Simulcast)', 'auto'),
    new Option('360p (экономия канала)', '360p'),
    new Option('480p (сбалансированный)', '480p'),
    new Option('720p (высокое качество)', '720p'),
  );
  videoQualityField.append(videoQualityLabel, videoQualitySelect);

  const audioFlagsWrap = el('div', 'cl-row');
  const makeCheck = (text: string, testId: string, onChange: (checked: boolean) => void) => {
    const label = el('label', 'cl-checkbox');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.dataset.testid = testId;
    cb.addEventListener('change', () => onChange(cb.checked));
    label.append(cb, el('span', undefined, text));
    return { label, cb };
  };
  const nsCheck = makeCheck('Шумоподавление', 'toggle-ns', (v) => {
    void controller.updateAudioSettings({ noiseSuppression: v });
  });
  const ecCheck = makeCheck('Эхоподавление', 'toggle-ec', (v) => {
    void controller.updateAudioSettings({ echoCancellation: v });
  });
  const agcCheck = makeCheck('Автоусиление (AGC)', 'toggle-agc', (v) => {
    void controller.updateAudioSettings({ autoGainControl: v });
  });
  audioFlagsWrap.append(nsCheck.label, ecCheck.label, agcCheck.label);

  mediaCard.append(
    mediaControlsRow,
    meterWrap,
    permSummary,
    micSelectField,
    camSelectField,
    outSelectField,
    audioProcField,
    videoQualityField,
    audioFlagsWrap,
  );

  topGrid.append(roomCard, mediaCard);

  // Сцена видео и список участников
  const stageCard = el('section', 'cl-card');
  const stageTitle = el('h2', undefined, 'Видеопотоки и участники');
  const stageGrid = el('div', 'cl-stage');
  stageGrid.dataset.testid = 'video-stage';
  const participantsTable = el('table', 'cl-participants');
  const pHead = el('thead');
  const pHeadRow = el('tr');
  for (const h of ['Участник', 'Роль', 'Микрофон', 'Камера', 'Громкость', 'Качество']) {
    pHeadRow.appendChild(el('th', undefined, h));
  }
  pHead.appendChild(pHeadRow);
  const pBody = el('tbody');
  pBody.dataset.testid = 'participants-tbody';
  participantsTable.append(pHead, pBody);
  const tableScroll = el('div', 'cl-participants-scroll');
  tableScroll.tabIndex = 0;
  tableScroll.setAttribute('role', 'region');
  tableScroll.setAttribute('aria-label', 'Участники звонка');
  tableScroll.appendChild(participantsTable);
  stageCard.append(stageTitle, stageGrid, tableScroll);

  // Панель диагностики
  const diagCard = el('section', 'cl-card');
  const diagHeader = el('div', 'cl-row');
  const diagTitle = el('h2', undefined, 'Техническая диагностика WebRTC');
  const diagRefreshBtn = el('button', 'cl-btn', 'Обновить статистику');
  diagRefreshBtn.type = 'button';
  diagRefreshBtn.dataset.testid = 'diag-refresh-btn';
  const diagCopyBtn = el('button', 'cl-btn', 'Скопировать обезличенный отчёт');
  diagCopyBtn.type = 'button';
  diagCopyBtn.dataset.testid = 'diag-copy-btn';
  const diagDownloadBtn = el('button', 'cl-btn', 'Скачать JSON-отчёт');
  diagDownloadBtn.type = 'button';
  diagDownloadBtn.dataset.testid = 'diag-download-btn';
  diagHeader.append(diagTitle, diagRefreshBtn, diagCopyBtn, diagDownloadBtn);

  const diagGrid = el('div', 'cl-diag-grid');
  diagGrid.dataset.testid = 'diagnostics-grid';
  const metricCards = new Map<string, HTMLElement>();
  const metricDefs: Array<[string, string]> = [
    ['rtt', 'RTT'],
    ['loss', 'Потеря пакетов'],
    ['jitter', 'Jitter'],
    ['audioBitrate', 'Битрейт аудио (вх / исх)'],
    ['videoBitrate', 'Битрейт видео (вх / исх)'],
    ['videoOut', 'Исходящее видео'],
    ['videoIn', 'Входящее видео'],
    ['codecs', 'Кодеки (аудио / видео)'],
    ['ice', 'ICE candidate pair / сеть'],
    ['reconnects', 'Переподключения'],
    ['localTracks', 'Локальные треки'],
    ['remoteTracks', 'Удалённые треки'],
  ];
  for (const [key, label] of metricDefs) {
    const box = el('div', 'cl-metric');
    const lbl = el('div', 'cl-metric-label', label);
    const val = el('div', 'cl-metric-val cl-mono', '-');
    val.dataset.testid = `metric-${key}`;
    box.append(lbl, val);
    diagGrid.appendChild(box);
    metricCards.set(key, val);
  }

  const eventsLogTitle = el('div', 'cl-field-label', 'События переподключения и ошибки (без токенов и IP)');
  const eventsLogBox = el('pre', 'cl-log', 'Событий пока нет.');
  eventsLogBox.dataset.testid = 'diagnostics-events';

  diagCard.append(diagHeader, diagGrid, eventsLogTitle, eventsLogBox);

  root.append(header, globalBanner, authCard, topGrid, stageCard, diagCard);

  // Обработчики кнопок
  emailBtn.addEventListener('click', async () => {
    const addr = emailInput.value.trim();
    if (!addr) return;
    emailBtn.disabled = true;
    try {
      const r = await startEmail(addr, rawApi);
      pendingEmail = addr;
      emailStep = 'code';
      codeInput.hidden = false;
      verifyBtn.hidden = false;
      authHint.textContent = r.devCode
        ? `Dev-режим: код входа ${r.devCode}`
        : 'Код отправлен на почту. Введите его ниже.';
    } catch (err) {
      authHint.textContent = err instanceof Error ? err.message : 'Не удалось отправить код';
    } finally {
      emailBtn.disabled = false;
    }
  });

  verifyBtn.addEventListener('click', async () => {
    if (emailStep !== 'code') return;
    verifyBtn.disabled = true;
    try {
      me = await verifyEmail(pendingEmail, codeInput.value.trim(), 'login', rawApi);
      authHint.textContent = 'Вход выполнен.';
      await loadConfigAndIdentity();
    } catch (err) {
      authHint.textContent = err instanceof Error ? err.message : 'Неверный код';
    } finally {
      verifyBtn.disabled = false;
    }
  });

  createBtn.addEventListener('click', async () => {
    createBtn.disabled = true;
    statusNotice = null;
    try {
      if (rawApi && config?.devMode && !me) {
        await rawApi.ensureSession();
        await loadConfigAndIdentity();
      }
      const created = await callsApi.createCall({
        title: roomTitleInput.value.trim() || 'Тестовое занятие Abax',
      });
      ownedCallId = created.call.id;
      callIdInput.value = created.call.id;
      joinCodeInput.value = created.call.joinCode ?? '';
      activeJoinUrl = created.joinUrl.startsWith('http')
        ? created.joinUrl
        : new URL(created.joinUrl, window.location.origin).toString();
      statusNotice = { tone: 'ok', text: `Комната создана: ${created.call.id}` };
      render(controller.getSnapshot());
    } catch (err) {
      statusNotice = { tone: 'danger', text: err instanceof Error ? err.message : 'Не удалось создать комнату' };
      render(controller.getSnapshot());
    } finally {
      createBtn.disabled = false;
    }
  });

  copyLinkBtn.addEventListener('click', async () => {
    const id = callIdInput.value.trim();
    const code = joinCodeInput.value.trim();
    const url =
      activeJoinUrl ||
      `${window.location.origin}/labs/calls/#call=${encodeURIComponent(id)}&join=${encodeURIComponent(code)}`;
    const ok = await copyTextSafe(url);
    copyLinkBtn.textContent = ok ? 'Ссылка скопирована' : 'Скопируйте из поля ниже';
    setTimeout(() => {
      copyLinkBtn.textContent = 'Скопировать ссылку подключения';
    }, 2000);
  });

  endRoomBtn.addEventListener('click', async () => {
    const id = latestSnapshot.call?.id || callIdInput.value.trim();
    if (!id) return;
    try {
      if (latestSnapshot.call?.id === id && latestSnapshot.call.isHost) {
        await controller.endCall();
      } else {
        await callsApi.endCall(id);
      }
      ownedCallId = '';
      activeJoinUrl = '';
      joinCodeInput.value = '';
      statusNotice = { tone: 'neutral', text: 'Комната завершена.' };
    } catch (error) {
      statusNotice = { tone: 'danger', text: 'Завершение комнаты не подтверждено. Повторите попытку.' };
    }
    render(controller.getSnapshot());
  });

  async function doJoin(withMicrophone: boolean): Promise<void> {
    const callId = callIdInput.value.trim();
    const tokenVal = joinCodeInput.value.trim();
    if (!callId) {
      statusNotice = { tone: 'danger', text: 'Укажите ID комнаты для подключения.' };
      render(controller.getSnapshot());
      return;
    }
    statusNotice = null;
    const isInvite = initialInvite && tokenVal === initialInvite && !initialJoin;
    await controller.join({
      callId,
      ...(isInvite ? { invite: tokenVal } : tokenVal ? { joinToken: tokenVal } : {}),
      displayName: displayNameInput.value.trim() || 'Участник',
      withMicrophone,
      withCamera: false,
    });
  }

  joinMicBtn.addEventListener('click', () => {
    void doJoin(true);
  });
  joinNoMicBtn.addEventListener('click', () => {
    void doJoin(false);
  });
  leaveBtn.addEventListener('click', () => {
    void controller.leave('Вы вышли из звонка.');
  });

  micBtn.addEventListener('click', () => {
    void controller.toggleMicrophone();
  });
  camBtn.addEventListener('click', () => {
    void controller.toggleCamera();
  });
  unlockAudioBtn.addEventListener('click', () => {
    void controller.unlockAudioPlayback();
  });

  micSelect.addEventListener('change', () => {
    void controller.selectAudioInput(micSelect.value);
  });
  camSelect.addEventListener('change', () => {
    void controller.selectVideoInput(camSelect.value);
  });
  outSelect.addEventListener('change', () => {
    void controller.selectAudioOutput(outSelect.value);
  });
  audioProcSelect.addEventListener('change', async () => {
    switchingProcessor = true;
    audioProcSelect.disabled = true;
    try {
      await controller.setAudioProcessor(audioProcSelect.value as AudioProcessorId);
    } finally {
      switchingProcessor = false;
      render(controller.getSnapshot());
    }
  });
  videoQualitySelect.addEventListener('change', () => {
    void controller.setVideoQualityPreset(videoQualitySelect.value as VideoQualityPreset);
  });

  diagRefreshBtn.addEventListener('click', () => {
    void controller.collectDiagnosticsNow();
  });

  diagCopyBtn.addEventListener('click', async () => {
    const report = JSON.stringify(controller.exportReport(), null, 2);
    const ok = await copyTextSafe(report);
    diagCopyBtn.textContent = ok ? 'Отчёт скопирован' : 'Отчёт сформирован (используйте скачивание)';
    setTimeout(() => {
      diagCopyBtn.textContent = 'Скопировать обезличенный отчёт';
    }, 2000);
  });

  diagDownloadBtn.addEventListener('click', () => {
    const report = JSON.stringify(controller.exportReport(), null, 2);
    const blob = new Blob([report], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `abax-call-diag-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function syncDeviceSelect(
    select: HTMLSelectElement,
    items: Array<{ deviceId: string; label: string }>,
    activeId: string,
    defaultLabel: string,
  ): void {
    const desired = [{ value: '', label: defaultLabel }, ...items.map((d) => ({ value: d.deviceId, label: d.label }))];
    const currentValues = Array.from(select.options).map((o) => `${o.value}\u0000${o.textContent}`);
    const nextValues = desired.map((o) => `${o.value}\u0000${o.label}`);
    if (currentValues.length !== nextValues.length || currentValues.some((v, idx) => v !== nextValues[idx])) {
      select.replaceChildren(...desired.map((d) => new Option(d.label, d.value)));
    }
    if (select.value !== activeId) {
      select.value = desired.some((d) => d.value === activeId) ? activeId : '';
    }
  }

  function syncMediaElements(
    participants: CallParticipantView[],
    activeOutputId: string,
    sinkIdSupported: boolean,
  ): void {
    const activeVideoKeys = new Set<string>();
    const activeAudioKeys = new Set<string>();
    const tiles: HTMLElement[] = [];

    for (const p of participants) {
      const tile = el('div', `cl-tile${p.isSpeaking ? ' is-speaking' : ''}`);
      tile.dataset.identity = p.identity;

      const wrap = el('div', 'cl-video-wrap');
      let video = videoElements.get(p.identity);
      if (!video) {
        video = document.createElement('video');
        video.autoplay = true;
        video.playsInline = true;
        videoElements.set(p.identity, video);
      }
      video.muted = true; // видео-тег без звука, удалённый звук идёт через отдельный <audio>

      const stub = el('div', 'cl-avatar-stub', p.name.slice(0, 2).toUpperCase());
      if (p.videoTrack && p.cameraEnabled) {
        activeVideoKeys.add(p.identity);
        const existingStream = video.srcObject as MediaStream | null;
        if (!existingStream || existingStream.getVideoTracks()[0] !== p.videoTrack) {
          video.srcObject = new MediaStream([p.videoTrack]);
          void video.play().catch(() => {});
        }
        video.hidden = false;
        stub.hidden = true;
      } else {
        video.srcObject = null;
        video.hidden = true;
        stub.hidden = false;
      }
      wrap.append(video, stub);

      const bar = el('div', 'cl-tile-bar');
      const left = el('strong', undefined, `${p.name}${p.isLocal ? ' (вы)' : ''}${p.isHost ? ' [Организатор]' : ''}`);
      const right = el(
        'span',
        'cl-tile-meta',
        `${p.micEnabled ? 'Микр: вкл' : 'Микр: выкл'} | ${p.cameraEnabled ? 'Камера: вкл' : 'Камера: выкл'}`,
      );
      bar.append(left, right);
      tile.append(wrap, bar);
      tiles.push(tile);

      if (!p.isLocal && p.audioTrack) {
        activeAudioKeys.add(p.identity);
        let audio = audioElements.get(p.identity);
        if (!audio) {
          audio = document.createElement('audio');
          audio.autoplay = true;
          audio.dataset.remoteIdentity = p.identity;
          audioElements.set(p.identity, audio);
          audioSinkContainer.appendChild(audio);
        }
        const curStream = audio.srcObject as MediaStream | null;
        if (!curStream || curStream.getAudioTracks()[0] !== p.audioTrack) {
          audio.srcObject = new MediaStream([p.audioTrack]);
          void audio.play().catch(() => {});
        }
        if (sinkIdSupported && 'setSinkId' in audio) {
          const mediaWithSink = audio as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
          void mediaWithSink.setSinkId?.(activeOutputId || 'default').catch(() => {});
        }
      }
    }

    for (const [id, v] of videoElements) {
      if (!activeVideoKeys.has(id)) {
        v.srcObject = null;
        if (!participants.some((p) => p.identity === id)) videoElements.delete(id);
      }
    }
    for (const [id, a] of audioElements) {
      if (!activeAudioKeys.has(id)) {
        a.srcObject = null;
        a.remove();
        audioElements.delete(id);
      }
    }

    if (tiles.length === 0) {
      stageGrid.replaceChildren(el('div', 'cl-subtitle', 'Нет активных участников в звонке.'));
    } else {
      stageGrid.replaceChildren(...tiles);
    }
  }

  function render(snap: CallSnapshot): void {
    latestSnapshot = snap;
    const active = snap.state === 'connecting' || snap.state === 'connected' || snap.state === 'reconnecting';
    const inCall = snap.state === 'connected' || snap.state === 'reconnecting';

    connBadge.textContent = stateLabel(snap.state);
    connBadge.dataset.tone = stateTone(snap.state);

    // Баннеры статуса и ошибок
    const bannerError = snap.lastError?.message || snap.disconnectReason;
    if (statusNotice) {
      globalBanner.hidden = false;
      globalBanner.dataset.tone = statusNotice.tone;
      globalBanner.textContent = statusNotice.text;
    } else if (bannerError) {
      globalBanner.hidden = false;
      globalBanner.dataset.tone = snap.state === 'failed' || snap.lastError ? 'danger' : 'warn';
      globalBanner.textContent = bannerError;
    } else if (config && !config.enabled) {
      globalBanner.hidden = false;
      globalBanner.dataset.tone = 'danger';
      globalBanner.textContent =
        config.reason === 'calls-disabled'
          ? 'Функция звонков отключена серверным Feature Flag.'
          : 'Медиасервер недоступен или не настроен.';
    } else {
      globalBanner.hidden = true;
    }

    // Управление комнатой
    const canCreate = Boolean(config?.enabled && (config.canCreate || (config.devMode && rawApi)));
    createBtn.disabled = !canCreate || active;
    joinMicBtn.disabled = !config?.enabled || active;
    joinNoMicBtn.disabled = !config?.enabled || active;
    leaveBtn.hidden = !active;
    const canEnd =
      (snap.call?.isHost && snap.call.status === 'active' && snap.call.id === callIdInput.value.trim()) ||
      (ownedCallId && ownedCallId === callIdInput.value.trim());
    endRoomBtn.hidden = !canEnd;
    endRoomBtn.disabled = !canEnd;

    const hasLink = Boolean(activeJoinUrl || (snap.call?.isHost && snap.call.joinCode));
    copyLinkBtn.hidden = !hasLink;
    linkPreview.hidden = !hasLink;
    if (hasLink) {
      linkPreview.value =
        activeJoinUrl ||
        `${window.location.origin}/labs/calls/#call=${encodeURIComponent(snap.call!.id)}&join=${encodeURIComponent(snap.call!.joinCode!)}`;
    }

    // Кнопки медиа
    micBtn.disabled = !inCall;
    micBtn.textContent = snap.micEnabled ? 'Выключить микрофон' : 'Включить микрофон';
    micBtn.classList.toggle('cl-btn-active', snap.micEnabled);

    camBtn.disabled = !inCall;
    camBtn.textContent = snap.cameraEnabled ? 'Выключить камеру' : 'Включить камеру';
    camBtn.classList.toggle('cl-btn-active', snap.cameraEnabled);

    unlockAudioBtn.hidden = !snap.audioPlaybackBlocked;

    const pct = Math.round(snap.localAudioLevel * 100);
    meterLabel.textContent = `Уровень локального микрофона: ${pct}%`;
    meterBar.value = pct;

    permSummary.textContent = `Разрешения: микрофон - ${snap.permissions.microphone}, камера - ${snap.permissions.camera}`;

    syncDeviceSelect(micSelect, snap.devices.audioInputs, snap.devices.activeAudioInputId, 'Микрофон по умолчанию');
    syncDeviceSelect(camSelect, snap.devices.videoInputs, snap.devices.activeVideoInputId, 'Камера по умолчанию');
    syncDeviceSelect(outSelect, snap.devices.audioOutputs, snap.devices.activeAudioOutputId, 'Динамики по умолчанию');
    outSelect.disabled = !snap.devices.sinkIdSupported;
    outNote.textContent = snap.devices.sinkIdSupported
      ? 'Выбор устройства вывода поддерживается браузером.'
      : 'Выбор устройства вывода (setSinkId) не поддерживается этим браузером.';

    audioProcSelect.disabled = switchingProcessor;
    if (!switchingProcessor) audioProcSelect.value = snap.audioProcessorId;
    videoQualitySelect.value = snap.videoQualityPreset;
    const raw = snap.audioProcessorId === 'raw';
    const customNoiseSuppression = snap.audioProcessorId === 'rnnoise-wasm';
    nsCheck.cb.disabled = switchingProcessor || raw || customNoiseSuppression;
    ecCheck.cb.disabled = switchingProcessor || raw;
    agcCheck.cb.disabled = switchingProcessor || raw;
    nsCheck.cb.checked = !raw && !customNoiseSuppression && snap.audioSettings.noiseSuppression;
    ecCheck.cb.checked = !raw && snap.audioSettings.echoCancellation;
    agcCheck.cb.checked = !raw && snap.audioSettings.autoGainControl;

    syncMediaElements(snap.participants, snap.devices.activeAudioOutputId, snap.devices.sinkIdSupported);

    // Таблица участников
    if (snap.participants.length === 0) {
      const tr = el('tr');
      const td = el('td', undefined, 'Участники не подключены');
      td.colSpan = 6;
      tr.appendChild(td);
      pBody.replaceChildren(tr);
    } else {
      const rows = snap.participants.map((p) => {
        const tr = el('tr');
        tr.append(
          el('td', undefined, `${p.name}${p.isLocal ? ' (вы)' : ''}`),
          el('td', undefined, p.isHost ? 'Организатор' : 'Участник'),
          el('td', undefined, p.micEnabled ? 'Вкл' : 'Выкл'),
          el('td', undefined, p.cameraEnabled ? 'Вкл' : 'Выкл'),
          el('td', undefined, `${p.isSpeaking ? 'Говорит ' : ''}${Math.round(p.audioLevel * 100)}%`),
          el('td', undefined, p.connectionQuality),
        );
        return tr;
      });
      pBody.replaceChildren(...rows);
    }

    // Диагностика
    const d = snap.diagnostics;
    metricCards.get('rtt')!.textContent = fmtNum(d.rttMs, ' мс');
    metricCards.get('loss')!.textContent = fmtNum(d.packetLossPct, '%');
    metricCards.get('jitter')!.textContent = fmtNum(d.jitterMs, ' мс');
    metricCards.get('audioBitrate')!.textContent =
      `${fmtNum(d.audioInKbps, ' kbps')} / ${fmtNum(d.audioOutKbps, ' kbps')}`;
    metricCards.get('videoBitrate')!.textContent =
      `${fmtNum(d.videoInKbps, ' kbps')} / ${fmtNum(d.videoOutKbps, ' kbps')}`;
    metricCards.get('videoOut')!.textContent = fmtRes(d.outboundVideoWidth, d.outboundVideoHeight, d.outboundVideoFps);
    metricCards.get('videoIn')!.textContent = fmtRes(d.inboundVideoWidth, d.inboundVideoHeight, d.inboundVideoFps);
    metricCards.get('codecs')!.textContent = `${d.audioCodec ?? '-'} / ${d.videoCodec ?? '-'}`;
    metricCards.get('ice')!.textContent =
      `${d.iceCandidatePairType ?? '-'} | ${d.networkType ?? '-'} (${d.iceState ?? '-'})`;
    metricCards.get('reconnects')!.textContent = `${snap.reconnectCount} (событий: ${d.reconnectEvents.length})`;
    metricCards.get('localTracks')!.textContent = d.localTracks.map((t) => `${t.kind}:${t.state}`).join(', ') || '-';
    metricCards.get('remoteTracks')!.textContent = d.remoteTracks.map((t) => `${t.kind}:${t.state}`).join(', ') || '-';

    const lines: string[] = [];
    for (const ev of d.reconnectEvents) {
      lines.push(
        `[${new Date(ev.timestamp).toLocaleTimeString('ru-RU')}] reconnect #${ev.attempt} (${ev.outcome}): ${ev.reason}`,
      );
    }
    for (const err of d.errors) {
      lines.push(`[${new Date(err.timestamp).toLocaleTimeString('ru-RU')}] error [${err.code}]: ${err.message}`);
    }
    eventsLogBox.textContent = lines.length > 0 ? lines.join('\n') : 'Событий пока нет.';
  }

  async function loadConfigAndIdentity(): Promise<void> {
    try {
      config = await callsApi.getConfig();
    } catch {
      config = {
        enabled: false,
        devMode: false,
        mediaConfigured: false,
        canCreate: false,
        reason: 'calls-disabled',
        maxParticipants: 6,
        tokenTtlSec: 600,
        maxActivePerHost: 3,
      };
    }

    if (rawApi) {
      try {
        me = await rawApi.request<MeResponse>('GET', '/api/me', undefined, { optionalAuth: true });
      } catch {
        me = null;
      }
    }

    if (config.enabled) {
      flagBadge.textContent = config.devMode ? 'Feature Flag: ON (Dev Mode)' : 'Feature Flag: ON';
      flagBadge.dataset.tone = 'ok';
    } else {
      flagBadge.textContent = `Feature Flag: OFF (${config.reason ?? 'disabled'})`;
      flagBadge.dataset.tone = 'danger';
    }

    if (me?.user) {
      authBadge.textContent = `Аккаунт: ${me.user.displayName}${me.user.isAnonymous ? ' (anon)' : ''}`;
      authBadge.dataset.tone = config.canCreate ? 'ok' : 'neutral';
      if (!initialName && !readStoredName('')) {
        displayNameInput.value = me.user.displayName;
      }
    } else {
      authBadge.textContent = 'Аккаунт: гость (без входа)';
      authBadge.dataset.tone = 'neutral';
    }

    if (config.enabled && !config.canCreate && !config.devMode) {
      const providers = await authProviders(rawApi);
      emailOpen = Boolean(providers?.email);
      authCard.hidden = !emailOpen;
    } else {
      authCard.hidden = true;
    }

    render(controller.getSnapshot());
  }

  controller.subscribe(render);
  void controller.refreshEnvironment();
  void loadConfigAndIdentity();

  if (!__ABAX_PREVIEW__)
    (window as unknown as { __abaxCallsLab?: unknown }).__abaxCallsLab = {
      getSnapshot: () => controller.getSnapshot(),
      exportReport: () => controller.exportReport(),
      collectDiagnosticsNow: () => controller.collectDiagnosticsNow(),
    };
}

main();
