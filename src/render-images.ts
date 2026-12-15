import { assetHashOf } from './asset-store';
import type { TaskIllustration } from './task-illustration';
import type { Element, ImageEl } from './types';

const MAX_IMAGE_CACHE = 96;

export function createRenderImages(onLoad: () => void, maxEntries = MAX_IMAGE_CACHE) {
  /** Сколько картинок догрузилось: кэш сцены, собранный с заглушкой, устаревает. */
  let imgEpoch = 0;

  /** Превью, снятое при меньшем значении, могло нарисоваться с незагруженными картинками. */
  function imageEpoch(): number {
    return imgEpoch;
  }

  // Кэш загруженных картинок по src: переживает пересоздание иммутабельных элементов при переносе/отмене
  // и не вызывает бесконечный цикл загрузки для пересозданных объектов иллюстраций заданий.
  const imgCache = new Map<string, HTMLImageElement>();
  let pendingPlaceholder: HTMLImageElement | null = null;

  function placeholderImage(): HTMLImageElement {
    return (pendingPlaceholder ??= new Image());
  }

  function imageOf(el: ImageEl | TaskIllustration): HTMLImageElement {
    const src = el.src;
    // ссылка asset://… ещё не заменена картинкой (загрузка с сервера идёт) — пока рисуется заглушка, запрос не делаем
    if (!src || assetHashOf(src)) return placeholderImage();
    let img = imgCache.get(src);
    if (img) {
      imgCache.delete(src);
      imgCache.set(src, img);
      return img;
    }
    img = new Image();
    img.onload = () => {
      imgEpoch++;
      onLoad();
    };
    img.src = src;
    imgCache.set(src, img);
    while (imgCache.size > maxEntries) {
      const oldest = imgCache.keys().next().value;
      if (oldest === undefined) break;
      imgCache.delete(oldest);
    }
    return img;
  }

  /** Ждёт картинок среди элементов, которые ещё грузятся; null — все уже готовы. */
  function imagesLoaded(els: readonly Element[]): Promise<void> | null {
    const images: (ImageEl | TaskIllustration)[] = [];
    for (const el of els) {
      if (el.type === 'image' && !el.page) images.push(el);
      if (el.type === 'task') {
        if (el.statementContent) {
          for (const asset of el.statementContent.assets) {
            if (asset.src && asset.width && asset.height) {
              images.push({ src: asset.src, width: asset.width, height: asset.height, alt: '' });
            }
          }
        } else if (el.statementImages) {
          images.push(...el.statementImages);
        }
      }
    }
    const pending = images.map(imageOf).filter((img) => !img.complete && img.src !== '');
    if (pending.length === 0) return null;
    return Promise.all(pending.map((img) => img.decode().catch(() => undefined))).then(() => undefined);
  }

  function invalidateImages(): void {
    imgEpoch++;
  }

  return { imageOf, imageEpoch, imagesLoaded, invalidateImages };
}
