import { createPlaneGraphsPanel } from './coordinate-plane-graphs-panel';
import { defaultPlaneSettings, PLANE_LIMITS, readPlaneSettings } from './coordinate-plane';
import { planeColors } from './coordinate-plane-render';
import { ICONS, svg } from './icons';
import { claimMenu, closeMenu, menuShown, openMenu, releaseMenu } from './menu-motion';
import { onBoardFrame } from './renderer';
import { canTouchElement, onChange, pushHistory, replaceElements, state } from './state';
import { createTabPill } from './tab-pill';
import type { Camera, CoordinatePlaneEl, CoordinatePlaneSettings } from './types';

type Settings = CoordinatePlaneSettings;
type NumberField = 'scaleX' | 'scaleY' | 'gridStep' | 'labelStep' | 'axisWidth' | 'gridWidth' | 'gridOpacity';
type Flag = 'linkedScales' | 'showGrid' | 'showAxes' | 'showLabels' | 'showArrows';
type ColorField = 'axisColor' | 'gridColor' | 'backgroundColor';
const GRAPH_ICON = svg('<path d="M4 4v16h16M7 15c2.5 0 3-7 6-7 2 0 2.5 4 5 4h2"/>');
const CLOSED_LOCK = svg(
  '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
);
const OPEN_LOCK = svg('<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0M12 14v3"/>');

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(text: string, action: () => void): HTMLButtonElement {
  const el = node('button', 'plane-menu-button', text);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}

export function initCoordinatePlaneUI(
  canvas: HTMLCanvasElement,
  canEdit: () => boolean,
  canManageGraphs: () => boolean,
): void {
  const wrap = canvas.parentElement!;
  const layer = node('div', 'plane-controls');
  const menu = node('section', 'popup-menu coordinate-plane-menu');
  menu.id = 'coordinate-plane-settings';
  menu.hidden = true;
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Настройки координатной плоскости');
  wrap.append(layer, menu);

  const triggers = new Map<string, HTMLButtonElement>();
  const locks = new Map<string, HTMLButtonElement>();
  const graphTriggers = new Map<string, HTMLButtonElement>();
  const graphPanel = createPlaneGraphsPanel(wrap, canManageGraphs);
  const touch = matchMedia('(any-pointer: coarse)');
  let pointer: { x: number; y: number } | undefined;
  let planes: CoordinatePlaneEl[] = [];
  let elements: typeof state.board.elements | undefined;
  let pageId = state.pageId;
  let projectId = state.project.id;
  let anchor: HTMLButtonElement | undefined;
  let openId: string | undefined;
  let shownPlane: CoordinatePlaneEl | undefined;
  const fields: ((plane: CoordinatePlaneEl, force: boolean) => void)[] = [];

  function current(): CoordinatePlaneEl | undefined {
    if (!openId || pageId !== state.pageId || projectId !== state.project.id || !canEdit()) return;
    return state.board.elements.find(
      (el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && el.id === openId && canTouchElement(el),
    );
  }

  function replace(plane: CoordinatePlaneEl, next: CoordinatePlaneEl, unlock = false): void {
    pushHistory(state.board.elements);
    replaceElements(
      state.board.elements.map((el) => (el === plane ? next : el)),
      unlock ? plane.id : undefined,
    );
  }

  function edit(changes: (plane: CoordinatePlaneEl) => Partial<Settings>): void {
    const plane = current();
    if (!plane || plane.locked) return;
    const patch = changes(plane);
    const settings = readPlaneSettings({ ...plane.settings, ...patch });
    if (settings && (Object.keys(patch) as (keyof Settings)[]).some((key) => settings[key] !== plane.settings[key])) {
      replace(plane, { ...plane, settings });
    }
    syncControls(true);
  }

  function numberField(key: NumberField, title: string, factor = 1): HTMLLabelElement {
    const label = node('label', 'plane-number');
    const input = node('input');
    input.type = 'number';
    input.inputMode = 'decimal';
    input.step = 'any';
    const [min, max] = PLANE_LIMITS.numbers[key];
    input.min = String(min * factor);
    input.max = String(max * factor);
    label.append(node('span', '', title), input);
    fields.push(({ settings }, force) => {
      if (force || document.activeElement !== input)
        input.value = String(Number((settings[key] * factor).toPrecision(10)));
    });
    input.addEventListener('change', () => {
      const value = input.valueAsNumber / factor;
      edit(({ settings }) => {
        if (settings.linkedScales && (key === 'scaleX' || key === 'scaleY')) return { scaleX: value, scaleY: value };
        return { [key]: value };
      });
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      }
    });
    return label;
  }

  function flag(key: Flag, title: string): HTMLLabelElement {
    const label = node('label', 'plane-flag');
    const input = node('input');
    input.type = 'checkbox';
    label.append(input, node('span', '', title));
    fields.push(({ settings }) => {
      input.checked = settings[key];
    });
    input.addEventListener('change', () => {
      edit(({ settings }) =>
        key === 'linkedScales' && input.checked
          ? { linkedScales: true, scaleY: settings.scaleX }
          : { [key]: input.checked },
      );
    });
    return label;
  }

  function color(key: ColorField, title: string, automaticLabel?: string): HTMLDivElement {
    const row = node('div', 'plane-color');
    const input = node('input');
    input.type = 'color';
    input.setAttribute('aria-label', title);
    const automatic = automaticLabel ? button(automaticLabel, () => edit(() => ({ [key]: null }))) : null;
    const label = node('label', '', title);
    label.append(input);
    row.append(label);
    if (automatic) row.append(automatic);
    fields.push((plane) => {
      const palette = planeColors(plane);
      input.value =
        plane.settings[key] ?? (key === 'axisColor' ? palette.axis : key === 'gridColor' ? palette.grid : '#ffffff');
      automatic?.setAttribute('aria-pressed', String(plane.settings[key] === null));
    });
    input.addEventListener('change', () => edit(() => ({ [key]: input.value })));
    return row;
  }

  function pair(...content: HTMLElement[]): HTMLDivElement {
    const row = node('div', 'plane-settings-pair');
    row.append(...content);
    return row;
  }

  function styleGroup(title: string, ...content: HTMLElement[]): HTMLElement {
    const group = node('div', 'plane-style-group');
    group.append(node('h3', '', title), ...content);
    return group;
  }

  const heading = node('h2', '', 'Координатная плоскость');
  const coordinates = node('fieldset');
  coordinates.append(
    pair(numberField('scaleX', 'Масштаб X'), numberField('scaleY', 'Масштаб Y')),
    flag('linkedScales', 'Связать масштабы X и Y'),
    pair(numberField('gridStep', 'Шаг сетки'), numberField('labelStep', 'Шаг делений')),
    pair(flag('showGrid', 'Сетка'), flag('showAxes', 'Оси')),
    pair(flag('showLabels', 'Числа'), flag('showArrows', 'Стрелки')),
    node('p', 'plane-hint', 'Жесты над плоскостью сдвигают или масштабируют её сетку.'),
  );
  const appearance = node('fieldset');
  appearance.append(
    styleGroup('Оси', pair(color('axisColor', 'Цвет осей', 'Авто'), numberField('axisWidth', 'Толщина осей'))),
    styleGroup(
      'Сетка',
      color('gridColor', 'Цвет сетки', 'Авто'),
      pair(numberField('gridWidth', 'Толщина сетки'), numberField('gridOpacity', 'Непрозрачность, %', 100)),
    ),
    styleGroup('Фон', color('backgroundColor', 'Цвет фона КП')),
  );
  const coordinateTab = node('div', 'plane-settings-tab');
  const appearanceTab = node('div', 'plane-settings-tab');
  const tabNames = ['coordinates', 'appearance'] as const;
  [coordinateTab, appearanceTab].forEach((panel, i) => {
    panel.id = `plane-${tabNames[i]}-panel`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `plane-${tabNames[i]}-tab`);
  });
  coordinateTab.append(coordinates);
  appearanceTab.append(appearance);
  const tabs = createTabPill({
    tabs: tabNames.map((value, i) => ({
      value,
      label: i === 0 ? 'Координаты' : 'Оформление',
      id: `plane-${value}-tab`,
      controls: `plane-${value}-panel`,
    })),
    value: 'coordinates',
    label: 'Настройки плоскости',
    onChange: showTab,
  });

  function showTab(value: string) {
    coordinateTab.hidden = value !== 'coordinates';
    appearanceTab.hidden = value !== 'appearance';
    positionMenu();
  }

  const reset = button('Сбросить', () => edit(defaultPlaneSettings));
  reset.title = 'Восстановить стандартные параметры';
  const footer = node('div', 'plane-settings-footer');
  footer.append(reset);
  menu.append(heading, tabs.el, coordinateTab, appearanceTab, footer);

  function syncControls(force = false): void {
    const plane = current();
    if (!plane) {
      close(false, true);
      return;
    }
    if (plane === shownPlane && !force) return;
    shownPlane = plane;
    for (const apply of fields) apply(plane, force);
    coordinates.disabled = appearance.disabled = reset.disabled = !!plane.locked;
  }

  function positionMenu(): void {
    if (!anchor || menu.hidden) return;
    const width = wrap.clientWidth,
      height = wrap.clientHeight;
    const pane = wrap.getBoundingClientRect();
    const b = anchor.getBoundingClientRect();
    const margin = 8,
      gap = 5;
    if (b.right - pane.left + gap + menu.offsetWidth <= width - margin) {
      menu.style.left = `${b.right - pane.left + gap}px`;
      menu.style.maxHeight = `${height - margin * 2}px`;
      menu.style.top = `${Math.max(margin, Math.min(b.top - pane.top, height - menu.offsetHeight - margin))}px`;
      return;
    }
    const left = Math.max(margin, Math.min(b.right - pane.left - menu.offsetWidth, width - menu.offsetWidth - margin));
    const below = b.bottom - pane.top + gap;
    const above = b.top - pane.top - gap;
    const belowSpace = height - below - margin;
    const useBelow = belowSpace >= 230 || belowSpace >= above - margin;
    menu.style.left = `${left}px`;
    menu.style.maxHeight = `${Math.max(30, useBelow ? belowSpace : above - margin)}px`;
    menu.style.top = `${useBelow ? below : Math.max(margin, above - menu.offsetHeight)}px`;
  }

  function close(focus: boolean, immediate = !focus): void {
    if (!anchor) return;
    const trigger = anchor;
    anchor = openId = shownPlane = undefined;
    trigger.setAttribute('aria-expanded', 'false');
    menu.inert = true;
    releaseMenu('coordinatePlane');
    closeMenu(menu, immediate);
    if (focus) trigger.focus({ preventScroll: true });
  }

  function open(id: string, trigger: HTMLButtonElement): void {
    if (openId === id && menuShown(menu)) {
      close(true);
      return;
    }
    close(false);
    openId = id;
    anchor = trigger;
    if (!current()) {
      close(false);
      return;
    }
    claimMenu('coordinatePlane', () => close(false));
    trigger.setAttribute('aria-expanded', 'true');
    menu.inert = false;
    tabs.setValue('coordinates', { instant: true });
    showTab('coordinates');
    syncControls(true);
    openMenu(menu, { from: trigger, place: positionMenu });
    tabs.tab('coordinates')?.focus({ preventScroll: true });
  }

  function makeTrigger(id: string): HTMLButtonElement {
    const trigger = node('button', 'plane-trigger');
    trigger.type = 'button';
    trigger.dataset.planeId = id;
    trigger.setAttribute('aria-label', 'Настройки');
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', menu.id);
    trigger.setAttribute('aria-expanded', 'false');
    trigger.title = 'Настройки';
    trigger.innerHTML = ICONS.settings;
    trigger.addEventListener('click', () => open(id, trigger));
    const lock = node('button', 'plane-lock');
    lock.type = 'button';
    lock.addEventListener('click', () => {
      if (!canEdit()) return;
      const plane = state.board.elements.find(
        (el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && el.id === id,
      );
      if (!plane || !canTouchElement(plane)) return;
      const next = { ...plane };
      if (plane.locked) delete next.locked;
      else next.locked = true;
      replace(plane, next, !!plane.locked);
    });
    locks.set(id, lock);
    layer.append(lock, trigger);
    return trigger;
  }

  function layout(cam: Camera): void {
    if (pageId !== state.pageId || projectId !== state.project.id) {
      close(false);
      pageId = state.pageId;
      projectId = state.project.id;
      elements = undefined;
    }
    if (elements !== state.board.elements) {
      elements = state.board.elements;
      planes = elements.filter((el): el is CoordinatePlaneEl => el.type === 'coordinatePlane');
    }
    const visible = new Set<string>();
    const graphVisible = new Set<string>();
    const width = wrap.clientWidth,
      height = wrap.clientHeight;
    if (state.view === 'board' && canEdit()) {
      for (const plane of planes) {
        const left = (plane.x - cam.x) * cam.zoom,
          top = (plane.y - cam.y) * cam.zoom;
        const right = left + plane.w * cam.zoom,
          bottom = top + plane.h * cam.zoom;
        if (right < 0 || left >= width || bottom < 0 || top >= height || !canTouchElement(plane)) continue;
        const trigger = triggers.get(plane.id) ?? makeTrigger(plane.id);
        triggers.set(plane.id, trigger);
        visible.add(plane.id);
        const lock = locks.get(plane.id)!;
        const size = touch.matches ? 40 : 32;
        const x = Math.max(size + 12, Math.min(width - size - 8, right - size - 8));
        const y = Math.max(8, Math.min(height - 46, top + 8));
        trigger.style.translate = `${x}px ${y}px`;
        lock.style.translate = `${x - size - 4}px ${y}px`;
        const label = plane.locked ? 'Разблокировать' : 'Заблокировать';
        if (lock.title !== label) {
          lock.title = label;
          lock.setAttribute('aria-label', label);
          lock.innerHTML = plane.locked ? CLOSED_LOCK : OPEN_LOCK;
        }
        const shown =
          touch.matches ||
          state.selection.has(plane.id) ||
          openId === plane.id ||
          (!!pointer && pointer.x >= left && pointer.x <= right && pointer.y >= top && pointer.y <= bottom);
        trigger.classList.toggle('plane-trigger-shown', shown);
        lock.classList.toggle('plane-trigger-shown', shown || !!plane.locked);
        if (canManageGraphs()) {
          let graph = graphTriggers.get(plane.id);
          if (!graph) {
            graph = node('button', 'plane-graph-trigger');
            graph.type = 'button';
            graph.dataset.planeId = plane.id;
            graph.title = 'Графики';
            graph.setAttribute('aria-label', 'Графики');
            graph.setAttribute('aria-haspopup', 'dialog');
            graph.setAttribute('aria-controls', 'coordinate-plane-graphs');
            graph.setAttribute('aria-expanded', 'false');
            graph.innerHTML = GRAPH_ICON;
            const button = graph;
            graph.addEventListener('click', () => graphPanel.open(button));
            graphTriggers.set(plane.id, graph);
            layer.append(graph);
          }
          graphVisible.add(plane.id);
          const bottomY = Math.max(8, Math.min(height - size - 8, Math.max(top, bottom - size - 8)));
          const graphX = bottomY < y + size + 4 ? Math.max(8, x - 2 * (size + 4)) : x;
          graph.style.translate = graphX + 'px ' + bottomY + 'px';
          graph.classList.toggle('plane-trigger-shown', shown || graphPanel.active(plane.id));
        }
      }
    }
    for (const [id, trigger] of triggers) {
      if (visible.has(id)) continue;
      if (anchor === trigger) close(false);
      trigger.remove();
      locks.get(id)?.remove();
      locks.delete(id);
      triggers.delete(id);
    }
    for (const [id, trigger] of graphTriggers) {
      if (graphVisible.has(id)) continue;
      graphPanel.closeFor(id);
      trigger.remove();
      graphTriggers.delete(id);
    }
    graphPanel.sync();
    if (openId) {
      syncControls();
      positionMenu();
    }
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (anchor && event.target instanceof Node && !menu.contains(event.target) && !anchor.contains(event.target))
        close(false);
    },
    { capture: true },
  );
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
    event.stopPropagation();
  });
  onChange(() => {
    if (openId) syncControls();
    graphPanel.sync();
  });
  onBoardFrame(layout);
  wrap.addEventListener('pointermove', (event) => {
    const bounds = wrap.getBoundingClientRect();
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    layout(state.camera);
  });
  wrap.addEventListener('pointerleave', () => {
    pointer = undefined;
    layout(state.camera);
  });
}
