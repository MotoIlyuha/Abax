import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { createLetterLimit } from '../src/letter-limit';
import { createRoll } from '../src/roll-text';
import { createSpoiler } from '../src/spoiler';
import { createTabPill } from '../src/tab-pill';
import { buildDropSlider } from '../src/width-slider';
import { setZoomCounter } from '../src/zoom-counter';

const meta: Meta = { title: 'Компоненты/Ввод и индикаторы' };
export default meta;
type Story = StoryObj;

function storyButton(label: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = label;
  return btn;
}

export const ВкладкиПилюля: Story = {
  name: 'Вкладки с пилюлей',
  render: () => {
    const { wrap, pill } = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'flex-start';
      wrap.style.gap = '12px';

      const status = document.createElement('div');
      status.style.fontSize = '13px';
      status.style.color = '#4b5563';
      status.textContent = 'Активная вкладка: all';

      let chatUnread = 3;
      let commentsUnread = 1;

      const pill = createTabPill({
        label: 'Разделы панели',
        value: 'all',
        tabs: [
          { value: 'all', label: 'Все' },
          { value: 'chat', label: 'Чат' },
          { value: 'comments', label: 'Комментарии' },
          { value: 'notices', label: 'Уведомления' },
        ],
        onChange: (value) => {
          status.textContent = `Активная вкладка: ${value}`;
        },
      });
      pill.setCount('chat', chatUnread);
      pill.setCount('comments', commentsUnread);

      const controls = document.createElement('div');
      controls.style.display = 'flex';
      controls.style.flexWrap = 'wrap';
      controls.style.gap = '8px';

      const addChat = storyButton('+1 в чат');
      addChat.addEventListener('click', () => {
        chatUnread += 1;
        pill.setCount('chat', chatUnread);
      });

      const clearChat = storyButton('Прочитать чат');
      clearChat.addEventListener('click', () => {
        chatUnread = 0;
        pill.setCount('chat', 0);
      });

      const addComments = storyButton('+1 в комментарии');
      addComments.addEventListener('click', () => {
        commentsUnread += 1;
        pill.setCount('comments', commentsUnread);
      });

      controls.append(addChat, clearChat, addComments);
      wrap.append(pill.el, controls, status);
      return { wrap, pill };
    }, []);

    useEffect(() => () => pill.dispose(), [pill]);
    return wrap;
  },
};

export const Спойлер: Story = {
  name: 'Спойлер',
  render: () => {
    const card = document.createElement('div');
    card.className = 'share-card';
    card.style.maxWidth = '360px';

    const content = document.createElement('div');
    content.style.display = 'flex';
    content.style.flexDirection = 'column';
    content.style.gap = '8px';
    content.style.fontSize = '13px';
    content.style.color = '#4b5563';

    const p1 = document.createElement('p');
    p1.style.margin = '0';
    p1.textContent = 'Доску можно сохранить как файл .abax и открыть у другого преподавателя без облачного доступа.';
    const p2 = document.createElement('p');
    p2.style.margin = '0';
    p2.textContent = 'Высота блока раскрывается с пружиной или плавным переходом в зависимости от настройки анимации.';
    content.append(p1, p2);

    const spoiler = createSpoiler({
      className: 'sd-spoiler',
      summary: 'Без облака',
      title: 'Показать пояснение о локальном режиме',
      content,
    });

    card.append(spoiler);
    return card;
  },
};

export const СлайдерТолщины: Story = {
  name: 'Слайдер толщины',
  render: () => {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.gap = '14px';

    const host = document.createElement('div');
    host.className = 'qs-slider';
    host.style.width = '180px';
    host.style.position = 'relative';
    host.style.height = '28px';
    host.style.display = 'flex';
    host.style.alignItems = 'center';

    const readout = document.createElement('span');
    readout.style.fontSize = '13px';
    readout.style.fontVariantNumeric = 'tabular-nums';
    readout.textContent = '3 пт';

    const setValue = buildDropSlider(host, 3, 1, 12, (value) => {
      readout.textContent = `${value} пт`;
    });

    const resetBtn = storyButton('Сброс на 3');
    resetBtn.addEventListener('click', () => {
      setValue(3);
      readout.textContent = '3 пт';
    });

    wrap.append(host, readout, resetBtn);
    return wrap;
  },
};

export const ПрокруткаТекста: Story = {
  name: 'Прокрутка текста',
  render: () => {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.gap = '12px';

    const labels = ['Страница 1', 'Геометрия', 'Задачи ЕГЭ', 'Разбор ошибок'];
    let idx = 0;

    const roll = createRoll('story-roll', 20);
    roll.el.style.minWidth = '140px';
    roll.el.style.fontSize = '14px';
    roll.el.style.fontWeight = '600';
    roll.set(labels[idx], { instant: true });

    const prev = storyButton('Предыдущее');
    prev.addEventListener('click', () => {
      idx = (idx - 1 + labels.length) % labels.length;
      roll.set(labels[idx], { dir: -1 });
    });

    const next = storyButton('Следующее');
    next.addEventListener('click', () => {
      idx = (idx + 1) % labels.length;
      roll.set(labels[idx], { dir: 1 });
    });

    wrap.append(prev, roll.el, next);
    return wrap;
  },
};

export const ЛимитСимволов: Story = {
  name: 'Поле с лимитом символов',
  render: () => {
    const { card, limit } = useMemo(() => {
      const card = document.createElement('div');
      card.className = 'share-card';
      card.style.position = 'relative';
      card.style.maxWidth = '360px';
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.gap = '8px';

      const floor = document.createElement('div');
      floor.style.display = 'flex';
      floor.style.flexDirection = 'column';
      floor.style.gap = '6px';

      const hint = document.createElement('span');
      hint.style.fontSize = '12px';
      hint.style.color = '#6b7280';
      hint.textContent = 'Введите текст длиннее 24 символов, чтобы увидеть счётчик и падение лишних букв';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'ob-limit-input';
      input.placeholder = 'Название проекта';
      input.setAttribute('aria-label', 'Название проекта');

      const limit = createLetterLimit({
        input,
        limit: 24,
        near: 6,
        pileHost: () => card,
        floorEl: () => floor,
      });

      floor.append(limit.el, hint);
      card.append(floor);
      return { card, limit };
    }, []);

    useEffect(() => () => limit.destroy(), [limit]);
    return card;
  },
};

export const СчётчикМасштаба: Story = {
  name: 'Счётчик масштаба',
  render: () => {
    const { wrap, valueEl } = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '12px';

      const group = document.createElement('div');
      group.className = 'topbar-group view-group';

      const labelBtn = document.createElement('button');
      labelBtn.id = 'zoom-label';
      labelBtn.type = 'button';
      labelBtn.setAttribute('aria-label', 'Масштаб');

      const valueEl = document.createElement('span');
      valueEl.id = 'zoom-value';
      labelBtn.append(valueEl);
      group.append(labelBtn);

      const presets = document.createElement('div');
      presets.style.display = 'flex';
      presets.style.gap = '6px';
      for (const pct of [50, 100, 150, 250]) {
        const btn = storyButton(`${pct}%`);
        btn.addEventListener('click', () => setZoomCounter(valueEl, pct));
        presets.append(btn);
      }

      wrap.append(group, presets);
      return { wrap, valueEl };
    }, []);

    useEffect(() => {
      setZoomCounter(valueEl, 100);
    }, [valueEl]);

    return wrap;
  },
};
