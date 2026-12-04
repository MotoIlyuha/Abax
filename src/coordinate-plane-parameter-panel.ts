import {
  DEFAULT_PARAMETER,
  PARAMETER_LIMITS,
  graphParameterKey,
  readPlaneParameters,
  storedParameter,
} from './coordinate-plane-parameters';
import {
  finishPlaneParameterDrag,
  planePlaybackMotion,
  planePlaybackSnapshot,
  setPlaneParameterSettings,
  setPlaneParameterValue,
  togglePlaneParameter,
  updatePlaneParameterOptions,
  type PlaneParameterOptions,
} from './coordinate-plane-playback';
import { ICONS } from './icons';
import { createNumberInput } from './number-input';
import { createRangeInput } from './range-input';
import { createSpoiler } from './spoiler';
import { createSpringSelect } from './spring-select';
import { state } from './state';
import type { CoordinatePlaneEl, PlaneParameter } from './types';

const greek: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ϵ',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  omicron: 'ο',
  rho: 'ρ',
  varrho: 'ϱ',
  sigma: 'σ',
  varsigma: 'ς',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'φ',
  varphi: 'ϕ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

export interface PlaneParameterTarget {
  key: string;
  label: string;
  row: HTMLElement;
  trigger: HTMLButtonElement;
}

export function createPlaneParameterPanel(
  graphId: string,
  current: () => CoordinatePlaneEl | undefined,
  configure: (target: PlaneParameterTarget) => void,
  onToggle: (section: HTMLElement, open: boolean) => void,
  button: (label: string, action: () => void, icon?: string) => HTMLButtonElement,
) {
  const list = node('div', 'plane-parameter-list');
  const section = createSpoiler({
    className: 'plane-parameter-section',
    summary: 'Переменные',
    content: list,
    onToggle: (open) => onToggle(section, open),
  });
  section.open = true;
  section.classList.add('spoiler-on');
  section.hidden = true;

  function makeRow(name: string, initial: PlaneParameter, ownerId: string) {
    const pageId = state.pageId;
    const key = graphParameterKey(graphId, name);
    const [symbol, index] = name.split('_');
    const glyph = greek[symbol] ?? symbol;
    const label = index ? glyph + ' ' + index : glyph;
    const notation = node('span', 'plane-parameter-symbol', glyph);
    if (index) notation.append(node('sub', '', index));
    notation.append(' =');
    let { min, max, step } = initial;
    const numberField = createNumberInput({
      min,
      max,
      step,
      value: initial.value,
      label: 'Значение ' + label,
      onChange: (value) => {
        const plane = current();
        if (plane?.id === ownerId) setPlaneParameterValue(plane, key, value);
      },
    });
    const [lowerLimit, upperLimit] = PARAMETER_LIMITS.value;
    const range = createRangeInput({
      ...initial,
      lowerLimit,
      upperLimit,
      label: 'Диапазон ' + label,
      valueLabel: 'Ползунок ' + label,
      onDragEnd: () => finishPlaneParameterDrag(pageId, ownerId, key),
      onChange: (next, { field, dragging }) => {
        const plane = current();
        if (plane?.id !== ownerId) return;
        if (field === 'value') {
          setPlaneParameterValue(plane, key, next.value, dragging);
          return;
        }
        const parameter = storedParameter(planePlaybackSnapshot(plane, pageId), key);
        if (!parameter) return;
        const valid = readPlaneParameters({ [name]: { ...parameter, ...next } });
        if (!valid) {
          range.setValues(parameter);
          return;
        }
        setPlaneParameterSettings(plane, key, valid[name], dragging);
      },
    });
    const play = button(
      'Запустить анимацию ' + label,
      () => {
        const plane = current();
        if (plane?.id === ownerId) togglePlaneParameter(plane, key);
      },
      ICONS.play,
    );
    const options = button('Настройки переменной ' + label, () => configure(target), ICONS.settings);
    options.setAttribute('aria-expanded', 'false');
    options.setAttribute('aria-controls', 'plane-parameter-settings');
    options.setAttribute('aria-haspopup', 'dialog');
    const reset = button(
      'Сбросить значение и диапазон ' + label,
      () => {
        const plane = current();
        if (plane?.id !== ownerId) return;
        const parameter = storedParameter(planePlaybackSnapshot(plane, pageId), key);
        if (!parameter) return;
        const { value, min, max, step } = DEFAULT_PARAMETER;
        setPlaneParameterSettings(plane, key, { ...parameter, value, min, max, step }, false);
      },
      ICONS.resetView,
    );
    const controls = node('div', 'plane-parameter-row');
    const header = node('div', 'plane-parameter-header');
    const value = node('div', 'plane-parameter-value');
    value.append(notation, numberField.el);
    const actions = node('div', 'plane-parameter-actions');
    actions.append(reset, options);
    header.append(value, actions);
    const footer = node('div', 'plane-parameter-range');
    footer.append(range.el, play);
    controls.append(header, footer);
    const row = node('div', 'plane-parameter-item');
    row.append(controls);
    const target = { key, label, row, trigger: options };
    let motion: ReturnType<typeof planePlaybackMotion>;
    return {
      row,
      update(parameter: PlaneParameter, next: typeof motion) {
        range.setValues(parameter);
        if (min !== parameter.min || max !== parameter.max || step !== parameter.step) {
          ({ min, max, step } = parameter);
          numberField.setConstraints({ min, max, step });
        }
        if (!numberField.el.hasAttribute('data-editing')) {
          const value = parameter.value;
          const shown =
            next === 'playing'
              ? Math.abs(value) >= 1000
                ? Number(value.toExponential(2))
                : Number(value.toFixed(3))
              : value;
          if (numberField.value !== shown) numberField.setValue(shown, true);
        }
        if (motion === next) return;
        motion = next;
        const labelText =
          (next === 'playing' ? 'Приостановить' : next === 'paused' ? 'Продолжить' : 'Запустить') +
          ' анимацию ' +
          label;
        if (play.dataset.tip) play.dataset.tip = labelText;
        else play.title = labelText;
        play.setAttribute('aria-label', labelText);
        play.innerHTML = next === 'playing' ? ICONS.pause : ICONS.play;
      },
    };
  }

  const rows = new Map<string, ReturnType<typeof makeRow>>();
  function update(plane: CoordinatePlaneEl, snapshot: CoordinatePlaneEl, names: readonly string[]): void {
    for (const [name, item] of rows) {
      if (names.includes(name) && storedParameter(snapshot, graphParameterKey(graphId, name))) continue;
      item.row.remove();
      rows.delete(name);
    }
    let sibling = list.firstElementChild;
    for (const name of names) {
      const key = graphParameterKey(graphId, name);
      const parameter = storedParameter(snapshot, key);
      if (!parameter) continue;
      const item = rows.get(name) ?? makeRow(name, parameter, plane.id);
      rows.set(name, item);
      if (item.row !== sibling) list.insertBefore(item.row, sibling);
      sibling = item.row.nextElementSibling;
      item.update(parameter, planePlaybackMotion(plane, key));
    }
    section.hidden = !rows.size;
  }
  return { section, update };
}

export function createPlaneParameterSettings(current: () => CoordinatePlaneEl | undefined) {
  const surface = node('section', 'plane-graph-settings');
  surface.id = 'plane-parameter-settings';
  surface.hidden = true;
  surface.tabIndex = -1;
  surface.setAttribute('role', 'dialog');
  const scroller = node('div', 'plane-graph-scroll');
  const content = node('div', 'plane-graph-settings-content');
  const values = node('div', 'plane-parameter-fields');
  const error = node('p', 'plane-graph-status plane-graph-error');
  error.setAttribute('aria-live', 'polite');
  error.hidden = true;
  const clearError = () => {
    error.hidden = true;
  };
  let target: PlaneParameterTarget | undefined;
  function apply(options: PlaneParameterOptions): PlaneParameter | undefined {
    const plane = current();
    if (!plane || !target) return;
    const { key } = target;
    const parameter = storedParameter(planePlaybackSnapshot(plane, state.pageId), key);
    if (!parameter) return;
    const valid = readPlaneParameters({ [key]: { ...parameter, ...options } }, plane.graphs);
    if (!valid) {
      error.textContent = 'Шаг не должен превышать длину диапазона.';
      error.hidden = false;
      return parameter;
    }
    clearError();
    updatePlaneParameterOptions(plane, key, options);
  }
  const numberField = (key: 'step' | 'duration', label: string, increment: number) => {
    const [min, max] = PARAMETER_LIMITS[key];
    const input = createNumberInput({
      value: DEFAULT_PARAMETER[key],
      min,
      max,
      step: increment,
      label,
      onChange(value) {
        const previous = apply({ [key]: value });
        if (previous) input.setValue(previous[key], true);
      },
    });
    const field = node('div', 'plane-number');
    field.append(node('span', '', label), input.el);
    values.append(field);
    return input;
  };
  const step = numberField('step', 'Шаг', 0.1);
  const duration = numberField('duration', 'Время прохода, с', 0.5);
  const mode = createSpringSelect({
    className: 'plane-menu-button plane-parameter-mode',
    label: 'Повтор',
    options: [
      { value: 'once', label: 'Однократно' },
      { value: 'loop', label: 'По кругу' },
      { value: 'alternate', label: 'Туда и обратно' },
    ],
    value: DEFAULT_PARAMETER.mode,
    onChange(value) {
      apply({ mode: value as PlaneParameter['mode'] });
    },
  });
  const modeField = node('div', 'plane-number');
  modeField.append(node('span', '', 'Повтор'), mode.el);
  const speedLabel = 'Скорость анимации';
  const speed = createSpringSelect({
    className: 'plane-menu-button plane-parameter-mode',
    label: speedLabel,
    options: PARAMETER_LIMITS.speeds.map((value) => ({ value: String(value), label: value + 'x' })),
    value: '1',
    onChange(value) {
      apply({ speed: Number(value) });
    },
  });
  const speedField = node('div', 'plane-number');
  speedField.append(node('span', '', speedLabel), speed.el);
  content.append(values, modeField, speedField, error);
  scroller.append(content);
  surface.append(scroller);
  content.addEventListener('input', clearError);

  function sync(parameter: PlaneParameter, force = false): void {
    for (const [field, value] of [
      [step, parameter.step],
      [duration, parameter.duration],
    ] as const) {
      if (force || (field.value !== value && !field.el.hasAttribute('data-editing'))) field.setValue(value, true);
    }
    mode.setValue(parameter.mode, true);
    speed.setValue(String(parameter.speed ?? 1), true);
  }

  return {
    surface,
    scroller,
    get dropdown() {
      return [mode, speed].find((item) => item.open);
    },
    get target() {
      return target;
    },
    open(next: PlaneParameterTarget) {
      const plane = current();
      const parameter = plane && storedParameter(planePlaybackSnapshot(plane, state.pageId), next.key);
      if (!plane || !parameter) return;
      target = next;
      surface.hidden = false;
      surface.setAttribute('aria-label', 'Настройки переменной ' + next.label);
      next.trigger.setAttribute('aria-expanded', 'true');
      sync(parameter, true);
      scroller.scrollTop = 0;
      clearError();
    },
    update(snapshot: CoordinatePlaneEl) {
      const parameter = target && storedParameter(snapshot, target.key);
      if (parameter) sync(parameter);
    },
    close() {
      const previous = target;
      target = undefined;
      previous?.trigger.setAttribute('aria-expanded', 'false');
      mode.close(true);
      speed.close(true);
      surface.hidden = true;
      return previous?.trigger;
    },
  };
}
