import type { Meta, StoryObj } from '@storybook/html-vite';
import { fn } from 'storybook/test';
import { PLANE_LIMITS } from '../src/coordinate-plane';
import { createNumberInput, type NumberInputOptions } from '../src/number-input';

const meta = {
  title: 'Компоненты/NumberInput',
  parameters: { layout: 'centered' },
  render: (args) => createNumberInput(args).el,
  args: { value: 412, min: 1, max: 1000, step: 1, prefix: 'W', label: 'Ширина', onChange: fn() },
  argTypes: {
    value: { name: 'Значение', control: 'number' },
    min: { name: 'Минимум', control: 'number' },
    max: { name: 'Максимум', control: 'number' },
    step: { name: 'Шаг', control: { type: 'number', min: 0.001 } },
    precision: { name: 'Знаков после запятой', control: { type: 'number', min: 0, max: 100, step: 1 } },
    prefix: { name: 'Префикс', control: 'text' },
    label: { name: 'Подпись', control: 'text' },
  },
} satisfies Meta<NumberInputOptions>;

export default meta;
type Story = StoryObj<NumberInputOptions>;

function renderPair(first: NumberInputOptions, second: NumberInputOptions): HTMLElement {
  const fields = document.createElement('div');
  fields.style.cssText = 'display: flex; gap: 8px; max-width: 100%;';
  fields.append(createNumberInput(first).el, createNumberInput(second).el);
  return fields;
}

export const Dimensions: Story = {
  name: 'Размеры W/H',
  render: (args) => renderPair(args, { ...args, value: 820, prefix: 'H', label: 'Высота' }),
};

export const Scale: Story = {
  name: 'Масштаб X/Y',
  args: {
    value: 40,
    min: PLANE_LIMITS.numbers.scaleX[0],
    max: PLANE_LIMITS.numbers.scaleX[1],
    step: 0.5,
    precision: 1,
    clampOnInput: false,
    prefix: 'X',
    label: 'Масштаб X',
  },
  render: (args) => {
    const example = document.createElement('div');
    example.style.cssText = 'display: grid; justify-items: start; gap: 8px; max-width: 32ch;';
    const hint = document.createElement('p');
    hint.textContent = 'Удерживайте стрелку, чтобы ускорить изменение. При удержании цифры обновляются сразу.';
    example.append(renderPair(args, { ...args, prefix: 'Y', label: 'Масштаб Y' }), hint);
    return example;
  },
};

export const WithoutPrefix: Story = {
  name: 'Без префикса',
  args: { value: 0, min: -10, max: 10, step: 0.5, prefix: '', label: 'Смещение' },
};
