import { motionEnabled, uiAnimOff } from '../motion';

export const PANEL_MIN_WIDTH = 280;
export const PANEL_MIN_HEIGHT = 200;

export interface StackParticipant {
  identity: string;
  hasVideo: boolean;
}

/**
 * Упорядочивает участников для стопки в свёрнутой панели:
 * закреплённый, затем с активным видео, затем остальные.
 * Если задан preferredTopId из текущего списка, сдвигает его в начало.
 */
export function orderStackParticipants(
  participants: ReadonlyArray<StackParticipant>,
  pinnedId: string,
  preferredTopId: string,
): string[] {
  const pinned: string[] = [];
  const withVideo: string[] = [];
  const rest: string[] = [];

  for (const p of participants) {
    if (pinnedId && p.identity === pinnedId) pinned.push(p.identity);
    else if (p.hasVideo) withVideo.push(p.identity);
    else rest.push(p.identity);
  }

  const ordered = [...pinned, ...withVideo, ...rest];
  if (!preferredTopId) return ordered;

  const idx = ordered.indexOf(preferredTopId);
  if (idx <= 0) return ordered;
  return [...ordered.slice(idx), ...ordered.slice(0, idx)];
}

/** Возвращает следующего участника стопки после текущей верхней карточки. */
export function nextStackTopId(orderedIds: readonly string[]): string {
  if (orderedIds.length <= 1) return orderedIds[0] ?? '';
  return orderedIds[1];
}

/** Ограничивает размер плавающей панели минимальными и доступными пределами экрана. */
export function clampPanelSize(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const minW = Math.min(PANEL_MIN_WIDTH, maxWidth);
  const minH = Math.min(PANEL_MIN_HEIGHT, maxHeight);
  return {
    width: Math.round(Math.max(minW, Math.min(width, maxWidth))),
    height: Math.round(Math.max(minH, Math.min(height, maxHeight))),
  };
}

export interface ProportionalResizeParams {
  startWidth: number;
  startHeight: number;
  dx: number;
  dy: number;
  maxWidth: number;
  maxHeight: number;
  chromeWidth: number;
  chromeHeight: number;
  gridRatio: number;
}

/** Вычисляет ширину панели с сохранением пропорций и ограничением по высоте без обрезки карточек. */
export function proportionalPanelWidth(params: ProportionalResizeParams): number {
  const { startWidth, startHeight, dx, dy, maxWidth, maxHeight, chromeWidth, chromeHeight, gridRatio } = params;
  const rx = startWidth > 0 ? dx / startWidth : 0;
  const ry = startHeight > 0 ? dy / startHeight : 0;
  const scale = Math.abs(rx) >= Math.abs(ry) ? 1 + rx : 1 + ry;
  const targetWidth = startWidth * scale;
  const maxGridH = Math.max(80, maxHeight - chromeHeight);
  const maxWByHeight = gridRatio > 0 ? maxGridH * gridRatio + chromeWidth : maxWidth;
  const effectiveMaxW = Math.max(0, Math.min(maxWidth, maxWByHeight));
  const minW = Math.min(PANEL_MIN_WIDTH, effectiveMaxW);
  return Math.round(Math.max(minW, Math.min(targetWidth, effectiveMaxW)));
}

/** Плавно анимирует изменение положения и размеров карточек через FLIP, если анимации включены. */
export function animateTilesFlip(tiles: Iterable<HTMLElement>, mutate: () => void): void {
  const nodes = [...tiles];
  if (uiAnimOff() || nodes.length === 0) {
    mutate();
    return;
  }

  const before = new Map<HTMLElement, DOMRect>();
  for (const node of nodes) before.set(node, node.getBoundingClientRect());

  mutate();

  const easing = motionEnabled() ? 'cubic-bezier(0.2, 0.9, 0.3, 1.05)' : 'cubic-bezier(0.22, 1, 0.36, 1)';
  for (const node of nodes) {
    if (typeof node.animate !== 'function') continue;
    const prev = before.get(node);
    const next = node.getBoundingClientRect();
    if (!prev || prev.width <= 0 || prev.height <= 0 || next.width <= 0 || next.height <= 0) continue;
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    const sx = prev.width / next.width;
    const sy = prev.height / next.height;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) continue;
    node.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: 'top left' },
        { transform: 'none', transformOrigin: 'top left' },
      ],
      { duration: 240, easing },
    );
  }
}
