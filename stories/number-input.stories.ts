import type { Meta, StoryObj } from '@storybook/html-vite';
import { fn } from 'storybook/test';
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
  args: { value: 1, min: 0.1, max: 10, step: 0.1, prefix: 'X', label: 'Масштаб по X' },
  render: (args) => renderPair(args, { ...args, prefix: 'Y', label: 'Масштаб по Y' }),
};

export const WithoutPrefix: Story = {
  name: 'Без префикса',
  args: { value: 0, min: -10, max: 10, step: 0.5, prefix: '', label: 'Смещение' },
};
