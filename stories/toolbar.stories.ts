import type { Meta, StoryObj } from '@storybook/html-vite';

const meta: Meta = {
  title: 'Доска/Панель инструментов',
  parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj;

interface Example {
  instructions: string;
  width?: number;
  height?: number;
  legacy?: boolean;
  colorlessGroup?: boolean;
  editor?: boolean;
  groupSettings?: string;
  toolbarSettings?: boolean;
  tutor?: boolean;
}

function example({
  instructions,
  width,
  height,
  legacy,
  colorlessGroup,
  editor,
  groupSettings,
  toolbarSettings,
  tutor,
}: Example): Story {
  return {
    render: (_args, context) => {
      const prefix = 'abax-storybook:' + context.id + ':';
      const mode = context.globals.motion ?? 'enhanced';
      const profile = { name: '', cursorId: 'default', onboarded: true, updatedAt: 1 };
      localStorage.setItem(prefix + 'doska.profile', JSON.stringify(profile));
      localStorage.setItem(prefix + 'abax.analytics-consent', 'rejected');
      sessionStorage.setItem(prefix + 'abax.tips-dismissed', '1');
      const settings = JSON.parse(localStorage.getItem(prefix + 'doska.settings') ?? '{}') as object;
      localStorage.setItem(prefix + 'doska.settings', JSON.stringify({ ...settings, animationMode: mode }));
      localStorage.removeItem(prefix + 'doska.toolbar');
      if (tutor) {
        localStorage.setItem(prefix + 'doska.devMode', '1');
        localStorage.setItem(prefix + 'doska.plan', 'tutor');
      } else {
        localStorage.removeItem(prefix + 'doska.devMode');
        localStorage.removeItem(prefix + 'doska.plan');
      }
      if (legacy || colorlessGroup) {
        const items = legacy
          ? [
              { type: 'tool', id: 'select' },
              { type: 'group', id: 'grp-1', name: 'Мои инструменты', tools: ['pen', 'line'] },
              { type: 'tool', id: 'handwrittenMath' },
              { type: 'tool', id: 'comment' },
              { type: 'tool', id: 'reactionStamp' },
            ]
          : [{ type: 'group', id: 'grp-1', name: 'Без цвета', tools: ['spread', 'comment'], columns: 2 }];
        localStorage.setItem(
          prefix + 'doska.toolbar',
          JSON.stringify({
            items,
            hidden: legacy ? [{ type: 'tool', id: 'cube' }] : [],
            keys: legacy ? { pen: 'KeyQ' } : {},
          }),
        );
      }
      const root = document.createElement('main');
      root.style.padding = '12px';
      const hint = document.createElement('p');
      hint.textContent = instructions;
      hint.style.margin = '0 0 12px';
      const iframe = document.createElement('iframe');
      iframe.src = './board-preview/index.html?story=' + encodeURIComponent(context.id);
      iframe.title = 'Доска Abax';
      iframe.style.width = width ? width + 'px' : '100%';
      iframe.style.maxWidth = '100%';
      iframe.style.height = (height ?? 650) + 'px';
      iframe.style.border = '1px solid var(--border)';
      if (editor)
        iframe.addEventListener('load', () => {
          const board = iframe.contentDocument;
          if (!board) return;
          const open = () => {
            if (!board.getElementById('startup')?.hidden) return;
            observer.disconnect();
            board.querySelector<HTMLButtonElement>('#btn-settings')?.click();
            board.querySelector<HTMLButtonElement>('#settings-popover .settings-all')?.click();
            board.querySelector<HTMLButtonElement>('#settings-dialog [data-section="toolbar"]')?.click();
            if (toolbarSettings) board.querySelector<HTMLButtonElement>('.tbe-col-head .tbe-configure')?.click();
            if (groupSettings)
              board
                .querySelector<HTMLButtonElement>('.tbe [data-group="' + groupSettings + '"] .tbe-configure')
                ?.click();
          };
          const observer = new MutationObserver(open);
          const startup = board.getElementById('startup');
          if (startup) observer.observe(startup, { attributes: true });
          open();
        });
      root.append(hint, iframe);
      return root;
    },
  };
}

export const Раскладка: Story = example({
  instructions: 'Проверьте стандартные островки и откройте «Рисование» и «Указку».',
});

export const Редактор: Story = example({
  instructions:
    'Перетащите разделитель или границу прямо с кнопки на нужную строку. Потяните за ручку под превью вверх и посмотрите, как меняется длинный островок.',
  editor: true,
});

export const НастройкиПанели: Story = example({
  instructions:
    'Измените «Пресеты цвета» и проверьте первый островок. Здесь же можно разрешить перетаскивать ПИ или сбросить раскладку.',
  editor: true,
  toolbarSettings: true,
});

export const НастройкиГруппы: Story = example({
  instructions:
    'Увеличьте ширину «Рисования» до 7 ячеек. Пресеты появятся справа от инструментов. Уберите один пресет и проверьте, что максимальная ширина обновилась.',
  editor: true,
  groupSettings: 'draw',
});

export const ГруппаБезЦвета: Story = example({
  instructions:
    'В группе «Без цвета» есть «Раздвинуть» и «Комментировать». Проверьте, что в настройках доступна ширина до двух ячеек.',
  editor: true,
  groupSettings: 'grp-1',
  colorlessGroup: true,
});

export const ПрежняяРаскладка: Story = example({
  instructions:
    'У группы «Мои инструменты» есть перо с клавишей Q. Куб остаётся в списке скрытых инструментов. Проверьте раскладку и команду «Сбросить».',
  legacy: true,
  editor: true,
});

export const Пресеты: Story = example({
  instructions:
    'Откройте «Рисование», выберите маркер, затем пресет. Повторно нажмите на выбранный пресет, измените толщину и проведите штрих. Попробуйте переключить пресет при открытой палитре.',
});

export const ПлавающиеПанели: Story = example({
  instructions:
    'Откройте широкую группу, нажмите на её название, дождитесь подсказки и перетащите ручку. Верните панель кликом, Enter или пробелом. Повторите с «Реакциями» и сенсорным вводом.',
});

export const Серия: Story = example({
  instructions:
    'Удержите кнопку «Фигуры» в ПИ и нарисуйте два объекта. Повторите с эллипсом внутри ГИ. Проверьте короткое нажатие, двойной клик и выбор фигуры движением.',
});

export const БоковаяПанель: Story = example({
  instructions: 'Нажмите «Инструменты», затем «Задания». Вернитесь в «Инструменты», затем нажмите «Скрыть панель».',
  tutor: true,
});

export const УзкийЭкран: Story = example({
  instructions: 'Проверьте островок отмены и повтора рядом с кнопкой «Инструменты».',
  width: 330,
});

export const НизкийЭкран: Story = example({
  instructions: 'Прокрутите длинный островок до конца и обратно. Откройте «Рисование» и переместите группу за ручку.',
  height: 420,
});

export const ОформлениеОбъектов: Story = example({
  instructions:
    'Добавьте фигуру, текст и тело. Выделите каждый объект и поменяйте цвет через меню выделения. В «Формуле» выберите рукописный ввод и проверьте цвет по умолчанию.',
});
