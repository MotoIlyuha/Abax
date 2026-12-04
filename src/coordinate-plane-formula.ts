import { showPill } from './activity-pills';
import { animateCameraTo } from './camera-anim';
import { planeAt } from './coordinate-plane-content';
import { frameVisible, planeForFunction, planePlacement } from './coordinate-plane-formula-layout';
import { graphExpressionResource, graphParameterNames } from './coordinate-plane-graph-render';
import { PARAMETER_LIMITS, withPlaneParameters } from './coordinate-plane-parameters';
import { GRAPH_LIMITS, newPlaneGraph, planeGraphs, withPlaneGraphs } from './coordinate-plane-graphs';
import { canonicalMathLatex, mathExpression } from './math/expression';
import { claimMenu, releaseMenu } from './menu-motion';
import { onBoardFrame } from './renderer';
import {
  addElement,
  canManagePlaneGraphs,
  canTouchElement,
  onChange,
  pushHistory,
  replaceElements,
  selectInserted,
  state,
  uid,
} from './state';
import type { Camera, CoordinatePlaneEl, MathEl } from './types';

const MENU = 'formulaGraphTarget';
const CAPACITY = 'Достигнут предел графиков в этой плоскости';
type Mode = 'new' | 'existing';

export function formulaGraphExpression(formula: Pick<MathEl, 'latex'>) {
  const source = mathExpression(formula);
  // Сохраняем лимит исходной строки, в том числе у импортированных формул.
  return graphExpressionResource(source.length > GRAPH_LIMITS.latexLength ? source : canonicalMathLatex(source));
}

export function appendFormulaGraph(plane: CoordinatePlaneEl, latex: string, names: readonly string[]): void {
  const elements = state.board.elements;
  const graphs = planeGraphs(plane);
  if (!elements.includes(plane) || !canManagePlaneGraphs() || !canTouchElement(plane)) return;
  if (graphs.length >= GRAPH_LIMITS.count || names.length > PARAMETER_LIMITS.count) return;
  const next = withPlaneParameters(
    withPlaneGraphs(plane, [...graphs, newPlaneGraph(uid(), graphs.length, latex)]),
    names,
  );
  pushHistory(elements);
  replaceElements(
    elements.map((el) => (el === plane ? next : el)),
    plane.id,
  );
}

let run: ((formula: MathEl, mode: Mode) => void) | undefined;

export function graphFromFormula(formula: MathEl, mode: Mode): void {
  run?.(formula, mode);
}

export function initFormulaGraphs(canvas: HTMLCanvasElement, canEdit: () => boolean): void {
  const wrap = canvas.parentElement!;
  const highlight = document.createElement('div');
  highlight.className = 'formula-graph-target';
  highlight.hidden = true;
  const guide = document.createElement('div');
  guide.className = 'formula-graph-guide';
  guide.hidden = true;
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'plane-menu-button';
  cancel.textContent = 'Отмена';
  cancel.addEventListener('click', cancelPick);
  guide.append(status, cancel);
  wrap.append(highlight, guide);

  interface Request {
    formula: MathEl;
    project: string;
    page: string;
    tool: typeof state.tool;
    latex?: string;
  }
  let request: Request | undefined;
  let pointer: { x: number; y: number } | undefined;
  let pressed: { id: number; x: number; y: number } | undefined;

  function current(active: Request) {
    return (
      active === request &&
      state.view === 'board' &&
      state.project.id === active.project &&
      state.pageId === active.page &&
      state.tool === active.tool &&
      state.selection.has(active.formula.id) &&
      state.selection.size === 1 &&
      canEdit() &&
      canManagePlaneGraphs() &&
      state.board.elements.includes(active.formula) &&
      canTouchElement(active.formula)
    );
  }

  function stop() {
    request = pointer = undefined;
    pressed = undefined;
    highlight.hidden = guide.hidden = true;
    wrap.classList.remove('formula-graph-picking');
    releaseMenu(MENU);
  }

  function cancelPick() {
    const picking = !!request?.latex;
    stop();
    if (picking) wrap.querySelector<HTMLElement>('.qm-math-graph summary')?.focus({ preventScroll: true });
  }

  function warn(text: string) {
    showPill({ text, kind: 'warn', quiet: true });
  }

  function available(el: CoordinatePlaneEl) {
    return canTouchElement(el) && planeGraphs(el).length < GRAPH_LIMITS.count;
  }

  function target(point: { x: number; y: number }, cam: Camera) {
    const x = cam.x + point.x / cam.zoom;
    const y = cam.y + point.y / cam.zoom;
    return planeAt(state.board.elements, x, y, canTouchElement);
  }

  function position(cam: Camera) {
    if (!request?.latex || !pointer) {
      highlight.hidden = true;
      return;
    }
    const plane = target(pointer, cam);
    highlight.hidden = !plane || !available(plane);
    const message = plane && !available(plane) ? CAPACITY : 'Выберите координатную плоскость';
    if (status.textContent !== message) status.textContent = message;
    if (!plane || highlight.hidden) return;
    highlight.style.transform = `translate(${(plane.x - cam.x) * cam.zoom}px, ${(plane.y - cam.y) * cam.zoom}px)`;
    highlight.style.width = `${plane.w * cam.zoom}px`;
    highlight.style.height = `${plane.h * cam.zoom}px`;
  }

  function eventPoint(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  onChange(() => {
    if (
      request &&
      (!current(request) ||
        (request.latex && !state.board.elements.some((el) => el.type === 'coordinatePlane' && available(el))))
    )
      stop();
  });
  onBoardFrame(position);
  canvas.addEventListener('pointermove', (event) => {
    if (!request?.latex) return;
    pointer = eventPoint(event);
    if (pressed?.id === event.pointerId && Math.hypot(pointer.x - pressed.x, pointer.y - pressed.y) > 10)
      pressed = undefined;
    position(state.camera);
  });
  canvas.addEventListener('pointerleave', () => {
    pressed = undefined;
    pointer = undefined;
    position(state.camera);
    if (request?.latex) status.textContent = 'Выберите координатную плоскость';
  });
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (!request?.latex || !current(request) || event.button !== 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      pressed = event.isPrimary ? { id: event.pointerId, ...eventPoint(event) } : undefined;
    },
    { capture: true },
  );
  canvas.addEventListener('pointercancel', () => {
    pressed = undefined;
  });
  canvas.addEventListener(
    'pointerup',
    async (event) => {
      if (!request?.latex || !current(request) || event.pointerId !== pressed?.id || event.button !== 0) return;
      event.stopImmediatePropagation();
      const point = eventPoint(event);
      const tap = Math.hypot(point.x - pressed.x, point.y - pressed.y) <= 10;
      pressed = undefined;
      if (!tap) return;
      const plane = target(point, state.camera);
      if (!plane) return;
      if (!available(plane)) {
        status.textContent = CAPACITY;
        return;
      }
      const graphs = planeGraphs(plane);
      const graph = newPlaneGraph(uid(), graphs.length, request.latex);
      const active = request;
      const next = [...graphs, graph];
      let names: string[];
      try {
        names = await graphParameterNames(next);
      } catch (error) {
        if (current(active) && error instanceof Error) status.textContent = error.message;
        return;
      }
      const latest = state.board.elements.find((el) => el.id === plane.id);
      if (!current(active) || latest?.type !== 'coordinatePlane' || latest.graphs !== plane.graphs) return;
      if (names.length > PARAMETER_LIMITS.count) {
        status.textContent = 'Достигнут предел переменных в этой плоскости';
        return;
      }
      if (!available(latest)) return;
      stop();
      appendFormulaGraph(latest, active.latex!, names);
      selectInserted(plane.id);
    },
    { capture: true },
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !request) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelPick();
    },
    { capture: true },
  );

  run = async (formula, mode) => {
    stop();
    const active: Request = { formula, project: state.project.id, page: state.pageId, tool: state.tool };
    request = active;
    if (!current(active)) return stop();
    const result = await formulaGraphExpression(formula).promise;
    if (!current(active)) return;
    if (!('function' in result)) {
      stop();
      warn(result.message);
      return;
    }
    if (mode === 'existing') {
      const planes = state.board.elements.filter((el): el is CoordinatePlaneEl => el.type === 'coordinatePlane');
      if (!planes.some(available)) {
        stop();
        warn(
          planes.length
            ? 'На этой странице нет КП со свободным местом для графика'
            : 'На этой странице нет координатной плоскости',
        );
        return;
      }
      claimMenu(MENU, stop);
      active.latex = result.latex;
      guide.hidden = false;
      status.textContent = 'Выберите координатную плоскость';
      wrap.classList.add('formula-graph-picking');
      cancel.focus({ preventScroll: true });
      return;
    }
    stop();
    const placement = planePlacement(
      formula,
      state.board.elements,
      state.camera,
      canvas.clientWidth,
      canvas.clientHeight,
    );
    if (!placement) return warn('Не удалось разместить координатную плоскость рядом с формулой');
    const plane = planeForFunction(uid(), placement.frame, result.function);
    if (!plane) return warn('Не удалось подобрать видимый диапазон функции');
    addElement(withPlaneParameters(withPlaneGraphs(plane, [newPlaneGraph(uid(), 0, result.latex)]), result.parameters));
    selectInserted(plane.id);
    if (!frameVisible(plane, placement.view)) animateCameraTo(plane.x + plane.w / 2, plane.y + plane.h / 2);
  };
}
