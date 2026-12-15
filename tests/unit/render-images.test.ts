import { describe, expect, it, vi } from 'vitest';
import { createRenderImages } from '../../src/render-images';
import type { ImageEl, TaskEl } from '../../src/types';

const IMG_A =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const IMG_B =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const IMG_C =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const imageEl = (id: string, src: string, x = 0): ImageEl => ({
  id,
  type: 'image',
  x,
  y: 0,
  w: 100,
  h: 100,
  src,
});

describe('createRenderImages', () => {
  it('переиспользует один HTMLImageElement для пересозданных элементов и иллюстраций заданий с тем же src', () => {
    const onLoad = vi.fn();
    const { imageOf, imageEpoch } = createRenderImages(onLoad, 8);

    const moved1 = imageEl('a', IMG_A, 0);
    const moved2 = imageEl('a', IMG_A, 25);
    const first = imageOf(moved1);
    const second = imageOf(moved2);
    expect(second).toBe(first);

    // Имитация drawTaskEl, передающего свежий объект иллюстрации на каждом кадре.
    const ill1 = imageOf({ src: IMG_A, width: 100, height: 80, alt: '' });
    const ill2 = imageOf({ src: IMG_A, width: 100, height: 80, alt: '' });
    expect(ill1).toBe(first);
    expect(ill2).toBe(first);

    first.onload?.(new Event('load'));
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(imageEpoch()).toBe(1);
  });

  it('вытесняет самые старые записи при превышении лимита LRU', () => {
    const { imageOf } = createRenderImages(vi.fn(), 2);
    const a = imageOf(imageEl('a', IMG_A));
    const b = imageOf(imageEl('b', IMG_B));
    // Обращение к A делает B самым старым.
    expect(imageOf(imageEl('a2', IMG_A))).toBe(a);
    imageOf(imageEl('c', IMG_C));

    expect(imageOf(imageEl('a3', IMG_A))).toBe(a);
    expect(imageOf(imageEl('b2', IMG_B))).not.toBe(b);
  });

  it('не загружает незаменённые asset:// ссылки и возвращает заглушку', () => {
    const { imageOf, imagesLoaded } = createRenderImages(vi.fn(), 4);
    const hash = 'a'.repeat(64);
    const pending = imageEl('p', `asset://${hash}`);
    const img = imageOf(pending);
    expect(img.src).toBe('');
    expect(imagesLoaded([pending])).toBeNull();
  });

  it('учитывает иллюстрации statementContent.assets в imagesLoaded без создания дубликатов', () => {
    const { imageOf, imagesLoaded } = createRenderImages(vi.fn(), 4);
    const task: TaskEl = {
      id: 't1',
      type: 'task',
      x: 0,
      y: 0,
      w: 360,
      h: 220,
      taskId: '1',
      examType: 'oge',
      topic: 'Алгебра',
      statementMd: 'Условие',
      statementContent: {
        hint: '',
        content: { version: 1, blocks: [] },
        assets: [{ url: 'https://example.org/a1.png', src: IMG_A, width: 200, height: 120 }],
      },
      answer: '42',
    };
    const cached = imageOf({ src: IMG_A, width: 200, height: 120, alt: '' });
    Object.defineProperty(cached, 'complete', { value: true, configurable: true });
    expect(imagesLoaded([task])).toBeNull();
  });
});
