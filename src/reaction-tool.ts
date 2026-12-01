import { createUserAvatar } from './avatar';
import { fallbackColor } from './note-people';
import { reactionStamps, type ReactionStampKind } from './reaction-stamp';
import type { Camera, ReactionStampEl } from './types';

const STAMP_SIZE_PX = 64;
const MAX_TILT = Math.PI / 15;
const EDGE = 8;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Point { x: number; y: number }

function icon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('preserveAspectRatio', 'none');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('stroke', '#fff');
  path.setAttribute('stroke-width', '2.4');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('paint-order', 'stroke');
  svg.append(path);
  return { svg, path };
}

export function initReactionTool(canvas: HTMLCanvasElement, onPick: () => void) {
  const wrap = canvas.parentElement!;
  const palette = document.createElement('div');
  palette.className = 'reaction-palette';
  palette.setAttribute('role', 'group');
  palette.setAttribute('aria-label', 'Реакции');
  palette.hidden = true;
  const grip = document.createElement('div');
  grip.className = 'reaction-palette-grip';
  grip.title = 'Перетащить панель реакций';
  palette.append(grip);

  const preview = document.createElement('div');
  preview.className = 'reaction-preview';
  preview.hidden = true;
  const ghost = icon();
  preview.append(ghost.svg);
  const author = document.createElement('div');
  author.className = 'reaction-author';
  author.setAttribute('role', 'tooltip');
  author.hidden = true;
  wrap.append(preview, author, palette);

  let choice: { stamp: ReactionStampKind; rot: number } | null = null;
  let shownAuthor: ReactionStampEl | null = null;
  let pinned: Point | null = null;
  let drag: { pointerId: number; x: number; y: number } | null = null;
  const buttons = new Map<ReactionStampKind, HTMLButtonElement>();

  for (const [stamp, entry] of reactionStamps) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = entry.label;
    button.setAttribute('aria-label', entry.label);
    button.setAttribute('aria-pressed', 'false');
    const art = icon();
    art.path.setAttribute('d', entry.path);
    art.path.setAttribute('fill', entry.color);
    button.append(art.svg);
    button.addEventListener('click', () => {
      choice = { stamp, rot: (Math.random() * 2 - 1) * MAX_TILT };
      ghost.path.setAttribute('d', entry.path);
      ghost.path.setAttribute('fill', entry.color);
      for (const [id, control] of buttons) control.setAttribute('aria-pressed', String(id === stamp));
      onPick();
    });
    buttons.set(stamp, button);
    palette.append(button);
  }

  function positionPalette() {
    if (palette.hidden) return;
    const area = wrap.getBoundingClientRect();
    const w = palette.offsetWidth;
    const h = palette.offsetHeight;
    let point = pinned;
    if (!point) {
      const toolbar = document.getElementById('toolbar')!;
      const bar = toolbar.getBoundingClientRect();
      const anchor = (toolbar.querySelector('[data-tool="reactionStamp"], [data-tools~="reactionStamp"]') ?? toolbar)
        .getBoundingClientRect();
      const side = toolbar.dataset.pos;
      point = side === 'top' || side === 'bottom'
        ? { x: anchor.left + (anchor.width - w) / 2 - area.left, y: (side === 'top' ? bar.bottom + EDGE : bar.top - h - EDGE) - area.top }
        : { x: (side === 'right' ? bar.left - w - EDGE : bar.right + EDGE) - area.left, y: anchor.top + (anchor.height - h) / 2 - area.top };
    }
    palette.style.left = Math.max(EDGE, Math.min(point.x, area.width - w - EDGE)) + 'px';
    palette.style.top = Math.max(EDGE, Math.min(point.y, area.height - h - EDGE)) + 'px';
  }

  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    const rect = palette.getBoundingClientRect();
    drag = { pointerId: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top };
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', e => {
    if (drag?.pointerId !== e.pointerId) return;
    const area = wrap.getBoundingClientRect();
    pinned = { x: e.clientX - area.left - drag.x, y: e.clientY - area.top - drag.y };
    positionPalette();
    pinned = { x: palette.offsetLeft, y: palette.offsetTop };
  });
  grip.addEventListener('lostpointercapture', () => { drag = null; });

  function showPalette(visible: boolean) {
    palette.hidden = !visible;
    positionPalette();
  }

  function showPreview(point: Point | null) {
    preview.hidden = !point || !choice;
    if (!point || !choice) return;
    preview.style.left = point.x + 'px';
    preview.style.top = point.y + 'px';
    preview.style.width = preview.style.height = STAMP_SIZE_PX + 'px';
    preview.style.transform = `translate(-50%, -50%) rotate(${choice.rot}rad)`;
  }

  function showAuthor(el: ReactionStampEl | null, point: Point | null) {
    author.hidden = !el || !point;
    if (!el || !point) return;
    if (el !== shownAuthor) {
      shownAuthor = el;
      const avatar = createUserAvatar({
        name: el.authorName, avatar: el.authorAvatar,
        bg: fallbackColor(el.authorName), fg: '#fff', status: 'online',
      });
      avatar.tabIndex = -1;
      avatar.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'reaction-author-name';
      name.textContent = el.authorName;
      author.replaceChildren(avatar, name);
    }
    author.style.left = Math.max(EDGE, Math.min(point.x + 14, wrap.clientWidth - author.offsetWidth - EDGE)) + 'px';
    author.style.top = (point.y + 20 + author.offsetHeight <= wrap.clientHeight - EDGE
      ? point.y + 20 : Math.max(EDGE, point.y - author.offsetHeight - 10)) + 'px';
  }

  function stampAt(point: Point, camera: Camera) {
    if (!choice) return null;
    const size = STAMP_SIZE_PX / camera.zoom;
    const placed = {
      ...choice, w: size, h: size,
      x: camera.x + point.x / camera.zoom - size / 2,
      y: camera.y + point.y / camera.zoom - size / 2,
    };
    choice = { ...choice, rot: (Math.random() * 2 - 1) * MAX_TILT };
    showPreview(null);
    return placed;
  }

  return { showPalette, showPreview, showAuthor, stampAt, hasChoice: () => choice !== null };
}
