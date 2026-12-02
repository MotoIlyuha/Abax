import { groupColumns, groupPresets, toolbarGroupRows, type ToolbarGroup } from './toolbar';
import type { ToolId } from './types';

/** Общая сетка группы для доски и предпросмотра в настройках. */
export function createToolbarGroupGrid(
  group: ToolbarGroup,
  renderTool: (tool: ToolId) => HTMLElement,
  renderPresets: (host: HTMLElement, slots: number) => void,
): HTMLElement {
  const grid = document.createElement('div');
  grid.className = 'toolbar-group-grid';
  const columns = groupColumns(group);
  const slots = groupPresets(group);
  grid.style.setProperty('--group-columns', String(columns));
  grid.style.setProperty('--group-preset-slots', String(slots));
  let toolsAfterDivider = 0;
  for (const row of toolbarGroupRows(group)) {
    if (row.type === 'tool') {
      toolsAfterDivider++;
      grid.append(renderTool(row.id));
    } else {
      toolsAfterDivider = 0;
      const separator = document.createElement('div');
      separator.className = 'toolbar-group-divider';
      separator.setAttribute('role', 'separator');
      grid.append(separator);
    }
  }
  if (slots) {
    const toolsInLastRow = toolsAfterDivider % columns;
    if (toolsInLastRow && columns - toolsInLastRow >= slots) grid.dataset.presetsSide = 'right';
    renderPresets(grid, slots);
  }
  return grid;
}

/** Одинаковая последовательность пресетов и разделителя на доске и в превью. */
export function appendToolbarPresetSlots(
  host: HTMLElement,
  count: number,
  render: (index: number) => HTMLElement,
  preview = false,
): HTMLElement {
  const divider = document.createElement('div');
  divider.className = (preview ? 'tbe-pv-sep' : 'vsep') + ' style-sep';
  divider.setAttribute('role', 'separator');
  const controls = document.createElement('div');
  controls.className = preview ? 'style-group' : 'tool-group style-group';
  for (let index = 0; index < count; index++) controls.append(render(index));
  host.append(divider, controls);
  return controls;
}
