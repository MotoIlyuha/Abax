import { ribbonPath } from '../stroke';
import type { Camera, MathEl, Pt } from '../types';
import { inkBounds } from './data';

interface InkLayer {
  strokes: Pt[][];
  active: Pt[] | null;
  color: string;
  width: number;
  opacity: number;
  bounds: ReturnType<typeof inkBounds>;
  animation?: { el: MathEl; image: CanvasImageSource; progress: number; enhanced: boolean };
}

export const mathLayer: { current: InkLayer | null } = { current: null };

export function drawMathPicture(ctx: CanvasRenderingContext2D, el: MathEl, image: CanvasImageSource) {
  ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
  if (el.rot) ctx.rotate(el.rot);
  ctx.drawImage(image, -el.w / 2, -el.h / 2, el.w, el.h);
}

const paths = new WeakMap<Pt[], { width: number; path: Path2D }>();

export function drawMathLayer(ctx: CanvasRenderingContext2D, cam: Camera) {
  const layer = mathLayer.current;
  if (!layer?.bounds) return;
  const { x0, y0, x1, y1 } = layer.bounds;
  const { animation } = layer;
  const progress = animation?.progress ?? 0;
  ctx.save();
  ctx.globalAlpha = layer.opacity * (1 - progress);
  if (animation?.enhanced) {
    const cx = x0 + (x1 - x0) / 2;
    const cy = y0 + (y1 - y0) / 2;
    const zoom = 1 - progress * 0.25;
    ctx.translate(cx, cy);
    ctx.scale(zoom, zoom);
    ctx.translate(-cx, -cy);
  }
  ctx.fillStyle = layer.color;
  for (const stroke of layer.strokes) {
    let cached = paths.get(stroke);
    if (!cached || cached.width !== layer.width) {
      cached = { width: layer.width, path: ribbonPath(stroke, layer.width) };
      paths.set(stroke, cached);
    }
    ctx.fill(cached.path);
  }
  if (layer.active) ctx.fill(ribbonPath(layer.active, layer.width));
  ctx.restore();
  if (animation) {
    ctx.save();
    ctx.globalAlpha = layer.opacity * progress;
    if (animation.enhanced) {
      const { el } = animation;
      const cx = el.x + el.w / 2;
      const cy = el.y + el.h / 2;
      const zoom = 0.93 + 0.07 * progress;
      ctx.translate(cx, cy);
      ctx.scale(zoom, zoom);
      ctx.translate(-cx, -cy);
    }
    drawMathPicture(ctx, animation.el, animation.image);
    ctx.restore();
    return;
  }
  const pad = layer.width / 2 + 7 / cam.zoom;
  ctx.save();
  ctx.lineWidth = 1.5 / cam.zoom;
  ctx.strokeStyle = '#3273f5';
  ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom]);
  ctx.strokeRect(x0 - pad, y0 - pad, x1 - x0 + pad * 2, y1 - y0 + pad * 2);
  ctx.restore();
}
