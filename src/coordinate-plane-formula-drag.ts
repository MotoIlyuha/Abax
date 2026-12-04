import { fromPlane, isPlaneContent, planeById, planeContains, planeLayerOrder } from './coordinate-plane-content';
import { appendFormulaGraph, formulaGraphExpression } from './coordinate-plane-formula';
import { resourceForGraph } from './coordinate-plane-graph-render';
import { GRAPH_LIMITS, newPlaneGraph, planeGraphs } from './coordinate-plane-graphs';
import { PARAMETER_LIMITS } from './coordinate-plane-parameters';
import { hitTest } from './geom';
import { ICONS } from './icons';
import { onBoardFrame, requestRender, setPlaneDropPreview } from './renderer';
import { canManagePlaneGraphs, canTouchElement, onChange, state } from './state';
import type { CoordinatePlaneEl, CoordinatePlaneGraph, MathEl } from './types';

type Pointer = Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType'>;
type Check =
  | { kind: 'checking' | 'blocked'; message: string }
  | { kind: 'ready'; message: string; latex: string; names: string[] };

const checking: Check = { kind: 'checking', message: 'Проверяем формулу…' };
const blocked = (message: string): Check => ({ kind: 'blocked', message });

export function initFormulaDrag(canvas: HTMLCanvasElement, canEdit: () => boolean) {
  const hint = document.createElement('div');
  hint.className = 'formula-drop-hint';
  hint.hidden = true;
  hint.setAttribute('role', 'status');
  const icon = document.createElement('span');
  icon.className = 'formula-drop-icon';
  const label = document.createElement('span');
  hint.append(icon, label);
  document.body.append(hint);

  interface Drag {
    formula: MathEl;
    project: string;
    page: string;
    pointer: Pointer;
    source?: ReturnType<typeof formulaGraphExpression>;
    graphs: WeakMap<readonly CoordinatePlaneGraph[], ReturnType<typeof resourceForGraph>[]>;
    draft?: { index: number; graph: CoordinatePlaneGraph };
    colors?: Record<Check['kind'], string>;
  }
  let drag: Drag | undefined;

  function sourceCurrent(active: Drag): boolean {
    return (
      state.view === 'board' &&
      state.tool === 'select' &&
      state.project.id === active.project &&
      state.pageId === active.page &&
      state.selection.size === 1 &&
      state.selection.has(active.formula.id) &&
      state.board.elements.includes(active.formula) &&
      canTouchElement(active.formula)
    );
  }

  function target(active: Drag): CoordinatePlaneEl | undefined {
    const { clientX, clientY } = active.pointer;
    if (document.elementFromPoint(clientX, clientY) !== canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { x, y, zoom } = state.camera;
    const px = x + (clientX - rect.left) / zoom;
    const py = y + (clientY - rect.top) / zoom;
    const elements = state.board.elements;
    const ordered = planeLayerOrder(elements);
    for (let i = ordered.length - 1; i >= 0; i--) {
      const el = ordered[i];
      if (el === active.formula) continue;
      if (el.type === 'coordinatePlane') {
        if (planeContains(el, px, py)) return el;
      } else if (isPlaneContent(el)) {
        const plane = planeById(elements, el.planeId);
        if (plane && planeContains(plane, px, py) && hitTest(fromPlane(el, elements), px, py, 0)) return plane;
      } else if ((!('opacity' in el) || el.opacity !== 0) && hitTest(el, px, py, 0)) return;
    }
  }

  function refreshWhenReady(active: Drag, resource: ReturnType<typeof resourceForGraph>): void {
    if (!resource.result)
      void resource.promise.then(() => {
        if (drag === active) requestRender();
      });
  }

  function check(active: Drag, plane: CoordinatePlaneEl): Check {
    if (!canManagePlaneGraphs()) return blocked('Только автор доски может добавлять графики');
    if (!canEdit() || !canTouchElement(plane)) return blocked('Нет доступа к этой координатной плоскости');
    const graphs = planeGraphs(plane);
    if (graphs.length >= GRAPH_LIMITS.count) return blocked('Достигнут лимит графиков');
    if (!active.source) {
      active.source = formulaGraphExpression(active.formula);
      refreshWhenReady(active, active.source);
    }
    const result = active.source.result;
    if (!result) return checking;
    if ('code' in result) {
      if (result.code === 'empty' || result.code === 'syntax') return blocked('Не удалось распознать выражение');
      if (result.code === 'equation') return blocked('Этот тип уравнения пока не поддерживается');
      return blocked(result.message);
    }

    let resources = active.graphs.get(graphs);
    if (!resources) {
      resources = graphs.map(resourceForGraph);
      active.graphs.set(graphs, resources);
      for (const resource of resources) refreshWhenReady(active, resource);
    }
    const names = new Set(result.parameters);
    for (const { result: existing } of resources) {
      if (!existing) return checking;
      if ('function' in existing) for (const name of existing.parameters) names.add(name);
      else if (existing.code === 'unavailable') return blocked(existing.message);
    }
    if (names.size > PARAMETER_LIMITS.count) return blocked('Достигнут лимит переменных');
    return { kind: 'ready', message: 'Построить график', latex: result.latex, names: [...names].sort() };
  }

  function hide() {
    hint.hidden = true;
    setPlaneDropPreview();
  }

  function clear() {
    drag = undefined;
    hide();
  }

  function positionHint({ clientX: x, clientY: y, pointerType }: Pointer) {
    const edge = 8;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? window.innerWidth);
    const bottom = top + (viewport?.height ?? window.innerHeight);
    hint.style.maxWidth = `${right - left - 2 * edge}px`;
    const { offsetWidth: w, offsetHeight: h } = hint;
    const gap = pointerType === 'touch' ? 32 : 16;
    const side = x + gap + w <= right - edge ? x + gap : x - gap - w;
    const above = y - gap - h;
    const vertical = pointerType === 'touch' && above >= top + edge ? above : y + gap;
    const preferredX = pointerType === 'touch' && vertical === above ? x - w / 2 : side;
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
    hint.style.transform = `translate(${clamp(preferredX, left + edge, right - edge - w)}px, ${clamp(vertical, top + edge, bottom - edge - h)}px)`;
  }

  function refresh(): boolean {
    const active = drag;
    if (!active) return false;
    if (!sourceCurrent(active)) {
      clear();
      return false;
    }
    const plane = target(active);
    if (!plane) {
      hide();
      return false;
    }
    const result = check(active, plane);
    if (hint.dataset.kind !== result.kind) {
      hint.dataset.kind = result.kind;
      icon.innerHTML = result.kind === 'ready' ? ICONS.graph : result.kind === 'checking' ? ICONS.clock : ICONS.ban;
    }
    if (label.textContent !== result.message) label.textContent = result.message;
    hint.hidden = false;
    positionHint(active.pointer);
    if (!active.colors) {
      const styles = getComputedStyle(hint);
      const accent = styles.getPropertyValue('--accent').trim();
      active.colors = { ready: accent, checking: accent, blocked: styles.getPropertyValue('--warn').trim() };
    }
    const index = planeGraphs(plane).length;
    if (result.kind === 'ready' && active.draft?.index !== index)
      active.draft = { index, graph: newPlaneGraph('', index, result.latex) };
    setPlaneDropPreview({
      id: plane.id,
      outline: active.colors[result.kind],
      graph: result.kind === 'ready' ? active.draft?.graph : undefined,
    });
    return true;
  }

  onChange(refresh);
  onBoardFrame(refresh);
  return {
    track(formula: MathEl, pointer: Pointer): boolean {
      if (drag?.formula !== formula) {
        drag = { formula, project: state.project.id, page: state.pageId, pointer, graphs: new WeakMap() };
      }
      drag.pointer = pointer;
      return refresh();
    },
    drop(pointer: Pointer): boolean {
      const active = drag;
      clear();
      if (!active || !sourceCurrent(active)) return false;
      active.pointer = pointer;
      const plane = target(active);
      if (!plane) return false;
      const result = check(active, plane);
      if (result.kind === 'ready') appendFormulaGraph(plane, result.latex, result.names);
      return true;
    },
    clear,
  };
}
