import { DEFAULT_PARAMETER, PARAMETER_LIMITS, readPlaneParameters } from './coordinate-plane-parameters';
import {
  onPlanePlaybackChange,
  pausePlaneParameter,
  planePlaybackMotion,
  planePlaybackSnapshot,
  setPlaneParameterSettings,
  setPlaneParameterValue,
  stopPlaneParameter,
  togglePlaneParameter,
} from './coordinate-plane-playback';
import { ICONS } from './icons';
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

  function makeRow(name: string) {
    const [symbol, index] = name.split('_');
    const glyph = greek[symbol] ?? symbol;
    const label = index ? glyph + ' ' + index : glyph;
    const notation = node('span', 'plane-parameter-symbol', glyph);
    if (index) notation.append(node('sub', '', index));
    const slider = node('input');
    slider.type = 'range';
    slider.setAttribute('aria-label', 'Ползунок ' + label);
    const numberField = node('input', 'plane-parameter-value');
    numberField.type = 'number';
    numberField.step = 'any';
    numberField.setAttribute('aria-label', 'Значение ' + label);
    const settings = node('form', 'plane-parameter-options');
    settings.hidden = true;
    settings.setAttribute('aria-label', 'Настройки ' + label);
    const values = node('div', 'plane-parameter-fields');
    const error = node('p', 'plane-graph-status plane-graph-error');
    error.setAttribute('aria-live', 'polite');
    error.hidden = true;
    const inputs = [
      ['min', 'Минимум'],
      ['max', 'Максимум'],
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
      return [key as 'min' | 'max' | 'step' | 'duration', input] as const;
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

    function setValue(value: number, dragging = false): void {
      const plane = current();
      if (plane) setPlaneParameterValue(plane, name, value, dragging);
    }
    slider.addEventListener('input', () => setValue(slider.valueAsNumber, true));
    const finishSlider = () => setValue(slider.valueAsNumber);
    slider.addEventListener('change', finishSlider);
    slider.addEventListener('pointercancel', finishSlider);
    slider.addEventListener('blur', () => {
      const plane = current();
      if (plane && planePlaybackMotion(plane, name) === 'held') finishSlider();
    });
    function commitNumber(): void {
      const plane = current();
      if (!plane) return;
      if (Number.isFinite(numberField.valueAsNumber)) setValue(numberField.valueAsNumber);
      numberField.value = String(
        planePlaybackSnapshot(current() ?? plane, state.pageId).parameters?.[name]?.value ?? '',
      );
    }
    numberField.addEventListener('change', commitNumber);
    numberField.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      commitNumber();
    });
    const play = button(
      'Запустить анимацию ' + label,
      () => {
        const plane = current();
        if (plane) togglePlaneParameter(plane, name);
      },
      ICONS.play,
    );
    const stop = button(
      'Остановить анимацию ' + label,
      () => {
        const plane = current();
        if (plane) stopPlaneParameter(plane, name);
        play.focus({ preventScroll: true });
      },
      ICONS.stop,
    );
    stop.hidden = true;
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
      const value = Math.max(options.min, Math.min(options.max, parameter.value));
      const valid = readPlaneParameters({ [name]: { ...options, value, mode: modes.value } });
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
    controls.append(notation, slider, numberField, play, stop, configure);
    const row = node('div');
    row.append(controls, settings);
    let motion: ReturnType<typeof planePlaybackMotion>;
    return {
      row,
      update(parameter: PlaneParameter, next: typeof motion) {
        if (document.activeElement !== slider || next === 'playing') {
          slider.min = String(parameter.min);
          slider.max = String(parameter.max);
          slider.step = String(parameter.step);
          slider.value = String(parameter.value);
        }
        if (document.activeElement !== numberField) {
          const value = parameter.value;
          numberField.value =
            next === 'playing'
              ? Math.abs(value) >= 1000
                ? value.toExponential(2)
                : String(Number(value.toFixed(3)))
              : String(value);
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
        stop.hidden = next !== 'playing' && next !== 'paused';
      },
    };
  }

  let rows = new Map<string, ReturnType<typeof makeRow>>();
  let planeId: string | undefined;
  function update(plane?: CoordinatePlaneEl): void {
    const parameters = plane?.parameters;
    section.hidden = !parameters;
    if (!plane || !parameters) return;
    const names = Object.keys(parameters);
    if (plane.id !== planeId || names.length !== rows.size || names.some((name) => !rows.has(name))) {
      planeId = plane.id;
      rows = new Map(names.map((name) => [name, makeRow(name)]));
      list.replaceChildren(...Array.from(rows.values(), (item) => item.row));
    }
    const snapshot = planePlaybackSnapshot(plane, state.pageId);
    for (const [name, item] of rows) item.update(snapshot.parameters![name], planePlaybackMotion(plane, name));
  }
  onPlanePlaybackChange(() => {
    if (!section.hidden) update(current());
  });
  return { section, update };
}
