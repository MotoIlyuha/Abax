/**
 * Технический интерфейс стенда `/labs/audio` (без фреймворков, без innerHTML, строгий CSP).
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
  return bytes !== undefined ? `${(bytes / 1_048_576).toFixed(2)} МБ` : '-';
}

function initLabUi(root: HTMLElement): void {
  const pipeline = new AudioLabPipeline();

  let fp32Slot: LoadedSlot | null = null;
  let int8Slot: LoadedSlot | null = null;
  let activePrecision: 'fp32' | 'int8' | 'hf' = 'fp32';
  let currentWav: { name: string; samples: Float32Array; sampleRate: number } | null = null;
  const objectUrls: string[] = [];

  const trackUrl = (blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    return url;
  };

  // Заголовок
  const header = el('section', { className: 'lab-card' }, [
    el('h1', { text: 'Abax Audio Lab: стенд локального шумоподавления Fast-DPDFNet / DPDFNet' }),
    el('p', {
      className: 'lab-note',
      text: 'Все вычисления выполняются локально в браузере (AudioWorklet + Dedicated Web Worker + onnxruntime-web). Аудио не отправляется на сторонние серверы.',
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

  // Секция 1: Микрофон, режим обработки, защита от обратной связи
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
    ['raw', 'Без обработки (исходный сигнал)'],
    ['webrtc', 'Стандартное шумоподавление WebRTC'],
    ['neural', 'Fast-DPDFNet / DPDFNet (WebRTC NS выключен)'],
    ['double-test', 'Совместный тест: WebRTC NS + Fast-DPDFNet (не рекомендуется)'],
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
    el('h2', { text: '1. Микрофон и режим обработки' }),
    el('div', { className: 'lab-warn', text: 'Защита от акустической обратной связи: прямой мониторинг выключен по умолчанию и проходит через лимитер. Используйте наушники или запись фрагмента 4 с.' }),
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

  // Секция 2: Модель ONNX (FP32 / INT8), бэкенд, размер чанка
  const fp32FileInput = document.createElement('input');
  fp32FileInput.type = 'file';
  fp32FileInput.accept = '.onnx';
  fp32FileInput.id = 'file-fp32';

  const int8FileInput = document.createElement('input');
  int8FileInput.type = 'file';
  int8FileInput.accept = '.onnx';
  int8FileInput.id = 'file-int8';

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

  const btnLoadFp32 = el('button', { text: 'Активировать FP32', id: 'btn-activate-fp32' });
  btnLoadFp32.type = 'button';
  btnLoadFp32.disabled = true;
  const btnLoadInt8 = el('button', { text: 'Активировать INT8', id: 'btn-activate-int8' });
  btnLoadInt8.type = 'button';
  btnLoadInt8.disabled = true;
  const btnLoadHf = el('button', { text: 'Скачать и запустить с HuggingFace', id: 'btn-load-hf' });
  btnLoadHf.type = 'button';

  const modelStatusLine = el('p', {
    className: 'lab-note',
    id: 'model-status',
    text: 'Модель не загружена (ленивая загрузка). При недоступности модели используется стандартный поток.',
  });

  const modelSection = el('section', { className: 'lab-card' }, [
    el('h2', { text: '2. Модель Fast-DPDFNet / DPDFNet (сравнение FP32 и INT8)' }),
    el('div', { className: 'lab-row' }, [
      el('div', { className: 'lab-field' }, [el('label', { text: 'Локальный ONNX FP32' }), fp32FileInput]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Локальный ONNX INT8' }), int8FileInput]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Бэкенд ONNX Runtime Web' }), backendSelect]),
      el('div', { className: 'lab-field' }, [el('label', { text: 'Размер чанка' }), chunkSelect]),
    ]),
    el('div', { className: 'lab-row' }, [
      btnLoadFp32,
      btnLoadInt8,
      el('div', { className: 'lab-field' }, [el('label', { text: 'Или ленивая загрузка с HuggingFace' }), hfSelect]),
      btnLoadHf,
    ]),
    modelStatusLine,
  ]);

  // Секция 3: Загрузка и сравнение тестового WAV (исходный / FP32 / INT8)
  const wavFileInput = document.createElement('input');
  wavFileInput.type = 'file';
  wavFileInput.accept = '.wav,audio/wav';
  wavFileInput.id = 'wav-input';

  const btnGenWav = el('button', { text: 'Сгенерировать локальный тестовый WAV (5 с)', id: 'btn-gen-wav' });
  btnGenWav.type = 'button';
  const btnRunWav = el('button', { className: 'is-primary', text: 'Обработать WAV активной моделью', id: 'btn-run-wav' });
  btnRunWav.type = 'button';
  const btnCompareFpInt8 = el('button', { text: 'Сравнить FP32 vs INT8 на этом WAV', id: 'btn-compare-fp-int8' });
  btnCompareFpInt8.type = 'button';

  const wavInfo = el('p', { className: 'lab-note', text: 'WAV не выбран.' });
  const origAudio = document.createElement('audio');
  origAudio.controls = true;
  const procAudio = document.createElement('audio');
  procAudio.controls = true;
  const procInt8Audio = document.createElement('audio');
  procInt8Audio.controls = true;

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
    el('h2', { text: '3. Тестовый WAV: прослушивание и сравнение FP32 / INT8' }),
    el('div', { className: 'lab-row' }, [wavFileInput, btnGenWav, btnRunWav, btnCompareFpInt8]),
    wavInfo,
    el('div', { className: 'lab-grid' }, [
      el('div', { className: 'lab-audio-slot' }, [el('strong', { text: 'Исходный сигнал (WAV)' }), origAudio]),
      el('div', { className: 'lab-audio-slot' }, [el('strong', { text: 'Обработанный (активная / FP32)' }), procAudio]),
      el('div', { className: 'lab-audio-slot' }, [el('strong', { text: 'Обработанный (INT8)' }), procInt8Audio]),
    ]),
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

  async function activateSlot(slot: LoadedSlot, tag: 'fp32' | 'int8'): Promise<void> {
    const backend = backendSelect.value as ExecutionBackend;
    const chunkMs = Number(chunkSelect.value);
    activePrecision = tag;
    pushLog(`Инициализация ${slot.name} (${backend}, ${chunkMs} мс)...`);
    const summary = await pipeline.loadModelFromBuffer(slot.buffer, { backend, chunkMs, numThreads: 1 });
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
    activePrecision = 'hf';
    pushLog(`Загрузка ${preset.label} с HuggingFace...`);
    void pipeline
      .loadModelFromUrl(preset.url, preset.id, { backend, chunkMs, numThreads: 1 })
      .then((summary) => {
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
    origAudio.src = trackUrl(new Blob([wavBuf], { type: 'audio/wav' }));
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
    pushLog('Сгенерирован локальный тестовый сигнал (речь с паузами + вентилятор + щелчки клавиш, 48 кГц)');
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

  btnRunWav.addEventListener('click', () => {
    if (!currentWav) {
      pushLog('Сначала выберите или сгенерируйте тестовый WAV');
      return;
    }
    const snap = pipeline.snapshot();
    if (!snap.modelSummary) {
      pushLog('Сначала загрузите ONNX-модель');
      return;
    }
    const chunkMs = Number(chunkSelect.value);
    pushLog(`Обработка WAV (${currentWav.name}) чанками ${chunkMs} мс...`);
    void pipeline
      .enhanceOfflineAudio(currentWav.samples, currentWav.sampleRate, chunkMs)
      .then((res) => {
        const wavBlob = new Blob([encodeWav16(res.samples, res.sampleRate)], { type: 'audio/wav' });
        const url = trackUrl(wavBlob);
        if (activePrecision === 'int8') procInt8Audio.src = url;
        else procAudio.src = url;
        appendComparisonRow(
          `${snap.modelSummary!.profile} (${activePrecision.toUpperCase()}, ${chunkMs} мс, ${snap.modelSummary!.backendActive})`,
          snap.modelSummary!.modelBytes,
          snap.modelSummary!.initMs,
          res.timing,
        );
        pushLog(`WAV обработан за ${res.totalMs.toFixed(1)} мс (RTF=${res.timing.rtf.toFixed(3)})`);
      })
      .catch((err: unknown) => pushLog(`Ошибка обработки WAV: ${err instanceof Error ? err.message : String(err)}`));
  });

  btnCompareFpInt8.addEventListener('click', () => {
    if (!currentWav) {
      pushLog('Сначала выберите или сгенерируйте тестовый WAV');
      return;
    }
    if (!fp32Slot || !int8Slot) {
      pushLog('Для автоматического сравнения выберите оба локальных файла: FP32 и INT8');
      return;
    }
    const wav = currentWav;
    const chunkMs = Number(chunkSelect.value);
    const backend = backendSelect.value as ExecutionBackend;

    void (async () => {
      cmpTableBody.replaceChildren();
      for (const [label, slot, targetAudio] of [
        ['FP32', fp32Slot!, procAudio],
        ['INT8', int8Slot!, procInt8Audio],
      ] as const) {
        const summary = await pipeline.loadModelFromBuffer(slot.buffer, { backend, chunkMs, numThreads: 1 });
        const effMs = summary.fixedT ? summary.fixedT * 10 : chunkMs;
        const res = await pipeline.enhanceOfflineAudio(wav.samples, wav.sampleRate, effMs);
        targetAudio.src = trackUrl(new Blob([encodeWav16(res.samples, res.sampleRate)], { type: 'audio/wav' }));
        appendComparisonRow(
          `${label}: ${slot.name} (${effMs} мс, ${summary.backendActive})`,
          summary.modelBytes,
          summary.initMs,
          res.timing,
        );
      }
      pushLog('Сравнение FP32 vs INT8 завершено');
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

const rootEl = document.getElementById('audio-lab-root');
if (rootEl) initLabUi(rootEl);
