import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNumberInput, type NumberInputOptions } from '../../src/number-input';

function mount(options: Partial<NumberInputOptions> = {}) {
  document.body.classList.add('no-motion', 'no-ui-anim');
  const onChange = vi.fn();
  const field = createNumberInput({ value: 0.2, min: 0, max: 0.35, step: 0.1, label: 'Масштаб', onChange, ...options });
  document.body.append(field.el);
  const key = (key: string) => field.input.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  return { field, key, onChange };
}

afterEach(() => {
  document.body.replaceChildren();
  document.body.className = '';
  vi.useRealTimers();
});

function pointer(target: EventTarget, type: string): void {
  const event = new MouseEvent(type, { bubbles: true, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  target.dispatchEvent(event);
}

describe('числовое поле', () => {
  it('шаг сохраняет точность и доходит до границы, даже если она между шагами', () => {
    const { field, key, onChange } = mount();
    const up = field.el.querySelector<HTMLButtonElement>('.number-input-step-up')!;
    up.click();
    expect(field.value).toBe(0.3);
    key('ArrowUp');
    key('ArrowUp');
    expect(up.disabled).toBe(true);
    expect(field.input.getAttribute('aria-valuenow')).toBe('0.35');
    expect(onChange.mock.calls).toEqual([[0.3], [0.35]]);
  });

  it('сохраняет точный ввод с запятой и восстанавливает значение после отмены или ошибки', () => {
    const {
      field: { input },
      key,
      onChange,
    } = mount();
    input.focus();
    input.value = '0,123';
    key('Enter');
    input.value = '0.2';
    key('Escape');
    expect(input.value).toBe('0,123');
    input.value = '0x10';
    input.blur();
    expect(input.value).toBe('0,123');
    expect(onChange.mock.calls).toEqual([[0.123]]);
  });

  it('колесо меняет значение, сохраняя жест масштабирования, а setValue не вызывает onChange', () => {
    const { field, onChange } = mount();
    const wheel = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    const pinch = new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, cancelable: true });
    field.el.dispatchEvent(wheel);
    field.el.dispatchEvent(pinch);
    expect(wheel.defaultPrevented).toBe(true);
    expect(pinch.defaultPrevented).toBe(false);
    expect(field.value).toBe(0.1);
    field.setValue(20);
    expect(field.value).toBe(0.35);
    expect(onChange.mock.calls).toEqual([[0.1]]);
  });

  it('удержание ускоряет повтор, отпускание останавливает его без лишнего шага', () => {
    vi.useFakeTimers();
    const { field } = mount({ value: 0, max: 100, step: 0.5 });
    const up = field.el.querySelector<HTMLButtonElement>('.number-input-step-up')!;
    const click = () => up.dispatchEvent(new MouseEvent('click', { detail: 1 }));

    pointer(up, 'pointerdown');
    vi.advanceTimersByTime(100);
    pointer(window, 'pointerup');
    click();
    expect(field.value).toBe(0.5);

    pointer(up, 'pointerdown');
    vi.advanceTimersByTime(349);
    expect(field.value).toBe(0.5);
    vi.advanceTimersByTime(111);
    expect(field.value).toBe(1.5);
    vi.advanceTimersByTime(88);
    expect(field.value).toBe(2);
    pointer(window, 'pointerup');
    click();
    vi.advanceTimersByTime(1000);
    expect(field.value).toBe(2);
  });

  it('удержание прекращается на границе и при отмене указателя', () => {
    vi.useFakeTimers();
    const { field, onChange } = mount({ value: 2, min: 0, max: 4, step: 1 });
    const up = field.el.querySelector<HTMLButtonElement>('.number-input-step-up')!;
    const down = field.el.querySelector<HTMLButtonElement>('.number-input-step-down')!;

    pointer(up, 'pointerdown');
    vi.advanceTimersByTime(1000);
    expect(onChange.mock.calls).toEqual([
      [3, true],
      [4, true],
    ]);
    expect(vi.getTimerCount()).toBe(0);

    pointer(down, 'pointerdown');
    vi.advanceTimersByTime(350);
    pointer(window, 'pointercancel');
    vi.advanceTimersByTime(1000);
    expect(field.value).toBe(3);
  });
});
