/** Прямоугольник в координатах общего контейнера. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Предпочтительный вариант расположения элемента. */
export interface PlacementCandidate {
  x: number;
  y: number;
  /** Предел высоты для этого кандидата, если нужен (например, до края экрана или клавиатуры). */
  maxHeight?: number;
}

/** Параметры размещения плавающего меню или панели в обход препятствий. */
export interface PlacementOptions {
  /** Допустимая область размещения (с учётом внешних отступов). */
  bounds: Box;
  /** Препятствия в координатах того же контейнера (с учётом зазора). */
  obstacles: readonly Box[];
  /** Ширина размещаемого элемента. */
  width: number;
  /** Естественная (полная) высота элемента. */
  height: number;
  /** Минимально приемлемая высота (для прокручиваемых панелей; по умолчанию равна height). */
  minHeight?: number;
  /** Упорядоченный список предпочтительных позиций (от наиболее желательной к запасным). */
  candidates: readonly PlacementCandidate[];
}

/** Итоговые координаты и предельная высота элемента. */
export interface PlacementResult {
  left: number;
  top: number;
  maxHeight: number;
  candidateIndex: number;
}

/** Событие перестройки или перемещения панели инструментов / шапки. */
export const BAR_LAYOUT_EVENT = 'abax:bars-layout';

/** Селекторы базовых панелей интерфейса, которые контекстные меню не должны перекрывать. */
export const DEFAULT_BAR_SELECTORS = [
  '#topbar',
  '#toolbar',
  '#btn-tasks',
  '.fit-undo .undo-group',
  '#bottombar',
  '#btn-pages',
  '#pages-dock.open #pages-tray',
] as const;

/** Оповещает открытые меню и плавающие панели об изменении положения шапки или панели инструментов. */
export function notifyBarsLayout(): void {
  document.dispatchEvent(new CustomEvent(BAR_LAYOUT_EVENT));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

function containsBox(outer: Box, inner: Box): boolean {
  return (
    outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right && outer.bottom >= inner.bottom
  );
}

/** Вычитает прямоугольник препятствия из свободной области, возвращая до 4 остатков. */
export function subtractObstacle(rect: Box, obstacle: Box): Box[] {
  if (
    rect.left >= obstacle.right ||
    rect.right <= obstacle.left ||
    rect.top >= obstacle.bottom ||
    rect.bottom <= obstacle.top
  ) {
    return [rect];
  }
  const parts: Box[] = [
    { left: rect.left, top: rect.top, right: Math.min(rect.right, obstacle.left), bottom: rect.bottom },
    { left: Math.max(rect.left, obstacle.right), top: rect.top, right: rect.right, bottom: rect.bottom },
    { left: rect.left, top: rect.top, right: rect.right, bottom: Math.min(rect.bottom, obstacle.top) },
    { left: rect.left, top: Math.max(rect.top, obstacle.bottom), right: rect.right, bottom: rect.bottom },
  ];
  return parts.filter((part) => part.right > part.left && part.bottom > part.top);
}

/** Возвращает максимальные свободные прямоугольники внутри bounds без пересечений с obstacles. */
export function freeRects(bounds: Box, obstacles: readonly Box[]): Box[] {
  if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) return [];
  let areas: Box[] = [bounds];
  for (const obstacle of obstacles) {
    if (obstacle.right <= obstacle.left || obstacle.bottom <= obstacle.top) continue;
    const next = areas.flatMap((area) => subtractObstacle(area, obstacle));
    // Удаляем прямоугольники, полностью вложенные в другой свободный прямоугольник.
    areas = next.filter(
      (candidate, index) =>
        !next.some(
          (other, otherIndex) =>
            otherIndex !== index &&
            containsBox(other, candidate) &&
            (!containsBox(candidate, other) || otherIndex < index),
        ),
    );
    if (!areas.length) break;
  }
  return areas;
}

/** Подбирает ближайшее к предпочтительным кандидатам положение элемента без наложения на препятствия. */
export function placeRectAvoidingObstacles({
  bounds,
  obstacles,
  width,
  height,
  minHeight,
  candidates,
}: PlacementOptions): PlacementResult {
  const safeWidth = Math.max(0, width);
  const safeHeight = Math.max(0, height);
  const minH = Math.min(safeHeight, Math.max(1, minHeight ?? safeHeight));
  const list: readonly PlacementCandidate[] = candidates.length ? candidates : [{ x: bounds.left, y: bounds.top }];
  const areas = freeRects(bounds, obstacles);

  // Сначала проверяем, помещается ли какой-то кандидат целиком в свободную область без сдвига.
  for (let i = 0; i < list.length; i++) {
    const candidate = list[i];
    const desiredH = Math.min(safeHeight, candidate.maxHeight ?? safeHeight);
    for (const area of areas) {
      if (
        candidate.x >= area.left &&
        candidate.x + safeWidth <= area.right &&
        candidate.y >= area.top &&
        candidate.y + desiredH <= area.bottom &&
        desiredH >= safeHeight
      ) {
        return {
          left: candidate.x,
          top: candidate.y,
          maxHeight: Math.min(candidate.maxHeight ?? area.bottom - area.top, area.bottom - area.top),
          candidateIndex: i,
        };
      }
    }
  }

  const fitting = areas.filter((area) => area.right - area.left >= safeWidth && area.bottom - area.top >= minH);
  const full = fitting.filter((area) => area.bottom - area.top >= safeHeight);
  let pool: readonly Box[];
  if (full.length) pool = full;
  else if (fitting.length) pool = fitting;
  else {
    // Если экран слишком тесный, берём области с наибольшей полезной площадью (или весь bounds).
    const tallEnough = areas.filter((area) => area.bottom - area.top >= minH);
    const wideEnough = areas.filter((area) => area.right - area.left >= safeWidth);
    if (tallEnough.length) pool = tallEnough;
    else if (wideEnough.length) pool = wideEnough;
    else pool = areas.length ? areas : [bounds];
  }

  let best: (PlacementResult & { score: number }) | undefined;
  for (let i = 0; i < list.length; i++) {
    const candidate = list[i];
    for (const area of pool) {
      const areaH = Math.max(0, area.bottom - area.top);
      const maxH = Math.min(areaH, candidate.maxHeight ?? areaH);
      const effectiveH = Math.min(safeHeight, maxH);
      const maxLeft = Math.max(area.left, area.right - safeWidth);
      const maxTop = Math.max(area.top, area.bottom - effectiveH);
      const x = clamp(candidate.x, area.left, maxLeft);
      const y = clamp(candidate.y, area.top, maxTop);
      // Малый штраф за индекс кандидата работает как tie-breaker, когда расстояния равны.
      // Если панель не помещается по полной высоте, предпочитаем более высокую свободную область.
      const heightShortfall = full.length ? 0 : Math.max(0, safeHeight - maxH) * 2;
      const score = Math.hypot(x - candidate.x, y - candidate.y) + heightShortfall + i * 0.5;
      if (!best || score < best.score) {
        best = { left: x, top: y, maxHeight: maxH, candidateIndex: i, score };
      }
    }
  }

  if (best) {
    return {
      left: best.left,
      top: best.top,
      maxHeight: best.maxHeight,
      candidateIndex: best.candidateIndex,
    };
  }

  const fallbackMaxH = Math.max(0, bounds.bottom - bounds.top);
  return {
    left: clamp(list[0].x, bounds.left, Math.max(bounds.left, bounds.right - safeWidth)),
    top: clamp(list[0].y, bounds.top, Math.max(bounds.top, bounds.bottom - Math.min(safeHeight, fallbackMaxH))),
    maxHeight: fallbackMaxH,
    candidateIndex: 0,
  };
}

/** Собирает видимые прямоугольники панелей (topbar, toolbar и др.) в координатах контейнера. */
export function collectBarObstacles(
  container: { left: number; top: number; width: number; height: number },
  margin: number,
  selectors: readonly string[] = DEFAULT_BAR_SELECTORS,
  ignore?: HTMLElement | null,
): Box[] {
  const obstacles: Box[] = [];
  for (const selector of selectors) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (ignore && (ignore === el || ignore.contains(el))) continue;
      if (!el.getClientRects().length) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      const box: Box = {
        left: rect.left - container.left - margin,
        top: rect.top - container.top - margin,
        right: rect.right - container.left + margin,
        bottom: rect.bottom - container.top + margin,
      };
      if (box.right <= 0 || box.left >= container.width || box.bottom <= 0 || box.top >= container.height) continue;
      obstacles.push(box);
    }
  }
  return obstacles;
}

/** Удобный прямоугольник окна браузера для элементов с position: fixed. */
export function viewportRect(): { left: number; top: number; width: number; height: number } {
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}
