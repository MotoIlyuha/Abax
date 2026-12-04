import { hitPlanePoint, planePointViewport, pointCoordinates, POINT_KINDS } from './coordinate-plane-point-render';
import { planePlaybackSnapshot } from './coordinate-plane-playback';
import { state } from './state';
import type { Camera, CoordinatePlaneEl, Element } from './types';
import type { GraphPoint } from './math/graph-significant-points';

interface Position {
  x: number;
  y: number;
}

export function createPlanePointTooltip(
  canvas: HTMLCanvasElement,
  enabled: () => boolean,
  topAt: (x: number, y: number) => Element | null,
) {
  const parent = canvas.parentElement!;
  const tooltip = document.createElement('div');
  const label = document.createElement('div');
  const coords = document.createElement('div');
  tooltip.className = 'plane-point-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  tooltip.append(label, coords);
  parent.append(tooltip);
  let hover: Position | undefined;
  let tap: { pointerId: number; position: Position; camera: Camera } | undefined;
  let pinned: { position: Position; camera: Camera } | undefined;
  let displayed: GraphPoint | undefined;
  let scene: readonly Element[] | undefined;
  let planes: CoordinatePlaneEl[] = [];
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

  function show(point: GraphPoint, pos: Position, w: number, h: number): void {
    if (point !== displayed) {
      displayed = point;
      label.textContent = point.kinds.map((kind) => POINT_KINDS[kind]).join(' · ');
      coords.textContent = pointCoordinates(point);
    }
    tooltip.hidden = false;
    const left = Math.max(4, Math.min(pos.x + 12, w - tooltip.offsetWidth - 4));
    let top = pos.y - tooltip.offsetHeight - 24;
    if (top < 4) top = Math.max(4, Math.min(pos.y + 24, h - tooltip.offsetHeight - 4));
    tooltip.style.left = left + 'px';
    tooltip.style.top = top + 'px';
  }

  function update(cam: Camera, w: number, h: number, elements: readonly Element[]): void {
    previous = { cam, w, h };
    if (pinned && !sameCamera(pinned.camera, cam)) pinned = undefined;
    if (scene !== elements) {
      scene = elements;
      planes = elements.filter(
        (el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && !!el.significantPoints,
      );
    }
    const pos = pinned?.position ?? hover;
    if (!pos || !enabled() || pos.x < 0 || pos.y < 0 || pos.x >= w || pos.y >= h) {
      hide();
      return;
    }
    const x = cam.x + pos.x / cam.zoom;
    const y = cam.y + pos.y / cam.zoom;
    for (const plane of planes) {
      if (x < plane.x || y < plane.y || x > plane.x + plane.w || y > plane.y + plane.h) continue;
      const view = planePointViewport(plane, cam, w, h);
      const marker = hitPlanePoint(
        planePlaybackSnapshot(plane, state.pageId),
        view,
        cam.zoom,
        x - plane.x,
        y - plane.y,
        !!pinned,
      );
      if (marker && topAt(x, y) === plane) {
        show(
          marker.point,
          { x: (plane.x + marker.x - cam.x) * cam.zoom, y: (plane.y + marker.y - cam.y) * cam.zoom },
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
    if (Math.hypot(position.x - tap.position.x, position.y - tap.position.y) <= 6)
      pinned = { position, camera: tap.camera };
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
