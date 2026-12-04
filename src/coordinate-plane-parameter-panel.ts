import { DEFAULT_PARAMETER, PARAMETER_LIMITS, readPlaneParameters } from './coordinate-plane-parameters';
import {
  finishPlaneParameterDrag,
  onPlanePlaybackChange,
  pausePlaneParameter,
  planePlaybackMotion,
  planePlaybackSnapshot,
  setPlaneParameterSettings,
  setPlaneParameterValue,
  togglePlaneParameter,
} from './coordinate-plane-playback';
import { ICONS } from './icons';
import { createNumberInput } from './number-input';
import { createRangeInput } from './range-input';
import { createSpoiler } from './spoiler';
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

export function createPlaneParameterPanel(
  current: () => CoordinatePlaneEl | undefined,
  position: () => void,
  button: (label: string, action: () => void, icon?: string) => HTMLButtonElement,
) {
  const list = node('div', 'plane-parameter-list');
  const section = createSpoiler({
    className: 'plane-point-settings plane-parameter-settings',
    summary: 'Переменные',
    content: list,
    onToggle: () => requestAnimationFrame(position),
  });
  section.open = true;
  section.classList.add('spoiler-on');
  section.hidden = true;

  function makeRow(name: string, initial: PlaneParameter, ownerId: string) {
    const pageId = state.pageId;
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
        if (plane?.id === ownerId) setPlaneParameterValue(plane, name, value);
      },
    });
    const [lowerLimit, upperLimit] = PARAMETER_LIMITS.value;
    const range = createRangeInput({
      ...initial,
      lowerLimit,
      upperLimit,
      label: 'Диапазон ' + label,
      valueLabel: 'Ползунок ' + label,
      onDragEnd: () => finishPlaneParameterDrag(pageId, ownerId, name),
      onChange: (next, { field, dragging }) => {
        const plane = current();
        if (plane?.id !== ownerId) return;
        if (field === 'value') {
          setPlaneParameterValue(plane, name, next.value, dragging);
          return;
        }
        const parameter = planePlaybackSnapshot(plane, pageId).parameters?.[name];
        if (!parameter) return;
        const valid = readPlaneParameters({ [name]: { ...parameter, ...next } });
        if (!valid) {
          range.setValues(parameter);
          return;
        }
        setPlaneParameterSettings(plane, name, valid[name], dragging);
      },
    });
    const settings = node('form', 'plane-parameter-options');
    settings.hidden = true;
    settings.setAttribute('aria-label', 'Настройки ' + label);
    const values = node('div', 'plane-parameter-fields');
    const error = node('p', 'plane-graph-status plane-graph-error');
    error.setAttribute('aria-live', 'polite');
    error.hidden = true;
    const inputs = [
      ['step', 'Шаг'],
      ['duration', 'Время прохода, с'],
    ].map(([key, title]) => {
      const field = node('label', 'plane-number');
      const input = node('input');
      input.type = 'number';
      input.step = 'any';
      input.required = true;
      field.append(node('span', '', title), input);
      values.append(field);
      return [key as 'step' | 'duration', input] as const;
    });
    const modes = node('select');
    for (const [mode, title] of [
      ['once', 'Однократно'],
      ['loop', 'По кругу'],
      ['alternate', 'Туда и обратно'],
    ]) {
      const option = node('option', '', title);
      option.value = mode;
      modes.append(option);
    }
    const modeField = node('label', 'plane-number');
    modeField.append(node('span', '', 'Повтор'), modes);
    const reset = button('Сбросить значение', () => {
      const plane = current();
      if (plane) setPlaneParameterValue(plane, name, DEFAULT_PARAMETER.value);
    });
    const apply = node('button', 'plane-menu-button plane-graph-save', 'Применить');
    apply.type = 'submit';
    const actions = node('div', 'plane-graph-actions');
    actions.append(reset, apply);
    settings.append(values, modeField, error, actions);

    const play = button(
      'Запустить анимацию ' + label,
      () => {
        const plane = current();
        if (plane) togglePlaneParameter(plane, name);
      },
      ICONS.play,
    );
    const configure = button(
      'Настройки переменной ' + label,
      () => {
        const plane = current();
        if (!plane) return;
        settings.hidden = !settings.hidden;
        configure.setAttribute('aria-expanded', String(!settings.hidden));
        error.hidden = true;
        if (settings.hidden) return;
        pausePlaneParameter(plane, name);
        const parameter = planePlaybackSnapshot(plane, state.pageId).parameters?.[name];
        if (!parameter) return;
        for (const [key, input] of inputs) input.value = String(parameter[key]);
        modes.value = parameter.mode;
        inputs[0][1].focus({ preventScroll: true });
      },
      ICONS.settings,
    );
    configure.setAttribute('aria-expanded', 'false');
    settings.addEventListener('input', () => {
      error.hidden = true;
    });
    settings.addEventListener('submit', (event) => {
      event.preventDefault();
      const plane = current();
      const parameter = plane && planePlaybackSnapshot(plane, state.pageId).parameters?.[name];
      if (!plane || !parameter) return;
      const options = Object.fromEntries(inputs.map(([key, input]) => [key, input.valueAsNumber]));
      const valid = readPlaneParameters({ [name]: { ...parameter, ...options, mode: modes.value } });
      if (!valid) {
        error.textContent =
          'Проверьте диапазон, шаг и время прохода от ' + PARAMETER_LIMITS.duration.join(' до ') + ' с.';
        error.hidden = false;
        return;
      }
      setPlaneParameterSettings(plane, name, valid[name]);
      settings.hidden = true;
      configure.setAttribute('aria-expanded', 'false');
      configure.focus({ preventScroll: true });
    });
    const controls = node('div', 'plane-parameter-row');
    const header = node('div', 'plane-parameter-header');
    const value = node('div', 'plane-parameter-value');
    value.append(notation, numberField.el);
    header.append(value, configure);
    const footer = node('div', 'plane-parameter-range');
    footer.append(range.el, play);
    controls.append(header, footer);
    const row = node('div');
    row.append(controls, settings);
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

  let rows = new Map<string, ReturnType<typeof makeRow>>();
  let planeId: string | undefined;
  function update(plane?: CoordinatePlaneEl): void {
    const parameters = plane?.parameters;
    section.hidden = !parameters;
    if (!plane || !parameters) return;
    const snapshot = planePlaybackSnapshot(plane, state.pageId).parameters!;
    const names = Object.keys(parameters);
    if (plane.id !== planeId || names.length !== rows.size || names.some((name) => !rows.has(name))) {
      planeId = plane.id;
      rows = new Map(names.map((name) => [name, makeRow(name, snapshot[name], plane.id)]));
      list.replaceChildren(...Array.from(rows.values(), (item) => item.row));
    }
    for (const [name, item] of rows) item.update(snapshot[name], planePlaybackMotion(plane, name));
  }
  onPlanePlaybackChange(() => {
    if (!section.hidden) update(current());
  });
  return { section, update };
}
