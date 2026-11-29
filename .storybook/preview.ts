import '../src/style.css';
import type { Preview } from '@storybook/html-vite';

const preview: Preview = {
  parameters: { a11y: { test: 'error' } },
  globalTypes: {
    motion: {
      description: 'Режим анимации интерфейса',
      toolbar: {
        title: 'Анимация',
        items: [
          { value: 'enhanced', title: 'Улучшенные' },
          { value: 'normal', title: 'Обычные' },
          { value: 'off', title: 'Выключены' },
        ],
      },
    },
  },
  initialGlobals: { motion: 'enhanced' },
  decorators: [
    (story, context) => {
      document.body.classList.toggle('no-motion', context.globals.motion !== 'enhanced');
      document.body.classList.toggle('no-ui-anim', context.globals.motion === 'off');
      return story();
    },
  ],
};

export default preview;
