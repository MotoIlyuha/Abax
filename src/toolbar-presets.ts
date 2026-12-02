import { pickTool, presetKind, selectPreset, state, type StyleValue } from './state';
import { toolDef, toolUsesColor, type ToolbarGroup } from './toolbar';
import { appendToolbarPresetSlots } from './toolbar-group-grid';
import type { ToolId } from './types';

export const WIDTH_MIN = 0.5;
export const WIDTH_MAX = 14;

/** Индикатор «цвет + толщина» как в Miro: кружок, внутри точка текущего цвета, её размер — толщина. */
export function styleIndicator(withWidth: boolean, style: StyleValue = state.style): HTMLElement {
  const ring = document.createElement('i');
  ring.className = 'style-ind';
  ring.appendChild(document.createElement('b'));
  paintStyleIndicator(ring, withWidth, style);
  return ring;
}

function paintStyleIndicator(ring: HTMLElement, withWidth: boolean, style: StyleValue = state.style): void {
  const dot = ring.firstElementChild as HTMLElement;
  // у элементов толщина бывает больше максимума слайдера — точка не должна вылезать из кольца
  const frac = Math.max(0, Math.min(1, (style.width - WIDTH_MIN) / (WIDTH_MAX - WIDTH_MIN)));
  const d = withWidth ? Math.round(7 + frac * 9) : 14;
  dot.style.width = `${d}px`;
  dot.style.height = `${d}px`;
  dot.style.background = style.color;
  dot.style.opacity = String(style.opacity ?? 1);
}

export function createToolbarPresets(
  toolbarGroup: (id: string) => ToolbarGroup | undefined,
  toggleStyle: (groupId: string | undefined) => void,
) {
  function renderPresets(host: HTMLElement, slots: number, groupId?: string): void {
    const container = appendToolbarPresetSlots(host, slots, (index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tool style-btn';
      button.dataset.preset = String(index);
      button.append(styleIndicator(true));
      button.addEventListener('click', () => {
        const tool = presetTool(groupId);
        if (!tool) return;
        if (state.tool !== tool) pickTool(tool, document.getElementById('btn-' + groupId) ?? undefined);
        if (slots !== 1 && state.presets[presetKind(tool)].active !== index) {
          selectPreset(index);
          return;
        }
        toggleStyle(groupId);
      });
      return button;
    });
    if (groupId) container.dataset.presetGroup = groupId;
    syncPresetGroup(container);
  }

  function presetTool(groupId: string | undefined): ToolId | undefined {
    if (!groupId) return toolUsesColor(state.tool) ? state.tool : undefined;
    const tools = toolbarGroup(groupId)?.tools ?? [];
    return tools.includes(state.tool) && toolUsesColor(state.tool) ? state.tool : tools.find(toolUsesColor);
  }

  function syncPresetGroup(container: HTMLElement): void {
    const tool = presetTool(container.dataset.presetGroup);
    container.hidden = !tool;
    const separator = container.previousElementSibling as HTMLElement;
    separator.hidden = !tool;
    if (!tool) return;
    const kind = presetKind(tool);
    const set = state.presets[kind];
    const slots = container.childElementCount;
    for (const button of container.querySelectorAll<HTMLButtonElement>('.style-btn')) {
      const index = slots === 1 ? set.active : Number(button.dataset.preset);
      const preset = set.list[index];
      const active = index === set.active;
      button.hidden = !preset;
      button.classList.toggle('current', slots > 1 && active && !!preset);
      if (active && preset) button.dataset.ctx = 'style';
      else delete button.dataset.ctx;
      const title =
        set.list.length === 1 || slots === 1
          ? 'Цвет и толщина'
          : toolDef(tool).title + ': пресет ' + (index + 1) + (active ? ' - цвет и толщина' : '');
      if (button.dataset.tip !== title && button.title !== title) button.title = title;
      button.setAttribute('aria-label', title);
      if (preset)
        paintStyleIndicator(
          button.querySelector<HTMLElement>('.style-ind')!,
          kind !== 'laser',
          active && state.tool === tool ? state.style : preset,
        );
    }
  }

  return { renderPresets, presetTool, syncPresetGroup };
}
