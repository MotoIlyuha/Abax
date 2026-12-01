import stamps from '../shared/reaction-stamps.json';
import type { ReactionStampEl } from './types';

export type ReactionStampKind = keyof typeof stamps;
export const reactionStamps = Object.entries(stamps) as [ReactionStampKind, (typeof stamps)[ReactionStampKind]][];

export function isReactionStampKind(value: unknown): value is ReactionStampKind {
  return typeof value === 'string' && Object.hasOwn(stamps, value);
}

export const STAMP_PATHS = '<path d="M5 18h14v3H5zM4 15a2 2 0 0 1 2-2h3l1-4a3.3 3.3 0 1 1 4 0l1 4h3a2 2 0 0 1 2 2v3H4z"/>';

const paths = new Map<ReactionStampKind, Path2D>();

export function drawReactionStamp(ctx: CanvasRenderingContext2D, el: ReactionStampEl): void {
  const icon = stamps[el.stamp];
  if (!icon) return;
  let path = paths.get(el.stamp);
  if (!path) {
    path = new Path2D(icon.path);
    paths.set(el.stamp, path);
  }
  ctx.save();
  ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
  ctx.rotate(el.rot ?? 0);
  ctx.scale(el.w / 24, el.h / 24);
  ctx.translate(-12, -12);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.4;
  ctx.stroke(path);
  ctx.fillStyle = icon.color;
  ctx.fill(path);
  ctx.restore();
}
