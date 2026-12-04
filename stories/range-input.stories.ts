import type { Meta, StoryObj } from '@storybook/html-vite';
import { fn } from 'storybook/test';
import { DEFAULT_PARAMETER, PARAMETER_LIMITS } from '../src/coordinate-plane-parameters';
import { createRangeInput, type RangeInputOptions } from '../src/range-input';

const meta = {
  title: 'Компоненты/RangeInput',
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Поля по краям задают минимум и максимум. Потяните и удерживайте JoyStick внутри слайдера: чем дальше смещение, тем быстрее меняется соответствующая граница. Вертикальный ползунок задаёт текущее значение.',
      },
    },
  },
  render: (args) => {
    // В центрированной истории ширина обёртки задаёт доступное место компоненту.
    const example = document.createElement('div');
    example.style.cssText = 'width: min(376px, calc(100vw - 32px));';
    example.append(createRangeInput(args).el);
    return example;
  },
  args: {
    min: DEFAULT_PARAMETER.min,
    max: DEFAULT_PARAMETER.max,
    value: DEFAULT_PARAMETER.value,
    step: DEFAULT_PARAMETER.step,
    lowerLimit: PARAMETER_LIMITS.value[0],
    upperLimit: PARAMETER_LIMITS.value[1],
    label: 'Диапазон переменной a',
    onChange: fn(),
  },
  argTypes: {
    min: { name: 'Начальный минимум', control: 'number' },
    max: { name: 'Начальный максимум', control: 'number' },
    value: { name: 'Начальное значение', control: 'number' },
    step: { name: 'Шаг', control: { type: 'number', min: PARAMETER_LIMITS.step[0] } },
    lowerLimit: { name: 'Нижний предел', control: 'number' },
    upperLimit: { name: 'Верхний предел', control: 'number' },
    label: { name: 'Подпись', control: 'text' },
  },
} satisfies Meta<RangeInputOptions>;

export default meta;
type Story = StoryObj<RangeInputOptions>;

export const GraphParameter: Story = { name: 'Переменная графика' };
