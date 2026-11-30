import type { Pt } from '../types';

export interface MathModelFiles {
  encoder: ArrayBuffer;
  decoder: ArrayBuffer;
  tokenizer: ArrayBuffer;
  preprocess: ArrayBuffer;
  wasm: ArrayBuffer;
}

export type ModelRequest =
  | { type: 'init'; files: MathModelFiles }
  | { type: 'run'; id: number; strokes: Pt[][] }
  | { type: 'cancel'; id: number };

export type ModelResponse =
  | { type: 'initialized' | 'init-error' }
  | { type: 'result'; id: number; latex: string | null }
  | { type: 'error'; id: number };
