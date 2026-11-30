import type { Pt } from '../types';

export interface MathRecognizer {
  recognize(strokes: Pt[][], signal: AbortSignal): Promise<string | null>;
}

export type MathPreview<T> =
  { status: 'empty' | 'pending' | 'none' } | { status: 'ready'; value: T } | { status: 'error'; error: unknown };

export function createMathRecognition<T>(
  recognizer: MathRecognizer,
  prepare: (latex: string) => Promise<T>,
  publish: (preview: MathPreview<T>) => void,
  delay = 350,
) {
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timer);
    active?.abort();
    active = undefined;
  }

  function schedule(strokes: Pt[][]) {
    cancel();
    if (!strokes.length) {
      publish({ status: 'empty' });
      return;
    }
    const request = new AbortController();
    active = request;
    const snapshot = strokes.map((stroke) => stroke.slice());
    publish({ status: 'pending' });
    timer = setTimeout(async () => {
      try {
        const latex = await recognizer.recognize(snapshot, request.signal);
        if (request.signal.aborted) return;
        const value = latex ? await prepare(latex) : undefined;
        if (request.signal.aborted) return;
        publish(value === undefined ? { status: 'none' } : { status: 'ready', value });
      } catch (error) {
        if (!request.signal.aborted) publish({ status: 'error', error });
      }
    }, delay);
  }

  return { cancel, schedule };
}
