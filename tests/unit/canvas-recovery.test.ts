import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initRenderer } from '../../src/renderer';
import { serializeProject } from '../../src/file';
import type { ImageEl, Project } from '../../src/types';

describe('восстановление 2D-контекста и устойчивость сериализации', () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    document.body.textContent = '';
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  afterEach(() => {
    document.body.textContent = '';
    globalThis.ResizeObserver = originalResizeObserver;
    vi.restoreAllMocks();
  });

  it('перехватывает contextlost и запрашивает перерисовку при contextrestored', () => {
    const wrap = document.createElement('div');
    const canvas = document.createElement('canvas');
    wrap.append(canvas);
    document.body.append(wrap);

    const ctxStub = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      fillRect: vi.fn(),
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      strokeRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      measureText: vi.fn(() => ({ width: 10 })),
      fillText: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      arc: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      toJSON: () => ({}),
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctxStub);
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(7);
    const caf = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    initRenderer(canvas);
    expect(raf).toHaveBeenCalledTimes(1);
    raf.mockClear();

    const lost = new Event('contextlost', { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);

    canvas.dispatchEvent(new Event('contextrestored'));
    expect(caf).toHaveBeenCalledWith(7);
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it('корректно сериализует серии снимков с крупными base64-картинками без порчи данных', () => {
    const payload = `data:image/png;base64,${'A'.repeat(90_000)}`;
    const baseImage: ImageEl = { id: 'img-1', type: 'image', x: 0, y: 0, w: 300, h: 200, src: payload };
    for (let i = 0; i < 25; i++) {
      const moved: ImageEl = { ...baseImage, x: i * 10 };
      const project: Project = {
        id: 'p1',
        name: 'Урок',
        createdAt: 1,
        updatedAt: 2 + i,
        pages: [{ id: 'pg1', name: 'Стр 1', grid: 'square', elements: [moved] }],
      };
      const raw = serializeProject(project);
      const parsed = JSON.parse(raw) as Project;
      expect((parsed.pages[0].elements[0] as ImageEl).x).toBe(i * 10);
      expect((parsed.pages[0].elements[0] as ImageEl).src).toBe(payload);
    }
  });
});
