import { GRAPH_LIMITS, newPlaneGraph, planeGraphs, withPlaneGraphs, withPointOptions } from './coordinate-plane-graphs';
import type { BindGraphDrag } from './coordinate-plane-formula-drag';
import { graphExpressionResource, resourceForGraph } from './coordinate-plane-graph-render';
import { withGraphParameters } from './coordinate-plane-parameters';
import {
  createPlaneParameterPanel,
  createPlaneParameterSettings,
  type PlaneParameterTarget,
} from './coordinate-plane-parameter-panel';
import { planePlaybackSnapshot } from './coordinate-plane-playback';
import { planePointPresence, planePointViewport } from './coordinate-plane-point-render';
import { hitTest } from './geom';
import { BAR_LAYOUT_EVENT, collectBarObstacles, freeRects, placeRectAvoidingObstacles } from './floating-bounds';
import { ICONS, ICON_CHECK, WIDTH_ICON } from './icons';
import { configureMathfield } from './math/field';
import { canonicalMathLatex } from './math/expression';
import { createHandwritingPad } from './math/handwriting-pad';
import type { MathfieldElement } from './math/mathlive';
import { claimMenu, closeMenu, openMenu, releaseMenu } from './menu-motion';
import { attachOverlayScroll } from './overlay-scroll';
import { mathPicture, setPlaneGraphPreview } from './renderer';
import { pushHistory, replaceElements, state, uid } from './state';
import { createTabPill } from './tab-pill';
import { createToggleSwitch, setToggleChecked } from './toggle-switch';
import { buildDropSlider } from './width-slider';
import type { Camera, CoordinatePlaneEl, CoordinatePlaneGraph, PlaneGraphPointOptions } from './types';

const MENU = 'coordinatePlaneGraphs';
const SETTINGS_WIDTH = 232;
const FORMULA_HINT = 'Введите выражение от x';
const COLORS = [
  ['#1f2329', 'Чёрный'],
  ['#595959', 'Серый'],
  ['#ffffff', 'Белый'],
  ['#bd0a0a', 'Красный'],
  ['#a65308', 'Оранжевый'],
  ['#af7e04', 'Жёлтый'],
  ['#147959', 'Зелёный'],
  ['#087681', 'Бирюзовый'],
  ['#659df2', 'Голубой'],
  ['#235ccc', 'Синий'],
  ['#7047a8', 'Фиолетовый'],
  ['#b33468', 'Розовый'],
] as const;
const STYLES = [
  ['solid', 'Сплошная'],
  ['dashed', 'Штриховая'],
  ['dotted', 'Точечная'],
] as const;

type Graph = CoordinatePlaneGraph;
interface Draft {
  original?: Graph;
  graph: Graph;
  automatic: boolean;
  field?: MathfieldElement;
  initialValue?: string;
  handwriting?: ReturnType<typeof createHandwritingPad>;
  recognizedLatex?: string;
  recognizedFieldValue?: string;
  flags?: PlaneGraphPointOptions;
  revision: number;
}
interface Row {
  group: HTMLDivElement;
  row: HTMLDivElement;
  formula: HTMLButtonElement;
  image: HTMLSpanElement;
  visibility: HTMLButtonElement;
  settings: HTMLButtonElement;
  variables: ReturnType<typeof createPlaneParameterPanel>;
  variableNames: readonly string[];
  graph?: Graph;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

function labelButton(element: HTMLButtonElement, label: string): void {
  element.title = label;
  element.setAttribute('aria-label', label);
}

function button(label: string, action: () => void, icon?: string): HTMLButtonElement {
  const element = node('button', icon ? 'plane-graph-icon' : 'plane-menu-button', icon ? undefined : label);
  element.type = 'button';
  if (icon) {
    element.innerHTML = icon;
    labelButton(element, label);
  }
  element.addEventListener('click', action);
  return element;
}

function flag(parent: HTMLElement, text: string, change: (enabled: boolean) => void): HTMLInputElement {
  const label = createToggleSwitch({
    label: text,
    checked: false,
    onChange: change,
    className: 'grid-switch plane-graph-toggle',
  });
  parent.append(label);
  return label.querySelector('input')!;
}

function showHeading(): HTMLElement {
  return node('h3', 'plane-graph-divider', 'Показать');
}

export function createPlaneGraphsPanel(
  canvas: HTMLCanvasElement,
  canEdit: () => boolean,
  bindGraphDrag: BindGraphDrag,
) {
  const wrap = canvas.parentElement!;
  const panel = node('section', 'popup-menu coordinate-plane-menu plane-graphs-panel');
  panel.id = 'coordinate-plane-graphs';
  panel.hidden = panel.inert = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'plane-graphs-title');
  wrap.append(panel);

  let anchor: HTMLButtonElement | undefined;
  let camera = state.camera;
  let pageId: string;
  let projectId: string;
  let shownPlane: CoordinatePlaneEl | undefined;
  let variableSnapshot: CoordinatePlaneEl | undefined;
  let draft: Draft | undefined;
  let settingsId: string | undefined;
  let shownDraftGraph: Graph | undefined;
  let shownSettingsId: string | undefined;
  let settingsGraph: Graph | undefined;
  let settingsFlags: PlaneGraphPointOptions | undefined;
  let pointRangeKey = '';
  let hasPoints = false;
  let timer: ReturnType<typeof setTimeout>;
  let Mathfield: typeof MathfieldElement | undefined;
  const rows = new Map<string, Row>();
  const list = node('div', 'plane-graph-list');
  const editor = node('div', 'plane-graph-editor');
  const fieldSlot = node('div', 'plane-graph-field');
  const fieldGrip = node('span', 'plane-graph-formula-grip');
  fieldGrip.innerHTML = ICONS.grip;
  fieldGrip.title = 'Перетащить формулу';
  bindGraphDrag(fieldGrip, () => {
    const active = draft;
    const plane = current();
    if (!active?.field || !plane) return;
    const value = active.field.getValue('latex');
    return {
      latex: draftLatex(active, value),
      planeId: plane.id,
      current: () => draft === active && active.field?.getValue('latex') === value && current()?.id === plane.id,
    };
  });
  const fieldHint = node('span', 'plane-graph-placeholder', FORMULA_HINT);
  fieldHint.setAttribute('aria-hidden', 'true');
  const inkSlot = node('div', 'plane-graph-ink');
  inkSlot.hidden = true;
  const modes = createTabPill({
    tabs: [
      { value: 'keyboard', label: 'Клавиатура' },
      { value: 'handwriting', label: 'От руки' },
    ],
    value: 'keyboard',
    label: 'Способ ввода графика',
    onChange: changeMode,
  });
  const status = node('p', 'plane-graph-status');
  status.setAttribute('aria-live', 'polite');
  const heading = node('h2', '', 'Графики');
  heading.id = 'plane-graphs-title';
  const empty = node('p', 'plane-hint', 'Добавьте формулу функции от x.');
  const add = button('Добавить график', () => void startDraft(), ICONS.plus);
  const title = node('header', 'plane-graph-header');
  title.append(heading, add);
  const keyboard = button(
    'Математическая клавиатура',
    () => {
      const virtual = window.mathVirtualKeyboard;
      if (virtual.visible) virtual.hide();
      else {
        if (draft?.handwriting) {
          modes.setValue('keyboard');
          changeMode('keyboard');
        }
        draft?.field?.focus();
        virtual.show();
      }
    },
    ICONS.keyboard,
  );
  keyboard.classList.add('plane-graph-keyboard');
  keyboard.setAttribute('aria-pressed', 'false');

  const cancel = button(
    'Отмена',
    () => {
      finishDraft();
      add.focus({ preventScroll: true });
    },
    ICONS.del,
  );
  const save = button('Сохранить', () => void validate(true), ICON_CHECK);
  save.classList.add('plane-graph-save');
  const controls = node('div', 'plane-graph-editor-controls');
  controls.append(modes.el, cancel, save);
  editor.append(controls, inkSlot, status);

  const settings = node('section', 'plane-graph-settings');
  settings.id = 'plane-graph-settings';
  settings.hidden = true;
  settings.tabIndex = -1;
  settings.setAttribute('role', 'dialog');
  settings.setAttribute('aria-label', 'Параметры графика');
  wrap.append(settings);

  const widthRow = node('div', 'ctx-range ctx-width');
  const widthIcon = node('span', 'ctx-range-icon');
  widthIcon.innerHTML = WIDTH_ICON;
  widthIcon.title = 'Толщина';
  const slider = node('div', 'ctx-drop-slider');
  const widthValue = node('span', 'ctx-range-val');
  const setWidth = buildDropSlider(slider, 2.4, GRAPH_LIMITS.width[0], GRAPH_LIMITS.width[1], (width, first) =>
    changeStyle({ width }, first),
  );
  const widthFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
  widthRow.append(widthIcon, slider, widthValue);
  const colors = node('div', 'plane-graph-colors');
  colors.setAttribute('role', 'group');
  colors.setAttribute('aria-label', 'Цвет');
  const swatches = COLORS.map(([color, label]) => {
    const control = button(label, () => changeStyle({ color }));
    control.className = 'ctx-swatch';
    control.textContent = '';
    labelButton(control, label);
    control.style.setProperty('--sw', color);
    colors.append(control);
    return { color, control };
  });
  const lineStyles = node('div', 'plane-graph-line-styles');
  lineStyles.setAttribute('role', 'group');
  lineStyles.setAttribute('aria-label', 'Линия');
  const lineButtons = STYLES.map(([style, label]) => {
    const control = button(label, () => changeStyle({ style }));
    const sample = node('span');
    sample.style.borderTopStyle = style;
    control.replaceChildren(sample);
    labelButton(control, label);
    lineStyles.append(control);
    return { style, control };
  });
  const ownFlags = node('div', 'plane-point-flags');
  const graphFlags = (
    [
      ['roots', 'Нули функции'],
      ['yIntercept', 'Пересечение с осью Y'],
      ['extrema', 'Экстремумы'],
    ] as const
  ).map(([key, label]) => ({ key, input: flag(ownFlags, label, (enabled) => changeGraphFlag(key, enabled)) }));
  const settingsScroller = node('div', 'plane-graph-scroll');
  const settingsContent = node('div', 'plane-graph-settings-content');
  settingsContent.append(widthRow, colors, lineStyles, showHeading(), ownFlags);
  settingsScroller.append(settingsContent);
  settings.append(settingsScroller);
  attachOverlayScroll(settingsScroller, { axis: 'y', host: settings });
  const variableSettings = createPlaneParameterSettings(current);
  wrap.append(variableSettings.surface);
  attachOverlayScroll(variableSettings.scroller, { axis: 'y', host: variableSettings.surface });

  const shared = node('section', 'plane-point-shared');
  const planeFlags = node('div', 'plane-point-flags');
  const planeFlag = (key: 'intersections' | 'coordinates', label: string) =>
    flag(planeFlags, label, (enabled) => {
      const plane = current();
      if (plane)
        commitPlane(plane, withPointOptions(plane, { ...plane.significantPoints, [key]: enabled ? true : undefined }));
    });
  const intersections = planeFlag('intersections', 'Пересечения графиков');
  const coordinates = planeFlag('coordinates', 'Показывать координаты точек');
  const legend = flag(planeFlags, 'Легенда графиков', (enabled) => {
    const plane = current();
    if (!plane?.graphs?.length) return;
    const { graphLegend: _legend, ...rest } = plane;
    commitPlane(plane, enabled ? { ...rest, graphLegend: true } : rest);
  });
  shared.append(showHeading(), planeFlags);
  const scroller = node('div', 'plane-graph-scroll');
  const content = node('div', 'plane-graphs-content');
  content.append(title, empty, list, shared);
  scroller.append(content);
  panel.append(scroller);
  attachOverlayScroll(scroller, { axis: 'y', host: panel });
  new ResizeObserver(position).observe(panel);

  function current(): CoordinatePlaneEl | undefined {
    if (!anchor || state.view !== 'board' || !canEdit() || state.project.id !== projectId || state.pageId !== pageId)
      return;
    return state.board.elements.find(
      (el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && el.id === anchor?.dataset.planeId,
    );
  }

  function position(): void {
    if (!anchor || !shownPlane || panel.hidden || panel.classList.contains('mm-morph')) return;
    const bounds = wrap.getBoundingClientRect();
    const buttonBounds = anchor.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    const keyboardTop =
      draft?.field && window.mathVirtualKeyboard.visible
        ? window.mathVirtualKeyboard.boundingRect.top - bounds.top
        : wrap.clientHeight;
    const available = Math.max(0, Math.min(wrap.clientHeight, keyboardTop));
    const areaBounds = {
      left: margin,
      top: margin,
      right: Math.max(margin, wrap.clientWidth - margin),
      bottom: Math.max(margin, available - margin),
    };
    const obstacles = collectBarObstacles(bounds, margin, undefined, panel);
    const free = freeRects(areaBounds, obstacles);
    const widestFree = Math.max(0, ...free.filter((a) => a.bottom - a.top >= 60).map((a) => a.right - a.left));
    const maxAllowedWidth = widestFree > 0 ? widestFree : Math.max(0, areaBounds.right - areaBounds.left);

    const below = buttonBounds.bottom - bounds.top + gap;
    const above = Math.min(buttonBounds.top - bounds.top - gap, available - margin);
    const planeLeft = (shownPlane.x - camera.x) * camera.zoom;
    const planeRight = planeLeft + shownPlane.w * camera.zoom;
    const rightLimit = wrap.clientWidth - margin;
    const minWidth = Math.max(0, Math.min(292, maxAllowedWidth));
    const rawLeft = Math.max(margin, Math.min(planeLeft, rightLimit - minWidth));
    const rawRight = Math.min(rightLimit, Math.max(rawLeft + minWidth, planeRight));
    const panelWidth = Math.min(maxAllowedWidth, Math.max(minWidth, rawRight - rawLeft));
    panel.style.width = px(panelWidth);

    const inline = variableSettings.target?.row ?? (settingsId ? rows.get(settingsId)?.group : undefined);
    const surface = variableSettings.target ? variableSettings.surface : settings;
    const subScroller = variableSettings.target ? variableSettings.scroller : settingsScroller;

    const naturalHeight = Math.max(scroller.scrollHeight + 2, 40);
    const placed = placeRectAvoidingObstacles({
      bounds: areaBounds,
      obstacles,
      width: panelWidth,
      height: naturalHeight,
      minHeight: 60,
      candidates: [
        { x: rawLeft, y: below },
        { x: rawLeft, y: above - naturalHeight },
      ],
    });
    const left = placed.left;
    const right = left + panelWidth;

    const surfaceHeight = Math.max(subScroller.scrollHeight + 2, 40);
    const fitsAt = (sx: number, sy: number) =>
      free.some(
        (a) =>
          sx >= a.left &&
          sx + SETTINGS_WIDTH <= a.right &&
          sy >= a.top &&
          sy + Math.min(surfaceHeight, 120) <= a.bottom,
      );
    // На сенсорном экране настройки раскрываются под строкой графика или переменной.
    const floating = inline && !matchMedia('(any-pointer: coarse)').matches;
    const besideRight = floating && fitsAt(right + gap, placed.top);
    const besideLeft = !besideRight && floating && fitsAt(left - gap - SETTINGS_WIDTH, placed.top);
    const beside = Boolean(besideRight || besideLeft);
    if (inline) {
      const parent = beside ? wrap : inline;
      if (surface.parentElement !== parent) {
        parent.append(surface);
        if (!beside) surface.removeAttribute('style');
      }
      surface.classList.toggle('plane-graph-settings-floating', beside);
    }

    const finalHeight = Math.max(scroller.scrollHeight + 2, 40);
    const finalPlaced =
      finalHeight === naturalHeight
        ? placed
        : placeRectAvoidingObstacles({
            bounds: areaBounds,
            obstacles,
            width: panelWidth,
            height: finalHeight,
            minHeight: 60,
            candidates: [
              { x: rawLeft, y: below },
              { x: rawLeft, y: above - finalHeight },
            ],
          });

    panel.style.left = px(finalPlaced.left);
    panel.style.maxHeight = px(Math.max(40, finalPlaced.maxHeight));
    panel.style.top = px(finalPlaced.top);
    if (beside) {
      const subX = besideRight ? finalPlaced.left + panelWidth + gap : finalPlaced.left - gap - SETTINGS_WIDTH;
      const subPlaced = placeRectAvoidingObstacles({
        bounds: areaBounds,
        obstacles,
        width: SETTINGS_WIDTH,
        height: surfaceHeight,
        minHeight: 60,
        candidates: [{ x: subX, y: finalPlaced.top }],
      });
      surface.style.left = px(subPlaced.left);
      surface.style.top = px(subPlaced.top);
      surface.style.width = px(SETTINGS_WIDTH);
      surface.style.maxHeight = px(Math.max(40, subPlaced.maxHeight));
    }
  }
  document.addEventListener(BAR_LAYOUT_EVENT, position);

  function keyboardLayout(): void {
    keyboard.setAttribute('aria-pressed', String(window.mathVirtualKeyboard.visible));
    position();
  }

  function updateShared(plane: CoordinatePlaneEl, previous: CoordinatePlaneEl | undefined): void {
    const view = planePointViewport(plane, camera, wrap.clientWidth, wrap.clientHeight);
    const options = plane.significantPoints;
    const graphs = planeGraphs(plane);
    const before = planeGraphs(previous);
    const graphsChanged =
      plane.graphs !== previous?.graphs &&
      (graphs.length !== before.length ||
        graphs.some(({ id, latex, visible }, index) => {
          const graph = before[index];
          return graph.id !== id || graph.latex !== latex || graph.visible !== visible;
        }));
    const rangeKey = Object.values(view).join('/');
    if (
      graphsChanged ||
      plane.settings !== previous?.settings ||
      plane.parameters !== previous?.parameters ||
      rangeKey !== pointRangeKey
    )
      hasPoints = false;
    pointRangeKey = rangeKey;
    const visible = graphs.filter((graph) => graph.visible);
    const hasPointSources =
      (options?.intersections && visible.length > 1) ||
      visible.some(({ id }) => options?.graphs && Object.hasOwn(options.graphs, id));
    hasPoints = hasPointSources && (planePointPresence(planePlaybackSnapshot(plane, pageId), view) ?? hasPoints);
    const showIntersections = graphs.length >= 2;
    intersections.parentElement!.toggleAttribute('hidden', !showIntersections);
    coordinates.disabled = !hasPoints;
    shared.hidden = graphs.length === 0;
    setToggleChecked(legend, !!plane.graphLegend, false);
    setToggleChecked(intersections, !!options?.intersections, false);
    setToggleChecked(coordinates, !!options?.coordinates, false);
  }

  function activeSettings(plane: CoordinatePlaneEl): Graph | undefined {
    if (!settingsId) return;
    if (draft?.graph.id === settingsId && !draft.original) return draft.graph;
    return planeGraphs(plane).find(({ id }) => id === settingsId);
  }

  function updateSettings(plane: CoordinatePlaneEl): void {
    const graph = activeSettings(plane);
    settings.hidden = !graph;
    if (!graph) {
      settingsId = undefined;
      settingsGraph = settingsFlags = undefined;
      return;
    }
    const flags = graph === draft?.graph && !draft.original ? draft.flags : graphFlagsFor(plane, graph.id);
    if (settingsGraph === graph && settingsFlags === flags) return;
    settingsGraph = graph;
    settingsFlags = flags;
    setWidth(graph.width);
    widthValue.textContent = widthFormat.format(graph.width);
    for (const { color, control } of swatches) {
      const selected = graph.color.toLowerCase() === color;
      control.classList.toggle('active', selected);
      control.setAttribute('aria-pressed', String(selected));
    }
    for (const { style, control } of lineButtons) control.setAttribute('aria-pressed', String(graph.style === style));
    for (const { key, input } of graphFlags) setToggleChecked(input, !!flags?.[key], false);
  }

  function graphFlagsFor(plane: CoordinatePlaneEl, id: string): PlaneGraphPointOptions | undefined {
    const flags = plane.significantPoints?.graphs;
    return flags && Object.hasOwn(flags, id) ? flags[id] : undefined;
  }

  function toggleSettings(id: string): void {
    if (!current()) return;
    closeVariableSettings(false);
    settingsId = settingsId === id ? undefined : id;
    render();
    focusSettings(settings);
  }

  function toggleVariableSettings(target: PlaneParameterTarget): void {
    const same = target === variableSettings.target;
    closeVariableSettings(false);
    if (same) return;
    settingsId = undefined;
    variableSettings.open(target);
    render();
    focusSettings(variableSettings.surface);
  }

  function closeVariableSettings(focus: boolean): void {
    const trigger = variableSettings.close();
    if (!trigger) return;
    if (variableSettings.surface.parentElement !== wrap) wrap.append(variableSettings.surface);
    position();
    if (focus) trigger.focus({ preventScroll: true });
  }

  function focusSettings(surface: HTMLElement): void {
    if (surface.hidden) return;
    if (surface.parentElement !== wrap) {
      const top = surface.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      if (top + surface.offsetHeight > scroller.clientHeight)
        scroller.scrollTop += Math.min(top - 8, top + surface.offsetHeight - scroller.clientHeight + 8);
    }
    surface.focus({ preventScroll: true });
  }

  function changeStyle(change: Partial<Pick<Graph, 'color' | 'style' | 'width'>>, first = true): void {
    const plane = current();
    const graph = plane && activeSettings(plane);
    if (!plane || !graph || Object.entries(change).every(([key, value]) => graph[key as keyof Graph] === value)) return;
    const next = { ...graph, ...change };
    if (draft?.graph === graph && !draft.original) {
      draft.graph = next;
      render();
      void validate(false);
    } else {
      const graphs = planeGraphs(plane).map((item) => (item === graph ? next : item));
      commitPlane(plane, withPlaneGraphs(plane, graphs), first);
    }
  }

  function changeGraphFlag(key: keyof PlaneGraphPointOptions, enabled: boolean): void {
    const plane = current();
    const graph = plane && activeSettings(plane);
    if (!plane || !graph) return;
    const change = { [key]: enabled ? (true as const) : undefined };
    if (draft?.graph === graph && !draft.original) {
      draft.flags = { ...draft.flags, ...change };
      return;
    }
    const options = plane.significantPoints;
    const flags = { ...graphFlagsFor(plane, graph.id), ...change };
    commitPlane(plane, withPointOptions(plane, { ...options, graphs: { ...options?.graphs, [graph.id]: flags } }));
  }

  function showFormula(row: Row, graph: Graph): void {
    const color = getComputedStyle(panel).color;
    const rgb = color
      .match(/\d+/g)
      ?.slice(0, 3)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('');
    row.image.textContent = '…';
    row.formula.setAttribute('aria-label', 'Изменить формулу');
    void mathPicture(graph.latex, rgb ? '#' + rgb : '#1f2329').promise.then(
      ({ image, math }) => {
        if (row.graph?.latex !== graph.latex) return;
        const thumbnail = image.cloneNode() as HTMLImageElement;
        thumbnail.alt = '';
        thumbnail.draggable = false;
        labelButton(row.formula, 'Изменить формулу «' + math + '»');
        row.image.replaceChildren(thumbnail);
      },
      () => {
        if (row.graph?.latex === graph.latex) row.image.textContent = 'Формула недоступна';
      },
    );
  }

  function createRow(id: string): Row {
    const group = node('div', 'plane-graph-group');
    const row = node('div', 'plane-graph-row');
    row.dataset.graphId = id;
    const formula = button('Изменить формулу', () => {
      const plane = current();
      const graph = planeGraphs(plane).find((item) => item.id === id);
      if (graph) void startDraft(graph);
    });
    formula.classList.add('plane-graph-formula');
    bindGraphDrag(formula, () => {
      const plane = current();
      const graph = planeGraphs(plane).find((item) => item.id === id);
      if (!plane || !graph) return;
      return {
        latex: graph.latex,
        planeId: plane.id,
        current: () => {
          const latest = current();
          return (
            latest?.id === plane.id && planeGraphs(latest).some((item) => item.id === id && item.latex === graph.latex)
          );
        },
      };
    });
    const image = node('span', 'plane-graph-math');
    formula.replaceChildren(image);
    const remove = button(
      'Удалить график',
      () => {
        const plane = current();
        if (!plane) return;
        if (draft?.graph.id === id && !draft.original) {
          finishDraft();
          add.focus({ preventScroll: true });
        } else {
          if (draft?.graph.id === id) finishDraft();
          add.focus({ preventScroll: true });
          commit(
            plane,
            planeGraphs(plane).filter((graph) => graph.id !== id),
          );
        }
      },
      ICONS.zoomOut,
    );
    remove.classList.add('plane-graph-remove');
    const visibility = button(
      'Скрыть график',
      () => {
        const plane = current();
        if (!plane) return;
        const next = planeGraphs(plane).map((item) => (item.id === id ? { ...item, visible: !item.visible } : item));
        commit(plane, next);
      },
      ICONS.eye,
    );
    visibility.classList.add('plane-graph-visibility');
    const options = button('Параметры', () => toggleSettings(id), ICONS.settings);
    options.classList.add('plane-graph-options');
    options.setAttribute('aria-controls', settings.id);
    options.setAttribute('aria-haspopup', 'dialog');
    row.append(remove, formula, visibility, options);
    const variables = createPlaneParameterPanel(
      id,
      current,
      toggleVariableSettings,
      (section, open) => {
        if (!open && variableSettings.target && section.contains(variableSettings.target.row))
          closeVariableSettings(false);
        position();
      },
      button,
    );
    group.append(row, variables.section);
    return { group, row, formula, image, visibility, settings: options, variables, variableNames: [] };
  }

  function render(): void {
    const plane = current();
    if (!plane) {
      close(false);
      return;
    }
    const previous = shownPlane;
    const changed = previous !== plane;
    shownPlane = plane;
    const graphs = planeGraphs(plane);
    if (draft?.original && !graphs.some(({ id }) => id === draft?.original?.id)) {
      finishDraft();
      return;
    }
    if (changed || shownDraftGraph !== draft?.graph || shownSettingsId !== settingsId) {
      updateSettings(plane);
      renderRows(graphs);
      variableSnapshot = undefined;
      shownDraftGraph = draft?.graph;
      shownSettingsId = settingsId;
    }
    updateShared(plane, previous);
    const snapshot = planePlaybackSnapshot(plane, pageId);
    if (variableSnapshot !== snapshot) {
      variableSnapshot = snapshot;
      for (const row of rows.values()) row.variables.update(plane, snapshot, row.variableNames);
      variableSettings.update(snapshot);
    }
    if (variableSettings.target && !list.contains(variableSettings.target.row)) closeVariableSettings(false);
    position();
    if (changed && draft?.field) void validate(false);
  }

  function renderRows(graphs: readonly Graph[]): void {
    const entries = draft && !draft.original ? [...graphs, draft.graph] : graphs;
    for (const [id, row] of rows) {
      if (entries.some((graph) => graph.id === id)) continue;
      row.group.remove();
      rows.delete(id);
    }
    let sibling = list.firstElementChild;
    for (const graph of entries) {
      const row = rows.get(graph.id) ?? createRow(graph.id);
      rows.set(graph.id, row);
      const editing = draft?.graph.id === graph.id;
      if (row.group !== sibling) list.insertBefore(row.group, sibling);
      sibling = row.group.nextElementSibling;
      row.formula.hidden = row.visibility.hidden = editing;
      row.settings.setAttribute('aria-expanded', String(settingsId === graph.id));
      row.row.classList.toggle('plane-graph-hidden', !graph.visible);
      row.row.style.setProperty('--graph-line-color', graph.color);
      row.row.style.setProperty('--graph-line-style', graph.style);
      if (row.graph?.visible !== graph.visible) {
        labelButton(row.visibility, graph.visible ? 'Скрыть график' : 'Показать график');
        row.visibility.innerHTML = graph.visible ? ICONS.eye : ICONS.eyeOff;
      }
      const previous = row.graph;
      row.graph = graph;
      if (graph.latex && previous?.latex !== graph.latex) {
        showFormula(row, graph);
        const resource = resourceForGraph(graph);
        const updateNames = (result: NonNullable<typeof resource.result>) => {
          const plane = current();
          if (!plane || rows.get(graph.id) !== row || row.graph?.latex !== graph.latex) return;
          row.variableNames = 'function' in result ? result.parameters : [];
          row.variables.update(plane, planePlaybackSnapshot(plane, pageId), row.variableNames);
          if (variableSettings.target && !list.contains(variableSettings.target.row)) closeVariableSettings(false);
          position();
        };
        if (resource.result) updateNames(resource.result);
        else void resource.promise.then(updateNames);
      }
      if (editing && fieldSlot.parentElement !== row.row) {
        row.row.insertBefore(fieldSlot, row.visibility);
        row.row.insertBefore(keyboard, row.settings);
        row.row.after(editor);
      }
    }
    empty.hidden = !!entries.length;
    add.disabled = graphs.length >= GRAPH_LIMITS.count;
    add.title = add.disabled ? 'До ' + GRAPH_LIMITS.count + ' графиков в одной плоскости' : 'Добавить график';
  }

  function commit(plane: CoordinatePlaneEl, graphs: Graph[]): void {
    commitPlane(plane, withPlaneGraphs(plane, graphs));
  }

  function commitPlane(plane: CoordinatePlaneEl, replacement: CoordinatePlaneEl, record = true): void {
    if (record) pushHistory(state.board.elements);
    replaceElements(
      state.board.elements.map((el) => (el === plane ? replacement : el)),
      plane.id,
    );
  }

  function report(message = '', error = false): void {
    status.textContent = message;
    status.hidden = !message;
    status.classList.toggle('plane-graph-error', error);
  }

  function draftLatex(active: Draft, value: string): string {
    const unchanged = value === active.initialValue ? active.original : undefined;
    const recognized = value === active.recognizedFieldValue ? active.recognizedLatex : undefined;
    return unchanged?.latex ?? canonicalMathLatex(recognized ?? value);
  }

  function refreshFieldDrag(value: string) {
    fieldGrip.hidden = !value.trim();
    fieldHint.hidden = !fieldGrip.hidden;
  }

  async function validate(saving: boolean): Promise<void> {
    const active = draft;
    const field = active?.field;
    if (!active || !field || !current()) return;
    const revision = ++active.revision;
    clearTimeout(timer);
    save.disabled = true;
    const value = field.getValue('latex');
    refreshFieldDrag(value);
    const latex = draftLatex(active, value);
    if (!latex.trim() || field.errors.length || /\\placeholder\b/.test(latex)) {
      setPlaneGraphPreview();
      if (latex.trim()) report('Проверьте запись формулы', true);
      else report();
      return;
    }
    const result = await graphExpressionResource(latex).promise;
    if (active !== draft || revision !== active.revision) return;
    const plane = current();
    if (!plane) return;
    if (!('function' in result)) {
      setPlaneGraphPreview();
      report(result.message, true);
      return;
    }
    const before = planeGraphs(plane);
    const original = before.find((item) => item.id === active.graph.id);
    if (active.original && (!original || active.original.latex !== original.latex)) {
      setPlaneGraphPreview();
      report('График изменился. Откройте формулу снова', true);
      return;
    }
    if (!original && before.length >= GRAPH_LIMITS.count) {
      report('Достигнут предел графиков в этой плоскости', true);
      return;
    }
    const previous = original && (await resourceForGraph(original).promise);
    const previousNames = previous && 'function' in previous ? previous.parameters : [];
    const latest = current();
    if (active !== draft || revision !== active.revision || latest?.id !== plane.id || latest.graphs !== plane.graphs)
      return;
    const graph = { ...(original ?? active.graph), latex };
    const next = original ? before.map((item) => (item === original ? graph : item)) : [...before, graph];
    if (saving) {
      const keepSettings = settingsId === graph.id;
      finishDraft(false);
      if (keepSettings) settingsId = graph.id;
      if (!original || original.latex !== graph.latex) {
        let replacement = withGraphParameters(
          withPlaneGraphs(latest, next),
          graph.id,
          result.parameters,
          previousNames,
        );
        if (active.flags) {
          const options = replacement.significantPoints;
          replacement = withPointOptions(replacement, {
            ...options,
            graphs: { ...options?.graphs, [graph.id]: active.flags },
          });
        }
        commitPlane(latest, replacement);
      } else render();
      add.focus({ preventScroll: true });
      return;
    }
    report();
    save.disabled = false;
    if (original?.latex === graph.latex) {
      setPlaneGraphPreview();
      return;
    }
    const preview = original ? before.map((item) => (item === original ? { ...graph, visible: true } : item)) : next;
    const { significantPoints: _options, ...previewPlane } = withGraphParameters(
      withPlaneGraphs(latest, preview),
      graph.id,
      result.parameters,
      previousNames,
    );
    setPlaneGraphPreview(latest, previewPlane);
  }

  function changeMode(mode: string): void {
    const active = draft;
    if (!active?.field || active.original) return;
    const field = active.field;
    const handwriting = mode === 'handwriting';
    if (handwriting === !!active.handwriting) return;
    if (handwriting) {
      const before = field.getValue('latex');
      const beforeRecognition = before === active.recognizedFieldValue ? active.recognizedLatex : undefined;
      let padValue: string | undefined;
      field.blur();
      window.mathVirtualKeyboard.hide();
      active.handwriting = createHandwritingPad({
        onExpression(latex) {
          if (draft !== active) return;
          if (!latex && (padValue === undefined || field.getValue('latex') !== padValue)) return;
          field.value = latex || before;
          active.recognizedLatex = latex || beforeRecognition;
          active.recognizedFieldValue = field.getValue('latex');
          padValue = latex ? active.recognizedFieldValue : undefined;
          void validate(false);
        },
        onCancel() {
          modes.setValue('keyboard');
          changeMode('keyboard');
        },
        onLayout: position,
      });
      inkSlot.replaceChildren(active.handwriting.el);
      inkSlot.hidden = false;
    } else {
      active.handwriting?.dispose();
      active.handwriting = undefined;
      inkSlot.hidden = true;
      inkSlot.replaceChildren();
      field.focus();
    }
    position();
  }

  function finishDraft(refresh = true): void {
    if (!draft) return;
    clearTimeout(timer);
    draft.handwriting?.dispose();
    if (draft.field) {
      window.mathVirtualKeyboard.removeEventListener('geometrychange', keyboardLayout);
      window.mathVirtualKeyboard.hide();
      keyboard.setAttribute('aria-pressed', 'false');
    }
    if (settingsId === draft.graph.id && !draft.original) settingsId = undefined;
    draft = undefined;
    editor.remove();
    keyboard.remove();
    fieldSlot.remove();
    fieldSlot.replaceChildren();
    inkSlot.hidden = true;
    inkSlot.replaceChildren();
    setPlaneGraphPreview();
    if (anchor && refresh) render();
  }

  async function startDraft(original?: Graph, automatic = false): Promise<void> {
    const plane = current();
    if (!plane) return;
    if (!original && draft && !draft.original) {
      draft.automatic = false;
      if (draft.field) {
        draft.field.focus();
        if (matchMedia('(pointer: coarse)').matches && !draft.handwriting) window.mathVirtualKeyboard.show();
      }
      return;
    }
    finishDraft(false);
    const graph = original ?? newPlaneGraph(uid(), planeGraphs(plane).length);
    const active: Draft = { original, graph, automatic, revision: 0 };
    draft = active;
    modes.el.hidden = true;
    modes.setValue('keyboard', { instant: true });
    keyboard.disabled = save.disabled = true;
    report('Загрузка редактора…');
    render();
    try {
      Mathfield ??= (await import('./math/mathlive')).MathfieldElement;
      if (draft !== active || !current()) return;
      const field = new Mathfield();
      configureMathfield(field, 'Формула графика');
      field.setAttribute('aria-placeholder', FORMULA_HINT);
      field.value = graph.latex;
      active.field = field;
      fieldSlot.append(field, fieldHint, fieldGrip);
      refreshFieldDrag(graph.latex);
      modes.el.hidden = !!original;
      active.initialValue = field.getValue('latex');
      field.addEventListener('input', () => {
        refreshFieldDrag(field.getValue('latex'));
        active.revision++;
        clearTimeout(timer);
        save.disabled = true;
        timer = setTimeout(() => void validate(false), 140);
      });
      window.mathVirtualKeyboard.addEventListener('geometrychange', keyboardLayout);
      keyboard.disabled = false;
      const touch = matchMedia('(pointer: coarse)').matches;
      if (!automatic || !touch) field.focus();
      if (touch && !automatic) window.mathVirtualKeyboard.show();
      void validate(false);
    } catch {
      if (draft === active) report('Клавиатурный редактор недоступен', true);
    }
  }

  function close(focus: boolean): void {
    if (!anchor) return;
    const trigger = anchor;
    anchor = undefined;
    finishDraft();
    closeVariableSettings(false);
    settingsId = shownPlane = undefined;
    settings.hidden = true;
    if (settings.parentElement !== wrap) wrap.append(settings);
    trigger.setAttribute('aria-expanded', 'false');
    panel.inert = true;
    releaseMenu(MENU);
    closeMenu(panel, !focus);
    if (focus) (trigger.inert ? canvas : trigger).focus({ preventScroll: true });
  }

  function open(trigger: HTMLButtonElement): void {
    if (!canEdit()) return;
    if (trigger === anchor) {
      close(true);
      return;
    }
    close(false);
    anchor = trigger;
    pageId = state.pageId;
    projectId = state.project.id;
    claimMenu(MENU, () => close(false));
    panel.inert = false;
    list.replaceChildren();
    rows.clear();
    trigger.setAttribute('aria-expanded', 'true');
    const plane = current();
    if (!plane) {
      close(false);
      return;
    }
    if (!planeGraphs(plane).length) void startDraft(undefined, true);
    else render();
    openMenu(panel, {
      from: trigger,
      place: position,
      onSettled: position,
      items: () => [title, empty, list, shared].filter((item) => !item.hidden),
    });
    if (!draft?.field) add.focus({ preventScroll: true });
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target;
      if (
        !anchor ||
        !(target instanceof Element) ||
        panel.contains(target) ||
        settings.contains(target) ||
        variableSettings.surface.contains(target) ||
        anchor.contains(target)
      )
        return;
      const plane = current();
      if (plane && target.closest<HTMLElement>('.plane-controls [data-plane-id]')?.dataset.planeId === plane.id) return;
      if (plane && target === canvas) {
        const bounds = canvas.getBoundingClientRect();
        const x = camera.x + (event.clientX - bounds.left) / camera.zoom;
        const y = camera.y + (event.clientY - bounds.top) / camera.zoom;
        if (hitTest(plane, x, y, 0)) return;
      }
      if (
        draft?.field &&
        (target.closest('.ML__keyboard, .ML__keyboard-container, .ML__popover, .ML__menu') ||
          (window.mathVirtualKeyboard.visible && event.clientY >= window.mathVirtualKeyboard.boundingRect.top))
      )
        return;
      close(false);
    },
    { capture: true },
  );

  function keydown(event: KeyboardEvent): void {
    if (event.isComposing || draft?.field?.mode === 'latex') return;
    if (event.key === 'Escape') {
      const dropdown = variableSettings.dropdown;
      if (dropdown) {
        dropdown.close();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (
        event.target instanceof HTMLInputElement &&
        event.target.closest('.number-input') &&
        event.target.value !== event.target.getAttribute('aria-valuetext')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (draft?.field && window.mathVirtualKeyboard.visible) window.mathVirtualKeyboard.hide();
      else if (variableSettings.target) closeVariableSettings(true);
      else if (settingsId) {
        const trigger = rows.get(settingsId)?.settings;
        settingsId = undefined;
        render();
        trigger?.focus({ preventScroll: true });
      } else if (draft && !(draft.automatic && !draft.handwriting && !draft.field?.getValue('latex').trim())) {
        finishDraft();
        add.focus({ preventScroll: true });
      } else close(true);
    } else if (event.key === 'Enter' && draft?.field && event.composedPath().includes(draft.field)) {
      event.preventDefault();
      event.stopPropagation();
      void validate(true);
    }
  }

  panel.addEventListener('keydown', keydown, { capture: true });
  document.addEventListener(
    'keydown',
    (event) => {
      if (!anchor || event.key !== 'Escape' || !(event.target instanceof Node)) return;
      if (
        !panel.contains(event.target) &&
        !settings.contains(event.target) &&
        !variableSettings.surface.contains(event.target)
      )
        keydown(event);
    },
    { capture: true },
  );
  settings.addEventListener(
    'keydown',
    (event) => {
      if (settings.parentElement === wrap) keydown(event);
    },
    { capture: true },
  );
  variableSettings.surface.addEventListener(
    'keydown',
    (event) => {
      if (variableSettings.surface.parentElement === wrap) keydown(event);
    },
    { capture: true },
  );
  for (const surface of [panel, settings, variableSettings.surface]) {
    for (const name of ['keydown', 'copy', 'cut', 'paste', 'contextmenu'])
      surface.addEventListener(name, (event) => event.stopPropagation());
  }

  return {
    open,
    closeFor(id: string) {
      if (anchor?.dataset.planeId === id) close(false);
    },
    sync(cam?: Camera) {
      if (cam) camera = cam;
      if (anchor) render();
    },
  };
}

function px(value: number): string {
  return value + 'px';
}
