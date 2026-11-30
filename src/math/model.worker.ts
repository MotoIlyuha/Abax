import { Tokenizer } from '@huggingface/tokenizers';
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import type { Pt } from '../types';
import { inkBounds } from './data';
import type { MathModelFiles, ModelRequest, ModelResponse } from './model-workers';

interface Preprocess {
  input: [number, number, number, number];
  normalize: { mean: number; std: number };
  bos_token_id: number;
  eos_token_id: number;
  layers: number;
  heads: number;
  dk: number;
  dv: number;
}

function pixels(strokes: Pt[][], config: Preprocess): Float32Array | null {
  const bounds = inkBounds(strokes);
  if (!bounds) return null;
  const [, , h, w] = config.input;
  const bw = Math.max(bounds.x1 - bounds.x0, 0.01);
  const bh = Math.max(bounds.y1 - bounds.y0, 0.01);
  const pen = Math.max(bw, bh) / 32;
  const margin = 3 * pen;
  const scale = 0.75 * Math.min(w / (bw + margin * 2), h / (bh + margin * 2));
  const left = Math.round((w - (bw + margin * 2) * scale) / 2);
  const top = Math.round((h - (bh + margin * 2) * scale) / 2);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Нет доступа к Canvas');
  ctx.fillStyle = 'white';
  ctx.fillRect(left, top, Math.ceil((bw + margin * 2) * scale), Math.ceil((bh + margin * 2) * scale));
  ctx.translate(left + margin * scale, top + margin * scale);
  ctx.scale(scale, scale);
  ctx.translate(-bounds.x0, -bounds.y0);
  ctx.lineWidth = pen;
  ctx.strokeStyle = ctx.fillStyle = 'black';
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const stroke of strokes) {
    const first = stroke[0];
    ctx.beginPath();
    if (stroke.length === 1) {
      ctx.arc(first.x, first.y, pen / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(first.x, first.y);
      for (const point of stroke.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
  }
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const { mean, std } = config.normalize;
  return Float32Array.from({ length: w * h }, (_, i) => ((rgba[i * 4] > 127 ? 1 : 0) - mean) / std);
}

async function load(files: MathModelFiles) {
  env.wasm.numThreads = 1;
  env.wasm.wasmBinary = files.wasm;
  const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } as const;
  const encoder = await InferenceSession.create(files.encoder, opts as InferenceSession.SessionOptions);
  const decoder = await InferenceSession.create(files.decoder, opts as InferenceSession.SessionOptions);
  const reader = new TextDecoder();
  const tokenizer = new Tokenizer(JSON.parse(reader.decode(files.tokenizer)), {});
  const config: Preprocess = JSON.parse(reader.decode(files.preprocess));
  return { encoder, decoder, tokenizer, config };
}

type LoadedModel = Awaited<ReturnType<typeof load>>;
let loaded: LoadedModel | undefined;
let pending: Extract<ModelRequest, { type: 'run' }> | undefined;
let activeId: number | undefined;
let cancelled = false;
let running = false;
const reply = (data: ModelResponse) => self.postMessage(data);

async function recognize(strokes: Pt[][], model: LoadedModel): Promise<string | null> {
  const { config, encoder, decoder, tokenizer } = model;
  const data = pixels(strokes, config);
  if (!data) return null;
  const { cross_k, cross_v } = await encoder.run({ pixel_values: new Tensor('float32', data, config.input) });
  const { layers, heads, dk, dv, bos_token_id, eos_token_id } = config;
  let self_k: Tensor = new Tensor('float32', new Float32Array(0), [layers, 1, heads, 0, dk]);
  let self_v: Tensor = new Tensor('float32', new Float32Array(0), [layers, 1, heads, 0, dv]);
  const output: number[] = [];
  let token = bos_token_id;
  for (let step = 0; step < 192; step++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (cancelled) return null;
    const results = await decoder.run({
      input_ids: new Tensor('int64', [BigInt(token)], [1, 1]),
      pos: new Tensor('int64', [BigInt(step)], [1]),
      self_k,
      self_v,
      cross_k,
      cross_v,
    });
    self_k = results.new_self_k;
    self_v = results.new_self_v;
    const logits = results.logits.data as Float32Array;
    token = 0;
    for (let i = 1; i < logits.length; i++) if (logits[i] > logits[token]) token = i;
    if (token === eos_token_id) {
      const latex = tokenizer.decode(output, { skip_special_tokens: true }).trim();
      return (
        latex
          .replace(/^\\\(|\\\)$/g, '')
          .replace(/^\$+|\$+$/g, '')
          .trim() || null
      );
    }
    output.push(token);
  }
  return null;
}

async function drain() {
  if (running || !loaded) return;
  running = true;
  try {
    while (pending) {
      const { id, strokes } = pending;
      pending = undefined;
      activeId = id;
      cancelled = false;
      try {
        const latex = await recognize(strokes, loaded);
        if (!cancelled) reply({ type: 'result', id, latex });
      } catch {
        if (!cancelled) reply({ type: 'error', id });
      }
      activeId = undefined;
    }
  } finally {
    running = false;
  }
}

self.onmessage = (event: MessageEvent<ModelRequest>) => {
  const message = event.data;
  switch (message.type) {
    case 'init':
      void load(message.files).then(
        (model) => {
          loaded = model;
          reply({ type: 'initialized' });
          void drain();
        },
        (error) => {
          console.error('Не удалось запустить модель формул', error);
          reply({ type: 'init-error' });
        },
      );
      break;
    case 'run':
      pending = message;
      void drain();
      break;
    case 'cancel':
      if (pending?.id === message.id) pending = undefined;
      if (activeId === message.id) cancelled = true;
      break;
  }
};
