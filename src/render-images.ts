import { assetHashOf } from './asset-store';
import type { TaskIllustration } from './task-illustration';
import type { Element, ImageEl } from './types';

export function createRenderImages(onLoad: () => void) {
  /** Сколько картинок догрузилось: кэш сцены, собранный с заглушкой, устаревает. */
  let imgEpoch = 0;

  /** Превью, снятое при меньшем значении, могло нарисоваться с незагруженными картинками. */
  function imageEpoch(): number {
    return imgEpoch;
  }

  // Кэш загруженных картинок (импортированные PDF-страницы).
  const imgCache = new WeakMap<ImageEl | TaskIllustration, HTMLImageElement>();

  function imageOf(el: ImageEl | TaskIllustration): HTMLImageElement {
    let img = imgCache.get(el);
    if (!img) {
      img = new Image();
      img.onload = () => {
        imgEpoch++;
        onLoad();
      };
      // ссылка asset://… ещё не заменена картинкой (загрузка с сервера идёт) — пока рисуется заглушка, запрос не делаем
      if (!assetHashOf(el.src)) img.src = el.src;
      imgCache.set(el, img);
    }
    return img;
  }

  /** Ждёт картинок среди элементов, которые ещё грузятся; null — все уже готовы. */
  function imagesLoaded(els: readonly Element[]): Promise<void> | null {
    const images: (ImageEl | TaskIllustration)[] = [];
    for (const el of els) {
      if (el.type === 'image' && !el.page) images.push(el);
      if (el.type === 'task' && el.statementImages) images.push(...el.statementImages);
    }
    const pending = images.map(imageOf).filter((img) => !img.complete);
    if (pending.length === 0) return null;
    return Promise.all(pending.map((img) => img.decode().catch(() => undefined))).then(() => undefined);
  }

  function invalidateImages(): void {
    imgEpoch++;
  }

  return { imageOf, imageEpoch, imagesLoaded, invalidateImages };
}
