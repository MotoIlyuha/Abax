import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { BACK_CHEVRON_ICON, ICONS } from '../src/icons';
import { createStackPanel } from '../src/stack-panel';
import { createToggleSwitch } from '../src/toggle-switch';

const meta: Meta = { title: 'Компоненты/Stack Panel', parameters: { layout: 'centered' } };
export default meta;

const sections = [
  {
    title: 'Доска',
    icon: ICONS.settings,
    settings: ['Кнопки отмены и повтора', 'Привязка к сетке', 'Закрывать после выбора страницы'],
  },
  { title: 'Конфиденциальность', icon: ICONS.privacy, settings: ['Аналитика использования'] },
];

export const Настройки: StoryObj = {
  name: 'Мобильные настройки',
  render: () => {
    const example = useMemo(() => {
      const frame = document.createElement('section');
      frame.className = 'sd-mobile';
      frame.setAttribute('aria-labelledby', 'stack-panel-story-title');
      frame.style.cssText =
        'width: min(390px, calc(100vw - 32px)); height: min(520px, calc(100dvh - 32px));' +
        'border: 1px solid var(--border); border-radius: 14px; overflow: hidden';

      const panel = document.createElement('div');
      panel.className = 'sd-window';
      const header = document.createElement('header');
      header.className = 'sd-head';
      const heading = document.createElement('h2');
      heading.id = 'stack-panel-story-title';
      const title = document.createElement('span');
      title.className = 'sd-title-text';
      title.textContent = 'Настройки';
      heading.append(title);
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'sd-back';
      back.setAttribute('aria-label', 'Назад к разделам');
      back.innerHTML = BACK_CHEVRON_ICON;
      header.append(back, heading);

      const viewport = document.createElement('div');
      viewport.className = 'sd-stack';
      const nav = document.createElement('nav');
      nav.className = 'sd-nav';
      nav.setAttribute('aria-label', 'Разделы настроек');
      const stack = createStackPanel(viewport, nav, title, back, () => stack.pop(), {
        labelSelector: '.sd-nav-label',
        swipeIgnore: 'input',
      });

      for (const section of sections) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'sd-nav-item';
        row.innerHTML = section.icon + ICONS.chevron;
        const label = document.createElement('span');
        label.className = 'sd-nav-label';
        label.textContent = section.title;
        row.lastElementChild?.classList.add('sd-nav-chevron');
        row.insertBefore(label, row.lastElementChild);
        const page = document.createElement('div');
        page.className = 'sd-main';
        const content = document.createElement('div');
        content.className = 'sd-content';
        content.append(
          ...section.settings.map((label) =>
            createToggleSwitch({
              label,
              className: 'grid-switch board-setting-switch',
              checked: false,
              onChange: () => {},
            }),
          ),
        );
        page.append(content);
        row.addEventListener('click', () => stack.push(page, section.title, row));
        nav.append(row);
      }

      frame.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !back.hidden) {
          event.stopPropagation();
          stack.pop();
        }
      });
      panel.append(header, viewport);
      frame.append(panel);
      return { frame, destroy: stack.destroy };
    }, []);

    useEffect(() => example.destroy, [example]);
    return example.frame;
  },
};
