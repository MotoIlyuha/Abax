import { ICONS } from './icons';
import { clamp } from './motion';
import { createNumberInput } from './number-input';

export interface RangeInputValues {
  min: number;
  max: number;
  value: number;
}

export interface RangeInputOptions extends RangeInputValues {
  label: string;
  valueLabel?: string;
  step?: number;
  lowerLimit?: number;
  upperLimit?: number;
  onChange: (values: RangeInputValues, edit: { field: keyof RangeInputValues; dragging: boolean }) => void;
  onDragEnd?: () => void;
}

export interface RangeInput {
  readonly el: HTMLElement;
  /** Синхронизирует диапазон с внешним состоянием без вызова onChange. */
  setValues(values: RangeInputValues & { step?: number }): void;
}

const DEAD_ZONE = 3;
const MAX_DISPLACEMENT = 24;

function createJoyStick(label: string, nudge: (steps: number) => boolean, commit: () => void): HTMLElement {
  const el = document.createElement('div');
  el.className = 'range-input-joystick';
  el.title = label + '. Потяните и удерживайте влево или вправо';
  // Поля NumberInput дают тот же доступ к границам с клавиатуры.
  el.setAttribute('aria-hidden', 'true');
  const grip = document.createElement('span');
  grip.innerHTML = ICONS.chevronLeft + ICONS.chevron;
  el.append(grip);

  el.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary || el.hasAttribute('data-dragging')) return;
    const { pointerId, clientX: origin } = event;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let displacement = 0;
    let changed = false;
    let remainder = 0;
    let last = performance.now();
    let frame = requestAnimationFrame(tick);
    el.setPointerCapture(pointerId);
    el.setAttribute('data-dragging', '');

    function stop(): void {
      listeners.abort();
      cancelAnimationFrame(frame);
      if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
      el.removeAttribute('data-dragging');
      grip.style.removeProperty('translate');
      if (changed) commit();
    }

    function tick(now: number): void {
      if (!el.isConnected || el.closest('[hidden], [inert]')) {
        stop();
        return;
      }
      const strength = Math.abs(displacement);
      if (strength > 0) {
        const stepsPerSecond = 2 + 28 * strength ** 2;
        remainder += (stepsPerSecond * clamp(now - last, 0, 50)) / 1000;
        const steps = Math.floor(remainder);
        remainder -= steps;
        if (steps > 0) changed = nudge(Math.sign(displacement) * steps) || changed;
      }
      last = now;
      if (!listeners.signal.aborted) frame = requestAnimationFrame(tick);
    }

    el.addEventListener(
      'pointermove',
      (move) => {
        if (move.pointerId !== pointerId) return;
        const offset = clamp(move.clientX - origin, -MAX_DISPLACEMENT, MAX_DISPLACEMENT);
        const strength = Math.max(0, (Math.abs(offset) - DEAD_ZONE) / (MAX_DISPLACEMENT - DEAD_ZONE));
        const next = Math.sign(offset) * strength;
        const direction = Math.sign(next);
        const directionChanged = direction !== Math.sign(displacement);
        displacement = next;
        grip.style.translate = `${(offset / MAX_DISPLACEMENT) * 7}px`;
        if (directionChanged) {
          remainder = 0;
          last = performance.now();
          if (direction !== 0) changed = nudge(direction) || changed;
        }
      },
      options,
    );
    const finish = (end: PointerEvent) => {
      if (end.pointerId === pointerId) stop();
    };
    el.addEventListener('pointerup', finish, options);
    el.addEventListener('pointercancel', finish, options);
    el.addEventListener('lostpointercapture', finish, options);
    window.addEventListener('blur', stop, options);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) stop();
      },
      options,
    );
  });
  return el;
}

export function createRangeInput(options: RangeInputOptions): RangeInput {
  const { lowerLimit = -Infinity, upperLimit = Infinity } = options;
  let step = options.step ?? 1;
  const { min, max, value } = options;
  if (
    !Number.isFinite(step) ||
    step <= 0 ||
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    !Number.isFinite(value) ||
    !(lowerLimit <= min && min < max && max <= upperLimit) ||
    !Number.isFinite(max - min)
  ) {
    throw new RangeError('Для RangeInput нужны допустимые границы, конечное значение и положительный шаг');
  }

  let values = { min, max, value: clamp(value, min, max) };
  const el = document.createElement('div');
  el.className = 'range-input';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', options.label);
  const track = document.createElement('div');
  track.className = 'range-input-track';
  const slider = document.createElement('input');
  slider.className = 'range-input-slider';
  slider.type = 'range';
  slider.step = 'any';
  slider.setAttribute('aria-label', options.valueLabel ?? 'Текущее значение');

  let stepPrecision = decimalPlaces(step);
  const minimum = createBoundary('min', 'Минимум');
  const maximum = createBoundary('max', 'Максимум');

  function notify(field: keyof RangeInputValues, dragging: boolean): void {
    options.onChange({ ...values }, { field, dragging });
  }

  function createBoundary(key: 'min' | 'max', label: string) {
    const constraints = (step: number) => ({ min: lowerLimit, max: upperLimit, step });
    const field = createNumberInput({
      ...constraints(step),
      value: values[key],
      label,
      onChange: (next) => setBoundary(key, next, false),
    });
    const joystick = createJoyStick(
      label,
      (steps) => setBoundary(key, clamp(shift(values[key], steps), lowerLimit, upperLimit), true),
      () => options.onDragEnd?.(),
    );
    return { field, joystick, setStep: (step: number) => field.setConstraints(constraints(step)) };
  }

  function setBoundary(key: 'min' | 'max', next: number, dragging: boolean): boolean {
    const valid =
      Number.isFinite(next) &&
      (key === 'min'
        ? next < values.max && Number.isFinite(values.max - next)
        : next > values.min && Number.isFinite(next - values.min));
    const field = key === 'min' ? minimum.field : maximum.field;
    if (!valid) {
      field.setValue(values[key], true);
      return false;
    }
    if (next === values[key]) return false;
    values = { ...values, [key]: next };
    values.value = clamp(values.value, values.min, values.max);
    if (field.value !== next) field.setValue(next, dragging);
    syncBounds();
    slider.value = String(values.value);
    notify(key, dragging);
    return true;
  }

  function syncBounds(): void {
    slider.min = String(values.min);
    slider.max = String(values.max);
  }

  function decimalPlaces(number: number): number {
    const [mantissa, exponent = '0'] = String(number).split('e');
    return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent));
  }

  function shift(from: number, steps: number): number {
    const next = from + steps * step;
    const precision = Math.max(stepPrecision, decimalPlaces(from));
    return precision <= 100 ? Number(next.toFixed(precision)) : next;
  }

  function setValue(next: number, dragging = false): boolean {
    const value = clamp(next, values.min, values.max);
    slider.value = String(value);
    if (value === values.value) return false;
    values = { ...values, value };
    notify('value', dragging);
    return true;
  }

  let pointer: { changed: boolean } | undefined;
  slider.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary || pointer) return;
    const gesture = { changed: false };
    pointer = gesture;
    const listeners = new AbortController();
    const pointerListeners = { signal: listeners.signal };
    function finish(): void {
      listeners.abort();
      pointer = undefined;
      if (gesture.changed) options.onDragEnd?.();
    }
    const release = (end: PointerEvent) => {
      if (end.pointerId === event.pointerId) finish();
    };
    window.addEventListener('pointerup', release, pointerListeners);
    window.addEventListener('pointercancel', release, pointerListeners);
    window.addEventListener('blur', finish, pointerListeners);
    slider.addEventListener('change', finish, pointerListeners);
    slider.addEventListener('blur', finish, pointerListeners);
  });
  slider.addEventListener('input', () => {
    const next = slider.valueAsNumber;
    const steps = Math.round((next - values.min) / step);
    const gesture = pointer;
    const changed = setValue(
      next === values.max || !Number.isFinite(steps) ? next : shift(values.min, steps),
      gesture !== undefined,
    );
    if (gesture && changed) gesture.changed = true;
  });
  slider.addEventListener('keydown', (event) => {
    const steps = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -10,
      PageUp: 10,
    }[event.key];
    const next =
      event.key === 'Home'
        ? values.min
        : event.key === 'End'
          ? values.max
          : steps === undefined
            ? undefined
            : shift(values.value, steps);
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    setValue(next);
  });
  track.append(minimum.joystick, slider, maximum.joystick);
  el.append(minimum.field.el, track, maximum.field.el);
  syncBounds();
  slider.value = String(values.value);
  return {
    el,
    setValues(next) {
      const boundsChanged = next.min !== values.min || next.max !== values.max;
      const valueChanged = next.value !== values.value;
      if (next.step !== undefined && step !== next.step) {
        step = next.step;
        stepPrecision = decimalPlaces(step);
        minimum.setStep(step);
        maximum.setStep(step);
      }
      values = { min: next.min, max: next.max, value: clamp(next.value, next.min, next.max) };
      if (boundsChanged) {
        if (minimum.field.value !== values.min) minimum.field.setValue(values.min, true);
        if (maximum.field.value !== values.max) maximum.field.setValue(values.max, true);
        syncBounds();
      }
      if (boundsChanged || valueChanged) slider.value = String(values.value);
    },
  };
}
