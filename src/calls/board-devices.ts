import type { CallController } from './call-controller';
import type { CallDeviceInfo, VideoQualityPreset } from './types';
import { button, el, label } from './board-controls';
import { normalizeCallError } from './errors';
import { createSpringSelect, type SelectOption, type SpringSelect } from '../spring-select';
import { createToggleSwitch, setToggleChecked } from '../toggle-switch';
export function restorePreferences(c: CallController) {
  try {
    const p = JSON.parse(localStorage.getItem('abax.calls') || '{}');
    if (['auto', '360p', '480p', '720p'].includes(p.quality)) void c.setVideoQualityPreset(p.quality);
    for (const key of ['noiseSuppression', 'autoGainControl', 'echoCancellation'] as const)
      if (typeof p[key] === 'boolean') void c.updateAudioSettings({ [key]: p[key] });
  } catch {
    /* Хранилище недоступно */
  }
}
export function syncDeviceSelect(s: SpringSelect, title: string, items: CallDeviceInfo[], id: string) {
  const key = JSON.stringify(items);
  const trigger = s.el;
  if (trigger.dataset.key !== key) {
    trigger.dataset.key = key;
    s.setOptions(
      [
        { value: '', label: 'По умолчанию' },
        ...items.map((d, i) => ({ value: d.deviceId, label: d.label || title + ' ' + (i + 1) })),
      ],
      id,
    );
  } else s.setValue(id, true);
}
export function deviceForm(
  c: CallController,
  host: HTMLElement,
  settings: boolean,
  video: boolean,
  quick?: 'audio' | 'video',
) {
  const root = el('div', 'bc bc-form');
  host.append(root);
  const snap = () => c.getSnapshot();
  const inCall = () => ['connecting', 'connected', 'reconnecting', 'disconnecting'].includes(snap().state);
  let disposed = false,
    ctx: AudioContext | undefined,
    frame = 0;
  const streams: { audio?: MediaStream; video?: MediaStream } = {},
    versions = { audio: 0, video: 0 };
  const preview = el('video'),
    meter = el('meter'),
    error = el('small'),
    diag = el('div', 'bc-diag');
  preview.autoplay = true;
  preview.muted = true;
  preview.playsInline = true;
  preview.hidden = true;
  meter.max = 1;
  meter.ariaLabel = 'Уровень микрофона';
  error.role = 'alert';
  let withMicrophone = true,
    withCamera = video,
    microphoneSwitch: HTMLInputElement | undefined,
    cameraSwitch: HTMLInputElement | undefined;
  function field(title: string, control: HTMLElement) {
    const row = el('div', 'bc-field');
    row.append(el('span', 'bc-field-label', title), control);
    root.append(row);
  }
  function stop(k: 'audio' | 'video') {
    updateTest(k, false);
    versions[k]++;
    streams[k]?.getTracks().forEach((t) => t.stop());
    delete streams[k];
    if (k === 'video') {
      preview.srcObject = null;
      preview.hidden = true;
    } else {
      cancelAnimationFrame(frame);
      void ctx?.close();
      ctx = undefined;
      meter.value = 0;
    }
  }
  async function test(k: 'audio' | 'video') {
    if (streams[k]) {
      stop(k);
      return;
    }
    if (inCall()) return;
    const id = k === 'audio' ? snap().devices.activeAudioInputId : snap().devices.activeVideoInputId;
    const version = ++versions[k];
    error.textContent = '';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ [k]: id ? { deviceId: { exact: id } } : true });
      if (disposed || version !== versions[k] || inCall()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streams[k] = stream;
      updateTest(k, true);
      stream.getTracks()[0].onended = () => {
        if (streams[k] === stream) {
          stop(k);
          error.textContent = 'Устройство отключено. Выберите другое.';
        }
      };
      if (k === 'video') {
        preview.hidden = false;
        preview.srcObject = stream;
        preview.classList.toggle('bc-mirror', stream.getVideoTracks()[0].getSettings().facingMode === 'user');
      } else {
        ctx = new AudioContext();
        const a = ctx.createAnalyser();
        ctx.createMediaStreamSource(stream).connect(a);
        const data = new Uint8Array(a.frequencyBinCount);
        function measure() {
          a.getByteFrequencyData(data);
          meter.value = Math.max(...data) / 255;
          frame = requestAnimationFrame(measure);
        }
        measure();
      }
      await c.refreshEnvironment();
    } catch (e) {
      if (version === versions[k]) {
        stop(k);
        error.textContent = normalizeCallError(e).message;
        if (k === 'video') {
          withCamera = false;
          if (cameraSwitch) setToggleChecked(cameraSwitch, false);
        } else {
          withMicrophone = false;
          if (microphoneSwitch) setToggleChecked(microphoneSwitch, false);
        }
      }
    }
  }
  function select(title: string, run: (id: string) => Promise<unknown>, options: readonly SelectOption[] = []) {
    let control: SpringSelect;
    control = createSpringSelect({
      className: 'bc-select',
      label: title,
      options,
      value: '',
      onChange: async (id) => {
        control.setDisabled(true);
        try {
          await run(id);
        } finally {
          control.setDisabled(false);
        }
      },
    });
    return control;
  }
  const audio = select('Микрофон', (id) => {
      stop('audio');
      return c.selectAudioInput(id);
    }),
    camera = select('Камера', (id) => {
      stop('video');
      return c.selectVideoInput(id);
    }),
    out = select('Динамик', (id) => c.selectAudioOutput(id));
  if (settings)
    root.append(
      el('small', 'bc-beta', 'Бета'),
      el('small', '', 'Возможны перебои со связью.'),
      el('strong', '', 'Звук'),
    );
  if (!quick && !settings) {
    const row = createToggleSwitch({
      className: 'bc-switch',
      label: 'Войти с микрофоном',
      checked: withMicrophone,
      onChange: (on) => {
        withMicrophone = on;
      },
    });
    microphoneSwitch = row.querySelector<HTMLInputElement>('input') ?? undefined;
    root.append(row);
  }
  if (quick !== 'video') field('Микрофон', audio.el);
  const audioTest = button('Проверить микрофон', () => test('audio')),
    cameraTest = button('Проверить камеру', () => test('video'));
  function updateTest(k: 'audio' | 'video', running: boolean) {
    const b = k === 'audio' ? audioTest : cameraTest;
    b.textContent = running
      ? k === 'audio'
        ? 'Остановить проверку микрофона'
        : 'Остановить проверку камеры'
      : k === 'audio'
        ? 'Проверить микрофон'
        : 'Проверить камеру';
    label(b, b.textContent);
    b.ariaPressed = String(running);
  }
  if (!quick) {
    root.append(meter, audioTest);
    if (snap().devices.sinkIdSupported) field('Динамик', out.el);
    if (settings) {
      root.append(
        button('Проверить звук', async () => {
          const ac = new AudioContext();
          try {
            const id = snap().devices.activeAudioOutputId;
            if (id && 'setSinkId' in ac)
              await (ac as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(id);
            const tone = ac.createOscillator(),
              gain = ac.createGain();
            gain.gain.value = 0.08;
            tone.connect(gain).connect(ac.destination);
            tone.start();
            tone.stop(ac.currentTime + 0.4);
            await new Promise<void>((resolve) => (tone.onended = () => resolve()));
          } finally {
            void ac.close();
          }
        }),
      );
      for (const [key, text] of [
        ['echoCancellation', 'Эхоподавление'],
        ['noiseSuppression', 'Шумоподавление'],
        ['autoGainControl', 'Автоусиление'],
      ] as const) {
        root.append(
          createToggleSwitch({
            className: 'bc-switch',
            label: text,
            checked: snap().audioSettings[key],
            onChange: async (checked) => {
              await c.updateAudioSettings({ [key]: checked });
              save();
            },
          }),
        );
      }
      root.append(el('strong', '', 'Видео'));
    } else {
      const row = createToggleSwitch({
        className: 'bc-switch',
        label: 'Войти с камерой',
        checked: withCamera,
        onChange: (on) => {
          withCamera = on;
        },
      });
      cameraSwitch = row.querySelector<HTMLInputElement>('input') ?? undefined;
      root.append(row);
    }
  }
  if (quick !== 'audio') field('Камера', camera.el);
  const flip = button('Сменить камеру', () => {
    stop('video');
    const items = snap().devices.videoInputs;
    return c.selectVideoInput(items[(items.findIndex((i) => i.deviceId === camera.value) + 1) % items.length].deviceId);
  });
  if (!quick) root.append(preview, cameraTest, flip, error);
  function save() {
    try {
      localStorage.setItem(
        'abax.calls',
        JSON.stringify({ ...snap().audioSettings, quality: snap().videoQualityPreset }),
      );
    } catch {
      /* Настройки останутся в памяти */
    }
  }
  if (settings) {
    const qualityOptions: SelectOption[] = ['auto', '360p', '480p', '720p'].map((v) => ({
      value: v,
      label: v === 'auto' ? 'Авто' : v,
    }));
    const q = select(
      'Качество',
      async (v) => {
        await c.setVideoQualityPreset(v as VideoQualityPreset);
        save();
      },
      qualityOptions,
    );
    q.setValue(snap().videoQualityPreset, true);
    field('Запрошенное качество', q.el);
    const details = el('details');
    details.append(
      el('summary', '', 'Диагностика'),
      diag,
      button('Сохранить обезличенный отчёт', () => {
        const a = el('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(c.exportReport())], { type: 'application/json' }));
        a.download = 'abax-call.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }),
    );
    root.append(el('strong', '', 'Подключение'), details);
  }
  const unsub = c.subscribe((s) => {
    const d = s.devices;
    syncDeviceSelect(audio, 'Микрофон', d.audioInputs, d.activeAudioInputId);
    syncDeviceSelect(camera, 'Камера', d.videoInputs, d.activeVideoInputId);
    syncDeviceSelect(out, 'Динамик', d.audioOutputs, d.activeAudioOutputId);
    flip.hidden = d.videoInputs.length < 2;
    audioTest.hidden = cameraTest.hidden = inCall();
    if (inCall()) {
      meter.value = s.localAudioLevel;
      const track = s.participants.find((p) => p.isLocal)?.videoTrack;
      if (track && (preview.srcObject as MediaStream | null)?.getVideoTracks()[0] !== track)
        preview.srcObject = new MediaStream([track]);
      preview.hidden = !track;
      preview.classList.toggle('bc-mirror', track?.getSettings().facingMode === 'user');
      if (!track) preview.srcObject = null;
    }
    if (!settings) return;
    if (!inCall() && !streams.video) {
      preview.hidden = true;
      preview.srcObject = null;
    }
    const v = s.diagnostics;
    diag.textContent = v.collectedAt
      ? [
          'Замер ' + new Date(v.collectedAt).toLocaleTimeString(),
          s.audioPlaybackBlocked ? 'Звук заблокирован' : 'Воспроизведение разрешено',
          ...Object.entries({
            'RTT, мс': v.rttMs,
            'Потери, %': v.packetLossPct,
            'Джиттер, мс': v.jitterMs,
            'Звук вход, кбит/с': v.audioInKbps,
            'Звук выход, кбит/с': v.audioOutKbps,
            'Видео вход, кбит/с': v.videoInKbps,
            'Видео выход, кбит/с': v.videoOutKbps,
            'Вход FPS': v.inboundVideoFps,
            'Выход FPS': v.outboundVideoFps,
          })
            .filter(([, n]) => n != null)
            .map(([k, n]) => k + ' · ' + n?.toFixed(1)),
          v.inboundVideoWidth ? 'Вход ' + v.inboundVideoWidth + ' × ' + v.inboundVideoHeight : '',
          v.outboundVideoWidth ? 'Выход ' + v.outboundVideoWidth + ' × ' + v.outboundVideoHeight : '',
        ].join('\n')
      : 'Нет замеров';
  });
  void c.refreshEnvironment();
  return {
    options: () => ({ withMicrophone, withCamera }),
    dispose() {
      disposed = true;
      unsub();
      stop('audio');
      stop('video');
      root.remove();
    },
  };
}
