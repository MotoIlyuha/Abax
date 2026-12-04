import { CHEVRON_UP_ICON } from './icons';
import { S, atRest, clamp, motionEnabled, reduceMotion, register, spring, step, uiAnimOff, wake } from './motion';
import { createValueCounter } from './value-counter';

export interface NumberInputOptions {
  value: number;
  label: string;
  min?: number;
  max?: number;
  /** Шаг кнопок, клавиатуры, колеса и перетаскивания. */
  step?: number;
  /** Число знаков после запятой при округлении значения. */
  precision?: number;
  /** Ограничить ручной ввод по min и max. При false ввод за пределами диапазона отменяется. */
  clampOnInput?: boolean;
  prefix?: string;
  /** instant нужен, чтобы связанные поля тоже обновлялись без анимации при автоповторе. */
  onChange: (value: number, instant?: boolean) => void;
}

export interface NumberInput {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  readonly value: number;
  /** Устанавливает значение извне без вызова onChange. */
  setValue(value: number, instant?: boolean): void;
  setConstraints(options: Pick<NumberInputOptions, 'min' | 'max' | 'step'>): void;
}

const DRAG_PIXELS_PER_STEP = 6;
const HOLD_DELAY = 350;
const FIRST_REPEAT_INTERVAL = 110;
const MIN_REPEAT_INTERVAL = 35;
const DECIMAL = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i;
const formatNumber = (value: number): string => String(value).replace('.', ',');

function decimalPlaces(value: number): number {
  const [mantissa, exponent = '0'] = String(value).split('e');
  return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent));
}

const roundFraction = (value: number, precision: number) =>
  precision <= 100 ? Number(value.toFixed(precision)) : value;

const movingArrows = new Map<SVGSVGElement, ReturnType<typeof S>>();
let arrowMotionRegistered = false;
const springArrows = () => motionEnabled() && !uiAnimOff() && !reduceMotion();

function animateArrow(arrow: SVGSVGElement, direction: number): void {
  if (!springArrows()) return;
  if (!arrowMotionRegistered) {
    arrowMotionRegistered = true;
    register({
      frame(dt) {
        for (const pulse of movingArrows.values()) step(pulse, dt);
      },
      render() {
        if (movingArrows.size === 0) return;
        const animate = springArrows();
        for (const [icon, pulse] of movingArrows) {
          if (!animate || !icon.isConnected || atRest(pulse, 0.02)) {
            icon.style.removeProperty('translate');
            movingArrows.delete(icon);
          } else {
            icon.style.translate = `0 ${pulse.x}px`;
          }
        }
      },
      settled: () => movingArrows.size === 0,
    });
  }
  const pulse = movingArrows.get(arrow) ?? S(0, ...spring('--spring-pop', [520, 16]));
  pulse.v = -direction * 70;
  movingArrows.set(arrow, pulse);
  wake();
}

function stepButton(label: string, direction: 'up' | 'down'): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.tabIndex = -1;
  button.className = `number-input-step number-input-step-${direction}`;
  button.setAttribute('aria-label', label);
  button.innerHTML = CHEVRON_UP_ICON; // Иконка из каталога, без пользовательских данных.
  return button;
}

function readConstraints({
  min = -Infinity,
  max = Infinity,
  step: increment = 1,
}: Pick<NumberInputOptions, 'min' | 'max' | 'step'>) {
  if (!(min <= max) || min === Infinity || max === -Infinity || !Number.isFinite(increment) || increment <= 0) {
    throw new RangeError('Для NumberInput нужны допустимые границы и конечный положительный шаг');
  }
  return { min, max, increment };
}

export function createNumberInput(options: NumberInputOptions): NumberInput {
  let { min, max, increment } = readConstraints(options);
  const places = options.precision;
  if (places !== undefined && (!Number.isInteger(places) || places < 0 || places > 100)) {
    throw new RangeError('Для NumberInput точность должна быть целым числом от 0 до 100');
  }

  const el = document.createElement('div');
  el.className = 'number-input';
  const input = document.createElement('input');
  input.className = 'number-input-field';
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'spinbutton');
  input.setAttribute('aria-label', options.label);

  const valueArea = document.createElement('div');
  valueArea.className = 'number-input-value';
  const display = document.createElement('span');
  display.className = 'number-input-counter';
  display.setAttribute('aria-hidden', 'true');
  valueArea.append(input, display);

  const arrows = document.createElement('div');
  arrows.className = 'number-input-arrows';
  const up = stepButton(`Увеличить: ${options.label}`, 'up');
  const down = stepButton(`Уменьшить: ${options.label}`, 'down');
  const upIcon = up.querySelector('svg')!;
  const downIcon = down.querySelector('svg')!;
  arrows.append(up, down);
  el.append(valueArea, arrows);

  const limit = (next: number) => clamp(next, min, max) || 0;
  const rounding =
    places === undefined
      ? undefined
      : new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: places });
  const normalize = (next: number) => limit(rounding ? Number(rounding.format(next)) : next);
  let value = normalize(Number.isFinite(options.value) ? options.value : 0);
  let stepPrecision = decimalPlaces(increment);
  let precision = Math.max(stepPrecision, decimalPlaces(value));
  const counter = createValueCounter(
    display,
    (frame) => formatNumber(frame === value ? frame : roundFraction(frame, precision)),
    Math.min(increment, 0.02) / 2 || Number.MIN_VALUE,
    value,
  );

  function syncConstraints(): void {
    if (Number.isFinite(min)) input.setAttribute('aria-valuemin', String(min));
    else input.removeAttribute('aria-valuemin');
    if (Number.isFinite(max)) input.setAttribute('aria-valuemax', String(max));
    else input.removeAttribute('aria-valuemax');
  }

  function syncField(): void {
    const text = formatNumber(value);
    input.value = text;
    input.setAttribute('aria-valuenow', String(value));
    input.setAttribute('aria-valuetext', text);
    up.disabled = value >= max;
    down.disabled = value <= min;
  }

  function apply(next: number, instant = false): boolean {
    const previous = value;
    if (Number.isFinite(next)) value = normalize(next);
    el.removeAttribute('data-editing');
    syncField();
    if (value !== previous || instant) {
      precision = Math.max(stepPrecision, decimalPlaces(previous), decimalPlaces(value));
      counter.set(value, instant || !el.isConnected);
    }
    return value !== previous;
  }

  function commit(next: number, instant?: boolean): void {
    if (input.matches(':disabled')) return;
    if (!apply(next, instant)) return;
    if (instant) options.onChange(value, true);
    else options.onChange(value);
  }

  function draftValue(): number {
    const text = input.value.trim();
    const parsed = DECIMAL.test(text) ? Number(text.replace(',', '.')) : NaN;
    if (!Number.isFinite(parsed) || (options.clampOnInput === false && (parsed < min || parsed > max))) return value;
    return normalize(parsed);
  }

  function nudge(steps: number, instant?: boolean): void {
    if (input.matches(':disabled')) return;
    const from = draftValue();
    const next = from + increment * steps;
    commit(limit(roundFraction(next, Math.max(stepPrecision, decimalPlaces(from)))), instant);
    animateArrow(steps > 0 ? upIcon : downIcon, Math.sign(steps));
  }

  const beginEditing = () => el.setAttribute('data-editing', '');
  input.addEventListener('focus', beginEditing);
  input.addEventListener('pointerdown', beginEditing);
  input.addEventListener('input', beginEditing);
  input.addEventListener('blur', () => commit(draftValue()));
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowDown':
        nudge(event.key === 'ArrowUp' ? 1 : -1);
        break;
      case 'Enter':
        commit(draftValue());
        break;
      case 'Escape':
        if (input.value === formatNumber(value)) return;
        apply(value);
        break;
      default:
        beginEditing();
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  let stopHold: (() => void) | undefined;
  for (const [button, direction] of [
    [up, 1],
    [down, -1],
  ] as const) {
    let repeated = false;
    // Сохраняем фокус и черновик до нажатия кнопки шага.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      // После удержания отпускание указателя уже ничего не прибавляет.
      if (!repeated || event.detail === 0) nudge(direction);
      repeated = false;
    });
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || button.matches(':disabled') || stopHold) return;
      repeated = false;
      const { pointerId } = event;
      const listeners = new AbortController();
      let interval = FIRST_REPEAT_INTERVAL;
      let timer = window.setTimeout(repeat, HOLD_DELAY);

      function stop(): void {
        window.clearTimeout(timer);
        listeners.abort();
        stopHold = undefined;
      }

      function repeat(): void {
        if (!el.isConnected || el.closest('[hidden], [inert]') || button.matches(':disabled')) {
          stop();
          return;
        }
        repeated = true;
        const previous = value;
        nudge(direction, true);
        if (value === previous || button.matches(':disabled')) {
          stop();
          return;
        }
        if (listeners.signal.aborted) return;
        timer = window.setTimeout(repeat, interval);
        interval = Math.max(MIN_REPEAT_INTERVAL, interval * 0.8);
      }

      function finish(event: PointerEvent): void {
        if (event.pointerId === pointerId) stop();
      }

      stopHold = stop;
      const options = { signal: listeners.signal };
      button.addEventListener('pointerleave', finish, options);
      window.addEventListener('pointerup', finish, { ...options, capture: true });
      window.addEventListener('pointercancel', finish, { ...options, capture: true });
      window.addEventListener('blur', stop, options);
    });
  }

  el.addEventListener(
    'wheel',
    (event) => {
      if (
        input.matches(':disabled') ||
        event.ctrlKey ||
        event.metaKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      nudge(event.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );

  if (options.prefix) {
    const prefix = document.createElement('span');
    prefix.className = 'number-input-prefix';
    prefix.textContent = options.prefix;
    prefix.title = `${options.label}. Потяните влево или вправо, чтобы изменить значение`;
    prefix.setAttribute('aria-hidden', 'true');
    el.prepend(prefix);

    let drag: { pointerId: number; x: number; offset: number } | undefined;
    prefix.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag || input.matches(':disabled')) return;
      prefix.setPointerCapture(event.pointerId);
      drag = { pointerId: event.pointerId, x: event.clientX, offset: 0 };
      el.setAttribute('data-dragging', '');
      event.preventDefault();
    });
    prefix.addEventListener('pointermove', (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      drag.offset += event.clientX - drag.x;
      drag.x = event.clientX;
      const steps = Math.trunc(drag.offset / DRAG_PIXELS_PER_STEP);
      if (steps === 0) return;
      drag.offset -= steps * DRAG_PIXELS_PER_STEP;
      nudge(steps);
    });
    const endDrag = (event: PointerEvent) => {
      if (drag?.pointerId !== event.pointerId) return;
      drag = undefined;
      el.removeAttribute('data-dragging');
    };
    prefix.addEventListener('pointerup', endDrag);
    prefix.addEventListener('pointercancel', endDrag);
    prefix.addEventListener('lostpointercapture', endDrag);
  }

  syncConstraints();
  syncField();
  return {
    el,
    input,
    get value() {
      return value;
    },
    setValue(next, instant) {
      apply(next, instant);
    },
    setConstraints(next) {
      ({ min, max, increment } = readConstraints(next));
      stepPrecision = decimalPlaces(increment);
      syncConstraints();
      apply(value, true);
    },
  };
}
