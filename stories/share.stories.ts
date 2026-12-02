import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { MAX_GUESTS_OPTIONS } from '../src/invite-ui';
import { MAX_GUESTS_LIMIT } from '../src/limits';
import { createNumberStepper } from '../src/number-stepper';
import { attachOverlayScroll } from '../src/overlay-scroll';
import { createSpringSelect } from '../src/spring-select';

const meta: Meta = { title: 'Компоненты/Поделиться' };
export default meta;
type Story = StoryObj;

const pageRights = [
  { value: '', label: 'По роли', title: 'Как разрешает роль участника' },
  { value: 'view', label: 'Только просмотр', title: 'Страницу меняете только вы' },
  { value: 'hidden', label: 'Скрыта', title: 'Страницу видите только вы' },
];

function settingRow(label: string, control: HTMLElement): HTMLElement {
  const row = document.createElement('div');
  row.className = 'share-setting';
  const text = document.createElement('span');
  text.className = 'share-setting-label';
  text.textContent = label;
  row.append(text, control);
  return row;
}

function shareCard(): HTMLElement {
  const card = document.createElement('div');
  card.className = 'share-card';
  card.style.maxWidth = '366px';
  return card;
}

export const МаксимумГостей: Story = {
  name: 'Максимум гостей',
  render: () => {
    const label = 'Максимум гостей';
    const stepper = createNumberStepper({
      className: 'share-max-stepper',
      label,
      values: [...MAX_GUESTS_OPTIONS.filter((value) => value > 0), 0],
      value: MAX_GUESTS_LIMIT,
      format: (value) => (value === 0 ? '∞' : String(value)),
      spoken: (value) => (value === 0 ? 'без ограничений' : String(value)),
      onChange: () => {},
    });
    const card = shareCard();
    card.append(settingRow(label, stepper.el));
    return card;
  },
};

function renderPages(count: number): HTMLElement {
  const { card, list, selects } = useMemo(() => {
    const card = shareCard();
    card.classList.add('share-pages-card');
    const list = document.createElement('div');
    list.className = 'share-pages-list';
    if (count > 1) {
      list.tabIndex = 0;
      list.setAttribute('role', 'region');
      list.setAttribute('aria-label', 'Страницы');
    }

    const selects = Array.from({ length: count }, (_, index) => {
      const page = `Страница ${index + 1}`;
      const select = createSpringSelect({
        className: 'share-chip share-page-select',
        label: `Доступ к странице «${page}»`,
        options: pageRights,
        value: '',
        onChange: () => {},
      });
      list.append(settingRow(page, select.el));
      return select;
    });
    card.append(list);
    return { card, list, selects };
  }, [count]);

  useEffect(() => {
    const scroll = count > 1 ? attachOverlayScroll(list, { axis: 'y', host: card, edges: 'shadow' }) : null;
    return () => {
      for (const select of selects) select.close(true);
      scroll?.destroy();
    };
  }, [card, list, selects, count]);

  return card;
}

export const ВыпадающееМеню: Story = {
  name: 'Выпадающее меню доступа',
  render: () => renderPages(1),
};

export const ПрокруткаСтраниц: Story = {
  name: 'Прокрутка списка страниц',
  render: () => renderPages(12),
};
