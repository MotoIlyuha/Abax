import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1440, height: 900 },
    locale: 'ru-RU',
    trace: 'retain-on-failure',
  },
  projects: ['chromium', 'repeat-1', 'repeat-2', 'repeat-3'].map((name) => ({
    name,
    ...(name === 'chromium' ? {} : { grep: /переменные независимы/, testMatch: '**/coordinate-plane-graphs.spec.ts' }),
    use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
  })),
  // сборка нужна и для совместной работы: сервер совместной работы раздаёт гостям dist/
  webServer: {
    command: `npx vite build && npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // без ретранслятора по умолчанию: тесты поднимают свой (relay/server.cjs), в интернет не ходят
    env: { DOSKA_RELAY_URL: '', ABAX_LABS_BUILD: '1' },
  },
});
