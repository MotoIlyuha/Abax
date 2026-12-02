// Раздел «Панель инструментов» окна настроек: порядок кнопок перетаскиванием,
// именованные группы, скрытие с панели и горячие клавиши.
// Перетаскивание — на pointer-событиях: одинаково работает мышью, пером и пальцем.

import type { ToolId } from './types';
import type { SectionView } from './settings-dialog';
import { GRIP_ICON, ICONS } from './icons';
import { createToolbarEditorDrag, type ToolbarEditorDrop } from './toolbar-editor-drag';
import { createToolbarEditorPreview } from './toolbar-editor-preview';
import { el } from './toolbar-editor-dom';
import { createNumberStepper } from './number-stepper';
import { attachOverlayScroll, type OverlayScroll } from './overlay-scroll';
import { macKeys } from './hotkeys';
import { professionalPreferences } from './pro-tools-preferences';
import {
  type EntryRef, type ToolbarConfig, type ToolbarGroup, type ToolbarList, type ToolbarRow, type ToolbarDivider,
  GROUP_NAME_MAX, groupColumns, groupMaxColumns, groupPresets, groupSupportsPresets, addGroup, combineTools, defaultToolbar, keyLabel, keyProblem, moveEntry, nextGroupName,
  removeToolbarDivider, renameGroup, toolbarRows, setEntryHidden, setToolKey, setToolbarConfig, toolDef, toolbarConfig, ungroup, visibleToolbar,
} from './toolbar';

const HINT = 'Перетащите инструмент на другой - получится группа. Клик по клавише - назначить новую.';
function iconButton(className: string, icon: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `tbe-btn ${className}`);
  b.innerHTML = icon;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
}

export function renderToolbarEditor(host: HTMLElement, toolbarDetachSetting: () => HTMLElement): SectionView {
  const root = el('div', 'tbe');
  host.appendChild(root);
  let status = HINT;
  let statusError = false;
  /** Инструмент, которому сейчас назначают клавишу. */
  let capture: ToolId | null = null;
  /** Что сфокусировать после перерисовки (селектор внутри раздела). */
  let focusAfter: string | null = null;
  /** Группа, которую после перерисовки сразу переименовывают (только что созданная). */
  let renameAfter: string | null = null;
  /** Название группы в правке: поле стоит на месте текста. */
  let renaming: { groupId: string; input: HTMLInputElement; span: HTMLElement } | null = null;
  let settings: { id: string | null; trigger: HTMLButtonElement; panel: HTMLElement } | null = null;
  let scrolls: OverlayScroll[] = [];

  const groupById = (id: string) => [...toolbarConfig().items, ...toolbarConfig().hidden]
    .find((item): item is ToolbarGroup => item.type === 'group' && item.id === id);
  const destroyScrolls = () => {
    for (const scroll of scrolls) scroll.destroy();
    scrolls = [];
  };
  const preview = createToolbarEditorPreview(root, id => visibleToolbar().items
    .find((item): item is ToolbarGroup => item.type === 'group' && item.id === id) ?? groupById(id), positionOverlays);
  const drag = createToolbarEditorDrag(root, {
    start: () => closeSettingsMenu(false, true),
    drop: dropEntry,
    status: (message = HINT) => { if (status !== message || statusError) setStatus(message); },
    groupById,
  });
  root.addEventListener('scroll', positionOverlays, true);
  const resize = new ResizeObserver(() => {
    preview.syncHeight();
    positionOverlays();
  });
  resize.observe(root);

  function outsideSettings(event: PointerEvent): void {
    if (!settings || !(event.target instanceof Node)) return;
    if (settings.panel.contains(event.target) || settings.trigger.contains(event.target)
      || preview.el.contains(event.target)
      || preview.popover?.contains(event.target)) return;
    if (event.target instanceof Element) {
      if (event.target.closest('.tbe-add-divider, .tbe-resize-preview')) return;
      if (event.target.closest('.tbe-row, .tbe-group-head') && !event.target.closest('button, input')) return;
    }
    closeSettingsMenu();
  }
  document.addEventListener('pointerdown', outsideSettings, true);

  const commit = (next: ToolbarConfig) => {
    setToolbarConfig(next);
    draw();
  };

  function setStatus(text: string, error = false): void {
    status = text;
    statusError = error;
    const s = root.querySelector<HTMLElement>('.tbe-status');
    if (s) {
      s.textContent = text;
      s.classList.toggle('error', error);
    }
  }

  // ----- Отрисовка -----

  function draw(): void {
    finishRename(true);
    closeSettingsMenu();
    const scroll = [...root.querySelectorAll<HTMLElement>('.tbe-list')].map(l => l.scrollTop);
    destroyScrolls();
    root.replaceChildren();
    const cfg = toolbarConfig();

    const top = el('div', 'tbe-top');
    const add = action('Новая группа', 'tbe-add-group', ICONS.plus, () => {
      const result = addGroup(toolbarConfig(), nextGroupName(toolbarConfig()));
      renameAfter = result.group;
      setStatus('Назовите группу и перетащите в неё инструменты');
      commit(result.cfg);
    });
    const addSeparator = addDividerButton('Добавить разделитель', 'separator');
    const addIsland = addDividerButton('Добавить границу островка', 'island');
    const reset = action('Сбросить', 'tbe-reset', '', resetToolbar);
    top.append(add, addSeparator, addIsland, reset);

    const lists = el('div', 'tbe-cols');
    lists.append(column(cfg, 'items'), column(cfg, 'hidden'));
    const workspace = el('div', 'tbe-workspace');
    workspace.append(preview.el, lists);
    const st = el('div', 'tbe-status' + (statusError ? ' error' : ''), status);
    st.setAttribute('role', 'status');
    root.append(top);
    if (professionalPreferences()) {
      root.append(el('div', 'tbe-status', 'Состав профессионального островка меняется в боковой панели «Инструменты».'));
    }
    root.append(workspace, st);
    preview.renderToolbar(visibleToolbar(cfg));

    root.querySelectorAll<HTMLElement>('.tbe-list').forEach((l, i) => { l.scrollTop = scroll[i] ?? 0; });
    if (focusAfter) {
      const f = root.querySelector<HTMLElement>(focusAfter);
      focusAfter = null;
      f?.focus();
    }
    if (renameAfter) {
      const id = renameAfter;
      renameAfter = null;
      root.querySelector(`[data-group="${id}"]`)?.scrollIntoView({ block: 'nearest' });
      startRename(id);
    }
  }

  function action(label: string, className: string, icon: string, run: () => void): HTMLButtonElement {
    const button = el('button', ('sd-btn ' + className).trim());
    button.type = 'button';
    if (icon) {
      const image = el('span', 'tbe-action-icon');
      image.innerHTML = icon;
      button.append(image);
    }
    button.append(document.createTextNode(label));
    button.addEventListener('click', run);
    return button;
  }

  function resetToolbar(): void {
    if (!confirm('Вернуть панель инструментов и горячие клавиши по умолчанию?')) return;
    preview.selectGroup(null);
    setStatus('Панель инструментов сброшена');
    commit(defaultToolbar());
  }

  function withDivider(cfg: ToolbarConfig, type: ToolbarDivider['type']): ToolbarConfig {
    // Клик добавляет строку в конец. Граница появляется перед последним инструментом.
    const before = type === 'island' ? Math.max(0, cfg.items.length - 1) : cfg.items.length;
    return { ...cfg, dividers: [...cfg.dividers ?? [], { type, before }] };
  }

  function addDividerButton(label: string, type: ToolbarDivider['type']): HTMLButtonElement {
    const button = action(label, 'tbe-add-divider', '', () => {
      const next = withDivider(toolbarConfig(), type);
      focusAfter = '[data-divider="' + (next.dividers!.length - 1) + '"]:not([data-divider-group]) .tbe-remove';
      commit(next);
    });
    button.addEventListener('pointerdown', event => {
      drag.begin(event, { divider: toolbarConfig().dividers?.length ?? 0 }, button, type);
    });
    button.addEventListener('click', event => drag.consumeClick(button, event), true);
    return button;
  }

  function positionOverlays(): void {
    const bounds = root.getBoundingClientRect();
    const place = (panel: HTMLElement, x: number, y: number) => {
      panel.style.left = Math.max(0, Math.min(x - bounds.left, bounds.width - panel.offsetWidth)) + 'px';
      panel.style.top = Math.max(0, Math.min(y - bounds.top, bounds.height - panel.offsetHeight)) + 'px';
    };
    const previewPopover = preview.popover;
    const anchor = preview.anchor?.getBoundingClientRect();
    if (previewPopover && anchor) {
      previewPopover.style.maxHeight = '';
      previewPopover.style.maxWidth = '';
      place(previewPopover, anchor.right + 8, anchor.top);
    }
    if (!settings) return;
    const trigger = settings.trigger.getBoundingClientRect();
    const list = settings.trigger.closest('.tbe-list')?.getBoundingClientRect();
    if (list && (trigger.bottom < list.top || trigger.top > list.bottom)) { closeSettingsMenu(); return; }
    const panel = settings.panel;
    const x = trigger.right - panel.offsetWidth;
    const below = trigger.bottom + 5;
    const y = below + panel.offsetHeight <= bounds.bottom ? below : trigger.top - panel.offsetHeight - 5;
    place(panel, x, y);
    if (!previewPopover || !anchor) return;
    const menu = panel.getBoundingClientRect();
    const previewBounds = previewPopover.getBoundingClientRect();
    if (previewBounds.right <= menu.left || previewBounds.left >= menu.right || previewBounds.bottom <= menu.top || previewBounds.top >= menu.bottom) return;

    const beside = menu.left - anchor.right - 16;
    if (beside >= 80) {
      previewPopover.style.maxWidth = beside + 'px';
      place(previewPopover, anchor.right + 8, anchor.top);
    } else if (previewBounds.bottom + 8 + menu.height <= bounds.bottom) {
      place(panel, x, previewBounds.bottom + 8);
    } else if (previewBounds.top - 8 - menu.height >= bounds.top) {
      place(panel, x, previewBounds.top - 8 - menu.height);
    } else {
      previewPopover.style.maxHeight = Math.max(48, bounds.height - menu.height - 8) + 'px';
      place(previewPopover, anchor.right + 8, bounds.top);
      place(panel, x, bounds.top + previewPopover.offsetHeight + 8);
    }
  }

  function stepperRow(label: string, value: number, min: number, max: number, onChange: (value: number) => void): HTMLElement {
    const row = el('div', 'share-setting tbe-stepper-row');
    const name = el('span', 'share-setting-label', label);
    const stepper = createNumberStepper({
      label, value, values: Array.from({ length: max - min + 1 }, (_, index) => min + index),
      format: String, onChange,
    });
    row.append(name, stepper.el);
    return row;
  }

  function changeGroup(list: ToolbarList, id: string, patch: Partial<ToolbarGroup>): void {
    const cfg = toolbarConfig();
    const items = cfg[list].map(item => item.type === 'group' && item.id === id ? { ...item, ...patch } : item);
    setToolbarConfig({ ...cfg, [list]: items });
    if (preview.groupId === id) preview.refreshGroup();
  }

  function closeSettingsMenu(restoreFocus = false, keepPreview = false): void {
    if (!settings) return;
    const { id, panel, trigger } = settings;
    settings = null;
    panel.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (id && preview.groupId === id && !keepPreview) preview.selectGroup(null);
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function toggleGroupSettings(group: ToolbarGroup, list: ToolbarList, trigger: HTMLButtonElement): void {
    const wasOpen = settings?.id === group.id;
    closeSettingsMenu();
    if (wasOpen) return;

    const panel = el('div', 'share-card tbe-group-settings');
    panel.id = 'tbe-group-settings';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Настройки группы «' + group.name + '»');
    const widthRow = (current: ToolbarGroup) => stepperRow(
      'Ширина в ячейках', groupColumns(current), 1, groupMaxColumns(current),
      columns => changeGroup(list, group.id, { columns }),
    );
    let width = widthRow(group);
    panel.append(width);
    if (groupSupportsPresets(group)) {
      panel.append(stepperRow('Пресеты цвета', groupPresets(group), 0, 3, count => {
        changeGroup(list, group.id, { presets: count });
        const current = groupById(group.id);
        if (!current) return;
        const updated = widthRow(current);
        width.replaceWith(updated);
        width = updated;
      }));
    }
    const ungroupButton = action(group.tools.length ? 'Разгруппировать' : 'Удалить группу', 'tbe-ungroup', ICONS.ungroup, () => {
      closeSettingsMenu();
      commit(ungroup(toolbarConfig(), group.id));
    });
    panel.append(ungroupButton);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', panel.id);
    settings = { id: group.id, panel, trigger };
    root.append(panel);
    preview.selectGroup(group.id, true);
    width.querySelector<HTMLElement>('[role="spinbutton"]')?.focus({ preventScroll: true });
  }

  function toggleToolbarSettings(trigger: HTMLButtonElement): void {
    const wasOpen = settings?.id === null;
    closeSettingsMenu();
    if (wasOpen) return;

    const panel = el('div', 'share-card tbe-group-settings');
    panel.id = 'tbe-toolbar-settings';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Настройки панели инструментов');
    const presets = stepperRow('Пресеты цвета', toolbarConfig().presets ?? 0, 0, 3, count => {
      setToolbarConfig({ ...toolbarConfig(), presets: count });
      preview.renderToolbar(visibleToolbar());
    });
    panel.append(presets, toolbarDetachSetting(), action('Сбросить', 'tbe-menu-reset', '', resetToolbar));
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', panel.id);
    settings = { id: null, panel, trigger };
    root.append(panel);
    positionOverlays();
    presets.querySelector<HTMLElement>('[role="spinbutton"]')?.focus({ preventScroll: true });
  }

  function dividerRow(row: Extract<ToolbarRow, { index: number }>): HTMLElement {
    const topLevel = !row.inGroup;
    const item = el('div', 'tbe-row tbe-divider-row' + (topLevel ? ' tbe-entry' : ''));
    item.dataset.divider = String(row.index);
    item.dataset.dividerType = row.type;
    if (row.inGroup) item.dataset.dividerGroup = row.inGroup;
    const grip = el('span', 'tbe-grip');
    grip.innerHTML = GRIP_ICON;
    const icon = el('span', 'tbe-divider-icon');
    const name = row.type === 'island' ? 'Граница островка' : 'Разделитель';
    const ref = { divider: row.index, inGroup: row.inGroup };
    const remove = iconButton('tbe-remove', ICONS.trash, 'Удалить: ' + name.toLowerCase(), () =>
      commit(removeToolbarDivider(toolbarConfig(), ref)));
    item.append(grip, icon, el('span', 'tbe-name', name), remove);
    item.addEventListener('pointerdown', event => drag.begin(event, ref, item));
    return item;
  }

  function column(cfg: ToolbarConfig, list: ToolbarList): HTMLElement {
    const items = cfg[list];
    const col = el('div', 'tbe-col');
    const head = el('div', 'tbe-col-head', list === 'items' ? 'На панели' : 'Скрытые');
    const n = items.reduce((s, it) => s + (it.type === 'tool' ? 1 : it.tools.length), 0);
    head.appendChild(el('span', 'tbe-count', String(n)));
    if (list === 'items') {
      const setup = iconButton('tbe-configure', ICONS.settings, 'Настроить', () => toggleToolbarSettings(setup));
      setup.setAttribute('aria-expanded', 'false');
      head.append(setup);
    }
    const box = el('div', 'tbe-list');
    box.dataset.list = list;
    const rows = toolbarRows(cfg, list);
    for (const row of rows) {
      if (row.type === 'tool') box.append(toolRow(cfg, row.id, list, true));
      else if (row.type === 'group') box.append(groupCard(cfg, row, list));
      else box.append(dividerRow(row));
    }
    if (rows.length === 0) {
      box.appendChild(el('div', 'tbe-empty', list === 'items'
        ? 'Панель пуста - перетащите сюда инструменты'
        : 'Перетащите сюда то, что не нужно на панели. Скрытые инструменты включаются горячей клавишей'));
    }
    const surface = el('div', 'tbe-list-surface');
    surface.append(box);
    col.append(head, surface);
    scrolls.push(attachOverlayScroll(box, { axis: 'y', host: surface, edges: 'shadow' }));
    return col;
  }

  function toolRow(cfg: ToolbarConfig, id: ToolId, list: ToolbarList, topLevel: boolean): HTMLElement {
    const def = toolDef(id);
    const row = el('div', topLevel ? 'tbe-row tbe-entry' : 'tbe-row');
    row.dataset.tool = id;
    const grip = el('span', 'tbe-grip');
    grip.innerHTML = GRIP_ICON;
    const icon = el('span', 'tbe-icon');
    icon.innerHTML = def.icon;
    const name = el('span', 'tbe-name', def.title);
    const code = cfg.keys[id];
    const key = el('button', 'tbe-key' + (code ? '' : ' empty'), code ? keyLabel(code) : '-');
    key.title = code ? `Горячая клавиша ${keyLabel(code)} - нажмите, чтобы сменить` : 'Назначить горячую клавишу';
    key.setAttribute('aria-label', `Горячая клавиша: ${def.title}`);
    key.addEventListener('click', () => {
      if (capture === id) stopCapture();
      else startCapture(id, key);
    });
    key.addEventListener('blur', () => { if (capture === id) stopCapture(); });
    const hide = list === 'hidden'
      ? iconButton('tbe-show', ICONS.eye, 'Показать на панели', () => commit(setEntryHidden(toolbarConfig(), { tool: id }, false)))
      : iconButton('tbe-hide', ICONS.eyeOff, 'Скрыть с панели', () => commit(setEntryHidden(toolbarConfig(), { tool: id }, true)));
    row.append(grip, icon, name, key, hide);
    row.addEventListener('pointerdown', e => drag.begin(e, { tool: id }, row));
    return row;
  }

  function groupCard(cfg: ToolbarConfig, g: ToolbarGroup, list: ToolbarList): HTMLElement {
    const card = el('div', 'tbe-group tbe-entry');
    card.dataset.group = g.id;
    const head = el('div', 'tbe-group-head');
    const grip = el('span', 'tbe-grip');
    grip.innerHTML = GRIP_ICON;
    const icon = el('span', 'tbe-icon');
    icon.innerHTML = ICONS.folder;
    // название — текст, а не поле: за заголовок группу и перетаскивают; клик — переименовать
    const name = el('span', 'tbe-group-name', g.name);
    name.title = 'Нажмите, чтобы переименовать';
    name.addEventListener('click', () => startRename(g.id));
    const count = el('span', 'tbe-group-count', String(g.tools.length));
    const setup = iconButton('tbe-configure', ICONS.settings, 'Настроить', () => {
      const current = groupById(g.id);
      if (current) toggleGroupSettings(current, list, setup);
    });
    setup.setAttribute('aria-expanded', 'false');
    const hide = list === 'hidden'
      ? iconButton('tbe-show', ICONS.eye, 'Показать группу на панели', () => commit(setEntryHidden(toolbarConfig(), { group: g.id }, false)))
      : iconButton('tbe-hide', ICONS.eyeOff, 'Скрыть группу с панели', () => commit(setEntryHidden(toolbarConfig(), { group: g.id }, true)));
    head.append(grip, icon, name, count, setup, hide);
    head.addEventListener('pointerdown', e => drag.begin(e, { group: g.id }, card));
    const body = el('div', 'tbe-group-body');
    for (const row of toolbarRows(cfg, list, g)) {
      if (row.type === 'tool') body.append(toolRow(cfg, row.id, list, false));
      else if (row.type !== 'group') body.append(dividerRow(row));
    }
    if (g.tools.length === 0) body.appendChild(el('div', 'tbe-group-empty', 'Перетащите сюда инструменты'));
    card.append(head, body);
    return card;
  }

  // ----- Название группы -----

  function startRename(groupId: string): void {
    finishRename(true);
    const span = root.querySelector<HTMLElement>(`[data-group="${groupId}"] .tbe-group-name`);
    const group = groupById(groupId);
    if (!span || !group) return;
    const input = el('input', 'tbe-group-name editing');
    input.value = group.name;
    input.maxLength = GROUP_NAME_MAX;
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Название группы');
    span.replaceWith(input);
    renaming = { groupId, input, span };
    input.addEventListener('blur', () => finishRename(true));
    input.focus();
    input.select();
  }

  /**
   * Без перерисовки раздела: переименование заканчивается и нажатием на строку,
   * которую в этот момент начинают перетаскивать.
   */
  function finishRename(save: boolean): void {
    const r = renaming;
    if (!r) return;
    renaming = null;
    if (save) setToolbarConfig(renameGroup(toolbarConfig(), r.groupId, r.input.value));
    const group = groupById(r.groupId);
    r.span.textContent = group?.name ?? r.span.textContent;
    if (r.input.isConnected) r.input.replaceWith(r.span);
    if (group) preview.renameGroup(group);
    if (save) setStatus(HINT);
  }

  // ----- Горячие клавиши -----

  function startCapture(id: ToolId, key: HTMLButtonElement): void {
    stopCapture();
    capture = id;
    key.classList.add('capturing');
    key.textContent = 'Нажмите…';
    setStatus(`«${toolDef(id).title}»: нажмите букву или цифру. Backspace - убрать клавишу, Esc - отмена`);
  }

  function stopCapture(): void {
    if (!capture) return;
    const id = capture;
    capture = null;
    const key = root.querySelector<HTMLElement>(`[data-tool="${id}"] .tbe-key`);
    const code = toolbarConfig().keys[id];
    if (key) {
      key.classList.remove('capturing');
      key.textContent = code ? keyLabel(code) : '-';
    }
    setStatus(HINT);
  }

  function assignKey(id: ToolId, code: string | null): void {
    capture = null;
    const title = toolDef(id).title;
    const r = setToolKey(toolbarConfig(), id, code);
    if (!code) setStatus(`У «${title}» больше нет горячей клавиши`);
    else if (r.displaced) setStatus(`Клавиша ${keyLabel(code)} теперь у «${title}», у «${toolDef(r.displaced).title}» она снята`);
    else setStatus(`«${title}» - клавиша ${keyLabel(code)}`);
    focusAfter = `[data-tool="${id}"] .tbe-key`;
    commit(r.cfg);
  }

  function captureKey(e: KeyboardEvent): boolean {
    const id = capture!;
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key) || e.repeat) return true;
    if (e.key === 'Tab') { stopCapture(); return false; }
    if (e.key === 'Escape') { stopCapture(); return true; }
    if (e.code === 'Backspace' || e.code === 'Delete') { assignKey(id, null); return true; }
    if (e.ctrlKey || e.altKey || e.metaKey) { setStatus(macKeys('Нужна одна клавиша, без Ctrl и Alt'), true); return true; }
    const problem = keyProblem(e.code);
    if (problem) { setStatus(problem, true); return true; }
    assignKey(id, e.code);
    return true;
  }

  function dropEntry(ref: EntryRef, drop: ToolbarEditorDrop, create?: ToolbarDivider['type']): void {
    if ('combine' in drop) {
      if (!('tool' in ref)) return;
      const r = combineTools(toolbarConfig(), drop.combine, ref.tool, nextGroupName(toolbarConfig()));
      if (!r.group) return;
      renameAfter = r.group;
      setStatus('Получилась группа - введите её название');
      commit(r.cfg);
      return;
    }
    const current = toolbarConfig();
    const source = create ? withDivider(current, create) : current;
    const next = moveEntry(source, ref, drop);
    if (next !== toolbarConfig()) commit(next);
  }

  draw();

  return {
    onKey(e) {
      if (capture) return captureKey(e);
      if (renaming && (e.key === 'Enter' || e.key === 'Escape')) {
        finishRename(e.key === 'Enter');
        return true;
      }
      if (drag.active && e.key === 'Escape') { drag.cancel(); return true; }
      if (settings && e.key === 'Escape') { closeSettingsMenu(true); return true; }
      return preview.onKey(e);
    },
    dispose() {
      finishRename(true);
      drag.cancel();
      closeSettingsMenu();
      destroyScrolls();
      preview.dispose();
      resize.disconnect();
      document.removeEventListener('pointerdown', outsideSettings, true);
      capture = null;
    },
  };
}
