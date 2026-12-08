import { cursorCss } from './cursors';
import { COMMENT_TOOL_PATHS, ERASER_PATHS, ERASER_TIP } from './icons';
import { myCursorId } from './profile';
import { STAMP_PATHS } from './reaction-stamp';
import type { ToolId } from './types';

/** Курсор объектного ластика — его иконка; белая подложка видна и на тёмном, стирает кончик. */
const ERASER_CURSOR = (() => {
  const paths = ERASER_PATHS.map((d) => `<path d="${d}"/>`).join('');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
    `<g fill="#fff" stroke="#fff" stroke-width="4">${paths}</g><g stroke="#1f2329" stroke-width="1.8">${paths}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${ERASER_TIP.x} ${ERASER_TIP.y}, crosshair`;
})();
const COMMENT_CURSOR = (() => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
    `<g stroke="#fff" stroke-width="4">${COMMENT_TOOL_PATHS}</g><g stroke="#1f2329" stroke-width="1.8">${COMMENT_TOOL_PATHS}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 4 20, crosshair`;
})();
const CURSORS: Record<ToolId, string> = {
  table: 'crosshair',
  comment: COMMENT_CURSOR,
  reactionStamp: stampCursor(),
  select: 'default',
  pen: 'crosshair',
  highlighter: 'crosshair',
  eraser: ERASER_CURSOR,
  partEraser: 'none',
  pan: 'grab',
  text: 'text',
  handwrittenMath: 'crosshair',
  coordinatePlane: 'crosshair',
  trigonometricCircle: 'crosshair',
  stikyNote: 'crosshair',
  task: 'default',
  spread: 'row-resize',
  rect: 'crosshair',
  ellipse: 'crosshair',
  triangle: 'crosshair',
  line: 'crosshair',
  arrow: 'crosshair',
  poly: 'crosshair',
  laser: 'none',
  fadePen: 'crosshair',
  flash: 'default',
  cube: 'crosshair',
  box: 'crosshair',
  prism: 'crosshair',
  pyramid: 'crosshair',
  truncPyramid: 'crosshair',
  cylinder: 'crosshair',
  cone: 'crosshair',
  truncCone: 'crosshair',
  sphere: 'crosshair',
};

function stampCursor(): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
    `<g stroke="#fff" stroke-width="4">${STAMP_PATHS}</g><g stroke="#1f2329" stroke-width="1.8">${STAMP_PATHS}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 20, crosshair`;
}
/** Курсор инструмента над холстом: у «Выделения» — персональный курсор пользователя (SPEC_NIGHT4 §4). */
export function cursorFor(tool: ToolId): string {
  return tool === 'select' ? cursorCss(myCursorId()) : CURSORS[tool];
}
