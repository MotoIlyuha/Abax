import { describe, expect, it, vi } from 'vitest';
import { createAudioPipelineManager, type AudioTrackProcessor } from '../../src/calls/audio-pipeline';

function fakeTrack(id: string): MediaStreamTrack {
  let stopped = false;
  return {
    id,
    kind: 'audio',
    enabled: true,
    get readyState() {
      return stopped ? 'ended' : 'live';
    },
    stop: vi.fn(() => {
      stopped = true;
    }),
  } as unknown as MediaStreamTrack;
}

function fakeAudioContext() {
  const processedTrack = fakeTrack('processed-highpass');
  const connect = vi.fn();
  const disconnect = vi.fn();
  const ctx = {
    state: 'running',
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    createMediaStreamSource: vi.fn(() => ({ connect, disconnect })),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: { value: 0 },
      Q: { value: 0 },
      connect,
      disconnect,
    })),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
      connect,
      disconnect,
    })),
    createMediaStreamDestination: vi.fn(() => ({
      stream: { getAudioTracks: () => [processedTrack] },
    })),
  } as unknown as AudioContext;
  return { ctx, processedTrack, disconnect };
}

describe('AudioPipelineManager', () => {
  it('переключает аудиопроцессор без остановки исходного микрофонного трека', async () => {
    const originalMediaStream = globalThis.MediaStream;
    globalThis.MediaStream = class {
      constructor(public tracks: MediaStreamTrack[] = []) {}
      getAudioTracks() {
        return this.tracks;
      }
    } as unknown as typeof MediaStream;

    try {
      const source = fakeTrack('mic-raw');
      const { ctx, processedTrack, disconnect } = fakeAudioContext();
      const pipeline = createAudioPipelineManager({ createAudioContext: () => ctx });

      const r1 = await pipeline.apply(source, 'standard');
      expect(r1.activeId).toBe('standard');
      expect(r1.track).toBe(source);

      const r2 = await pipeline.apply(source, 'voice-highpass');
      expect(r2.activeId).toBe('voice-highpass');
      expect(r2.track).toBe(processedTrack);
      expect(r2.fallbackReason).toBeNull();
      expect(source.stop).not.toHaveBeenCalled();

      const r3 = await pipeline.apply(source, 'standard');
      expect(r3.activeId).toBe('standard');
      expect(r3.track).toBe(source);
      expect(disconnect).toHaveBeenCalled();
      expect(processedTrack.stop).toHaveBeenCalled();
      expect(source.stop).not.toHaveBeenCalled();

      pipeline.dispose();
      expect(ctx.close).toHaveBeenCalled();
    } finally {
      globalThis.MediaStream = originalMediaStream;
    }
  });

  it('возвращается на стандартную обработку при ошибке инициализации или сбое во время работы', async () => {
    const source = fakeTrack('mic-raw');
    const onFallback = vi.fn();
    const onTrackFallback = vi.fn();
    const pipeline = createAudioPipelineManager({ onFallback, onTrackFallback });

    const brokenInit: AudioTrackProcessor = {
      id: 'voice-highpass',
      label: 'Сломанный процессор',
      async create() {
        throw new Error('worklet-load-failed');
      },
    };
    pipeline.register(brokenInit);

    const res = await pipeline.apply(source, 'voice-highpass');
    expect(res.activeId).toBe('standard');
    expect(res.track).toBe(source);
    expect(res.fallbackReason).toBe('worklet-load-failed');
    expect(onFallback).toHaveBeenCalledWith('voice-highpass', 'worklet-load-failed');

    const runtimeTrack = fakeTrack('worklet-track');
    let triggerError: ((err: unknown) => void) | null = null;
    const runtimeFailing: AudioTrackProcessor = {
      id: 'voice-highpass',
      label: 'Runtime error processor',
      async create(_src, ctx) {
        triggerError = ctx.onRuntimeError;
        return { id: 'voice-highpass', track: runtimeTrack, dispose: vi.fn() };
      },
    };
    pipeline.register(runtimeFailing);

    const res2 = await pipeline.apply(source, 'voice-highpass');
    expect(res2.track).toBe(runtimeTrack);

    triggerError!(new Error('wasm-crash'));
    await new Promise((r) => setTimeout(r, 10));

    expect(pipeline.getActiveId()).toBe('standard');
    expect(onTrackFallback).toHaveBeenCalledWith(source, 'wasm-crash');
    pipeline.dispose();
  });
});
