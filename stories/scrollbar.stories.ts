import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect } from 'storybook/preview-api';
import { attachOverlayScroll } from '../src/overlay-scroll';

const meta: Meta = { title: 'Компоненты/Прокрутка', parameters: { layout: 'centered' } };
export default meta;

function renderScroll(axis: 'x' | 'y', overlay: boolean, count = 12): HTMLElement {
  const frame = document.createElement('div');
  frame.style.cssText = 'width: min(320px, 85vw); border: 1px solid var(--border); border-radius: 12px';

  const viewport = document.createElement('div');
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', 'Страницы проекта');
  viewport.style.cssText = axis === 'x' ? 'overflow: auto hidden' : 'max-height: 192px; overflow: hidden auto';

  const list = document.createElement('ol');
  list.style.cssText = 'margin: 0; padding: 8px; list-style: none';
  if (axis === 'x') list.style.cssText += '; display: flex; width: max-content';
  for (let index = 1; index <= count; index++) {
    const item = document.createElement('li');
    item.style.cssText = 'padding: 10px 12px; white-space: nowrap';
    item.textContent = `Страница ${index}`;
    list.append(item);
  }
  viewport.append(list);
  frame.append(viewport);
  const scroll = overlay
    ? attachOverlayScroll(viewport, { axis, host: frame, wheel: axis === 'x', edges: 'shadow' })
    : null;
  useEffect(() => {
    scroll?.sync();
    return () => scroll?.destroy();
  }, [scroll]);
  return frame;
}

export const Вертикальная: StoryObj = { render: () => renderScroll('y', true) };
export const Горизонтальная: StoryObj = { render: () => renderScroll('x', true) };
export const Встроенная: StoryObj = { render: () => renderScroll('y', false) };
export const БезПереполнения: StoryObj = { name: 'Без переполнения', render: () => renderScroll('y', true, 2) };
