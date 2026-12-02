import { copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Доска в iframe использует отдельную офлайн-сборку с обычными компонентами приложения.
process.env.DOSKA_API_URL = '';
process.env.DOSKA_RELAY_URL = '';

const root = fileURLToPath(new URL('../', import.meta.url));
await build({
  root,
  plugins: [
    {
      name: 'abax-storybook-storage',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html.replace('<head>', '<head>\n  <script src="board-preview-bootstrap.js"></script>');
        },
      },
    },
  ],
  build: {
    outDir: 'node_modules/.cache/abax-storybook-board',
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL('../index.html', import.meta.url)) },
  },
});

await copyFile(
  new URL('./storybook-board-bootstrap.js', import.meta.url),
  new URL('../node_modules/.cache/abax-storybook-board/board-preview-bootstrap.js', import.meta.url),
);
