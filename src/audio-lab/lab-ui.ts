/**
 * Технический интерфейс стенда `/labs/audio` (без фреймворков, без innerHTML, строгий CSP).
 * Поддерживает 5 режимов обработки:
 * 1. Исходный звук (bypass)
 * 2. Стандартное шумоподавление WebRTC
 * 3. Fast-DPDFNet INT8 / FP32 (ONNX Runtime Web WASM)
 * 4. RNNoise WASM (48 кГц)
 * 5. DeepFilterNet3 WASM (48 кГц)
 */

import { AudioLabPipeline, type PipelineSnapshot, type ProcessingMode } from './audio-pipeline';
import { decodeWav, encodeWav16, generateSyntheticTestSignal } from './wav';
import type { ExecutionBackend } from './worker-protocol';

interface HfPreset {
  id: string;
  label: string;
  url: string;
  sizeHint: string;
}

const HF_PRESETS: readonly HfPreset[] = [
  {
    id: 'hf-baseline',
    label: 'Ceva-IP/DPDFNet baseline (16 кГц, FP32, T=1)',
    url: 'https://huggingface.co/Ceva-IP/DPDFNet/resolve/main/onnx/baseline.onnx',
    sizeHint: '8.3 МБ',
  },
  {
    id: 'hf-dpdfnet2',
    label: 'Ceva-IP/DPDFNet dpdfnet2 (16 кГц, FP32, T=1)',
    url: 'https://huggingface.co/Ceva-IP/DPDFNet/resolve/main/onnx/dpdfnet2.onnx',
    sizeHint: '9.7 МБ',
  },
  {
    id: 'hf-dpdfnet2-48k',
    label: 'Ceva-IP/DPDFNet dpdfnet2_48khz_hr (48 кГц, FP32, T=1)',
    url: 'https://huggingface.co/Ceva-IP/DPDFNet/resolve/main/onnx/dpdfnet2_48khz_hr.onnx',
    sizeHint: '10.0 МБ',
  },
];

type AbTrackKey = 'raw' | 'webrtc' | 'fast-dpdfnet' | 'rnnoise' | 'dfn3';

const AB_TRACK_LABELS: readonly [AbTrackKey, string][] = [
  ['raw', 'Исходный звук'],
  ['webrtc', 'WebRTC NS'],
  ['fast-dpdfnet', 'Fast-DPDFNet INT8'],
  ['rnnoise', 'RNNoise WASM'],
  ['dfn3', 'DeepFilterNet3 WASM'],
];

interface BuiltinAbSample {
  id: string;
  label: string;
  note: string;
  prefix: string;
}

const BUILTIN_AB_SAMPLES: readonly BuiltinAbSample[] = [
  {
    id: 'keyboard_mouse_screws',
    label: 'Взрослая русская речь + клавиатура, мышь, стуки (16 кГц, Apache-2.0)',
    note: 'Реальная русская речь Ceva-IP/DPDFNet_EvalSet + резкие импульсные щелчки и стуки.',
    prefix: 'keyboard_mouse_screws',
  },
  {
    id: 'bg_voices_pub_ru',
    label: 'Взрослая русская речь + посторонние голоса в пабе (16 кГц, Apache-2.0)',
    note: 'Реальная русская речь Ceva-IP/DPDFNet_EvalSet на фоне оживлённого гула и чужих разговоров.',
    prefix: 'bg_voices_pub_ru',
  },
  {
    id: 'real_child_fan_clicks',
    label: 'Настоящая детская речь (6-7 лет, SpeechOcean762) + вентилятор и клики (16 кГц, Apache-2.0)',
    note: 'Настоящие записи детей (мальчик 6 лет и девочка 7 лет, Apache-2.0) без синтетического pitch-shift.',
    prefix: 'real_child_fan_clicks',
  },
  {
    id: 'adult_48k_snr0',
    label: 'Полнополосная взрослая речь 48 кГц, SNR 0 дБ (DeepFilterNet assets, MIT/Apache-2.0)',
    note: 'Настоящая запись 48 кГц: позволяет услышать разницу между 48 кГц (RNNoise/DFN3) и 16 кГц (Fast-DPDFNet).',
    prefix: 'adult_48k_snr0',
  },
];

interface LoadedSlot {
  name: string;
  buffer: ArrayBuffer;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: { className?: string; text?: string; id?: string },
  children?: (Node | string)[],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs?.className) node.className = attrs.className;
  if (attrs?.id) node.id = attrs.id;
  if (attrs?.text !== undefined) node.textContent = attrs.text;
  if (children) node.append(...children);
  return node;
}

function fmtMs(v: number | undefined): string {
  return v !== undefined && Number.isFinite(v) ? `${v.toFixed(2)} мс` : '-';
}

function fmtMb(bytes: number | undefined): string {
  if (bytes === undefined) return '-';
  if (bytes < 512 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1_048_576).toFixed(2)} МБ`;
}

function initLabUi(root: HTMLElement): void {
  const pipeline = new AudioLabPipeline();

  let fp32Slot: LoadedSlot | null = null;
  let int8Slot: LoadedSlot | null = null;
  let wasmFileSlot: LoadedSlot | null = null;
  let dfnWeightsSlot: LoadedSlot | null = null;
  let activeModelTag = 'none';
  let currentWav: { name: string; samples: Float32Array; sampleRate: number } | null = null;
  const objectUrls: string[] = [];

  // Карта активных URL дорожек для синхронного A/B-прослушивания
  const abUrls: Partial<Record<AbTrackKey, string>> = {};
  let activeAbKey: AbTrackKey = 'raw';

  const trackUrl = (blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    return url;
  };

  // Заголовок
  const header = el('section', { className: 'lab-card' }, [
    el('h1', { text: 'Abax Audio Lab: сравнение локального шумоподавления (5 режимов)' }),
    el('p', {
      className: 'lab-note',
      text: 'Все вычисления выполняются локально в браузере (AudioWorklet + Dedicated Web Worker, без отправки аудио на сервер). Режимы: исходный звук, WebRTC NS, Fast-DPDFNet INT8/FP32, RNNoise WASM и DeepFilterNet3 WASM.',
    }),
  ]);

  const statusBanner = el('div', { className: 'lab-error' });
  statusBanner.hidden = true;
  header.append(statusBanner);

  // Лог событий
  const logBox = el('pre', { className: 'lab-log', id: 'lab-log' });
  const pushLog = (line: string) => {
    const stamp = new Date().toLocaleTimeString('ru-RU');
    logBox.textContent = `[${stamp}] ${line}\n${logBox.textContent ?? ''}`.slice(0, 6000);
  };

  // Секция 1: Микрофон, режим обработки (все 5 режимов), защита от обратной связи
  const micSelect = el('select', { id: 'mic-select' });
  micSelect.append(el('option', { text: 'Микрофон по умолчанию' }));
  const btnRefreshMics = el('button', { text: 'Обновить устройства' });
  btnRefreshMics.type = 'button';

  const btnStartMic = el('button', { className: 'is-primary', text: 'Запустить микрофон', id: 'btn-start-mic' });
  btnStartMic.type = 'button';
  const btnStopMic = el('button', { className: 'is-danger', text: 'Остановить микрофон', id: 'btn-stop-mic' });
  btnStopMic.type = 'button';
  btnStopMic.disabled = true;

  const modeSelect = el('select', { id: 'mode-select' });
  const modeItems: [ProcessingMode, string][] = [
    ['raw', '1. Исходный звук (без шумоподавления)'],
    ['webrtc', '2. Стандартное шумоподавление WebRTC'],
    ['fast-dpdfnet', '3. Fast-DPDFNet INT8 / FP32 (WebRTC NS выключен)'],
    ['rnnoise', '4. RNNoise WASM 48 кГц (WebRTC NS выключен)'],
    ['dfn3', '5. DeepFilterNet3 WASM 48 кГц (WebRTC NS выключен)'],
    ['double-test', 'Диагностика: WebRTC NS + нейросеть (не рекомендуется)'],
  ];
  for (const [val, text] of modeItems) {
    const opt = el('option', { text });
    opt.value = val;
    modeSelect.append(opt);
  }

  const monitorCheck = document.createElement('input');
  monitorCheck.type = 'checkbox';
  monitorCheck.id = 'monitor-toggle';
  const monitorLabel = el('label', {}, [
    monitorCheck,
    document.createTextNode(' Прослушивать микрофон в реальном времени (только в наушниках)'),
  ]);

  const btnRecordPreview = el('button', { text: 'Записать 4 с для безопасного прослушивания' });
  btnRecordPreview.type = 'button';
  btnRecordPreview.disabled = true;
  const previewAudio = document.createElement('audio');
  previewAudio.controls = true;
  previewAudio.hidden = true;

  const meterBar = el('div', { className: 'lab-meter-bar' });
  const meterText = el('span', { text: '-Inf dBFS (пик 0.00)' });

  const micSection = el('section', { className: 'lab-card' }, [
    el('h2', { text: '1. Микрофон и переключение 5 режимов обработки' }),
    el('div', {
      className: 'lab-warn',
      text: 'Защита от акустической обратной связи: прямой мониторинг выключен по умолчанию и проходит через лимитер. Используйте наушники или запись фрагмента 4 с.',
    }),
    el('div', { className: 'lab-row' }, [
      el('div', { className: 'lab-field' }, [el('label', { text: 'Микрофон' }), micSelect]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Режим обработки' }), modeSelect]),
      btnRefreshMics,
      btnStartMic,
      btnStopMic,
    ]),
    el('div', { className: 'lab-row' }, [monitorLabel, btnRecordPreview]),
    previewAudio,
    el('div', { className: 'lab-meter-wrap' }, [
      el('span', { text: 'Входной сигнал:' }),
      el('div', { className: 'lab-meter' }, [meterBar]),
      meterText,
    ]),
  ]);

  // Секция 2: Ленивая загрузка моделей (RNNoise WASM, DeepFilterNet3 WASM, Fast-DPDFNet INT8/FP32)
  const btnLoadRnnoise = el('button', {
    className: 'is-primary',
    text: 'Загрузить RNNoise WASM (132 КБ)',
    id: 'btn-load-rnnoise',
  });
  btnLoadRnnoise.type = 'button';

  const btnLoadDfn3Int8 = el('button', {
    className: 'is-primary',
    text: 'Загрузить DeepFilterNet3 INT8 WASM (8 МБ)',
    id: 'btn-load-dfn3-int8',
  });
  btnLoadDfn3Int8.type = 'button';

  const btnLoadDfn3Fp32 = el('button', {
    text: 'Загрузить DeepFilterNet3 FP32 WASM (14.2 МБ)',
    id: 'btn-load-dfn3-fp32',
  });
  btnLoadDfn3Fp32.type = 'button';

  const fp32FileInput = document.createElement('input');
  fp32FileInput.type = 'file';
  fp32FileInput.accept = '.onnx';
  fp32FileInput.id = 'file-fp32';

  const int8FileInput = document.createElement('input');
  int8FileInput.type = 'file';
  int8FileInput.accept = '.onnx';
  int8FileInput.id = 'file-int8';

  const wasmFileInput = document.createElement('input');
  wasmFileInput.type = 'file';
  wasmFileInput.accept = '.wasm';
  wasmFileInput.id = 'file-wasm';

  const dfnPackInput = document.createElement('input');
  dfnPackInput.type = 'file';
  dfnPackInput.accept = '.pack,.bin';
  dfnPackInput.id = 'file-dfn-pack';

  const hfSelect = el('select', { id: 'hf-preset' });
  for (const p of HF_PRESETS) {
    const opt = el('option', { text: `${p.label} (~${p.sizeHint})` });
    opt.value = p.id;
    hfSelect.append(opt);
  }

  const backendSelect = el('select', { id: 'backend-select' });
  for (const [v, t] of [
    ['wasm', 'WASM SIMD (совместимый)'],
    ['webgpu', 'WebGPU (с автооткатом на WASM)'],
  ] as const) {
    const opt = el('option', { text: t });
    opt.value = v;
    backendSelect.append(opt);
  }

  const chunkSelect = el('select', { id: 'chunk-select' });
  for (const ms of [10, 20, 40, 100]) {
    const opt = el('option', { text: `${ms} мс (T=${ms / 10})` });
    opt.value = String(ms);
    if (ms === 20) opt.selected = true;
    chunkSelect.append(opt);
  }

  const btnLoadFp32 = el('button', { text: 'Активировать ONNX FP32', id: 'btn-activate-fp32' });
  btnLoadFp32.type = 'button';
  btnLoadFp32.disabled = true;
  const btnLoadInt8 = el('button', { text: 'Активировать ONNX INT8', id: 'btn-activate-int8' });
  btnLoadInt8.type = 'button';
  btnLoadInt8.disabled = true;
  const btnLoadLocalWasm = el('button', { text: 'Активировать локальный WASM', id: 'btn-activate-wasm' });
  btnLoadLocalWasm.type = 'button';
  btnLoadLocalWasm.disabled = true;
  const btnLoadHf = el('button', { text: 'Скачать DPDFNet с HuggingFace', id: 'btn-load-hf' });
  btnLoadHf.type = 'button';

  const modelStatusLine = el('p', {
    className: 'lab-note',
    id: 'model-status',
    text: 'Модель не загружена (ленивая загрузка). При недоступности модели используется стандартный поток.',
  });

  const modelSection = el('section', { className: 'lab-card' }, [
    el('h2', { text: '2. Загрузка движков: RNNoise WASM, DeepFilterNet3 WASM и Fast-DPDFNet' }),
    el('div', { className: 'lab-row' }, [btnLoadRnnoise, btnLoadDfn3Int8, btnLoadDfn3Fp32]),
    el('div', { className: 'lab-row' }, [
      el('div', { className: 'lab-field' }, [el('label', { text: 'Локальный Fast-DPDFNet FP32 (.onnx)' }), fp32FileInput]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Локальный Fast-DPDFNet INT8 (.onnx)' }), int8FileInput]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Бэкенд ONNX Runtime Web' }), backendSelect]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Размер чанка (DPDFNet)' }), chunkSelect]),
    ]),
    el('div', { className: 'lab-row' }, [
      btnLoadFp32,
      btnLoadInt8,
      el('div', { className: 'lab-field' }, [el('label', { text: 'Или DPDFNet с HuggingFace' }), hfSelect]),
      btnLoadHf,
    ]),
    el('div', { className: 'lab-row' }, [
      el('div', { className: 'lab-field' }, [el('label', { text: 'Локальный RNNoise / DFN3 (.wasm)' }), wasmFileInput]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Веса DeepFilterNet3 (.pack, опц.)' }), dfnPackInput]),
      btnLoadLocalWasm,
    ]),
    modelStatusLine,
  ]);

  // Секция 3: Синхронное A/B-прослушивание всех 5 режимов на одинаковых записях
  const abPresetSelect = el('select', { id: 'ab-preset-select' });
  for (const s of BUILTIN_AB_SAMPLES) {
    const opt = el('option', { text: s.label });
    opt.value = s.id;
    abPresetSelect.append(opt);
  }
  const customOpt = el('option', { text: 'Пользовательский WAV (загруженный ниже)' });
  customOpt.value = 'custom';
  abPresetSelect.append(customOpt);

  const abPresetNote = el('p', { className: 'lab-note', id: 'ab-preset-note' });
  const abPlayer = document.createElement('audio');
  abPlayer.controls = true;
  abPlayer.id = 'ab-sync-player';
  abPlayer.className = 'lab-ab-player';

  const abButtons = new Map<AbTrackKey, HTMLButtonElement>();
  const abBar = el('div', { className: 'lab-row lab-ab-bar', id: 'ab-switch-bar' });
  for (const [key, label] of AB_TRACK_LABELS) {
    const btn = el('button', { className: 'lab-ab-btn', text: label, id: `ab-btn-${key}` });
    btn.type = 'button';
    btn.dataset.abKey = key;
    abButtons.set(key, btn);
    abBar.append(btn);
  }

  const abActiveLabel = el('p', { className: 'lab-note', id: 'ab-active-label', text: 'Активная дорожка: Исходный звук' });

  const wavFileInput = document.createElement('input');
  wavFileInput.type = 'file';
  wavFileInput.accept = '.wav,audio/wav';
  wavFileInput.id = 'wav-input';

  const btnGenWav = el('button', { text: 'Сгенерировать синтетический WAV (5 с)', id: 'btn-gen-wav' });
  btnGenWav.type = 'button';
  const btnRunWav = el('button', { className: 'is-primary', text: 'Обработать WAV активным движком', id: 'btn-run-wav' });
  btnRunWav.type = 'button';
  const btnRunAllWasm = el('button', {
    text: 'Прогнать WAV через RNNoise и DeepFilterNet3',
    id: 'btn-run-all-wasm',
  });
  btnRunAllWasm.type = 'button';
  const btnCompareFpInt8 = el('button', { text: 'Сравнить ONNX FP32 vs INT8', id: 'btn-compare-fp-int8' });
  btnCompareFpInt8.type = 'button';

  const wavInfo = el('p', { className: 'lab-note', text: 'Выберите встроенную запись выше или загрузите свой WAV.' });

  const cmpTableBody = el('tbody');
  const cmpTable = el('table', { className: 'lab-table' }, [
    el('thead', {}, [
      el('tr', {}, [
        el('th', { text: 'Вариант' }),
        el('th', { text: 'Размер' }),
        el('th', { text: 'Инициализация' }),
        el('th', { text: 'Среднее чанка' }),
        el('th', { text: 'P50 / P95 / P99' }),
        el('th', { text: 'Макс' }),
        el('th', { text: 'RTF' }),
      ]),
    ]),
    cmpTableBody,
  ]);

  const wavSection = el('section', { className: 'lab-card' }, [
    el('h2', { text: '3. A/B-прослушивание одинаковых записей во всех 5 режимах' }),
    el('div', { className: 'lab-row' }, [
      el('div', { className: 'lab-field' }, [el('label', { text: 'Набор записей для A/B-сравнения' }), abPresetSelect]),
    ]),
    abPresetNote,
    abBar,
    abActiveLabel,
    abPlayer,
    el('div', { className: 'lab-row' }, [wavFileInput, btnGenWav, btnRunWav, btnRunAllWasm, btnCompareFpInt8]),
    wavInfo,
    cmpTable,
  ]);

  // Секция 4: Метрики задержки, чанков и потерь в реальном времени
  const statMap: Record<string, HTMLElement> = {};
  const statDefs: [string, string][] = [
    ['totalLatency', 'Оценка доп. задержки'],
    ['breakdown', 'Алгоритм + чанк + ресемпл'],
    ['chunkMeanMax', 'Чанк: среднее / макс'],
    ['chunkPct', 'Чанк: P50 / P95 / P99'],
    ['rtf', 'RTF (реальное время < 1.0)'],
    ['dropped', 'Пропущено блоков (in / worker / underrun)'],
    ['queue', 'Буфер выхода / в полёте'],
    ['memory', 'JS Heap / WebRTC track'],
  ];

  const statsGrid = el('div', { className: 'lab-grid' });
  for (const [key, label] of statDefs) {
    const valEl = el('div', { className: 'lab-stat-value', text: '-' });
    statMap[key] = valEl;
    statsGrid.append(el('div', { className: 'lab-stat' }, [el('div', { className: 'lab-stat-label', text: label }), valEl]));
  }

  const btnResetStats = el('button', { text: 'Сбросить статистику' });
  btnResetStats.type = 'button';

  const metricsSection = el('section', { className: 'lab-card' }, [
    el('div', { className: 'lab-row' }, [el('h2', { text: '4. Метрики реального времени и диагностика' }), btnResetStats]),
    statsGrid,
    logBox,
  ]);

  root.append(header, micSection, modelSection, wavSection, metricsSection);

  // Синхронное переключение A/B-дорожек с сохранением позиции и состояния воспроизведения
  function updateAbButtons(): void {
    for (const [key, btn] of abButtons) {
      const hasTrack = Boolean(abUrls[key]);
      btn.disabled = !hasTrack;
      btn.classList.toggle('is-active', key === activeAbKey && hasTrack);
    }
    const label = AB_TRACK_LABELS.find(([k]) => k === activeAbKey)?.[1] ?? activeAbKey;
    abActiveLabel.textContent = abUrls[activeAbKey]
      ? `Активная дорожка A/B: ${label} (позиция сохраняется при переключении)`
      : `Дорожка "${label}" пока не сформирована`;
  }

  function switchAbTrack(key: AbTrackKey, preservePlayback = true): void {
    const url = abUrls[key];
    if (!url) return;
    const prevTime = preservePlayback && Number.isFinite(abPlayer.currentTime) ? abPlayer.currentTime : 0;
    const wasPlaying = preservePlayback && !abPlayer.paused && !abPlayer.ended;
    activeAbKey = key;
    if (abPlayer.src !== url) {
      abPlayer.src = url;
      const restore = () => {
        if (prevTime > 0 && Number.isFinite(abPlayer.duration) && prevTime < abPlayer.duration) {
          abPlayer.currentTime = prevTime;
        }
        if (wasPlaying) {
          void abPlayer.play().catch(() => {});
        }
      };
      abPlayer.addEventListener('loadedmetadata', restore, { once: true });
      abPlayer.load();
    } else if (wasPlaying) {
      void abPlayer.play().catch(() => {});
    }
    updateAbButtons();
  }

  for (const [key, btn] of abButtons) {
    btn.addEventListener('click', () => switchAbTrack(key, true));
  }

  function loadBuiltinAbSample(sampleId: string): void {
    const sample = BUILTIN_AB_SAMPLES.find((s) => s.id === sampleId);
    if (!sample) return;
    abPresetNote.textContent = sample.note;
    const base = new URL('./samples/', window.location.href).href;
    abUrls.raw = `${base}${sample.prefix}_noisy.wav`;
    abUrls.webrtc = `${base}${sample.prefix}_webrtc_ns.wav`;
    abUrls['fast-dpdfnet'] = `${base}${sample.prefix}_fast_int8.wav`;
    abUrls.rnnoise = `${base}${sample.prefix}_rnnoise.wav`;
    abUrls.dfn3 = `${base}${sample.prefix}_dfn3_int8.wav`;
    switchAbTrack('raw', false);
  }

  abPresetSelect.addEventListener('change', () => {
    if (abPresetSelect.value === 'custom') {
      abPresetNote.textContent = 'Пользовательский режим: загрузите WAV и нажмите обработку нужным движком.';
      updateAbButtons();
      return;
    }
    loadBuiltinAbSample(abPresetSelect.value);
    pushLog(`Выбран встроенный набор A/B: ${abPresetSelect.value}`);
  });

  // Инициализация первого встроенного набора A/B
  loadBuiltinAbSample(BUILTIN_AB_SAMPLES[0].id);

  // Обновление списка микрофонов
  async function refreshDevices(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === 'audioinput');
    const prev = micSelect.value;
    micSelect.replaceChildren();
    if (mics.length === 0) {
      micSelect.append(el('option', { text: 'Микрофон по умолчанию' }));
      return;
    }
    for (let i = 0; i < mics.length; i++) {
      const d = mics[i];
      const opt = el('option', { text: d.label || `Микрофон ${i + 1}` });
      opt.value = d.deviceId;
      micSelect.append(opt);
    }
    if (prev) micSelect.value = prev;
  }

  btnRefreshMics.addEventListener('click', () => {
    void refreshDevices().then(() => pushLog('Список микрофонов обновлён'));
  });

  btnStartMic.addEventListener('click', () => {
    const mode = modeSelect.value as ProcessingMode;
    const devId = micSelect.value || undefined;
    void pipeline
      .startMicrophone(devId, mode)
      .then(async () => {
        await refreshDevices();
        pushLog(`Микрофон запущен (режим: ${mode}, ${pipeline.snapshot().sampleRate} Гц)`);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        pushLog(`Ошибка микрофона: ${msg}`);
      });
  });

  btnStopMic.addEventListener('click', () => {
    void pipeline.stopMicrophone().then(() => pushLog('Микрофон остановлен'));
  });

  modeSelect.addEventListener('change', () => {
    const mode = modeSelect.value as ProcessingMode;
    void pipeline
      .setMode(mode, micSelect.value || undefined)
      .then(() => pushLog(`Режим переключён на: ${mode}`))
      .catch((err: unknown) => pushLog(`Ошибка смены режима: ${err instanceof Error ? err.message : String(err)}`));
  });

  monitorCheck.addEventListener('change', () => {
    pipeline.setMonitorEnabled(monitorCheck.checked);
    pushLog(monitorCheck.checked ? 'Мониторинг микрофона включён (через лимитер)' : 'Мониторинг микрофона выключен');
  });

  btnRecordPreview.addEventListener('click', () => {
    btnRecordPreview.disabled = true;
    pushLog('Идёт запись 4-секундного фрагмента...');
    void pipeline
      .recordPreview(4000)
      .then((blob) => {
        previewAudio.src = trackUrl(blob);
        previewAudio.hidden = false;
        pushLog('Фрагмент записан и готов к прослушиванию');
      })
      .catch((err: unknown) => pushLog(`Ошибка записи: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => {
        btnRecordPreview.disabled = !pipeline.snapshot().micActive;
      });
  });

  chunkSelect.addEventListener('change', () => {
    const ms = Number(chunkSelect.value);
    pipeline.setChunkMs(ms);
    pushLog(`Размер чанка: ${ms} мс`);
  });

  btnResetStats.addEventListener('click', () => {
    pipeline.resetStats();
    pushLog('Счётчики статистики сброшены');
  });

  // Ленивая загрузка RNNoise WASM и DeepFilterNet3 WASM
  btnLoadRnnoise.addEventListener('click', () => {
    activeModelTag = 'rnnoise';
    pushLog('Загрузка RNNoise WASM (132 КБ, кэш IndexedDB)...');
    void pipeline
      .loadWasmDenoiserFromCdn('rnnoise')
      .then((summary) => {
        modeSelect.value = 'rnnoise';
        void pipeline.setMode('rnnoise', micSelect.value || undefined);
        pushLog(`RNNoise WASM готов: ${fmtMb(summary.modelBytes)}, init=${summary.initMs.toFixed(1)} мс`);
      })
      .catch((err: unknown) => pushLog(`Ошибка RNNoise WASM: ${err instanceof Error ? err.message : String(err)}`));
  });

  btnLoadDfn3Int8.addEventListener('click', () => {
    activeModelTag = 'dfn3-int8';
    pushLog('Загрузка DeepFilterNet3 INT8 WASM (397 КБ + 7.6 МБ, кэш IndexedDB)...');
    void pipeline
      .loadWasmDenoiserFromCdn('dfn3-int8')
      .then((summary) => {
        modeSelect.value = 'dfn3';
        void pipeline.setMode('dfn3', micSelect.value || undefined);
        pushLog(`DeepFilterNet3 INT8 WASM готов: ${fmtMb(summary.modelBytes)}, init=${summary.initMs.toFixed(1)} мс`);
      })
      .catch((err: unknown) => pushLog(`Ошибка DeepFilterNet3 INT8: ${err instanceof Error ? err.message : String(err)}`));
  });

  btnLoadDfn3Fp32.addEventListener('click', () => {
    activeModelTag = 'dfn3-fp32';
    pushLog('Загрузка DeepFilterNet3 FP32 WASM (397 КБ + 13.8 МБ, кэш IndexedDB)...');
    void pipeline
      .loadWasmDenoiserFromCdn('dfn3-fp32')
      .then((summary) => {
        modeSelect.value = 'dfn3';
        void pipeline.setMode('dfn3', micSelect.value || undefined);
        pushLog(`DeepFilterNet3 FP32 WASM готов: ${fmtMb(summary.modelBytes)}, init=${summary.initMs.toFixed(1)} мс`);
      })
      .catch((err: unknown) => pushLog(`Ошибка DeepFilterNet3 FP32: ${err instanceof Error ? err.message : String(err)}`));
  });

  // Локальные файлы ONNX / WASM
  fp32FileInput.addEventListener('change', () => {
    const file = fp32FileInput.files?.[0];
    if (!file) return;
    void file.arrayBuffer().then((buffer) => {
      fp32Slot = { name: file.name, buffer };
      btnLoadFp32.disabled = false;
      pushLog(`Выбран локальный файл FP32: ${file.name} (${fmtMb(buffer.byteLength)})`);
    });
  });

  int8FileInput.addEventListener('change', () => {
    const file = int8FileInput.files?.[0];
    if (!file) return;
    void file.arrayBuffer().then((buffer) => {
      int8Slot = { name: file.name, buffer };
      btnLoadInt8.disabled = false;
      pushLog(`Выбран локальный файл INT8: ${file.name} (${fmtMb(buffer.byteLength)})`);
    });
  });

  wasmFileInput.addEventListener('change', () => {
    const file = wasmFileInput.files?.[0];
    if (!file) return;
    void file.arrayBuffer().then((buffer) => {
      wasmFileSlot = { name: file.name, buffer };
      btnLoadLocalWasm.disabled = false;
      pushLog(`Выбран локальный WASM: ${file.name} (${fmtMb(buffer.byteLength)})`);
    });
  });

  dfnPackInput.addEventListener('change', () => {
    const file = dfnPackInput.files?.[0];
    if (!file) return;
    void file.arrayBuffer().then((buffer) => {
      dfnWeightsSlot = { name: file.name, buffer };
      pushLog(`Выбраны локальные веса DFN3: ${file.name} (${fmtMb(buffer.byteLength)})`);
    });
  });

  btnLoadLocalWasm.addEventListener('click', () => {
    if (!wasmFileSlot) return;
    const isDfn = Boolean(dfnWeightsSlot) || wasmFileSlot.name.toLowerCase().includes('dfn');
    const isInt8 = dfnWeightsSlot?.name.toLowerCase().includes('int8') ?? true;
    const kind = isDfn ? (isInt8 ? 'dfn3-int8' : 'dfn3-fp32') : 'rnnoise';
    activeModelTag = kind;
    pushLog(`Инициализация локального WASM (${kind})...`);
    void pipeline
      .loadWasmDenoiserFromBuffers(kind, wasmFileSlot.buffer, dfnWeightsSlot?.buffer ?? null)
      .then((summary) => {
        const nextMode: ProcessingMode = kind === 'rnnoise' ? 'rnnoise' : 'dfn3';
        modeSelect.value = nextMode;
        void pipeline.setMode(nextMode, micSelect.value || undefined);
        pushLog(`Локальный WASM готов: ${summary.profile}, init=${summary.initMs.toFixed(1)} мс`);
      })
      .catch((err: unknown) => pushLog(`Ошибка локального WASM: ${err instanceof Error ? err.message : String(err)}`));
  });

  async function activateSlot(slot: LoadedSlot, tag: 'fp32' | 'int8'): Promise<void> {
    const backend = backendSelect.value as ExecutionBackend;
    const chunkMs = Number(chunkSelect.value);
    activeModelTag = `fast-dpdfnet-${tag}`;
    pushLog(`Инициализация ${slot.name} (${backend}, ${chunkMs} мс)...`);
    const summary = await pipeline.loadModelFromBuffer(slot.buffer, { backend, chunkMs, numThreads: 1 });
    modeSelect.value = 'fast-dpdfnet';
    void pipeline.setMode('fast-dpdfnet', micSelect.value || undefined);
    pushLog(
      `Модель готова: ${summary.format}, ${summary.sampleRate} Гц, EP=${summary.backendActive}, init=${summary.initMs.toFixed(1)} мс` +
        (summary.fallbackReason ? ` (откат: ${summary.fallbackReason})` : ''),
    );
  }

  btnLoadFp32.addEventListener('click', () => {
    if (!fp32Slot) return;
    void activateSlot(fp32Slot, 'fp32').catch((err: unknown) =>
      pushLog(`Ошибка FP32: ${err instanceof Error ? err.message : String(err)}`),
    );
  });

  btnLoadInt8.addEventListener('click', () => {
    if (!int8Slot) return;
    void activateSlot(int8Slot, 'int8').catch((err: unknown) =>
      pushLog(`Ошибка INT8: ${err instanceof Error ? err.message : String(err)}`),
    );
  });

  btnLoadHf.addEventListener('click', () => {
    const preset = HF_PRESETS.find((p) => p.id === hfSelect.value);
    if (!preset) return;
    const backend = backendSelect.value as ExecutionBackend;
    const chunkMs = Number(chunkSelect.value);
    activeModelTag = 'fast-dpdfnet-hf';
    pushLog(`Загрузка ${preset.label} с HuggingFace...`);
    void pipeline
      .loadModelFromUrl(preset.url, preset.id, { backend, chunkMs, numThreads: 1 })
      .then((summary) => {
        modeSelect.value = 'fast-dpdfnet';
        void pipeline.setMode('fast-dpdfnet', micSelect.value || undefined);
        pushLog(
          `Готово: ${summary.profile}, ${fmtMb(summary.modelBytes)}, EP=${summary.backendActive}, init=${summary.initMs.toFixed(1)} мс`,
        );
      })
      .catch((err: unknown) => pushLog(`Ошибка загрузки модели: ${err instanceof Error ? err.message : String(err)}`));
  });

  function setCurrentWav(name: string, samples: Float32Array, sampleRate: number): void {
    currentWav = { name, samples, sampleRate };
    const dur = samples.length / sampleRate;
    wavInfo.textContent = `Загружен WAV: ${name} (${sampleRate} Гц, ${dur.toFixed(2)} с, ${samples.length} отсчётов)`;
    const wavBuf = encodeWav16(samples, sampleRate);
    abPresetSelect.value = 'custom';
    abPresetNote.textContent = `Пользовательский файл: ${name}. Нажмите обработку, чтобы заполнить дорожки A/B.`;
    abUrls.raw = trackUrl(new Blob([wavBuf], { type: 'audio/wav' }));
    delete abUrls.webrtc;
    delete abUrls['fast-dpdfnet'];
    delete abUrls.rnnoise;
    delete abUrls.dfn3;
    switchAbTrack('raw', false);
  }

  wavFileInput.addEventListener('change', () => {
    const file = wavFileInput.files?.[0];
    if (!file) return;
    void file
      .arrayBuffer()
      .then((buf) => {
        const decoded = decodeWav(buf);
        setCurrentWav(file.name, decoded.samples, decoded.sampleRate);
        pushLog(`WAV декодирован: ${file.name} (${decoded.sampleRate} Гц, ${decoded.bitsPerSample} бит)`);
      })
      .catch((err: unknown) => pushLog(`Ошибка WAV: ${err instanceof Error ? err.message : String(err)}`));
  });

  btnGenWav.addEventListener('click', () => {
    const { noisy } = generateSyntheticTestSignal(48000, 5);
    setCurrentWav('synthetic_fan_clicks_48k.wav', noisy, 48000);
    pushLog('Сгенерирован синтетический сигнал (речь с паузами + вентилятор + щелчки клавиш, 48 кГц)');
  });

  function appendComparisonRow(
    label: string,
    bytes: number,
    initMs: number,
    timing: { meanMs: number; p50Ms: number; p95Ms: number; p99Ms: number; maxMs: number; rtf: number },
  ): void {
    cmpTableBody.append(
      el('tr', {}, [
        el('td', { text: label }),
        el('td', { text: fmtMb(bytes) }),
        el('td', { text: fmtMs(initMs) }),
        el('td', { text: fmtMs(timing.meanMs) }),
        el('td', { text: `${timing.p50Ms.toFixed(2)} / ${timing.p95Ms.toFixed(2)} / ${timing.p99Ms.toFixed(2)} мс` }),
        el('td', { text: fmtMs(timing.maxMs) }),
        el('td', { text: timing.rtf.toFixed(3) }),
      ]),
    );
  }

  function mapFormatToAbKey(format: string): AbTrackKey {
    if (format === 'rnnoise_wasm') return 'rnnoise';
    if (format === 'dfn3_wasm') return 'dfn3';
    return 'fast-dpdfnet';
  }

  btnRunWav.addEventListener('click', () => {
    if (!currentWav) {
      pushLog('Сначала выберите или сгенерируйте тестовый WAV');
      return;
    }
    const snap = pipeline.snapshot();
    if (!snap.modelSummary) {
      pushLog('Сначала загрузите движок шумоподавления в разделе 2');
      return;
    }
    const chunkMs = snap.modelSummary.fixedT ? snap.modelSummary.fixedT * 10 : Number(chunkSelect.value);
    pushLog(`Обработка WAV (${currentWav.name}) движком ${snap.modelSummary.profile}...`);
    void pipeline
      .enhanceOfflineAudio(currentWav.samples, currentWav.sampleRate, chunkMs)
      .then((res) => {
        const wavBlob = new Blob([encodeWav16(res.samples, res.sampleRate)], { type: 'audio/wav' });
        const key = mapFormatToAbKey(snap.modelSummary!.format);
        abUrls[key] = trackUrl(wavBlob);
        switchAbTrack(key, false);
        appendComparisonRow(
          `${snap.modelSummary!.profile} (${activeModelTag}, ${chunkMs} мс)`,
          snap.modelSummary!.modelBytes,
          snap.modelSummary!.initMs,
          res.timing,
        );
        pushLog(`WAV обработан за ${res.totalMs.toFixed(1)} мс (RTF=${res.timing.rtf.toFixed(3)})`);
      })
      .catch((err: unknown) => pushLog(`Ошибка обработки WAV: ${err instanceof Error ? err.message : String(err)}`));
  });

  btnRunAllWasm.addEventListener('click', () => {
    if (!currentWav) {
      pushLog('Сначала выберите или сгенерируйте тестовый WAV');
      return;
    }
    const wav = currentWav;
    void (async () => {
      cmpTableBody.replaceChildren();
      for (const [kind, abKey, label] of [
        ['rnnoise', 'rnnoise', 'RNNoise WASM (48 кГц)'],
        ['dfn3-int8', 'dfn3', 'DeepFilterNet3 INT8 WASM (48 кГц)'],
      ] as const) {
        pushLog(`Прогон ${label} на ${wav.name}...`);
        const summary = await pipeline.loadWasmDenoiserFromCdn(kind);
        const res = await pipeline.enhanceOfflineAudio(wav.samples, wav.sampleRate, 10);
        abUrls[abKey] = trackUrl(new Blob([encodeWav16(res.samples, res.sampleRate)], { type: 'audio/wav' }));
        appendComparisonRow(label, summary.modelBytes, summary.initMs, res.timing);
      }
      if (int8Slot) {
        const summary = await pipeline.loadModelFromBuffer(int8Slot.buffer, {
          backend: 'wasm',
          chunkMs: Number(chunkSelect.value),
          numThreads: 1,
        });
        const effMs = summary.fixedT ? summary.fixedT * 10 : Number(chunkSelect.value);
        const res = await pipeline.enhanceOfflineAudio(wav.samples, wav.sampleRate, effMs);
        abUrls['fast-dpdfnet'] = trackUrl(new Blob([encodeWav16(res.samples, res.sampleRate)], { type: 'audio/wav' }));
        appendComparisonRow(`Fast-DPDFNet INT8 (${effMs} мс)`, summary.modelBytes, summary.initMs, res.timing);
      }
      updateAbButtons();
      switchAbTrack('dfn3', false);
      pushLog('Пакетный прогон A/B завершён');
    })().catch((err: unknown) => pushLog(`Ошибка пакетного прогона: ${err instanceof Error ? err.message : String(err)}`));
  });

  btnCompareFpInt8.addEventListener('click', () => {
    if (!currentWav) {
      pushLog('Сначала выберите или сгенерируйте тестовый WAV');
      return;
    }
    if (!fp32Slot || !int8Slot) {
      pushLog('Для сравнения выберите оба локальных ONNX-файла: FP32 и INT8');
      return;
    }
    const wav = currentWav;
    const chunkMs = Number(chunkSelect.value);
    const backend = backendSelect.value as ExecutionBackend;

    void (async () => {
      cmpTableBody.replaceChildren();
      for (const [label, slot] of [
        ['FP32', fp32Slot!],
        ['INT8', int8Slot!],
      ] as const) {
        const summary = await pipeline.loadModelFromBuffer(slot.buffer, { backend, chunkMs, numThreads: 1 });
        const effMs = summary.fixedT ? summary.fixedT * 10 : chunkMs;
        const res = await pipeline.enhanceOfflineAudio(wav.samples, wav.sampleRate, effMs);
        abUrls['fast-dpdfnet'] = trackUrl(new Blob([encodeWav16(res.samples, res.sampleRate)], { type: 'audio/wav' }));
        appendComparisonRow(
          `${label}: ${slot.name} (${effMs} мс, ${summary.backendActive})`,
          summary.modelBytes,
          summary.initMs,
          res.timing,
        );
      }
      updateAbButtons();
      pushLog('Сравнение ONNX FP32 vs INT8 завершено');
    })().catch((err: unknown) => pushLog(`Ошибка сравнения: ${err instanceof Error ? err.message : String(err)}`));
  });

  function render(snap: PipelineSnapshot): void {
    btnStartMic.disabled = snap.micActive;
    btnStopMic.disabled = !snap.micActive;
    btnRecordPreview.disabled = !snap.micActive;

    if (snap.modelError) {
      statusBanner.hidden = false;
      statusBanner.textContent = snap.fallbackActive
        ? `Активен резервный стандартный поток (fallback): ${snap.modelError}`
        : snap.modelError;
    } else {
      statusBanner.hidden = true;
    }

    if (snap.modelLoading) {
      modelStatusLine.textContent = 'Загрузка и инициализация модели в Dedicated Worker...';
    } else if (snap.modelSummary) {
      const s = snap.modelSummary;
      const fixedNote = s.fixedT ? `, фиксированный чанк ${s.fixedT * 10} мс` : ', переменный чанк 10/20/40/100 мс';
      modelStatusLine.textContent =
        `Активна: ${s.profile} (${s.format}, ${s.sampleRate} Гц, ${fmtMb(s.modelBytes)}${fixedNote}, ` +
        `EP=${s.backendActive}, init=${s.initMs.toFixed(1)} мс)` +
        (s.fallbackReason ? ` | ${s.fallbackReason}` : '');
    }

    const db = snap.telemetry.rms > 1e-6 ? 20 * Math.log10(snap.telemetry.rms) : -100;
    const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
    meterBar.style.width = `${pct.toFixed(1)}%`;
    meterText.textContent = `${db > -99 ? db.toFixed(1) : '-Inf'} dBFS (пик ${snap.telemetry.peak.toFixed(2)})`;

    const structural = snap.latency?.structuralTotalMs ?? 0;
    const inferMean = snap.timing?.meanMs ?? 0;
    const queueMs = snap.telemetry.queueMs;
    statMap.totalLatency.textContent = snap.latency ? fmtMs(structural + inferMean + queueMs) : '-';
    statMap.breakdown.textContent = snap.latency
      ? `${snap.latency.algorithmicMs.toFixed(0)} + ${snap.latency.chunkAccumulationMs.toFixed(1)} + ${snap.latency.resamplingMs.toFixed(1)} мс`
      : '-';
    statMap.chunkMeanMax.textContent = snap.timing ? `${fmtMs(snap.timing.meanMs)} / ${fmtMs(snap.timing.maxMs)}` : '-';
    statMap.chunkPct.textContent = snap.timing
      ? `${snap.timing.p50Ms.toFixed(2)} / ${snap.timing.p95Ms.toFixed(2)} / ${snap.timing.p99Ms.toFixed(2)} мс`
      : '-';
    statMap.rtf.textContent = snap.timing ? snap.timing.rtf.toFixed(3) : '-';
    statMap.dropped.textContent = `${snap.telemetry.droppedInputBlocks} / ${snap.workerDropped} / ${snap.telemetry.underrunBlocks}`;
    statMap.queue.textContent = `${queueMs.toFixed(1)} мс / ${snap.telemetry.inFlight} в полёте`;

    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const heapText = perfMem ? fmtMb(perfMem.usedJSHeapSize) : 'н/д';
    const trackText = snap.processedTrackReady ? 'MediaStreamTrack готов' : 'нет трека';
    statMap.memory.textContent = `${heapText} | ${trackText}`;
  }

  pipeline.subscribe(render);

  window.addEventListener('beforeunload', () => {
    for (const u of objectUrls) URL.revokeObjectURL(u);
    void pipeline.dispose();
  });

  // Диагностический хук для сквозных замеров производительности на этом стенде
  (window as unknown as Record<string, unknown>).__abaxAudioLab = {
    pipeline,
    generateSyntheticTestSignal,
  };
}

if (__ABAX_PREVIEW__) {
  const build = document.createElement('p');
  document.body.prepend(build);
  void import('../../labs/preview-version').then(({ showPreviewVersion }) => showPreviewVersion(build));
}

const rootEl = document.getElementById('audio-lab-root');
if (rootEl) initLabUi(rootEl);
