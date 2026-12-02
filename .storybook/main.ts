import type { StorybookConfig } from '@storybook/html-vite';

const config: StorybookConfig = {
  stories: ['../stories/**/*.stories.ts'],
  addons: [
    {
      name: 'addon-storybook-sync',
      options: {
        port: Number(process.env.WEBSTORM_ADDON_STORYBOOK_SYNC_PORT) || undefined,
      },
    },
    '@storybook/addon-a11y',
  ],
  framework: '@storybook/html-vite',
  staticDirs: ['../public', { from: '../node_modules/.cache/abax-storybook-board', to: '/board-preview' }],
};

export default config;
