import { cpSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { BILLING_PERIODS, PAID_PLANS, PERIOD_DAYS, PRICES, formatRub } from './src/billing';

// Сборка десктопа для Tauri (WebView2): только приложение доски, вход index.html.
// В бандл не попадают страницы сайта (landing, plans, offer, terms, privacy, contacts), labs,
// promo и счётчик Метрики: в WebView2 страница открыта по https://tauri.localhost, и счётчик
// запустился бы при согласии пользователя (в Electron через file: он не стартует).
// Результат: dist-desktop/. Используется в src-tauri/tauri.conf.json (frontendDist).

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
  relayUrl?: string;
  apiUrl?: string;
};
// те же значения по умолчанию, что в vite.config.ts (облако и ретранслятор как в Electron-сборке)
const defaultRelay =
  pkg.relayUrl === 'wss://relay.95-174-92-156.sslip.io' ? 'wss://relay.abaxboard.ru' : pkg.relayUrl || '';
const apiUrl = (process.env.DOSKA_API_URL ?? (pkg.apiUrl || '')).trim();
let apiOrigin = '';
try {
  apiOrigin = apiUrl ? new URL(apiUrl).origin : '';
} catch {
  /* неверный адрес — облако выключено на клиенте */
}

/** Публичные файлы, которые открывает само приложение. Остальное из public/ (promo, licenses) не копируем. */
const DESKTOP_PUBLIC = ['board-fonts', 'logo.svg', 'startup.js'];

function abaxDesktopHtml(): Plugin {
  return {
    name: 'abax-desktop-html',
    transformIndexHtml(html) {
      let out = html.replace('<script src="metrika.js"></script>', '');
      for (const period of BILLING_PERIODS) {
        out = out.replaceAll(`%ABAX_DAYS_${period}%`, String(PERIOD_DAYS[period]));
        for (const plan of PAID_PLANS) {
          out = out.replaceAll(`%ABAX_PRICE_${plan}_${period}%`, formatRub(PRICES[plan][period]));
        }
      }
      // WebView2 отправляет команды Tauri через ipc: и http://ipc.localhost, их надо разрешить в connect-src
      const extra = ['ipc:', 'http://ipc.localhost', apiOrigin].filter(Boolean).join(' ');
      return out.replace("connect-src 'self'", `connect-src 'self' ${extra}`);
    },
  };
}

function abaxDesktopPublic(): Plugin {
  return {
    name: 'abax-desktop-public',
    closeBundle() {
      const outDir = resolve(__dirname, 'dist-desktop');
      for (const name of DESKTOP_PUBLIC) {
        const from = resolve(__dirname, 'public', name);
        if (existsSync(from)) cpSync(from, resolve(outDir, name), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [abaxDesktopHtml(), abaxDesktopPublic()],
  base: './',
  publicDir: false,
  build: {
    target: 'es2022',
    outDir: 'dist-desktop',
    emptyOutDir: true,
    rollupOptions: {
      input: { board: resolve(__dirname, 'index.html') },
    },
  },
  define: {
    __ABAX_PREVIEW__: JSON.stringify(false),
    __APP_VERSION__: JSON.stringify(pkg.version),
    __DEFAULT_API_URL__: JSON.stringify(apiUrl),
    __API_SAME_ORIGIN__: JSON.stringify(false),
    __DEFAULT_RELAY_URL__: JSON.stringify(process.env.DOSKA_RELAY_URL ?? defaultRelay),
  },
});
