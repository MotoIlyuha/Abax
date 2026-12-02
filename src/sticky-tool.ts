import type { ToolId } from './types';

// «Залипающий» инструмент: удержание кнопки инструмента включает режим массового
// добавления — после каждой фигуры, тела или ломаной инструмент остаётся включённым (и новый
// объект не выделяется). Режим живёт только в памяти и снимается выбором любого другого инструмента:
// state.setTool вызывает clearStickyTool при смене инструмента.

let sticky: ToolId | null = null;

/** Инструмент, включённый в режиме массового добавления, или null. */
export function stickyTool(): ToolId | null {
  return sticky;
}

export function setStickyTool(tool: ToolId): void {
  sticky = tool;
}

export function clearStickyTool(): void {
  sticky = null;
}

export const SERIES_HINT = 'Удерживайте кнопку инструмента, чтобы рисовать серию';

export function supportsSeries(tool: ToolId): boolean {
  return [
    'rect', 'ellipse', 'triangle', 'line', 'arrow', 'poly',
    'cube', 'box', 'prism', 'pyramid', 'truncPyramid', 'cylinder', 'cone', 'truncCone', 'sphere',
  ].includes(tool);
}

/** Удержание отменяется при начале перетаскивания или отпускании указателя. */
export function bindSeriesHold(button: HTMLButtonElement, activate: () => boolean): void {
  let fired = false;
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    fired = false;
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    const timer = window.setTimeout(() => {
      controller.abort();
      fired = button.isConnected && activate();
    }, 500);
    const cancel = () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    window.addEventListener('pointermove', move => {
      if (move.pointerId === event.pointerId && Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) > 5) cancel();
    }, options);
    for (const type of ['pointerup', 'pointercancel'] as const) {
      window.addEventListener(type, end => {
        if (end.pointerId === event.pointerId) cancel();
      }, options);
    }
    window.addEventListener('blur', cancel, { signal: controller.signal });
  });
  button.addEventListener('contextmenu', event => {
    if (event instanceof PointerEvent && event.pointerType === 'touch') event.preventDefault();
  });
  button.addEventListener('click', event => {
    if (!fired || event.detail === 0) return;
    fired = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
