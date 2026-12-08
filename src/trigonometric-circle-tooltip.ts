import { mathPicture } from './renderer';
import { state } from './state';
import { evaluateTrigValues, type StandardAngleEntry, type TrigValueResult } from './trigonometric-circle-math';
import { trigPlaybackSnapshot } from './trigonometric-circle-playback';
import { hitTrigSignificantAngle } from './trigonometric-circle-render';
import type { Camera, Element, TrigonometricCircleEl, TrigonometricCircleValueFormat } from './types';

interface Position {
  x: number;
  y: number;
}

interface ShownMarker {
  circleId: string;
  entry: StandardAngleEntry;
  showValues: boolean;
  valueFormat: TrigonometricCircleValueFormat;
}

function appendMathOrText(host: HTMLElement, latex: string | null, plain: string, color = '#1f2329'): void {
  if (!latex) {
    host.textContent = plain;
    return;
  }
  host.textContent = plain;
  const pic = mathPicture(latex, color);
  if (pic.ready) {
    const img = pic.ready.image.cloneNode() as HTMLImageElement;
    img.className = 'trig-tip-math-img';
    img.alt = plain;
    img.draggable = false;
    host.textContent = '';
    host.append(img);
    return;
  }
  void pic.promise.then((ready) => {
    if (!host.isConnected || host.dataset.mathKey !== latex) return;
    const img = ready.image.cloneNode() as HTMLImageElement;
    img.className = 'trig-tip-math-img';
    img.alt = plain;
    img.draggable = false;
    host.textContent = '';
    host.append(img);
  });
  host.dataset.mathKey = latex;
}

export function createTrigCircleTooltip(
  canvas: HTMLCanvasElement,
  enabled: () => boolean,
  topAt: (x: number, y: number) => Element | null,
) {
  const parent = canvas.parentElement!;
  const tooltip = document.createElement('div');
  const header = document.createElement('div');
  const coords = document.createElement('div');
  const funcs = document.createElement('div');
  tooltip.className = 'trig-angle-tooltip';
  header.className = 'trig-tip-header';
  coords.className = 'trig-tip-coords';
  funcs.className = 'trig-tip-funcs';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  tooltip.append(header, coords, funcs);
  parent.append(tooltip);

  let hover: Position | undefined;
  let tap: { pointerId: number; position: Position; camera: Camera } | undefined;
  let pinned: { position: Position; camera: Camera } | undefined;
  let displayed: ShownMarker | undefined;
  let scene: readonly Element[] | undefined;
  let circles: TrigonometricCircleEl[] = [];
  let previous: { cam: Camera; w: number; h: number };

  function local(event: PointerEvent): Position {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function sameCamera(a: Camera, b: Camera): boolean {
    return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
  }

  function hide(): void {
    tooltip.hidden = true;
    displayed = undefined;
  }

  function fillContent(circle: TrigonometricCircleEl, entry: StandardAngleEntry): void {
    const showValues = circle.settings.showFunctionValues && circle.settings.valueFormat !== 'hidden';
    const valueFormat = circle.settings.valueFormat;
    if (
      displayed &&
      displayed.circleId === circle.id &&
      displayed.entry === entry &&
      displayed.showValues === showValues &&
      displayed.valueFormat === valueFormat
    ) {
      return;
    }
    displayed = { circleId: circle.id, entry, showValues, valueFormat };

    header.replaceChildren();
    const degEl = document.createElement('span');
    degEl.className = 'trig-tip-deg';
    degEl.textContent = entry.deg === 0 ? '0° / 360°' : `${entry.deg}°`;
    const sep = document.createElement('span');
    sep.className = 'trig-tip-sep';
    sep.textContent = ' · ';
    const radEl = document.createElement('span');
    radEl.className = 'trig-tip-rad';
    if (entry.deg === 0) {
      radEl.textContent = '0 / 2π';
    } else {
      appendMathOrText(radEl, entry.radLatex, entry.radPlain);
    }
    header.append(degEl, sep, radEl);

    const evals = evaluateTrigValues(entry.rad, valueFormat === 'decimal' ? 'decimal' : 'exact');
    coords.replaceChildren();
    const pPrefix = document.createElement('span');
    pPrefix.textContent = 'P';
    const pVal = document.createElement('span');
    pVal.className = 'trig-tip-coord-val';
    if (valueFormat === 'decimal') {
      pVal.textContent = `(${evals.cos.plain}; ${evals.sin.plain})`;
    } else {
      appendMathOrText(
        pVal,
        `\\left(${entry.cos.latex};\\;${entry.sin.latex}\\right)`,
        `(${entry.cos.plain}; ${entry.sin.plain})`,
      );
    }
    coords.append(pPrefix, pVal);

    funcs.replaceChildren();
    funcs.hidden = !showValues;
    if (showValues) {
      const items: readonly [string, TrigValueResult][] = [
        ['sin α', evals.sin],
        ['cos α', evals.cos],
        ['tg α', evals.tg],
        ['ctg α', evals.ctg],
      ];
      for (const [name, res] of items) {
        const row = document.createElement('div');
        row.className = 'trig-tip-func-row';
        const keySpan = document.createElement('span');
        keySpan.className = 'trig-tip-func-name';
        keySpan.textContent = `${name} = `;
        const valSpan = document.createElement('span');
        valSpan.className = 'trig-tip-func-val';
        if (res.kind === 'undefined') {
          valSpan.textContent = res.plain;
        } else {
          appendMathOrText(valSpan, res.kind === 'exact' ? res.latex : null, res.plain);
        }
        row.append(keySpan, valSpan);
        funcs.append(row);
      }
    }
  }

  function show(circle: TrigonometricCircleEl, entry: StandardAngleEntry, pos: Position, w: number, h: number): void {
    fillContent(circle, entry);
    tooltip.hidden = false;
    const left = Math.max(4, Math.min(pos.x + 14, w - tooltip.offsetWidth - 4));
    let top = pos.y - tooltip.offsetHeight - 16;
    if (top < 4) top = Math.max(4, Math.min(pos.y + 18, h - tooltip.offsetHeight - 4));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function update(cam: Camera, w: number, h: number, elements: readonly Element[]): void {
    previous = { cam, w, h };
    if (pinned && !sameCamera(pinned.camera, cam)) pinned = undefined;
    if (scene !== elements) {
      scene = elements;
      circles = elements.filter(
        (el): el is TrigonometricCircleEl => el.type === 'trigonometricCircle' && el.settings.showSignificantAngles,
      );
    }
    const pos = pinned?.position ?? hover;
    if (!pos || !enabled() || pos.x < 0 || pos.y < 0 || pos.x >= w || pos.y >= h) {
      hide();
      return;
    }
    const x = cam.x + pos.x / cam.zoom;
    const y = cam.y + pos.y / cam.zoom;
    for (let i = circles.length - 1; i >= 0; i--) {
      const base = circles[i];
      const circle = trigPlaybackSnapshot(base, state.pageId);
      if (x < circle.x || y < circle.y || x > circle.x + circle.w || y > circle.y + circle.h) continue;
      const hit = hitTrigSignificantAngle(circle, cam.zoom, x - circle.x, y - circle.y, !!pinned);
      if (hit && topAt(x, y) === base) {
        show(
          circle,
          hit.entry,
          { x: (circle.x + hit.x - cam.x) * cam.zoom, y: (circle.y + hit.y - cam.y) * cam.zoom },
          w,
          h,
        );
        return;
      }
    }
    hide();
  }

  function refresh(): void {
    if (previous && scene) update(previous.cam, previous.w, previous.h, scene);
  }

  canvas.addEventListener('pointermove', (event) => {
    const position = local(event);
    if (event.pointerType === 'touch') {
      if (tap && Math.hypot(position.x - tap.position.x, position.y - tap.position.y) > 6) tap = undefined;
    } else {
      hover = event.buttons ? undefined : position;
      pinned = undefined;
      refresh();
    }
  });
  document.addEventListener(
    'pointerdown',
    (event) => {
      pinned = hover = undefined;
      hide();
      if (event.target !== canvas || event.pointerType !== 'touch' || !event.isPrimary || !previous) {
        tap = undefined;
        return;
      }
      tap = { pointerId: event.pointerId, position: local(event), camera: { ...previous.cam } };
    },
    { capture: true },
  );
  canvas.addEventListener('pointerup', (event) => {
    if (!tap || tap.pointerId !== event.pointerId || !previous) return;
    const position = local(event);
    if (Math.hypot(position.x - tap.position.x, position.y - tap.position.y) <= 6) {
      pinned = { position, camera: tap.camera };
    }
    tap = undefined;
    refresh();
  });
  canvas.addEventListener('pointercancel', () => {
    tap = pinned = undefined;
    hide();
  });
  canvas.addEventListener('pointerleave', () => {
    hover = undefined;
    if (!pinned) hide();
  });
  canvas.addEventListener(
    'wheel',
    () => {
      pinned = undefined;
      hide();
    },
    { passive: true },
  );
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      pinned = hover = undefined;
      hide();
    }
  });

  return { update };
}
