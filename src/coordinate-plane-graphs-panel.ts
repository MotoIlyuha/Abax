import { GRAPH_LIMITS, newPlaneGraph, planeGraphs, withPlaneGraphs, withPointOptions } from './coordinate-plane-graphs';
import { graphExpressionResource, graphParameterNames } from './coordinate-plane-graph-render';
import { PARAMETER_LIMITS, withPlaneParameters } from './coordinate-plane-parameters';
import { createPlaneParameterPanel } from './coordinate-plane-parameter-panel';
import { hitTest } from './geom';
import { ICONS } from './icons';
import { configureMathfield } from './math/field';
import { canonicalMathLatex } from './math/expression';
import { createHandwritingPad } from './math/handwriting-pad';
import type { MathfieldElement } from './math/mathlive';
import { claimMenu, closeMenu, openMenu, releaseMenu } from './menu-motion';
import { mathPicture, setPlaneGraphPreview } from './renderer';
import { pushHistory, replaceElements, state, uid } from './state';
import { createSpoiler } from './spoiler';
import { createTabPill } from './tab-pill';
import type {
  Camera,
  CoordinatePlaneEl,
  CoordinatePlaneGraph,
  PlaneGraphPointOptions,
  PlanePointOptions,
} from './types';

const MENU = 'coordinatePlaneGraphs';
type Graph = CoordinatePlaneGraph;
interface Draft {
  original?: Graph;
  graph: Graph;
  field?: MathfieldElement;
  initialValue?: string;
  keyboardValue?: string;
  handwriting?: ReturnType<typeof createHandwritingPad>;
  recognizedLatex?: string;
  recognizedFieldValue?: string;
  revision: number;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

function button(label: string, action: () => void, icon?: string): HTMLButtonElement {
  const element = node('button', icon ? 'plane-graph-icon' : 'plane-menu-button', icon ? undefined : label);
  element.type = 'button';
  if (icon) {
    element.innerHTML = icon;
    element.title = label;
    element.setAttribute('aria-label', label);
  }
  element.addEventListener('click', action);
  return element;
}

export function createPlaneGraphsPanel(canvas: HTMLCanvasElement, canEdit: () => boolean) {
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
  let shown: readonly Graph[] | undefined;
  let shownPlane: CoordinatePlaneEl | undefined;
  let draft: Draft | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let Mathfield: typeof MathfieldElement | undefined;
  const list = node('div', 'plane-graph-list');
  const editor = node('div', 'plane-graph-editor');
  const fieldSlot = node('div', 'plane-graph-field');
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
        draft?.field?.focus();
        virtual.show();
      }
    },
    ICONS.keyboard,
  );

  const color = node('input');
  color.type = 'color';
  const width = node('input');
  width.type = 'number';
  width.min = String(GRAPH_LIMITS.width[0]);
  width.max = String(GRAPH_LIMITS.width[1]);
  width.step = 'any';
  const style = node('select');
  for (const [value, label] of [
    ['solid', 'Сплошная'],
    ['dashed', 'Штриховая'],
    ['dotted', 'Точечная'],
  ]) {
    const option = node('option', '', label);
    option.value = value;
    style.append(option);
  }
  const styles = node('div', 'plane-graph-styles');
  for (const [label, input] of [
    ['Цвет', color],
    ['Толщина', width],
    ['Линия', style],
  ] as const) {
    const field = node('label', 'plane-number');
    field.append(node('span', '', label), input);
    styles.append(field);
    input.addEventListener('change', () => void validate(false));
  }
  const cancel = button('Отмена', () => {
    finishDraft();
    add.focus({ preventScroll: true });
  });
  const save = button('Сохранить', () => void validate(true));
  save.classList.add('plane-graph-save');
  const actions = node('div', 'plane-graph-actions');
  actions.append(cancel, save);
  const entry = node('div', 'plane-graph-entry');
  entry.append(fieldSlot, keyboard);
  editor.append(modes.el, inkSlot, entry, status, styles, actions);
  editor.hidden = true;
  list.append(editor);
  const pointControls = node('div', 'plane-point-controls');
  const pointGraph = node('select');
  const pointGraphField = node('label', 'plane-number');
  pointGraphField.append(node('span', '', 'График'), pointGraph);
  pointControls.append(pointGraphField);
  const ownFlags = node('div', 'plane-point-flags');
  const graphFlag = (key: keyof PlaneGraphPointOptions, label: string) => {
    const input = flag(ownFlags, label, (plane, options, enabled) => {
      const id = pointGraph.value;
      if (!planeGraphs(plane).some((graph) => graph.id === id)) return;
      const previous = options.graphs && Object.hasOwn(options.graphs, id) ? options.graphs[id] : {};
      const next = { ...previous, [key]: enabled ? (true as const) : undefined };
      commitPlane(plane, withPointOptions(plane, { ...options, graphs: { ...options.graphs, [id]: next } }));
    });
    return { key, input };
  };
  const graphFlags = [
    graphFlag('roots', 'Нули функции'),
    graphFlag('yIntercept', 'Пересечение с осью Y'),
    graphFlag('extrema', 'Экстремумы'),
  ];
  pointControls.append(ownFlags);
  const planeFlags = node('div', 'plane-point-flags plane-point-shared');
  const planeFlag = (key: 'intersections' | 'coordinates', label: string) =>
    flag(planeFlags, label, (plane, options, enabled) => {
      commitPlane(plane, withPointOptions(plane, { ...options, [key]: enabled ? true : undefined }));
    });
  const intersections = planeFlag('intersections', 'Пересечения графиков');
  const coordinates = planeFlag('coordinates', 'Показывать координаты точек');
  pointControls.append(planeFlags);
  const significantPoints = createSpoiler({
    className: 'plane-point-settings',
    summary: 'Значимые точки',
    content: pointControls,
    onToggle: () => requestAnimationFrame(position),
  });
  let shownPointGraphs: readonly Graph[] | undefined;
  let shownOptionsKey = '';
  const variables = createPlaneParameterPanel(current, position, button);
  panel.append(title, empty, list, variables.section, significantPoints);
  new ResizeObserver(position).observe(panel);
  pointGraph.addEventListener('change', () => {
    const plane = current();
    if (plane) updatePointSettings(plane);
  });

  function flag(
    parent: HTMLElement,
    text: string,
    change: (plane: CoordinatePlaneEl, options: PlanePointOptions, enabled: boolean) => void,
  ): HTMLInputElement {
    const label = node('label', 'plane-flag', text);
    const input = node('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => {
      const plane = current();
      if (plane) change(plane, plane.significantPoints ?? {}, input.checked);
    });
    label.prepend(input);
    parent.append(label);
    return input;
  }

  function updatePointSettings(plane: CoordinatePlaneEl): void {
    const graphs = planeGraphs(plane);
    significantPoints.hidden = !graphs.length || !!draft;
    const options = plane.significantPoints;
    const key =
      shownPointGraphs === plane.graphs
        ? shownOptionsKey
        : JSON.stringify(graphs.map(({ id, latex, visible }) => [id, latex, visible]));
    shownPointGraphs = plane.graphs;
    if (key !== shownOptionsKey) {
      const selected = pointGraph.value;
      shownOptionsKey = key;
      pointGraph.replaceChildren(
        ...graphs.map((graph, index) => {
          const name = 'График ' + (index + 1);
          const suffix = graph.visible ? '' : ' (скрыт)';
          const option = node('option', '', name + suffix);
          option.value = graph.id;
          void mathPicture(graph.latex, '#1f2329').promise.then(
            ({ math }) => {
              option.textContent = name + ' · ' + math + suffix;
            },
            () => {},
          );
          return option;
        }),
      );
      if (graphs.some(({ id }) => id === selected)) pointGraph.value = selected;
    }
    const selected = pointGraph.value;
    const flags = options?.graphs && Object.hasOwn(options.graphs, selected) ? options.graphs[selected] : undefined;
    for (const { key, input } of graphFlags) input.checked = !!flags?.[key];
    intersections.checked = !!options?.intersections;
    coordinates.checked = !!options?.coordinates;
  }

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
    const keyboardTop =
      draft?.field && window.mathVirtualKeyboard.visible
        ? window.mathVirtualKeyboard.boundingRect.top - bounds.top
        : wrap.clientHeight;
    const available = Math.max(0, Math.min(wrap.clientHeight, keyboardTop));
    const below = buttonBounds.bottom - bounds.top + 6;
    const above = Math.min(buttonBounds.top - bounds.top - 6, available - margin);
    const spaceBelow = available - below - margin;
    const preferredHeight = draft?.handwriting
      ? 390
      : draft
        ? 230
        : significantPoints.open
          ? 380
          : variables.section.open && !variables.section.hidden
            ? 240
            : 100;
    const useBelow = spaceBelow >= preferredHeight || spaceBelow >= above - margin;
    const space = Math.max(0, useBelow ? spaceBelow : above - margin);
    const planeLeft = (shownPlane.x - camera.x) * camera.zoom;
    const planeRight = planeLeft + shownPlane.w * camera.zoom;
    const rightLimit = wrap.clientWidth - margin;
    const minWidth = Math.max(0, Math.min(292, rightLimit - margin));
    const left = Math.max(margin, Math.min(planeLeft, rightLimit - minWidth));
    const right = Math.min(rightLimit, Math.max(left + minWidth, planeRight));
    panel.style.left = px(left);
    panel.style.width = px(right - left);
    panel.style.maxHeight = px(space);
    panel.style.top = px(useBelow ? below : Math.max(margin, above - panel.offsetHeight));
  }

  function showFormula(target: HTMLElement, trigger: HTMLButtonElement, graph: Graph): void {
    const color = getComputedStyle(panel).color;
    const rgb = color
      .match(/\d+/g)
      ?.slice(0, 3)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('');
    target.textContent = '…';
    const picture = mathPicture(graph.latex, rgb ? '#' + rgb : '#1f2329');
    void picture.promise.then(
      ({ image, math }) => {
        const thumbnail = image.cloneNode() as HTMLImageElement;
        thumbnail.alt = '';
        trigger.setAttribute('aria-label', 'Изменить формулу «' + math + '»');
        target.replaceChildren(thumbnail);
      },
      () => {
        target.textContent = 'Формула недоступна';
      },
    );
  }

  function render(): void {
    const plane = current();
    if (!plane) {
      close(false);
      return;
    }
    const changed = shownPlane !== plane;
    shownPlane = plane;
    const graphs = plane.graphs;
    if (shown !== graphs || !list.dataset.ready) {
      shown = graphs;
      list.dataset.ready = 'true';
      for (const row of list.querySelectorAll('.plane-graph-row')) row.remove();
      for (const [index, graph] of (graphs ?? []).entries()) {
        const row = node('div', 'plane-graph-row');
        row.dataset.graphId = graph.id;
        row.style.order = String(index * 2);
        const remove = button('Удалить график', () => void removeGraph(plane.id, graph.id), ICONS.zoomOut);
        remove.classList.add('plane-graph-remove');
        const formula = button('Изменить формулу', () => {
          if (draft?.original?.id === graph.id) finishDraft();
          else void startDraft(graph);
        });
        formula.classList.add('plane-graph-formula');
        formula.setAttribute('aria-expanded', String(draft?.original?.id === graph.id));
        formula.style.setProperty('--graph-line-color', graph.color);
        formula.style.setProperty('--graph-line-style', graph.style);
        const image = node('span', 'plane-graph-math');
        formula.setAttribute('aria-label', 'Изменить формулу');
        showFormula(image, formula, graph);
        formula.replaceChildren(image);
        const visibility = button(
          graph.visible ? 'Скрыть график' : 'Показать график',
          () => {
            const latest = current();
            if (!latest) return;
            const next = planeGraphs(latest).map((item) =>
              item.id === graph.id ? { ...item, visible: !item.visible } : item,
            );
            commit(latest, next);
            Array.from(list.children)
              .find((item) => (item as HTMLElement).dataset.graphId === graph.id)
              ?.querySelector<HTMLButtonElement>('.plane-graph-visibility')
              ?.focus({ preventScroll: true });
          },
          graph.visible ? ICONS.eye : ICONS.eyeOff,
        );
        visibility.classList.add('plane-graph-visibility');
        row.classList.toggle('plane-graph-hidden', !graph.visible);
        row.append(remove, formula, visibility);
        list.append(row);
      }
    }
    editor.style.order = String((graphs?.length ?? 0) * 2);
    for (const row of list.querySelectorAll<HTMLElement>('.plane-graph-row')) {
      const expanded = row.dataset.graphId === draft?.original?.id;
      row.querySelector('.plane-graph-formula')?.setAttribute('aria-expanded', String(expanded));
      if (expanded) editor.style.order = String(Number(row.style.order) + 1);
    }
    empty.hidden = !!graphs?.length || !!draft;
    add.disabled = (graphs?.length ?? 0) >= GRAPH_LIMITS.count;
    add.title = add.disabled ? 'До ' + GRAPH_LIMITS.count + ' графиков в одной плоскости' : 'Добавить график';
    updatePointSettings(plane);
    variables.update(plane);
    position();
    if (changed && draft?.field) void validate(false);
  }

  function commit(plane: CoordinatePlaneEl, graphs: Graph[]): void {
    commitPlane(plane, withPlaneGraphs(plane, graphs));
  }

  async function removeGraph(planeId: string, graphId: string): Promise<void> {
    if (draft?.original?.id === graphId) finishDraft();
    add.focus({ preventScroll: true });
    try {
      let plane = current();
      while (plane?.id === planeId && planeGraphs(plane).some((graph) => graph.id === graphId)) {
        const graphs = planeGraphs(plane).filter((graph) => graph.id !== graphId);
        const names = await graphParameterNames(graphs);
        const latest = current();
        if (latest?.id === planeId && latest.graphs === plane.graphs) {
          if (draft?.original?.id === graphId) finishDraft();
          commitPlane(latest, withPlaneParameters(withPlaneGraphs(latest, graphs), names));
          return;
        }
        plane = latest;
      }
    } catch (error) {
      if (current()?.id === planeId && error instanceof Error) report(error.message, true);
    }
  }

  function commitPlane(plane: CoordinatePlaneEl, replacement: CoordinatePlaneEl): void {
    pushHistory(state.board.elements);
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

  async function validate(saving: boolean): Promise<void> {
    const active = draft;
    const field = active?.field;
    if (!active || !field || !current()) return;
    const revision = ++active.revision;
    clearTimeout(timer);
    save.disabled = true;
    const value = field.getValue('latex');
    const unchanged = value === active.initialValue ? active.original : undefined;
    const recognized = value === active.recognizedFieldValue ? active.recognizedLatex : undefined;
    const latex = unchanged?.latex ?? canonicalMathLatex(recognized ?? value);
    if (!latex.trim() || field.errors.length || /\\placeholder\b/.test(latex)) {
      setPlaneGraphPreview();
      report(latex.trim() ? 'Проверьте запись формулы' : 'Введите выражение от x', !!latex.trim());
      return;
    }
    if (!width.validity.valid || !Number.isFinite(width.valueAsNumber)) {
      setPlaneGraphPreview();
      report('Укажите толщину от 0,5 до 12', true);
      return;
    }
    const result = await graphExpressionResource(latex).promise;
    if (active !== draft || revision !== active.revision) return;
    let plane = current();
    if (!plane) return;
    if (!('function' in result)) {
      setPlaneGraphPreview();
      report(result.message, true);
      return;
    }
    const before = planeGraphs(plane);
    const original = before.find((item) => item.id === active.graph.id);
    if (
      active.original &&
      (!original ||
        active.original.latex !== original.latex ||
        active.original.color !== original.color ||
        active.original.width !== original.width ||
        active.original.style !== original.style)
    ) {
      setPlaneGraphPreview();
      report('График изменился. Откройте формулу снова', true);
      return;
    }
    if (!original && before.length >= GRAPH_LIMITS.count) {
      report('Достигнут предел графиков в этой плоскости', true);
      return;
    }
    const graph = {
      ...active.graph,
      latex,
      color: color.value,
      width: width.valueAsNumber,
      style: style.value as Graph['style'],
    };
    const next = original
      ? before.map((item) => (item === original ? { ...graph, visible: item.visible } : item))
      : [...before, graph];
    let names: string[];
    try {
      names = await graphParameterNames(next);
    } catch (error) {
      if (active === draft && revision === active.revision && error instanceof Error) report(error.message, true);
      return;
    }
    const latest = current();
    if (active !== draft || revision !== active.revision || latest?.id !== plane.id || latest.graphs !== plane.graphs)
      return;
    plane = latest;
    if (names.length > PARAMETER_LIMITS.count) {
      setPlaneGraphPreview();
      report('В одной плоскости доступно до ' + PARAMETER_LIMITS.count + ' переменных', true);
      return;
    }
    if (saving) {
      finishDraft();
      if (
        !original ||
        original.latex !== graph.latex ||
        original.color !== graph.color ||
        original.width !== graph.width ||
        original.style !== graph.style
      )
        commitPlane(plane, withPlaneParameters(withPlaneGraphs(plane, next), names));
      add.focus({ preventScroll: true });
      return;
    }
    report();
    save.disabled = false;
    const preview = original ? before.map((item) => (item === original ? { ...graph, visible: true } : item)) : next;
    const { significantPoints: _options, ...previewPlane } = withPlaneParameters(
      withPlaneGraphs(plane, preview),
      names,
    );
    setPlaneGraphPreview(plane, previewPlane);
  }

  function changeMode(mode: string): void {
    const active = draft;
    if (!active?.field || active.original) return;
    const field = active.field;
    const handwriting = mode === 'handwriting';
    if (handwriting === !!active.handwriting) return;
    if (handwriting) {
      active.keyboardValue = field.getValue('latex');
      field.blur();
      window.mathVirtualKeyboard.hide();
      active.handwriting = createHandwritingPad({
        onExpression(latex) {
          if (draft !== active) return;
          field.value = latex;
          active.recognizedLatex = latex;
          active.recognizedFieldValue = field.getValue('latex');
          entry.hidden = styles.hidden = !latex;
          if (latex) void validate(false);
          else {
            active.revision++;
            clearTimeout(timer);
            save.disabled = true;
            setPlaneGraphPreview();
            report();
          }
        },
        onCancel() {
          modes.setValue('keyboard');
          changeMode('keyboard');
        },
        onLayout: position,
      });
      field.value = '';
      inkSlot.replaceChildren(active.handwriting.el);
      inkSlot.hidden = false;
      entry.hidden = styles.hidden = true;
      active.revision++;
      clearTimeout(timer);
      save.disabled = true;
      setPlaneGraphPreview();
      report();
    } else {
      active.handwriting?.dispose();
      active.handwriting = undefined;
      active.recognizedLatex = active.recognizedFieldValue = undefined;
      inkSlot.hidden = true;
      inkSlot.replaceChildren();
      entry.hidden = styles.hidden = false;
      field.value = active.keyboardValue ?? '';
      void validate(false);
      requestAnimationFrame(() => {
        if (draft === active && !active.handwriting) field.focus();
      });
    }
    position();
  }

  function finishDraft(): void {
    if (!draft) return;
    clearTimeout(timer);
    draft.handwriting?.dispose();
    if (draft.field) {
      window.mathVirtualKeyboard.removeEventListener('geometrychange', position);
      window.mathVirtualKeyboard.hide();
    }
    draft = undefined;
    editor.hidden = true;
    inkSlot.hidden = true;
    inkSlot.replaceChildren();
    fieldSlot.replaceChildren();
    setPlaneGraphPreview();
    if (anchor) render();
  }

  async function startDraft(original?: Graph): Promise<void> {
    const plane = current();
    if (!plane) return;
    finishDraft();
    const graph = original ?? newPlaneGraph(uid(), planeGraphs(plane).length);
    const active: Draft = { original, graph, revision: 0 };
    draft = active;
    modes.el.hidden = true;
    modes.setValue('keyboard', { instant: true });
    entry.hidden = styles.hidden = false;
    color.value = graph.color;
    width.value = String(graph.width);
    style.value = graph.style;
    keyboard.disabled = save.disabled = true;
    editor.hidden = false;
    report('Загрузка редактора…');
    render();
    try {
      Mathfield ??= (await import('./math/mathlive')).MathfieldElement;
      if (draft !== active || !current()) return;
      const field = new Mathfield();
      configureMathfield(field, 'Формула графика');
      field.value = graph.latex;
      active.field = field;
      fieldSlot.append(field);
      modes.el.hidden = !!original;
      active.initialValue = field.getValue('latex');
      field.addEventListener('input', () => {
        active.revision++;
        clearTimeout(timer);
        save.disabled = true;
        timer = setTimeout(() => void validate(false), 140);
      });
      window.mathVirtualKeyboard.addEventListener('geometrychange', position);
      keyboard.disabled = false;
      field.focus();
      if (matchMedia('(pointer: coarse)').matches) window.mathVirtualKeyboard.show();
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
    trigger.setAttribute('aria-expanded', 'true');
    delete list.dataset.ready;
    render();
    openMenu(panel, { from: trigger, place: position, onSettled: position });
    add.focus({ preventScroll: true });
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target;
      if (!anchor || !(target instanceof Element) || panel.contains(target) || anchor.contains(target)) return;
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
  panel.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || draft?.field?.mode === 'latex') return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (draft?.field && window.mathVirtualKeyboard.visible) window.mathVirtualKeyboard.hide();
        else if (draft) {
          finishDraft();
          add.focus({ preventScroll: true });
        } else close(true);
      } else if (event.key === 'Enter' && draft?.field && event.composedPath().includes(draft.field)) {
        event.preventDefault();
        event.stopPropagation();
        void validate(true);
      }
    },
    { capture: true },
  );
  for (const name of ['keydown', 'copy', 'cut', 'paste', 'contextmenu']) {
    panel.addEventListener(name, (event) => event.stopPropagation());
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
