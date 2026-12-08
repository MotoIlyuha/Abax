import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { createCursorPicker } from '../src/cursor-picker';
import { openDrawer, type Drawer } from '../src/drawer';
import { closeIconPicker, openIconPicker } from '../src/icon-picker';
import { initialChoice } from '../src/onboarding-logic';
import { createPanelGrip, placeFloatingPanel } from '../src/panel-grip';
import { createStackPanel } from '../src/stack-panel';
import { hideHeldTooltip, initTooltips } from '../src/tooltip';

const meta: Meta = { title: 'Компоненты/Панели и выбор' };
export default meta;
type Story = StoryObj;

let tooltipsInitialized = false;

function storyButton(label: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = label;
  return btn;
}

export const Шторка: Story = {
  name: 'Шторка',
  render: () => {
    const { wrap, closeCurrent } = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.gap = '10px';
      wrap.style.alignItems = 'center';

      let activeDrawer: Drawer | null = null;
      const closeCurrent = () => {
        activeDrawer?.close(true, false);
        activeDrawer = null;
      };

      const openSample = (side?: 'left' | 'right') => {
        closeCurrent();
        const panel = document.createElement('div');
        panel.style.padding = '16px';
        panel.style.display = 'flex';
        panel.style.flexDirection = 'column';
        panel.style.gap = '12px';
        panel.style.minWidth = side ? '300px' : 'auto';
        panel.style.background = '#ffffff';

        const heading = document.createElement('h3');
        heading.style.margin = '0';
        heading.style.fontSize = '16px';
        heading.textContent = side === 'right' ? 'Боковая шторка' : 'Нижняя шторка';

        const desc = document.createElement('p');
        desc.style.margin = '0';
        desc.style.fontSize = '13px';
        desc.style.color = '#4b5563';
        desc.textContent = 'Закрывается свайпом, клавишей Escape или нажатием на затемнение.';

        const closeBtn = storyButton('Закрыть');
        closeBtn.addEventListener('click', () => {
          activeDrawer?.close(false, true);
        });

        panel.append(heading, desc, closeBtn);
        activeDrawer = openDrawer(panel, {
          label: heading.textContent,
          side,
          onDismiss: () => {
            activeDrawer?.close(false, true);
          },
          onClosed: () => {
            activeDrawer = null;
          },
        });
      };

      const bottomBtn = storyButton('Открыть снизу');
      bottomBtn.addEventListener('click', () => openSample());

      const rightBtn = storyButton('Открыть справа');
      rightBtn.addEventListener('click', () => openSample('right'));

      wrap.append(bottomBtn, rightBtn);
      return { wrap, closeCurrent };
    }, []);

    useEffect(() => () => closeCurrent(), [closeCurrent]);
    return wrap;
  },
};

export const СтековаяПанель: Story = {
  name: 'Стековая панель',
  render: () => {
    const { card, stack } = useMemo(() => {
      const card = document.createElement('div');
      card.className = 'share-card';
      card.style.width = '340px';
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.gap = '10px';

      const header = document.createElement('div');
      header.style.display = 'flex';
      header.style.alignItems = 'center';
      header.style.gap = '8px';
      header.style.minHeight = '32px';

      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'btn';
      back.setAttribute('aria-label', 'Назад');
      back.textContent = 'Назад';

      const title = document.createElement('h3');
      title.style.margin = '0';
      title.style.fontSize = '15px';
      title.textContent = 'Настройки вида';

      header.append(back, title);

      const viewport = document.createElement('div');
      viewport.style.position = 'relative';
      viewport.style.overflow = 'hidden';

      const root = document.createElement('div');
      root.style.display = 'flex';
      root.style.flexDirection = 'column';
      root.style.gap = '8px';

      const openSub = document.createElement('button');
      openSub.type = 'button';
      openSub.className = 'btn';
      openSub.style.justifyContent = 'space-between';
      const labelSpan = document.createElement('span');
      labelSpan.className = 'view-text';
      labelSpan.textContent = 'Тип сетки и шаг';
      openSub.append(labelSpan);

      const note = document.createElement('p');
      note.style.margin = '0';
      note.style.fontSize = '13px';
      note.style.color = '#6b7280';
      note.textContent = 'Нажмите на пункт выше, чтобы перейти на второй уровень.';

      root.append(openSub, note);

      const stack = createStackPanel(viewport, root, title, back, () => stack.pop());

      openSub.addEventListener('click', () => {
        const subView = document.createElement('div');
        subView.style.display = 'flex';
        subView.style.flexDirection = 'column';
        subView.style.gap = '8px';

        for (const variant of ['Клетка 24 px', 'Точки', 'Изометрия', 'Без сетки']) {
          const item = storyButton(variant);
          item.addEventListener('click', () => stack.pop());
          subView.append(item);
        }

        stack.push(subView, 'Тип сетки', openSub, true);
      });

      card.append(header, viewport);
      return { card, stack };
    }, []);

    useEffect(() => () => stack.destroy(), [stack]);
    return card;
  },
};

export const РучкаПанели: Story = {
  name: 'Ручка плавающей панели',
  render: () => {
    const { stage, panel, isDetached, setDetached } = useMemo(() => {
      const stage = document.createElement('div');
      stage.style.position = 'relative';
      stage.style.width = '460px';
      stage.style.height = '200px';
      stage.style.border = '1px dashed #cbd5e1';
      stage.style.borderRadius = '12px';
      stage.style.padding = '12px';

      const panel = document.createElement('div');
      panel.className = 'ctx-panel';
      panel.style.position = 'absolute';
      panel.style.left = '16px';
      panel.style.top = '16px';
      panel.style.minWidth = '200px';

      const stateLabel = document.createElement('div');
      stateLabel.style.padding = '8px 10px';
      stateLabel.style.fontSize = '12px';
      stateLabel.style.color = '#4b5563';
      stateLabel.textContent = 'Панель закреплена';

      let detached = false;
      const isDetached = () => detached;
      const setDetached = (next: boolean) => {
        detached = next;
        panel.classList.toggle('detached', next);
        stateLabel.textContent = next ? 'Панель откреплена (перетащите или верните)' : 'Панель закреплена';
      };

      panel.append(stateLabel);
      stage.append(panel);
      return { stage, panel, isDetached, setDetached };
    }, []);

    useEffect(() => {
      const grip = createPanelGrip({
        panel,
        title: 'Цвет и толщина',
        detached: isDetached,
        move: (left, top) => {
          setDetached(true);
          placeFloatingPanel(panel, stage, left, top);
        },
        dock: () => {
          setDetached(false);
          panel.style.left = '16px';
          panel.style.top = '16px';
        },
      });
      panel.prepend(grip);
      return () => {
        grip.remove();
      };
    }, [isDetached, panel, setDetached, stage]);

    return stage;
  },
};

export const ВыборИконки: Story = {
  name: 'Выбор иконки',
  render: () => {
    const wrap = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '12px';

      let current: string | null = '📐';
      const btn = storyButton(`Иконка: ${current}`);
      btn.addEventListener('click', () => {
        openIconPicker(
          btn,
          current,
          (picked) => {
            current = picked;
            btn.textContent = picked ? `Иконка: ${picked}` : 'Иконка не выбрана';
          },
          { label: 'Выбор иконки', upload: false, removeTitle: 'Убрать иконку' },
        );
      });

      wrap.append(btn);
      return wrap;
    }, []);

    useEffect(() => () => closeIconPicker(true), []);
    return wrap;
  },
};

export const ВыборКурсора: Story = {
  name: 'Выбор курсора',
  render: () => {
    const { wrap, picker } = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.width = '520px';
      wrap.style.maxWidth = '100%';

      const picker = createCursorPicker({
        choice: initialChoice('default', true),
        entitled: true,
        name: 'Иван Петров',
        avatar: null,
        onChange: () => {},
      });

      wrap.append(picker.el);
      return { wrap, picker };
    }, []);

    useEffect(() => () => picker.dispose(), [picker]);
    return wrap;
  },
};

export const ВыборКурсораБезPro: Story = {
  name: 'Выбор курсора без Pro',
  render: () => {
    const { wrap, picker } = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.width = '520px';
      wrap.style.maxWidth = '100%';

      const picker = createCursorPicker({
        choice: initialChoice('default', false),
        entitled: false,
        name: 'Анна Соколова',
        avatar: '🦊',
        onChange: () => {},
      });

      wrap.append(picker.el);
      return { wrap, picker };
    }, []);

    useEffect(() => () => picker.dispose(), [picker]);
    return wrap;
  },
};

export const Подсказки: Story = {
  name: 'Подсказки',
  render: () => {
    const wrap = useMemo(() => {
      if (!tooltipsInitialized) {
        initTooltips();
        tooltipsInitialized = true;
      }

      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.gap = '12px';
      wrap.style.padding = '36px 12px';

      const items: Array<{ label: string; tip: string; side: 'top' | 'bottom' | 'right' }> = [
        { label: 'Отменить', tip: 'Отменить (Ctrl+Z)', side: 'top' },
        { label: 'Повторить', tip: 'Повторить (Ctrl+Y)', side: 'bottom' },
        { label: 'Настройки', tip: 'Открыть настройки', side: 'right' },
      ];

      for (const item of items) {
        const btn = storyButton(item.label);
        btn.title = item.tip;
        btn.dataset.tipSide = item.side;
        wrap.append(btn);
      }

      return wrap;
    }, []);

    useEffect(() => () => hideHeldTooltip(), []);
    return wrap;
  },
};
