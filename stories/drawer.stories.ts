import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { openDrawer, type Drawer } from '../src/drawer';

const meta: Meta = { title: 'Компоненты/Drawer', parameters: { layout: 'centered' } };
export default meta;

export const НижняяПанель: StoryObj = {
  name: 'Прокручиваемая панель',
  render: () => {
    const example = useMemo(() => {
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'ob-btn';
      trigger.textContent = 'Открыть панель';
      trigger.setAttribute('aria-haspopup', 'dialog');

      const label = 'Страницы проекта';
      const panel = document.createElement('section');
      const heading = document.createElement('h2');
      heading.textContent = label;
      heading.style.padding = '12px 16px';

      const list = document.createElement('ol');
      list.tabIndex = 0;
      list.style.padding = '0 16px';
      for (let index = 1; index <= 24; index++) {
        const row = document.createElement('li');
        row.textContent = `Страница ${index}`;
        row.style.cssText = 'list-style: none; padding: 12px 0; border-top: 1px solid var(--border)';
        list.append(row);
      }

      const footer = document.createElement('footer');
      footer.style.cssText = 'padding: 12px 16px; border-top: 1px solid var(--border)';
      const closeButton = document.createElement('button');
      closeButton.type = 'button';
      closeButton.className = 'ob-btn';
      closeButton.textContent = 'Закрыть';
      footer.append(closeButton);
      panel.append(heading, list, footer);

      let drawer: Drawer | null = null;
      const close = () => drawer?.close();
      trigger.addEventListener('click', () => {
        drawer?.close(true);
        drawer = openDrawer(panel, {
          label,
          scrollArea: list,
          returnFocus: trigger,
          onDismiss: close,
          onClosed: () => {
            drawer = null;
          },
        });
      });
      closeButton.addEventListener('click', close);
      return { trigger, cleanup: () => drawer?.close(true) };
    }, []);

    useEffect(() => example.cleanup, [example]);
    return example.trigger;
  },
};
