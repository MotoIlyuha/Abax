import { ICONS } from './icons';
import { el } from './toolbar-editor-dom';
import { appendToolbarPresetSlots, createToolbarGroupGrid } from './toolbar-group-grid';
import { createToolbarIsland, enableIslandScroll, toolbarIslands } from './toolbar-layout';
import { toolDef, toolTip, type ToolbarConfig, type ToolbarGroup } from './toolbar';
import type { ToolId } from './types';

export function createToolbarEditorPreview(
  root: HTMLElement,
  groupById: (id: string) => ToolbarGroup | undefined,
  onLayout: () => void,
) {
  const panel = el('aside', 'tbe-preview');
  panel.setAttribute('aria-label', 'Предпросмотр панели инструментов');
  const surface = el('div', 'tbe-preview-surface');
  const islandsHost = el('div', 'tbe-preview-islands');
  const handle = previewResizeHandle();
  surface.append(islandsHost);
  panel.append(surface, handle);
  let stopPreviewIslands: (() => void)[] = [];
  let previewGroup: string | null = null;
  let previewPopover: HTMLElement | null = null;
  let previewLimit: number | null = null;

  function disconnectPreviewIslands(): void {
    for (const stop of stopPreviewIslands) stop();
    stopPreviewIslands = [];
  }

  function groupTrigger(groupId: string): HTMLElement | null {
    return panel.querySelector<HTMLElement>('[data-preview-group="' + groupId + '"]');
  }

  function selectGroup(id: string | null, reveal = false): void {
    previewGroup = id;
    updateGroupPreview(reveal);
  }

  function renderToolbar(cfg: ToolbarConfig): void {
    const host = islandsHost;
    const offsets = [...host.querySelectorAll('.toolbar-island-content')].map((island) => island.scrollTop);
    disconnectPreviewIslands();
    host.replaceChildren();
    const islands = toolbarIslands(cfg);
    if (!islands.length && cfg.presets) islands.push([]);
    for (const [index, items] of islands.entries()) {
      const island = createToolbarIsland();
      const content = island.firstElementChild as HTMLElement;
      for (const item of items) {
        if (item === 'separator') content.append(el('span', 'tbe-pv-sep'));
        else if (item.type === 'tool') content.append(previewTool(item.id));
        else content.append(previewTrigger(item));
      }
      if (index === 0) appendPreviewPresets(content, cfg.presets ?? 0);
      for (const control of content.querySelectorAll('.tbe-pv-btn')) control.classList.add('tool');
      host.append(island);
      if (content.querySelectorAll('.tool').length > 3) {
        island.classList.add('can-scroll');
        stopPreviewIslands.push(enableIslandScroll(island));
      }
      content.scrollTop = offsets[index] ?? 0;
    }
    if (!islands.length) host.append(el('span', 'tbe-pv-empty', 'Панель пуста'));
    updateGroupPreview();
  }

  function heightBounds(): { min: number; max: number } {
    const extra = panel.querySelector<HTMLElement>('.tbe-preview-extra');
    const extraHeight = extra ? extra.offsetHeight + 6 : 0;
    const max = Math.max(24, Math.floor(panel.clientHeight - 44 - extraHeight));
    const islands = [...surface.querySelectorAll<HTMLElement>('.toolbar-island')];
    const minimum = islands.reduce(
      (sum, island) => sum + (island.classList.contains('can-scroll') ? 48 : island.offsetHeight),
      Math.max(0, islands.length - 1) * 6,
    );
    return { min: Math.min(max, Math.max(64, minimum)), max };
  }

  function syncPreviewHeight(): void {
    const { min, max } = heightBounds();
    const height = Math.round(Math.max(min, Math.min(previewLimit ?? max, max)));
    surface.style.height = height + 'px';
    handle.setAttribute('aria-valuemin', String(min));
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(height));
    handle.setAttribute('aria-valuetext', height + ' пикселей');
  }

  function previewResizeHandle(): HTMLButtonElement {
    const grip = el('button', 'tbe-resize-preview');
    grip.type = 'button';
    grip.setAttribute('role', 'slider');
    grip.setAttribute('aria-label', 'Доступная высота панели инструментов');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.title = 'Перетащите, чтобы изменить доступную высоту панели';
    let start: { id: number; y: number; height: number } | null = null;
    grip.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      start = { id: event.pointerId, y: event.clientY, height: surface.offsetHeight };
      grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener('pointermove', (event) => {
      if (!start || event.pointerId !== start.id) return;
      resizePreview(start.height + event.clientY - start.y);
    });
    grip.addEventListener('lostpointercapture', () => {
      start = null;
    });
    return grip;
  }

  function resizePreview(height: number): void {
    const { min, max } = heightBounds();
    previewLimit = Math.max(min, Math.min(height, max));
    syncPreviewHeight();
    onLayout();
  }

  function previewTrigger(group: ToolbarGroup): HTMLButtonElement {
    const button = el('button', 'tbe-pv-btn group');
    button.type = 'button';
    button.title = group.name;
    button.setAttribute('aria-label', group.name);
    button.dataset.previewGroup = group.id;
    button.innerHTML = group.tools.length ? toolDef(group.tools[0]).icon : ICONS.folder;
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      selectGroup(previewGroup === group.id ? null : group.id);
    });
    return button;
  }

  function updateGroupPreview(revealTrigger = false): void {
    previewPopover?.remove();
    previewPopover = null;
    panel.querySelector('.tbe-preview-extra')?.remove();
    const group = previewGroup ? groupById(previewGroup) : undefined;
    for (const trigger of panel.querySelectorAll('[data-preview-group]')) {
      trigger.setAttribute('aria-expanded', String((trigger as HTMLElement).dataset.previewGroup === group?.id));
    }
    if (!group) {
      syncPreviewHeight();
      return;
    }
    let trigger = groupTrigger(group.id);
    if (!trigger) {
      const extra = el('div', 'tbe-preview-extra tbe-pv-island');
      trigger = previewTrigger(group);
      trigger.setAttribute('aria-expanded', 'true');
      extra.append(trigger);
      panel.append(extra);
    }
    if (revealTrigger) trigger.scrollIntoView({ block: 'nearest' });
    const popover = el('div', 'tbe-pv-popover');
    popover.setAttribute('role', 'region');
    popover.setAttribute('aria-label', 'Предпросмотр группы «' + group.name + '»');
    const grid = createToolbarGroupGrid(group, previewTool, appendPreviewPresets);
    grid.classList.add('tbe-pv-group');
    if (!grid.childElementCount) grid.append(el('span', 'tbe-pv-empty', 'Группа пуста'));
    popover.append(grid);
    root.append(popover);
    previewPopover = popover;
    syncPreviewHeight();
    onLayout();
  }

  function previewTool(id: ToolId): HTMLElement {
    const tool = el('span', 'tbe-pv-btn');
    tool.innerHTML = toolDef(id).icon;
    tool.title = toolTip(id);
    return tool;
  }

  function appendPreviewPresets(host: HTMLElement, count: number): void {
    if (!count) return;
    appendToolbarPresetSlots(
      host,
      count,
      (index) => {
        const indicator = el('span', 'tbe-pv-btn');
        indicator.innerHTML = '<i class="style-ind"><b></b></i>';
        indicator.title = count === 1 ? 'Цвет и толщина' : 'Пресет ' + (index + 1);
        return indicator;
      },
      true,
    );
  }

  return {
    el: panel,
    get groupId() {
      return previewGroup;
    },
    get popover() {
      return previewPopover;
    },
    get anchor() {
      return previewGroup ? groupTrigger(previewGroup) : null;
    },
    selectGroup,
    renderToolbar,
    refreshGroup: updateGroupPreview,
    syncHeight: syncPreviewHeight,
    renameGroup(group: ToolbarGroup) {
      const trigger = groupTrigger(group.id);
      if (trigger) {
        trigger.setAttribute('aria-label', group.name);
        trigger.title = group.name;
        if (trigger.dataset.tip) trigger.dataset.tip = group.name;
      }
      if (previewGroup === group.id) updateGroupPreview();
    },
    onKey(event: KeyboardEvent): boolean {
      if (event.target !== handle) return false;
      const { min, max } = heightBounds();
      if (event.key === 'ArrowUp') resizePreview(surface.offsetHeight + 16);
      else if (event.key === 'ArrowDown') resizePreview(surface.offsetHeight - 16);
      else if (event.key === 'Home') resizePreview(min);
      else if (event.key === 'End') resizePreview(max);
      else return false;
      return true;
    },
    dispose() {
      disconnectPreviewIslands();
      previewPopover?.remove();
    },
  };
}
