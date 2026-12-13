/**
 * Лёгкий парсер поля metadata_props из бинарного файла ONNX (ModelProto, field #14) без внешних зависимостей.
 *
 * Необходим, так как onnxruntime-web в браузере не предоставляет API для чтения custom_metadata_map,
 * а модели DPDFNet и Fast-DPDFNet хранят в metadata_props параметры инициализации (state_size,
 * erb_norm_init, spec_norm_init, erb_fb_f32_b64, sample_rate, fast_dpdfnet_format).
 */

const decoder = new TextDecoder('utf-8');

function readVarint(bytes: Uint8Array, pos: number): [number, number] {
  let value = 0;
  let shift = 0;
  let i = pos;
  while (i < bytes.length) {
    const b = bytes[i++];
    value += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) return [value, i];
    shift += 7;
    if (shift > 53) throw new Error('Переполнение varint при разборе ONNX');
  }
  throw new Error('Неожиданный конец ONNX при чтении varint');
}

function skipField(bytes: Uint8Array, pos: number, wireType: number): number {
  switch (wireType) {
    case 0:
      return readVarint(bytes, pos)[1];
    case 1:
      return pos + 8;
    case 2: {
      const [len, next] = readVarint(bytes, pos);
      return next + len;
    }
    case 5:
      return pos + 4;
    default:
      throw new Error(`Неподдерживаемый protobuf wireType=${wireType}`);
  }
}

function parseStringStringEntry(bytes: Uint8Array, start: number, end: number): [string, string] {
  let key = '';
  let val = '';
  let pos = start;
  while (pos < end) {
    const [tag, next] = readVarint(bytes, pos);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    pos = next;
    if (wire === 2 && (field === 1 || field === 2)) {
      const [len, strStart] = readVarint(bytes, pos);
      const strEnd = strStart + len;
      const text = decoder.decode(bytes.subarray(strStart, strEnd));
      if (field === 1) key = text;
      else val = text;
      pos = strEnd;
    } else {
      pos = skipField(bytes, pos, wire);
    }
  }
  return [key, val];
}

/** Извлекает словарь metadata_props из буфера .onnx за O(число полей верхнего уровня). */
export function readOnnxMetadata(buffer: ArrayBuffer | Uint8Array): Record<string, string> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const meta: Record<string, string> = {};
  let pos = 0;
  while (pos < bytes.length) {
    const [tag, next] = readVarint(bytes, pos);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    pos = next;
    if (field === 14 && wire === 2) {
      const [len, entryStart] = readVarint(bytes, pos);
      const entryEnd = entryStart + len;
      const [k, v] = parseStringStringEntry(bytes, entryStart, entryEnd);
      if (k) meta[k] = v;
      pos = entryEnd;
    } else {
      pos = skipField(bytes, pos, wire);
    }
  }
  return meta;
}

export interface ParsedDpdfNetMeta {
  format: 'seq_bt_v1' | 't1_upstream';
  profile: string;
  sampleRate: number;
  winLen: number;
  hopSize: number;
  freqBins: number;
  fixedT: number | null;
  stateSize: number;
  erbNormInit: Float32Array;
  specNormInit: Float32Array;
  erbFb: Float32Array | null; // [161 * 32] для seq_bt_v1
}

function parseCsvFloats(csv: string): Float32Array {
  const parts = csv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const out = new Float32Array(parts.length);
  for (let i = 0; i < parts.length; i++) out[i] = Number(parts[i]);
  return out;
}

function decodeBase64Float32LE(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.byteLength / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** Разбирает и проверяет метаданные модели DPDFNet / Fast-DPDFNet. */
export function parseDpdfNetMetadata(buffer: ArrayBuffer | Uint8Array): ParsedDpdfNetMeta {
  const meta = readOnnxMetadata(buffer);
  const isSeqBt = meta.fast_dpdfnet_format === 'seq_bt_v1';
  const sampleRate = Number(meta.sample_rate || 16000);
  const winLen = Math.round(sampleRate * 0.02);
  const hopSize = winLen / 2;
  const freqBins = winLen / 2 + 1;
  const stateSize = Number(meta.state_size || 0);

  if (!meta.erb_norm_init || !meta.spec_norm_init) {
    throw new Error('В ONNX-модели отсутствуют обязательные метаданные erb_norm_init / spec_norm_init');
  }

  const erbNormInit = parseCsvFloats(meta.erb_norm_init);
  const specNormInit = parseCsvFloats(meta.spec_norm_init);

  let erbFb: Float32Array | null = null;
  if (isSeqBt) {
    if (!meta.erb_fb_f32_b64) {
      throw new Error('В модели seq_bt_v1 отсутствует erb_fb_f32_b64');
    }
    erbFb = decodeBase64Float32LE(meta.erb_fb_f32_b64);
    if (erbFb.length !== 161 * 32) {
      throw new Error(`Некорректный размер erb_fb: ${erbFb.length}, ожидалось 5152`);
    }
  } else if (!Number.isInteger(stateSize) || stateSize <= 0) {
    throw new Error(`Некорректный state_size в метаданных ONNX: ${meta.state_size}`);
  }

  const fixedTStr = meta.fast_dpdfnet_fixed_t ?? '';
  const fixedT = fixedTStr ? Number(fixedTStr) : null;

  return {
    format: isSeqBt ? 'seq_bt_v1' : 't1_upstream',
    profile: meta.profile || (sampleRate === 48000 ? 'dpdfnet2_48khz_hr' : 'dpdfnet_16khz'),
    sampleRate,
    winLen,
    hopSize,
    freqBins,
    fixedT: fixedT && Number.isInteger(fixedT) && fixedT > 0 ? fixedT : null,
    stateSize,
    erbNormInit,
    specNormInit,
    erbFb,
  };
}
