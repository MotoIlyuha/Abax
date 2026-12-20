import type { MathPicture } from './math/typeset';
import {
  STANDARD_ANGLES,
  TRIG_BACKGROUND,
  clipLineToBox,
  clipSegmentToBox,
  evaluateTrigValues,
  formatAngleDisplay,
  trigCircleCenter,
  trigCircleRadius,
  trigMathToLocal,
  type StandardAngleEntry,
  type TrigFuncName,
  type TrigValueResult,
} from './trigonometric-circle-math';
import type { TrigonometricCircleEl } from './types';

interface Viewport {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type MathPictureGetter = (latex: string, color: string) => MathPicture | undefined;

function isDarkColor(hex: string): boolean {
  const raw = hex.startsWith('#') ? hex.slice(1) : hex;
  const full = raw.length === 3 ? raw.replace(/./g, (d) => d + d) : raw;
  const r = Number.parseInt(full.slice(0, 2), 16) || 0;
  const g = Number.parseInt(full.slice(2, 4), 16) || 0;
  const b = Number.parseInt(full.slice(4, 6), 16) || 0;
  return r * 0.2126 + g * 0.7152 + b * 0.0722 < 135;
}

export function trigCircleColors(circle: TrigonometricCircleEl) {
  const s = circle.settings;
  const bg = s.backgroundColor ?? TRIG_BACKGROUND;
  const dark = isDarkColor(bg);
  return {
    dark,
    bg,
    circle: s.circleColor ?? (dark ? '#e5e9f2' : '#242b36'),
    axis: s.axisColor ?? (dark ? '#d0d8e6' : '#354256'),
    grid: s.gridColor ?? (dark ? '#64768d' : '#a9bbd1'),
    text: dark ? '#e5e9f2' : '#1f2329',
    mutedText: dark ? '#a6b3c6' : '#5d6572',
    radius: s.radiusColor ?? '#235ccc',
    sin: s.sinColor ?? '#b33468',
    cos: s.cosColor ?? '#147959',
    tg: s.tgColor ?? '#a65308',
    ctg: s.ctgColor ?? '#7047a8',
    cardBg: dark ? 'rgba(30, 34, 42, 0.9)' : 'rgba(255, 255, 255, 0.94)',
    cardBorder: dark ? 'rgba(229, 233, 242, 0.22)' : '#d2dae5',
  };
}

function boxesOverlap(a: LabelBox, b: LabelBox, pad = 0): boolean {
  return a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;
}

function clampBox(box: LabelBox, w: number, h: number, margin: number): LabelBox {
  return {
    ...box,
    x: Math.max(margin, Math.min(w - box.w - margin, box.x)),
    y: Math.max(margin, Math.min(h - box.h - margin, box.y)),
  };
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dx: number,
  dy: number,
  size: number,
): void {
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - ux * size - uy * size * 0.42, y - uy * size + ux * size * 0.42);
  ctx.lineTo(x - ux * size + uy * size * 0.42, y - uy * size - ux * size * 0.42);
  ctx.closePath();
  ctx.fill();
}

function drawEdgeChevron(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dx: number,
  dy: number,
  size: number,
): void {
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.beginPath();
  ctx.moveTo(x - ux * size - uy * size * 0.5, y - uy * size + ux * size * 0.5);
  ctx.lineTo(x, y);
  ctx.lineTo(x - ux * size + uy * size * 0.5, y - uy * size - ux * size * 0.5);
  ctx.stroke();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  box: LabelBox,
  radius: number,
  bg: string,
  border: string,
  lineWidth: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, radius);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([]);
  ctx.stroke();
  ctx.restore();
}

function mathRenderHeight(latex: string | null | undefined, baseH: number): number {
  if (!latex || latex.includes('\\frac')) return baseH;
  if (latex.includes('\\sqrt')) return baseH * 0.82;
  return baseH * 0.62;
}

function drawMathOrText(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  latex: string | null,
  plain: string,
  color: string,
  pictureOf?: MathPictureGetter,
  align: 'left' | 'center' = 'left',
): number {
  const pic = latex && pictureOf ? pictureOf(latex, color) : undefined;
  if (pic) {
    const w = h * pic.ratio;
    const drawX = align === 'center' ? x - w / 2 : x;
    ctx.drawImage(pic.image, drawX, y - h / 2, w, h);
    return w;
  }
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  ctx.fillText(plain, x, y);
  return ctx.measureText(plain).width;
}

/** Перечень пар (latex, color) MathJax, используемых этим элементом (для предзагрузки в PNG-экспорте). */
export function trigRequiredMathKeys(circle: TrigonometricCircleEl): [string, string][] {
  const s = circle.settings;
  const colors = trigCircleColors(circle);
  const out: [string, string][] = [];
  const push = (latex: string | null | undefined, color: string) => {
    if (latex && /^#[\da-f]{6}$/i.test(color)) out.push([latex, color]);
  };
  if (s.showSignificantAngles && (s.significantAngleFormat === 'rad' || s.significantAngleFormat === 'both')) {
    for (const entry of STANDARD_ANGLES) {
      if (entry.deg === 0) continue;
      push(entry.radLatex, colors.axis);
    }
  }
  const angleInfo = formatAngleDisplay(circle.angle, s.unit);
  if (s.showAngleLabel && s.unit === 'rad') {
    push(angleInfo.radLatex, colors.radius);
  }
  const evals = evaluateTrigValues(circle.angle, s.valueFormat);
  if (s.showPointCoords && s.valueFormat === 'exact') {
    if (evals.cos.kind === 'exact' && evals.sin.kind === 'exact') {
      push(`\\left(${evals.cos.latex};\\;${evals.sin.latex}\\right)`, colors.text);
    }
  }
  if (s.showFunctionValues && s.valueFormat !== 'hidden') {
    const list: [boolean, TrigValueResult, string][] = [
      [s.showSin, evals.sin, colors.sin],
      [s.showCos, evals.cos, colors.cos],
      [s.showTg, evals.tg, colors.tg],
      [s.showCtg, evals.ctg, colors.ctg],
    ];
    for (const [enabled, val, fnColor] of list) {
      if (!enabled || val.kind === 'undefined') continue;
      if (val.kind === 'exact') {
        push(val.latex, colors.text);
        push(val.latex, fnColor);
      }
    }
  }
  return out;
}

/** Проверка попадания курсора в интерактивную точку P (в локальных координатах ТО). */
export function hitTrigPointP(
  circle: TrigonometricCircleEl,
  zoom: number,
  localX: number,
  localY: number,
  touch = false,
): boolean {
  const p = trigMathToLocal(circle, { x: Math.cos(circle.angle), y: Math.sin(circle.angle) });
  const tol = (touch ? 22 : 14) / Math.max(0.1, zoom);
  return Math.hypot(localX - p.x, localY - p.y) <= tol;
}

/** Проверка попадания курсора в маркер стандартного угла (в локальных координатах ТО). */
export function hitTrigSignificantAngle(
  circle: TrigonometricCircleEl,
  zoom: number,
  localX: number,
  localY: number,
  touch = false,
): { entry: StandardAngleEntry; x: number; y: number } | null {
  if (!circle.settings.showSignificantAngles) return null;
  const rPx = trigCircleRadius(circle) * zoom;
  if (rPx < 24) return null;
  const tol = (touch ? 18 : 11) / Math.max(0.1, zoom);
  let best: { entry: StandardAngleEntry; x: number; y: number; dist: number } | null = null;
  for (const entry of STANDARD_ANGLES) {
    const pt = trigMathToLocal(circle, { x: entry.cos.numeric, y: entry.sin.numeric });
    const dist = Math.hypot(localX - pt.x, localY - pt.y);
    if (dist <= tol && (!best || dist < best.dist)) {
      best = { entry, x: pt.x, y: pt.y, dist };
    }
  }
  return best ? { entry: best.entry, x: best.x, y: best.y } : null;
}

export function drawTrigonometricCircle(
  ctx: CanvasRenderingContext2D,
  circle: TrigonometricCircleEl,
  zoom: number,
  view?: Viewport,
  pictureOf?: MathPictureGetter,
  activePointHighlight = false,
): void {
  const { x, y, w, h, angle, settings: s } = circle;
  if (!Number.isFinite(zoom) || zoom <= 0 || !(w > 0 && h > 0)) return;
  const bounds = view ?? { x0: x, y0: y, x1: x + w, y1: y + h };
  if (bounds.x1 < x || bounds.x0 > x + w || bounds.y1 < y || bounds.y0 > y + h) return;

  const u = 1 / zoom;
  const R = trigCircleRadius(circle);
  const { x: cx, y: cy } = trigCircleCenter(circle);
  const rPx = R * zoom;
  const colors = trigCircleColors(circle);
  const placedBoxes: LabelBox[] = [];

  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();

  // Фон
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  // 1. Сетка
  if (s.showGrid && R > 12 * u) {
    const stepMath = rPx >= 90 ? 0.5 : 1;
    const stepPx = R * stepMath;
    ctx.save();
    ctx.globalAlpha *= 0.42;
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = Math.max(0.75 * u, 0.5);
    ctx.beginPath();
    for (let k = Math.ceil(-cx / stepPx); k <= Math.floor((w - cx) / stepPx); k++) {
      if (k === 0 && s.showAxes) continue;
      const gx = cx + k * stepPx;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    }
    for (let k = Math.ceil(-cy / stepPx); k <= Math.floor((h - cy) / stepPx); k++) {
      if (k === 0 && s.showAxes) continue;
      const gy = cy + k * stepPx;
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 2. Номера четвертей
  if (s.showQuadrants && rPx >= 52) {
    ctx.save();
    ctx.fillStyle = colors.mutedText;
    ctx.globalAlpha *= 0.4;
    const fontSize = Math.min(18 * u, Math.max(10 * u, R * 0.16));
    ctx.font = `600 ${fontSize}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const qDist = R * 0.56;
    const quads: readonly [string, number, number][] = [
      ['I', cx + qDist, cy - qDist],
      ['II', cx - qDist, cy - qDist],
      ['III', cx - qDist, cy + qDist],
      ['IV', cx + qDist, cy + qDist],
    ];
    for (const [label, qx, qy] of quads) {
      ctx.fillText(label, qx, qy);
    }
    ctx.restore();
  }

  // 3. Координатные оси + стрелки и обозначения осей
  if (s.showAxes) {
    ctx.save();
    ctx.strokeStyle = colors.axis;
    ctx.fillStyle = colors.axis;
    ctx.lineWidth = Math.max(1.3 * u, 0.8);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(w, cy);
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, h);
    // Деления 1 и -1 на осях
    const tick = 3.5 * u;
    ctx.moveTo(cx + R, cy - tick);
    ctx.lineTo(cx + R, cy + tick);
    ctx.moveTo(cx - R, cy - tick);
    ctx.lineTo(cx - R, cy + tick);
    ctx.moveTo(cx - tick, cy - R);
    ctx.lineTo(cx + tick, cy - R);
    ctx.moveTo(cx - tick, cy + R);
    ctx.lineTo(cx + tick, cy + R);
    ctx.stroke();

    // Начало координат
    ctx.beginPath();
    ctx.arc(cx, cy, 2.3 * u, 0, Math.PI * 2);
    ctx.fill();

    if (s.showAxisArrowsAndLabels && Math.min(w, h) > 36 * u) {
      drawArrowhead(ctx, w - 2 * u, cy, 1, 0, 8 * u);
      drawArrowhead(ctx, cx, 2 * u, 0, -1, 8 * u);

      const fontSize = Math.min(12.5 * u, Math.max(9.5 * u, R * 0.12));
      ctx.font = `italic 600 ${fontSize}px Georgia, "Times New Roman", serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('x', w - 15 * u, cy + 12 * u);
      ctx.fillText('y', cx + 9 * u, 13 * u);

      ctx.font = `500 ${11 * u}px "Segoe UI", system-ui, sans-serif`;
      // Сдвигаем единичные метки от линии окружности и потенциальных меток значимых углов
      const unitOffset = s.showSignificantAngles ? 12 * u : 10 * u;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      if (!s.showSignificantAngles) {
        ctx.fillText('1', cx + R + 7 * u, cy + 5 * u);
        ctx.fillText('−1', cx - R - 9 * u, cy + 5 * u);
      } else {
        ctx.fillText('1', cx + R - unitOffset * 0.7, cy + 5 * u);
        ctx.fillText('−1', cx - R + unitOffset * 0.9, cy + 5 * u);
      }
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      if (!s.showSignificantAngles) {
        ctx.fillText('1', cx - 6 * u, cy - R - 8 * u);
        ctx.fillText('−1', cx - 6 * u, cy + R + 8 * u);
      } else {
        ctx.fillText('1', cx - 6 * u, cy - R + unitOffset * 0.7);
        ctx.fillText('−1', cx - 6 * u, cy + R - unitOffset * 0.7);
      }
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('O', cx - 5 * u, cy + 4 * u);
    }
    ctx.restore();
  }

  // 4. Единичная окружность
  ctx.save();
  ctx.strokeStyle = colors.circle;
  ctx.lineWidth = Math.max(1.8 * u, 1.2);
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const evals = evaluateTrigValues(angle, s.valueFormat);
  const cosA = evals.cosNum;
  const sinA = evals.sinNum;
  const px = cx + cosA * R;
  const py = cy - sinA * R;

  // 5. Прямоугольный треугольник
  if (s.showRightTriangle && R > 18 * u) {
    ctx.save();
    ctx.fillStyle = colors.radius;
    ctx.globalAlpha *= 0.1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(px, cy);
    ctx.lineTo(px, py);
    ctx.closePath();
    ctx.fill();
    if (Math.abs(cosA) > 0.15 && Math.abs(sinA) > 0.15) {
      const sq = Math.min(9 * u, Math.abs(cosA) * R * 0.45, Math.abs(sinA) * R * 0.45);
      const sx = cosA >= 0 ? -sq : sq;
      const sy = sinA >= 0 ? -sq : sq;
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = colors.axis;
      ctx.lineWidth = Math.max(1 * u, 0.7);
      ctx.beginPath();
      ctx.moveTo(px + sx, cy);
      ctx.lineTo(px + sx, cy + sy);
      ctx.lineTo(px, cy + sy);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Вычисление положений для функций (до дуги и точки P, чтобы точка была поверх)
  const tgLineX = cx + R;
  const ctgLineY = cy - R;
  const tgPointY = evals.tgNum !== null ? cy - evals.tgNum * R : null;
  const ctgPointX = evals.ctgNum !== null ? cx + evals.ctgNum * R : null;

  // 6. Линии и проекции тригонометрических функций
  if (s.showFunctionProjections) {
    // Прямая, содержащая радиус-вектор (для tg и/или ctg)
    if (s.showTg || s.showCtg) {
      ctx.save();
      ctx.strokeStyle = colors.axis;
      ctx.globalAlpha *= 0.48;
      ctx.lineWidth = Math.max(1.1 * u, 0.7);
      ctx.setLineDash([4 * u, 4 * u]);
      const secant = clipLineToBox(cx, cy, cosA, -sinA, w, h);
      if (secant) {
        ctx.beginPath();
        ctx.moveTo(secant.x0, secant.y0);
        ctx.lineTo(secant.x1, secant.y1);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Линия тангенсов x = 1
    if (s.showTg) {
      ctx.save();
      ctx.strokeStyle = colors.tg;
      ctx.globalAlpha *= 0.4;
      ctx.lineWidth = Math.max(1.1 * u, 0.7);
      ctx.setLineDash([4 * u, 3 * u]);
      ctx.beginPath();
      ctx.moveTo(tgLineX, 0);
      ctx.lineTo(tgLineX, h);
      ctx.stroke();
      ctx.restore();

      if (tgPointY !== null && Number.isFinite(tgPointY)) {
        const clipped = clipSegmentToBox(tgLineX, cy, tgLineX, tgPointY, w, h);
        if (clipped) {
          ctx.save();
          ctx.strokeStyle = colors.tg;
          ctx.fillStyle = colors.tg;
          ctx.lineWidth = Math.max(3.2 * u, 2);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(clipped.x0, clipped.y0);
          ctx.lineTo(clipped.x1, clipped.y1);
          ctx.stroke();
          if (clipped.endClipped) {
            drawEdgeChevron(ctx, clipped.x1, clipped.y1, 0, tgPointY < cy ? -1 : 1, 6 * u);
          } else {
            ctx.beginPath();
            ctx.arc(tgLineX, tgPointY, 3.6 * u, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }

    // Линия котангенсов y = 1
    if (s.showCtg) {
      ctx.save();
      ctx.strokeStyle = colors.ctg;
      ctx.globalAlpha *= 0.4;
      ctx.lineWidth = Math.max(1.1 * u, 0.7);
      ctx.setLineDash([4 * u, 3 * u]);
      ctx.beginPath();
      ctx.moveTo(0, ctgLineY);
      ctx.lineTo(w, ctgLineY);
      ctx.stroke();
      ctx.restore();

      if (ctgPointX !== null && Number.isFinite(ctgPointX)) {
        const clipped = clipSegmentToBox(cx, ctgLineY, ctgPointX, ctgLineY, w, h);
        if (clipped) {
          ctx.save();
          ctx.strokeStyle = colors.ctg;
          ctx.fillStyle = colors.ctg;
          ctx.lineWidth = Math.max(3.2 * u, 2);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(clipped.x0, clipped.y0);
          ctx.lineTo(clipped.x1, clipped.y1);
          ctx.stroke();
          if (clipped.endClipped) {
            drawEdgeChevron(ctx, clipped.x1, clipped.y1, ctgPointX > cx ? 1 : -1, 0, 6 * u);
          } else {
            ctx.beginPath();
            ctx.arc(ctgPointX, ctgLineY, 3.6 * u, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }

    // Косинус на оси X
    if (s.showCos) {
      ctx.save();
      ctx.strokeStyle = colors.cos;
      ctx.globalAlpha *= 0.55;
      ctx.lineWidth = Math.max(1.2 * u, 0.8);
      ctx.setLineDash([4 * u, 3 * u]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, cy);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = colors.cos;
      ctx.fillStyle = colors.cos;
      ctx.lineWidth = Math.max(3.4 * u, 2);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(px, cy);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, cy, 3.6 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Синус на оси Y
    if (s.showSin) {
      ctx.save();
      ctx.strokeStyle = colors.sin;
      ctx.globalAlpha *= 0.55;
      ctx.lineWidth = Math.max(1.2 * u, 0.8);
      ctx.setLineDash([4 * u, 3 * u]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(cx, py);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = colors.sin;
      ctx.fillStyle = colors.sin;
      ctx.lineWidth = Math.max(3.4 * u, 2);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, py);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, py, 3.6 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 7. Дуга угла / спираль нескольких оборотов
  if (s.showAngleArc && Math.abs(angle) > 1e-4) {
    const absAngle = Math.abs(angle);
    const fullTurns = absAngle / (2 * Math.PI);
    const baseArcR = Math.min(R * 0.28, Math.max(13 * u, R * 0.22));
    ctx.save();
    ctx.strokeStyle = colors.radius;
    ctx.fillStyle = colors.radius;

    if (fullTurns <= 1 + 1e-6) {
      // Обычный сектор и дуга
      ctx.save();
      ctx.globalAlpha *= 0.09;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, baseArcR, 0, -angle, angle > 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.lineWidth = Math.max(1.7 * u, 1.1);
      ctx.beginPath();
      ctx.arc(cx, cy, baseArcR, 0, -angle, angle > 0);
      ctx.stroke();

      if (absAngle > 0.22) {
        const endX = cx + Math.cos(angle) * baseArcR;
        const endY = cy - Math.sin(angle) * baseArcR;
        const dir = angle >= 0 ? 1 : -1;
        drawArrowhead(ctx, endX, endY, -Math.sin(angle) * dir, -Math.cos(angle) * dir, 6 * u);
      }
    } else {
      // Спираль Архимеда без нагромождения: показываем до 3 последних оборотов
      const visibleTurns = Math.min(fullTurns, 3);
      const visibleSpan = visibleTurns * 2 * Math.PI;
      const startR = R * 0.14;
      const endR = Math.min(R * 0.42, startR + visibleTurns * R * 0.085);
      const steps = Math.max(48, Math.round(visibleTurns * 56));
      const sign = angle >= 0 ? 1 : -1;
      const startAngle = angle - sign * visibleSpan;

      ctx.lineWidth = Math.max(1.5 * u, 1.0);
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const a = startAngle + sign * visibleSpan * t;
        const r = startR + (endR - startR) * t;
        const sx = cx + Math.cos(a) * r;
        const sy = cy - Math.sin(a) * r;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();

      const tipX = cx + Math.cos(angle) * endR;
      const tipY = cy - Math.sin(angle) * endR;
      drawArrowhead(ctx, tipX, tipY, -Math.sin(angle) * sign, -Math.cos(angle) * sign, 6.2 * u);
    }
    ctx.restore();
  }

  // 8. Значимые углы
  if (s.showSignificantAngles && rPx >= 28) {
    const showAll = rPx >= 70;
    const showSecondary = s.significantAngleFormat === 'both' && rPx >= 115;
    const showDeg = s.significantAngleFormat === 'deg' || s.significantAngleFormat === 'both';
    const showRad = s.significantAngleFormat === 'rad' || s.significantAngleFormat === 'both';

    ctx.save();
    for (const entry of STANDARD_ANGLES) {
      if (!showAll && entry.deg % 45 !== 0) continue;
      const c = entry.cos.numeric;
      const sn = entry.sin.numeric;
      const mx = cx + c * R;
      const my = cy - sn * R;

      // Засечка и маркер на окружности
      ctx.strokeStyle = colors.axis;
      ctx.lineWidth = Math.max(1 * u, 0.7);
      ctx.beginPath();
      ctx.moveTo(cx + c * (R - 3 * u), cy - sn * (R - 3 * u));
      ctx.lineTo(cx + c * (R + 3 * u), cy - sn * (R + 3 * u));
      ctx.stroke();

      ctx.fillStyle = colors.bg;
      ctx.strokeStyle = colors.axis;
      ctx.lineWidth = Math.max(1.3 * u, 0.9);
      ctx.beginPath();
      ctx.arc(mx, my, 2.8 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Подписи снаружи окружности
      const outPad = entry.deg % 90 === 0 ? 18 * u : 19 * u;
      let lx = cx + c * (R + outPad);
      let ly = cy - sn * (R + outPad);
      if (entry.deg === 0 || entry.deg === 180) ly -= 11 * u;

      const degStr = entry.deg === 0 ? '0°' : `${entry.deg}°`;
      if (s.significantAngleFormat === 'deg' || (s.significantAngleFormat === 'both' && !showSecondary)) {
        ctx.font = `500 ${10.5 * u}px "Segoe UI", system-ui, sans-serif`;
        const tw = ctx.measureText(degStr).width;
        if (entry.deg === 0) lx = cx + R + Math.max(18 * u, tw / 2 + 7 * u);
        else if (entry.deg === 180) lx = cx - R - Math.max(18 * u, tw / 2 + 7 * u);
        else if (entry.deg === 90 || entry.deg === 270) lx = cx + Math.max(14 * u, tw / 2 + 7 * u);
        const box = clampBox({ x: lx - tw / 2, y: ly - 7 * u, w: tw, h: 14 * u }, w, h, 4 * u);
        if (!placedBoxes.some((b) => boxesOverlap(b, box, 2 * u))) {
          ctx.fillStyle = colors.mutedText;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(degStr, box.x + box.w / 2, box.y + box.h / 2);
          placedBoxes.push(box);
        }
      } else if (showRad && entry.deg === 0) {
        ctx.font = `500 ${10.5 * u}px "Segoe UI", system-ui, sans-serif`;
        const text = showSecondary ? '0° / 0' : '0';
        const tw = ctx.measureText(text).width;
        lx = cx + R + Math.max(18 * u, tw / 2 + 7 * u);
        const box = clampBox({ x: lx - tw / 2, y: ly - 7 * u, w: tw, h: 14 * u }, w, h, 4 * u);
        if (!placedBoxes.some((b) => boxesOverlap(b, box, 2 * u))) {
          ctx.fillStyle = colors.mutedText;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, box.x + box.w / 2, box.y + box.h / 2);
          placedBoxes.push(box);
        }
      } else if (showRad) {
        const mathH = mathRenderHeight(entry.radLatex, 14.5 * u);
        const pic = pictureOf ? pictureOf(entry.radLatex, colors.axis) : undefined;
        const mathW = pic ? mathH * pic.ratio : ctx.measureText(entry.radPlain).width;
        ctx.font = `500 ${10 * u}px "Segoe UI", system-ui, sans-serif`;
        const degW = showSecondary && showDeg ? ctx.measureText(degStr).width + 4 * u : 0;
        const totalW = mathW + degW;
        const totalH = Math.max(mathH, 14 * u);
        if (entry.deg === 180) lx = cx - R - Math.max(18 * u, totalW / 2 + 8 * u);
        else if (entry.deg === 90 || entry.deg === 270) lx = cx + Math.max(14 * u, totalW / 2 + 8 * u);
        const box = clampBox({ x: lx - totalW / 2, y: ly - totalH / 2, w: totalW, h: totalH }, w, h, 4 * u);
        if (!placedBoxes.some((b) => boxesOverlap(b, box, 2 * u))) {
          let curX = box.x;
          if (showSecondary && showDeg) {
            ctx.fillStyle = colors.mutedText;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(degStr, curX, box.y + box.h / 2);
            curX += degW;
          }
          drawMathOrText(
            ctx,
            curX,
            box.y + box.h / 2,
            mathH,
            entry.radLatex,
            entry.radPlain,
            colors.axis,
            pictureOf,
            'left',
          );
          placedBoxes.push(box);
        }
      }
    }
    ctx.restore();
  }

  // 9. Обозначение текущего угла α
  const angleInfo = formatAngleDisplay(angle, s.unit);
  if (s.showAngleLabel && rPx >= 32) {
    ctx.save();
    let labelAngle = Math.abs(angle) < 0.08 ? 0.32 : Math.abs(angle) > Math.PI * 1.9 ? angle - 0.35 : angle / 2;
    const nearestAxis = Math.round(labelAngle / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(labelAngle - nearestAxis) < 0.16) {
      labelAngle += labelAngle >= nearestAxis ? 0.24 : -0.24;
    }
    const isMultiTurn = Math.abs(angleInfo.turns) >= 1;
    const labelR = isMultiTurn ? Math.min(R * 0.56, R * 0.44 + 18 * u) : Math.min(R * 0.46, Math.max(24 * u, R * 0.36));
    const ax = cx + Math.cos(labelAngle) * labelR;
    const ay = cy - Math.sin(labelAngle) * labelR;

    const mathH = mathRenderHeight(angleInfo.primaryLatex, 14.5 * u);
    ctx.font = `600 ${11.5 * u}px "Segoe UI", system-ui, sans-serif`;
    const pic = angleInfo.primaryLatex && pictureOf ? pictureOf(angleInfo.primaryLatex, colors.radius) : undefined;
    const labelW = pic ? mathH * pic.ratio : ctx.measureText(angleInfo.primaryText).width;
    const box = clampBox(
      { x: ax - (labelW + 10 * u) / 2, y: ay - 9.5 * u, w: labelW + 10 * u, h: 19 * u },
      w,
      h,
      4 * u,
    );
    drawPill(ctx, box, 6 * u, colors.cardBg, colors.cardBorder, Math.max(0.8 * u, 0.5));
    drawMathOrText(
      ctx,
      box.x + box.w / 2,
      box.y + box.h / 2,
      mathH,
      angleInfo.primaryLatex,
      angleInfo.primaryText,
      colors.radius,
      pictureOf,
      'center',
    );
    placedBoxes.push(box);
    ctx.restore();
  }

  // 10. Радиус-вектор
  if (s.showRadiusVector) {
    ctx.save();
    ctx.strokeStyle = colors.radius;
    ctx.lineWidth = Math.max(2.4 * u, 1.5);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(px, py);
    ctx.stroke();
    ctx.restore();
  }

  // 11. Интерактивная точка P и координаты
  if (s.showPoint) {
    ctx.save();
    if (activePointHighlight) {
      ctx.fillStyle = colors.radius;
      ctx.globalAlpha *= 0.22;
      ctx.beginPath();
      ctx.arc(px, py, 11 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = colors.radius;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2.2 * u, 1.4);
    ctx.beginPath();
    ctx.arc(px, py, 5.5 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Буква P (если не показываем развёрнутые координаты P(x; y))
    if (!s.showPointCoords || s.valueFormat === 'hidden') {
      ctx.font = `italic 700 ${13 * u}px Georgia, "Times New Roman", serif`;
      const pOff = 15 * u;
      const lx = px + cosA * pOff;
      const ly = py - sinA * pOff;
      const box = clampBox({ x: lx - 6 * u, y: ly - 7 * u, w: 12 * u, h: 14 * u }, w, h, 4 * u);
      if (!placedBoxes.some((b) => boxesOverlap(b, box, 1 * u))) {
        ctx.fillStyle = colors.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('P', box.x + box.w / 2, box.y + box.h / 2);
        placedBoxes.push(box);
      }
    }
    ctx.restore();
  }

  if (s.showPointCoords && s.valueFormat !== 'hidden' && rPx >= 42) {
    ctx.save();
    const coordLatex =
      s.valueFormat === 'exact' && evals.cos.kind === 'exact' && evals.sin.kind === 'exact'
        ? `\\left(${evals.cos.latex};\\;${evals.sin.latex}\\right)`
        : null;
    const coordPlain = `(${evals.cos.plain}; ${evals.sin.plain})`;
    const mathH = mathRenderHeight(coordLatex, 15 * u);
    ctx.font = `600 ${11 * u}px "Segoe UI", system-ui, sans-serif`;
    const prefixW = ctx.measureText('P').width + 2 * u;
    const pic = coordLatex && pictureOf ? pictureOf(coordLatex, colors.text) : undefined;
    const valW = pic ? mathH * pic.ratio : ctx.measureText(coordPlain).width;
    const boxW = prefixW + valW + 12 * u;
    const boxH = Math.max(20 * u, mathH + 5 * u);
    const outDist = 20 * u;
    const anchorX = px + cosA * outDist;
    const anchorY = py - sinA * outDist;
    const box = clampBox({ x: anchorX - boxW / 2, y: anchorY - boxH / 2, w: boxW, h: boxH }, w, h, 6 * u);
    drawPill(ctx, box, 7 * u, colors.cardBg, colors.cardBorder, Math.max(0.8 * u, 0.5));
    ctx.fillStyle = colors.radius;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', box.x + 6 * u, box.y + box.h / 2);
    drawMathOrText(
      ctx,
      box.x + 6 * u + prefixW,
      box.y + box.h / 2,
      mathH,
      coordLatex,
      coordPlain,
      colors.text,
      pictureOf,
      'left',
    );
    placedBoxes.push(box);
    ctx.restore();
  }

  // 12. Значения тригонометрических функций на холсте (Авто / Карточка / На чертеже / Карточка и метки)
  const activeFuncs: readonly {
    name: TrigFuncName;
    label: string;
    enabled: boolean;
    color: string;
    value: TrigValueResult;
  }[] = [
    { name: 'sin', label: 'sin α', enabled: s.showSin, color: colors.sin, value: evals.sin },
    { name: 'cos', label: 'cos α', enabled: s.showCos, color: colors.cos, value: evals.cos },
    { name: 'tg', label: 'tg α', enabled: s.showTg, color: colors.tg, value: evals.tg },
    { name: 'ctg', label: 'ctg α', enabled: s.showCtg, color: colors.ctg, value: evals.ctg },
  ];
  const visibleFuncs = activeFuncs.filter((f) => f.enabled);

  if (s.showFunctionValues && s.valueFormat !== 'hidden' && visibleFuncs.length > 0 && rPx >= 26) {
    const mode = s.valuePlacement === 'auto' ? (rPx < 105 ? 'card' : 'both') : s.valuePlacement;

    // Угловая карточка (верхний левый угол, свободный от кнопок управления)
    if (mode === 'card' || mode === 'both') {
      ctx.save();
      const rowH = 21 * u;
      const padX = 8 * u;
      const padY = 6 * u;
      const baseMathH = 14.5 * u;
      ctx.font = `600 ${11.5 * u}px "Segoe UI", system-ui, sans-serif`;
      let maxRowW = 0;
      const measured = visibleFuncs.map((fn) => {
        const prefix = `${fn.label} = `;
        const prefixW = ctx.measureText(prefix).width;
        if (fn.value.kind === 'undefined') {
          const vw = ctx.measureText(fn.value.plain).width;
          maxRowW = Math.max(maxRowW, prefixW + vw);
          return { fn, prefix, prefixW, vw, mathH: baseMathH, latex: null as string | null, plain: fn.value.plain };
        }
        const latex = fn.value.kind === 'exact' ? fn.value.latex : null;
        const mathH = mathRenderHeight(latex, baseMathH);
        const pic = latex && pictureOf ? pictureOf(latex, colors.text) : undefined;
        const vw = pic ? mathH * pic.ratio : ctx.measureText(fn.value.plain).width;
        maxRowW = Math.max(maxRowW, prefixW + vw);
        return { fn, prefix, prefixW, vw, mathH, latex, plain: fn.value.plain };
      });
      const cardW = Math.min(w - 16 * u, padX * 2 + 12 * u + maxRowW);
      const cardH = padY * 2 + visibleFuncs.length * rowH;
      const cardBox: LabelBox = { x: 8 * u, y: 8 * u, w: cardW, h: cardH };
      drawPill(ctx, cardBox, 8 * u, colors.cardBg, colors.cardBorder, Math.max(0.9 * u, 0.5));
      placedBoxes.push(cardBox);

      measured.forEach(({ fn, prefix, prefixW, mathH, latex, plain }, idx) => {
        const ry = cardBox.y + padY + (idx + 0.5) * rowH;
        ctx.fillStyle = fn.color;
        ctx.beginPath();
        ctx.arc(cardBox.x + padX + 3.5 * u, ry, 3.2 * u, 0, Math.PI * 2);
        ctx.fill();

        const tx = cardBox.x + padX + 11 * u;
        ctx.fillStyle = fn.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = `600 ${11.5 * u}px "Segoe UI", system-ui, sans-serif`;
        ctx.fillText(prefix, tx, ry);

        const valColor = fn.value.kind === 'undefined' ? colors.mutedText : colors.text;
        drawMathOrText(ctx, tx + prefixW, ry, mathH, latex, plain, valColor, pictureOf, 'left');
      });
      ctx.restore();
    }

    // Метки на чертеже (в режиме 'both' — краткие имена, в режиме 'inline' — полные значения)
    if (mode === 'both' || mode === 'inline') {
      ctx.save();
      const fullMode = mode === 'inline';
      const mathH = 14 * u;
      ctx.font = `600 ${11 * u}px "Segoe UI", system-ui, sans-serif`;

      const placeSegmentTag = (
        fnName: TrigFuncName,
        val: TrigValueResult,
        color: string,
        sx: number,
        sy: number,
        minLenOk: boolean,
      ) => {
        if (!minLenOk && !(fullMode && val.kind === 'undefined')) return;
        const shortText = fnName;
        let boxW = 0;
        let boxH = 17 * u;
        let prefix = '';
        let prefixW = 0;
        let latex: string | null = null;
        let plain = '';
        let inlineMathH = mathH;

        if (!fullMode) {
          boxW = ctx.measureText(shortText).width + 10 * u;
        } else if (val.kind === 'undefined') {
          plain = `${fnName} α: не определён`;
          boxW = ctx.measureText(plain).width + 12 * u;
        } else {
          prefix = `${fnName} α = `;
          prefixW = ctx.measureText(prefix).width;
          latex = val.kind === 'exact' ? val.latex : null;
          plain = val.plain;
          inlineMathH = mathRenderHeight(latex, mathH);
          const pic = latex && pictureOf ? pictureOf(latex, color) : undefined;
          const vw = pic ? inlineMathH * pic.ratio : ctx.measureText(plain).width;
          boxW = prefixW + vw + 12 * u;
          boxH = Math.max(18 * u, inlineMathH + 4 * u);
        }

        const box = clampBox({ x: sx - boxW / 2, y: sy - boxH / 2, w: boxW, h: boxH }, w, h, 5 * u);
        if (placedBoxes.some((b) => boxesOverlap(b, box, 3 * u))) return;
        drawPill(ctx, box, 6 * u, colors.cardBg, color, Math.max(0.9 * u, 0.6));
        if (!fullMode) {
          ctx.fillStyle = color;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(shortText, box.x + box.w / 2, box.y + box.h / 2);
        } else if (val.kind === 'undefined') {
          ctx.fillStyle = colors.mutedText;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(plain, box.x + box.w / 2, box.y + box.h / 2);
        } else {
          ctx.fillStyle = color;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(prefix, box.x + 6 * u, box.y + box.h / 2);
          drawMathOrText(
            ctx,
            box.x + 6 * u + prefixW,
            box.y + box.h / 2,
            inlineMathH,
            latex,
            plain,
            color,
            pictureOf,
            'left',
          );
        }
        placedBoxes.push(box);
      };

      if (s.showSin) {
        const lenPx = Math.abs(sinA) * rPx;
        placeSegmentTag('sin', evals.sin, colors.sin, cx + (cosA >= 0 ? -24 * u : 24 * u), (cy + py) / 2, lenPx >= 24);
      }
      if (s.showCos) {
        const lenPx = Math.abs(cosA) * rPx;
        placeSegmentTag('cos', evals.cos, colors.cos, (cx + px) / 2, cy + (sinA >= 0 ? 18 * u : -18 * u), lenPx >= 24);
      }
      if (s.showTg) {
        if (tgPointY !== null && Number.isFinite(tgPointY)) {
          const clipped = clipSegmentToBox(tgLineX, cy, tgLineX, tgPointY, w, h);
          const midY = clipped ? (clipped.y0 + clipped.y1) / 2 : cy;
          const lenPx = clipped ? Math.abs(clipped.y1 - clipped.y0) * zoom : 0;
          placeSegmentTag('tg', evals.tg, colors.tg, tgLineX + 26 * u, midY, lenPx >= 24);
        } else {
          placeSegmentTag('tg', evals.tg, colors.tg, tgLineX - 18 * u, cy - 28 * u, false);
        }
      }
      if (s.showCtg) {
        if (ctgPointX !== null && Number.isFinite(ctgPointX)) {
          const clipped = clipSegmentToBox(cx, ctgLineY, ctgPointX, ctgLineY, w, h);
          const midX = clipped ? (clipped.x0 + clipped.x1) / 2 : cx;
          const lenPx = clipped ? Math.abs(clipped.x1 - clipped.x0) * zoom : 0;
          placeSegmentTag('ctg', evals.ctg, colors.ctg, midX, ctgLineY - 18 * u, lenPx >= 24);
        } else {
          placeSegmentTag('ctg', evals.ctg, colors.ctg, cx + 28 * u, ctgLineY - 18 * u, false);
        }
      }
      ctx.restore();
    }
  }

  // 13. Внешняя рамка палитры (внутренняя обводка аналогично КП)
  if (circle.color && (circle.width ?? 0) > 0) {
    ctx.strokeStyle = circle.color;
    ctx.lineWidth = circle.width! * 2;
    ctx.setLineDash([]);
    ctx.strokeRect(0, 0, w, h);
  }

  ctx.restore();
}
