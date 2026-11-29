import type { Meta, StoryObj } from '@storybook/html-vite';
import { createIconButton } from '../src/icon-button';
import { createSegmented } from '../src/segmented';
import { createToggleSwitch } from '../src/toggle-switch';

const meta: Meta = { title: 'Компоненты/Управление' };
export default meta;
type Story = StoryObj;

export const Переключатель: Story = {
  render: () =>
    createToggleSwitch({
      label: 'Показывать сетку',
      checked: true,
      className: 'grid-switch',
      onChange: () => {},
    }),
};

export const ПереключательВыключен: Story = {
  render: () =>
    createToggleSwitch({
      label: 'Показывать сетку',
      checked: false,
      className: 'grid-switch',
      onChange: () => {},
    }),
};

export const ВыборРежима: Story = {
  render: () =>
    createSegmented({
      label: 'Режим просмотра',
      options: [
        { value: 'grid', label: 'Сетка' },
        { value: 'list', label: 'Список' },
      ],
      value: 'grid',
      onChange: () => {},
    }).el,
};

export const ИконкаПроекта: Story = {
  render: () =>
    createIconButton({
      className: 'project-icon',
      value: '📚',
      title: () => 'Изменить иконку проекта',
      onPick: () => {},
    }).el,
};
