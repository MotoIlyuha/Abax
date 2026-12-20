import { createPlaneGraphsPanel } from './coordinate-plane-graphs-panel';
import type { BindGraphDrag } from './coordinate-plane-formula-drag';
import { GRAPH_LIMITS } from './coordinate-plane-graphs';
import {
  defaultPlaneSettings,
  navigatePlane,
  PLANE_BACKGROUND,
  PLANE_LIMITS,
  readPlaneSettings,
} from './coordinate-plane';
import { planeColors } from './coordinate-plane-render';
import { ICONS, svg } from './icons';
import { BAR_LAYOUT_EVENT, collectBarObstacles, placeRectAvoidingObstacles } from './floating-bounds';
import { claimMenu, closeMenu, menuShown, openMenu, releaseMenu } from './menu-motion';
import { createNumberInput } from './number-input';
import { coordinatePlaneLegendLayout, onBoardFrame, planeGraphPreviewActive, setPlaneLegendResize } from './renderer';
import { canTouchElement, onChange, pushHistory, replaceElements, state } from './state';
import { createTabPill } from './tab-pill';
import { createToggleSwitch, setToggleChecked } from './toggle-switch';
import type { Camera, CoordinatePlaneEl, CoordinatePlaneSettings } from './types';

type Settings = CoordinatePlaneSettings;
type NumberField = 'scaleX' | 'scaleY' | 'gridStep' | 'labelStep' | 'axisWidth' | 'gridWidth' | 'gridOpacity';
type Flag = 'showGrid' | 'showAxes' | 'showLabels' | 'showArrows' | 'graphLegend';
type ColorField = 'axisColor' | 'gridColor' | 'backgroundColor';
const CLOSED_LOCK = svg(
  '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
);
const OPEN_LOCK = svg('<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0M12 14v3"/>');
const ZOOM_STEP = 1.2;
const LEGEND_RESIZE = svg('<path d="M7 17 17 7M12 17l5-5"/>');
const STEP_OPTIONS = { min: 0.25, step: 0.25 };
const PLANE_PALETTES = {
  axisColor: [
    ['Графитовый', '#354256'],
    ['Чёрный', '#171d26'],
    ['Синий', '#244dac'],
    ['Фиолетовый', '#6338a1'],
    ['Малиновый', '#9c285a'],
    ['Красный', '#aa2d36'],
    ['Терракотовый', '#993e21'],
    ['Охра', '#805410'],
    ['Оливковый', '#546512'],
    ['Зелёный', '#246043'],
    ['Бирюзовый', '#186366'],
    ['Насыщенный серый', '#555b68'],
  ],
  gridColor: [
    ['Серо-голубой', '#a9bbd1'],
    ['Серый', '#b9c1cb'],
    ['Голубой', '#b4c9e5'],
    ['Сиреневый', '#c5b9dd'],
    ['Розовый', '#d9b8cb'],
    ['Пыльно-красный', '#dfbaba'],
    ['Персиковый', '#dec1b2'],
    ['Песочный', '#d7c8a9'],
    ['Оливковый', '#c5cfae'],
    ['Зелёный', '#b4cdb9'],
    ['Мятный', '#add0ca'],
    ['Холодный серый', '#c9d2dc'],
  ],
  backgroundColor: [
    ['Белый', PLANE_BACKGROUND],
    ['Светло-серый', '#f1f3f6'],
    ['Голубой', '#edf4ff'],
    ['Сиреневый', '#f4effb'],
    ['Розовый', '#fcf0f6'],
    ['Пудровый', '#fcf0ef'],
    ['Персиковый', '#fdf2ea'],
    ['Кремовый', '#fbf7ea'],
    ['Оливковый', '#f3f6e8'],
    ['Зелёный', '#edf7ee'],
    ['Мятный', '#eaf7f4'],
    ['Серо-голубой', '#eaf0f6'],
  ],
} as const;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function iconButton(label: string, icon: string, action: () => void): HTMLButtonElement {
  const el = node('button', 'plane-menu-button plane-icon-button');
  el.type = 'button';
  el.title = label;
  el.setAttribute('aria-label', label);
  el.innerHTML = icon;
  el.addEventListener('click', action);
  return el;
}

function showControl(control: HTMLElement, shown: boolean): void {
  control.classList.toggle('plane-trigger-shown', shown);
  control.inert = !shown;
}

export function initCoordinatePlaneUI(
  canvas: HTMLCanvasElement,
  canEdit: () => boolean,
  canManageGraphs: () => boolean,
  bindGraphDrag: BindGraphDrag,
): void {
  const wrap = canvas.parentElement!;
  const layer = node('div', 'plane-controls');
  const menu = node('section', 'popup-menu coordinate-plane-menu');
  menu.id = 'coordinate-plane-settings';
  menu.hidden = true;
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Настройки координатной плоскости');
  wrap.append(layer, menu);

  const controls = new Map<string, ReturnType<typeof makeControls>>();
  const graphTriggers = new Map<string, HTMLButtonElement>();
  const graphPanel = createPlaneGraphsPanel(canvas, canManageGraphs, bindGraphDrag);
  const touch = matchMedia('(any-pointer: coarse)');
  let pointer: { x: number; y: number; planeId?: string } | undefined;
  let planes: CoordinatePlaneEl[] = [];
  let elements: typeof state.board.elements | undefined;
  let pageId = state.pageId;
  let projectId = state.project.id;
  let anchor: HTMLButtonElement | undefined;
  let openId: string | undefined;
  let shownPlane: CoordinatePlaneEl | undefined;
  let legendDrag:
    | {
        plane: CoordinatePlaneEl;
        pointerId: number;
        x: number;
        y: number;
        w: number;
        h: number;
        startScale: number;
        maxScale: number;
        scale: number;
      }
    | undefined;
  const fields: ((plane: CoordinatePlaneEl, force: boolean, instant: boolean) => void)[] = [];

  function editablePlane(id: string): CoordinatePlaneEl | undefined {
    if (pageId !== state.pageId || projectId !== state.project.id || !canEdit()) return;
    return state.board.elements.find(
      (el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && el.id === id && canTouchElement(el),
    );
  }

  function current(): CoordinatePlaneEl | undefined {
    return openId ? editablePlane(openId) : undefined;
  }

  function replace(plane: CoordinatePlaneEl, next: CoordinatePlaneEl, unlock = false): void {
    pushHistory(state.board.elements);
    replaceElements(
      state.board.elements.map((el) => (el === plane ? next : el)),
      unlock ? plane.id : undefined,
    );
  }

  function edit(changes: (plane: CoordinatePlaneEl) => Partial<Settings>, instant = false): void {
    const plane = current();
    if (!plane || plane.locked) return;
    const patch = changes(plane);
    const settings = readPlaneSettings({ ...plane.settings, ...patch });
    if (settings && (Object.keys(patch) as (keyof Settings)[]).some((key) => settings[key] !== plane.settings[key])) {
      replace(plane, { ...plane, settings });
    }
    syncControls(true, instant);
  }

  function numberField(
    key: NumberField,
    title: string,
    {
      min = PLANE_LIMITS.numbers[key][0],
      step = 1,
      factor = 1,
      prefix,
      precision,
    }: { min?: number; step?: number; factor?: number; prefix?: string; precision?: number } = {},
  ): HTMLDivElement {
    const row = node('div', 'plane-number');
    const [, max] = PLANE_LIMITS.numbers[key];
    const field = createNumberInput({
      label: title,
      value: min * factor,
      min: min * factor,
      max: max * factor,
      step,
      prefix,
      precision,
      clampOnInput: false,
      onChange: (number, instant) => {
        const value = number / factor;
        edit(({ settings }) => {
          if (settings.linkedScales && (key === 'scaleX' || key === 'scaleY')) return { scaleX: value, scaleY: value };
          return { [key]: value };
        }, instant);
      },
    });
    const label = node('label', '', title);
    field.input.id = `plane-setting-${key}`;
    label.htmlFor = field.input.id;
    row.append(label, field.el);
    fields.push(({ settings }, force, instant) => {
      if (!force && document.activeElement === field.input) return;
      const value = Math.max(min * factor, Number((settings[key] * factor).toPrecision(10)));
      if (field.value !== value) field.setValue(value, instant || menu.hidden);
    });
    return row;
  }

  function flag(key: Flag, title: string): HTMLLabelElement {
    const row = createToggleSwitch({
      label: title,
      className: 'grid-switch plane-flag',
      checked: false,
      onChange: (checked) => {
        if (key !== 'graphLegend') {
          edit(() => ({ [key]: checked }));
          return;
        }
        const plane = current();
        if (!plane?.graphs?.length || plane.locked || !!plane.graphLegend === checked) return;
        const { graphLegend: _legend, ...rest } = plane;
        replace(plane, checked ? { ...rest, graphLegend: true } : rest);
      },
    });
    const input = row.querySelector('input')!;
    fields.push((plane, _force, instant) => {
      if (key === 'graphLegend') {
        input.disabled = !plane.graphs?.length;
        row.title = input.disabled ? 'Добавьте график, чтобы показать легенду' : '';
      }
      setToggleChecked(
        input,
        key === 'graphLegend' ? !!plane.graphLegend : plane.settings[key],
        !instant && !menu.hidden,
      );
    });
    return row;
  }

  function color(key: ColorField, title: string): HTMLDivElement {
    const row = node('div', 'plane-color');
    const palette = node('div', 'plane-palette');
    palette.setAttribute('role', 'group');
    palette.setAttribute('aria-label', title);
    const swatches = PLANE_PALETTES[key].map(([name, value]) => {
      const swatch = node('button', 'ctx-swatch');
      swatch.type = 'button';
      swatch.title = name;
      swatch.setAttribute('aria-label', name);
      swatch.style.backgroundColor = value;
      swatch.style.setProperty('--check', key === 'axisColor' ? '#fff' : '#242b36');
      swatch.addEventListener('click', () => edit(() => ({ [key]: value })));
      palette.append(swatch);
      return { swatch, value };
    });
    row.append(node('span', '', 'Цвет'), palette);
    fields.push((plane) => {
      const colors = planeColors(plane);
      const currentColor =
        key === 'axisColor'
          ? colors.axis
          : key === 'gridColor'
            ? colors.grid
            : (plane.settings.backgroundColor ?? PLANE_BACKGROUND);
      for (const { swatch, value } of swatches) {
        const selected = value === currentColor.toLowerCase();
        swatch.classList.toggle('active', selected);
        swatch.setAttribute('aria-pressed', String(selected));
      }
    });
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
  const linkScales = iconButton('Связать масштабы X и Y', ICONS.link, () =>
    edit(({ settings }) =>
      settings.linkedScales ? { linkedScales: false } : { linkedScales: true, scaleY: settings.scaleX },
    ),
  );
  linkScales.classList.add('plane-link-scales');
  fields.push(({ settings }) => linkScales.setAttribute('aria-pressed', String(settings.linkedScales)));
  const scales = pair(
    numberField('scaleX', 'Масштаб X', { prefix: 'X', step: 0.5, precision: 1 }),
    numberField('scaleY', 'Масштаб Y', { prefix: 'Y', step: 0.5, precision: 1 }),
    linkScales,
    numberField('gridStep', 'Шаг сетки', STEP_OPTIONS),
    numberField('labelStep', 'Шаг делений', STEP_OPTIONS),
  );
  scales.classList.add('plane-scales');
  const coordinates = node('fieldset');
  const visibility = styleGroup(
    'Показать',
    flag('showGrid', 'Сетка'),
    flag('showAxes', 'Оси'),
    flag('showLabels', 'Числа'),
    flag('showArrows', 'Стрелки'),
    flag('graphLegend', 'Легенда графиков'),
  );
  visibility.classList.add('plane-visibility');
  coordinates.append(scales, visibility);
  const appearance = node('fieldset');
  appearance.append(
    styleGroup('Оси', color('axisColor', 'Цвет осей'), numberField('axisWidth', 'Толщина осей', { step: 0.1 })),
    styleGroup(
      'Сетка',
      color('gridColor', 'Цвет сетки'),
      pair(
        numberField('gridWidth', 'Толщина сетки', { step: 0.1 }),
        numberField('gridOpacity', 'Непрозрачность, %', { factor: 100 }),
      ),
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

  const reset = iconButton('Сбросить', ICONS.resetView, () => edit(defaultPlaneSettings));
  reset.title = 'Восстановить стандартные параметры';
  const header = node('header', 'plane-settings-header');
  header.append(heading, reset);
  menu.append(header, tabs.el, coordinateTab, appearanceTab);

  function syncControls(force = false, instant = false): void {
    const plane = current();
    if (!plane) {
      close(false, true);
      return;
    }
    if (plane === shownPlane && !force) return;
    shownPlane = plane;
    for (const apply of fields) apply(plane, force, instant);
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
    menu.style.maxHeight = '';
    const menuW = menu.offsetWidth;
    const menuH = Math.max(menu.offsetHeight, menu.scrollHeight);
    const placed = placeRectAvoidingObstacles({
      bounds: { left: margin, top: margin, right: width - margin, bottom: height - margin },
      obstacles: collectBarObstacles(pane, margin, undefined, menu),
      width: menuW,
      height: menuH,
      minHeight: 60,
      candidates: [
        { x: b.right - pane.left + gap, y: b.top - pane.top },
        { x: b.right - pane.left - menuW, y: b.bottom - pane.top + gap },
        { x: b.right - pane.left - menuW, y: b.top - pane.top - gap - menuH },
      ],
    });
    menu.style.left = `${placed.left}px`;
    menu.style.maxHeight = `${Math.max(30, placed.maxHeight)}px`;
    menu.style.top = `${placed.top}px`;
  }
  document.addEventListener(BAR_LAYOUT_EVENT, positionMenu);

  function close(focus: boolean, immediate = !focus): void {
    if (!anchor) return;
    const trigger = anchor;
    anchor = openId = shownPlane = undefined;
    trigger.setAttribute('aria-expanded', 'false');
    menu.inert = true;
    releaseMenu('coordinatePlane');
    closeMenu(menu, immediate);
    if (focus) (trigger.inert ? canvas : trigger).focus({ preventScroll: true });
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

  function makeControls(id: string) {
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
    lock.dataset.planeId = id;
    lock.addEventListener('click', () => {
      const plane = editablePlane(id);
      if (!plane) return;
      const next = { ...plane };
      if (plane.locked) delete next.locked;
      else next.locked = true;
      replace(plane, next, !!plane.locked);
    });
    const view = node('div', 'plane-view');
    view.dataset.planeId = id;
    view.setAttribute('role', 'group');
    view.setAttribute('aria-label', 'Вид координатной плоскости');
    function viewButton(label: string, icon: string, action: (plane: CoordinatePlaneEl) => void): HTMLButtonElement {
      const control = node('button', 'plane-view-button');
      control.type = 'button';
      control.title = label;
      control.setAttribute('aria-label', label);
      control.innerHTML = icon;
      control.addEventListener('click', () => {
        const plane = editablePlane(id);
        if (plane && !plane.locked) action(plane);
      });
      return control;
    }

    function zoom(plane: CoordinatePlaneEl, factor: number): void {
      const center = { x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 };
      const settings = navigatePlane(plane, center, center, factor);
      if (settings !== plane.settings) replace(plane, { ...plane, settings });
    }

    function resetView(plane: CoordinatePlaneEl): void {
      const { originX, originY, scaleX, scaleY } = defaultPlaneSettings(plane);
      const settings = plane.settings;
      if (
        settings.originX === originX &&
        settings.originY === originY &&
        settings.scaleX === scaleX &&
        settings.scaleY === scaleY
      )
        return;
      replace(plane, { ...plane, settings: { ...settings, originX, originY, scaleX, scaleY } });
    }

    view.append(
      viewButton('Уменьшить масштаб', ICONS.zoomOut, (plane) => zoom(plane, 1 / ZOOM_STEP)),
      viewButton('Увеличить масштаб', ICONS.zoomIn, (plane) => zoom(plane, ZOOM_STEP)),
      viewButton('Сброс', ICONS.resetView, resetView),
    );
    const legend = makeLegendHandle(id);
    layer.append(lock, trigger, view, legend);
    return { trigger, lock, view, legend };
  }

  function legendPlane(id: string): CoordinatePlaneEl | undefined {
    const plane = canManageGraphs() ? editablePlane(id) : undefined;
    if (plane?.graphLegend && !planeGraphPreviewActive(plane)) return plane;
  }

  function clampLegendScale(scale: number, max: number): number {
    return Math.max(GRAPH_LIMITS.legendScale[0], Math.min(max, Math.round(scale * 100) / 100));
  }

  function finishLegendResize(commit: boolean): void {
    const drag = legendDrag;
    if (!drag) return;
    legendDrag = undefined;
    setPlaneLegendResize();
    if (commit && drag.scale !== drag.startScale && legendPlane(drag.plane.id) === drag.plane)
      replace(drag.plane, { ...drag.plane, graphLegendScale: drag.scale }, true);
  }

  function makeLegendHandle(id: string): HTMLButtonElement {
    const handle = node('button', 'plane-legend-resize');
    const label = 'Изменить размер легенды графиков';
    handle.type = 'button';
    handle.dataset.planeId = id;
    handle.title = label;
    handle.setAttribute('aria-label', label);
    handle.innerHTML = LEGEND_RESIZE;
    handle.hidden = true;
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || legendDrag) return;
      const plane = legendPlane(id);
      const zoom = state.camera.zoom;
      const layout = plane && coordinatePlaneLegendLayout(plane, zoom);
      if (!plane || !layout) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(event.pointerId);
      legendDrag = {
        plane,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        w: layout.width * zoom,
        h: layout.height * zoom,
        startScale: layout.scale,
        maxScale: layout.maxScale,
        scale: layout.scale,
      };
    });
    handle.addEventListener('pointermove', (event) => {
      const drag = legendDrag;
      if (!drag || drag.pointerId !== event.pointerId || drag.plane.id !== id) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      const factor = 1 + (dx * drag.w + dy * drag.h) / (drag.w ** 2 + drag.h ** 2);
      const scale = clampLegendScale(drag.startScale * factor, drag.maxScale);
      if (scale === drag.scale) return;
      drag.scale = scale;
      setPlaneLegendResize({ plane: drag.plane, scale });
    });
    handle.addEventListener('pointerup', (event) => {
      if (legendDrag?.pointerId === event.pointerId) finishLegendResize(true);
    });
    handle.addEventListener('lostpointercapture', (event) => {
      if (legendDrag?.pointerId === event.pointerId) finishLegendResize(false);
    });
    handle.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -0.1, ArrowUp: -0.1, ArrowRight: 0.1, ArrowDown: 0.1 }[event.key];
      if (event.key === 'Escape' && legendDrag) {
        event.preventDefault();
        event.stopPropagation();
        const pointerId = legendDrag.pointerId;
        finishLegendResize(false);
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      }
      if (!step || legendDrag) return;
      event.preventDefault();
      event.stopPropagation();
      const plane = legendPlane(id);
      const layout = plane && coordinatePlaneLegendLayout(plane, state.camera.zoom);
      if (!plane || !layout) return;
      const scale = clampLegendScale(layout.scale + step, layout.maxScale);
      if (scale !== layout.scale) replace(plane, { ...plane, graphLegendScale: scale }, true);
    });
    return handle;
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
        const group = controls.get(plane.id) ?? makeControls(plane.id);
        controls.set(plane.id, group);
        const { trigger, lock, view, legend } = group;
        visible.add(plane.id);
        const size = touch.matches ? 40 : 32;
        const x = Math.max(size + 12, Math.min(width - size - 8, right - size - 8));
        const y = Math.max(8, Math.min(height - 2 * size - 12, top + 8));
        trigger.style.translate = `${x}px ${y}px`;
        lock.style.translate = `${x - size - 4}px ${y}px`;
        const label = plane.locked ? 'Разблокировать' : 'Заблокировать';
        if (lock.title !== label) {
          lock.title = label;
          lock.setAttribute('aria-label', label);
          lock.innerHTML = plane.locked ? CLOSED_LOCK : OPEN_LOCK;
        }
        const hovered =
          !!pointer &&
          (pointer.planeId === plane.id ||
            (pointer.x >= left && pointer.x <= right && pointer.y >= top && pointer.y <= bottom));
        const selected = state.selection.has(plane.id);
        const shown = hovered || (touch.matches && selected);
        const lockShown = shown || (touch.matches && !!plane.locked);
        showControl(trigger, shown);
        showControl(lock, lockShown);
        showControl(view, shown && !plane.locked);

        const bottomY = Math.min(height - size - 8, Math.max(y + size + 4, bottom - size - 8));
        const viewWidth = 3 * size + 2;
        const graphsAllowed = canManageGraphs();
        const drag = legendDrag?.plane === plane ? legendDrag : undefined;
        const legendLayout =
          graphsAllowed &&
          plane.graphLegend &&
          !planeGraphPreviewActive(plane) &&
          coordinatePlaneLegendLayout(drag ? { ...plane, graphLegendScale: drag.scale } : plane, cam.zoom);
        legend.hidden = !legendLayout;
        if (legendLayout) {
          const x = left + (legendLayout.inset + legendLayout.width) * cam.zoom;
          const y = top + (legendLayout.inset + legendLayout.height) * cam.zoom;
          legend.style.translate = `${x}px ${y}px`;
        }
        const graphX = Math.max(8, Math.min(left + 8, width - viewWidth - size - 12));
        const viewLeft = graphsAllowed ? graphX + size + 4 : 8;
        const viewX = Math.max(viewLeft, Math.min(width - viewWidth - 8, right - viewWidth - 8));
        view.style.translate = `${viewX}px ${bottomY}px`;
        if (graphsAllowed) {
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
            graph.innerHTML = ICONS.graph;
            const button = graph;
            graph.addEventListener('click', () => graphPanel.open(button));
            graphTriggers.set(plane.id, graph);
            layer.append(graph);
          }
          graphVisible.add(plane.id);
          graph.style.translate = `${graphX}px ${bottomY}px`;
          showControl(graph, lockShown);
        }
      }
    }
    if (legendDrag && legendPlane(legendDrag.plane.id) !== legendDrag.plane) finishLegendResize(false);
    for (const [id, { trigger, lock, view, legend }] of controls) {
      if (visible.has(id)) continue;
      if (anchor === trigger) close(false);
      trigger.remove();
      lock.remove();
      view.remove();
      legend.remove();
      controls.delete(id);
    }
    for (const [id, trigger] of graphTriggers) {
      if (graphVisible.has(id)) continue;
      graphPanel.closeFor(id);
      trigger.remove();
      graphTriggers.delete(id);
    }
    graphPanel.sync(cam);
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
    if (event.key !== 'Escape') event.stopPropagation();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !anchor) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  onChange(() => {
    if (openId) syncControls();
    graphPanel.sync();
  });
  onBoardFrame(layout);
  wrap.addEventListener('pointermove', (event) => {
    const bounds = wrap.getBoundingClientRect();
    const control =
      event.target instanceof Element ? event.target.closest<HTMLElement>('.plane-controls [data-plane-id]') : null;
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top, planeId: control?.dataset.planeId };
    layout(state.camera);
  });
  wrap.addEventListener('pointerleave', () => {
    pointer = undefined;
    layout(state.camera);
  });
}
