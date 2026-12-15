import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { BILLING_PERIODS, PAID_PLANS, PERIOD_DAYS, PRICES, formatRub } from './src/billing';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string; relayUrl?: string; apiUrl?: string };
const defaultRelay = pkg.relayUrl === 'wss://relay.95-174-92-156.sslip.io' ? 'wss://relay.abaxboard.ru' : (pkg.relayUrl || '');

// облачный сервер: apiUrl из package.json, DOSKA_API_URL перекрывает (пустая строка — облако выключено)
const previewBuild = process.env.ABAX_PREVIEW_BUILD === '1';
const labsBuild = previewBuild || process.env.ABAX_LABS_BUILD === '1';
const apiUrl = (process.env.DOSKA_API_URL ?? (pkg.apiUrl || '')).trim();
let apiOrigin = '';
/** Внешнее имя dev-сервера за https-туннелем (для входа через Telegram/Google нужен настоящий https-домен). */
let tunnelHost = '';
try { tunnelHost = process.env.PUBLIC_API_URL ? new URL(process.env.PUBLIC_API_URL).hostname : ''; } catch { /* неверный адрес */ }
try { apiOrigin = apiUrl ? new URL(apiUrl).origin : ''; } catch { /* неверный адрес — облако выключено на клиенте */ }

/**
 * Сервер Abax внутри dev-сервера Vite (`npm run dev:cloud`): API по /api/…, ссылки-приглашения /j/…, WebSocket комнат
 * /ws/room/… — на том же адресе, второй терминал не нужен. Данные — в .data/. Включается, если облако в сборке смотрит
 * на сам dev-сервер (DOSKA_API_URL=http://localhost:5173) или задано ABAX_DEV_SERVER=1. Код сервера грузится
 * средствами Vite (TypeScript, импорты из src/ без расширений), в обычную сборку он не попадает.
 */
/** Сервер Abax живёт внутри dev-сервера: тогда клиент ходит в API по адресу, с которого открыт (localhost или туннель). */
const ownApi = process.env.ABAX_DEV_SERVER === '1' || /^https?:\/\/(localhost|127\.0\.0\.1):5173\/?$/.test(apiUrl);

function abaxDevServer(): Plugin {
  const own = ownApi;
  return {
    name: 'abax-dev-server',
    apply: 'serve',
    configureServer(server) {
      // сервер поднимается при первом обращении: к моменту запуска dev-сервера загрузчик модулей Vite ещё не готов
      let started: Promise<{ handler: (req: unknown, res: unknown) => void; handleUpgrade: (req: unknown, socket: unknown, head: unknown) => boolean; close: () => Promise<void> }> | null = null;
      const start = () => (started ??= (async () => {
        const { createAppServer } = await server.ssrLoadModule('/server/app.ts') as { createAppServer: (o: Record<string, unknown>) => any };
        const { loadJwtSecret, truthy, listEnv, adminAccountEntries } = await server.ssrLoadModule('/server/config.ts') as { loadJwtSecret: (e: NodeJS.ProcessEnv, d: string) => string; truthy: (v?: string) => boolean; listEnv: (v?: string) => string[]; adminAccountEntries: (v?: string) => [string, string][] };
        const { mailerFromEnv, consoleMailer } = await server.ssrLoadModule('/server/mailer.ts') as { mailerFromEnv: (e: NodeJS.ProcessEnv) => unknown; consoleMailer: (log: (m: string) => void) => unknown };
        const log = (m: string) => server.config.logger.info(`[abax] ${m}`);
        const devAuth = truthy(process.env.ABAX_DEV_AUTH);
        const dataDir = resolve(process.env.DATA_DIR || '.data');
        const srv = createAppServer({
          dbPath: join(dataDir, 'abax.db'),
          localFipiDir: resolve(server.config.root, '.data/fipi-export'),
          assetsDir: join(dataDir, 'assets'),
          jwtSecret: loadJwtSecret(process.env, dataDir),
          telegramBotToken: process.env.TELEGRAM_BOT_TOKEN,
          cookieDomain: process.env.COOKIE_DOMAIN,
          yookassaShopId: process.env.YOOKASSA_SHOP_ID,
          yookassaSecretKey: process.env.YOOKASSA_SECRET_KEY,
          enforceLimits: truthy(process.env.ABAX_ENFORCE_LIMITS),
          publicWebUrl: process.env.PUBLIC_WEB_URL || 'http://localhost:5173',
          // dev-провайдеры входа (npm run dev:cloud включает их, если нет настоящих ключей Telegram/Google)
          devAuth,
          // без настроенной почты коды входа печатаются в консоль dev-сервера (даже при настоящих ключах Telegram/Google)
          mailer: mailerFromEnv(process.env) ?? consoleMailer(log),
          googleClientId: process.env.GOOGLE_CLIENT_ID,
          telegramClientId: process.env.TELEGRAM_CLIENT_ID,
          telegramClientSecret: process.env.TELEGRAM_CLIENT_SECRET,
          googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
          publicApiUrl: process.env.PUBLIC_API_URL || '',
          allowedOrigins: listEnv(process.env.ALLOWED_ORIGINS),
          adminOrigin: process.env.ABAX_ADMIN_ORIGIN,
          adminAccounts: adminAccountEntries(process.env.ABAX_ADMIN_ACCOUNTS),
          callsEnabled: truthy(process.env.ABAX_CALLS_ENABLED),
          callsDevMode: truthy(process.env.ABAX_CALLS_DEV_MODE) && process.env.NODE_ENV !== 'production',
          callsAllowUsers: listEnv(process.env.ABAX_CALLS_ALLOW_USERS),
          livekitUrl: process.env.LIVEKIT_URL || null,
          livekitInternalUrl: process.env.LIVEKIT_INTERNAL_URL || null,
          livekitApiKey: process.env.LIVEKIT_API_KEY || null,
          livekitApiSecret: process.env.LIVEKIT_API_SECRET || null,
          callsTokenTtlSec: process.env.ABAX_CALLS_TOKEN_TTL_SEC ? Number(process.env.ABAX_CALLS_TOKEN_TTL_SEC) : undefined,
          callsMaxParticipants: process.env.ABAX_CALLS_MAX_PARTICIPANTS ? Number(process.env.ABAX_CALLS_MAX_PARTICIPANTS) : undefined,
          callsMaxActivePerHost: process.env.ABAX_CALLS_MAX_ACTIVE_PER_HOST ? Number(process.env.ABAX_CALLS_MAX_ACTIVE_PER_HOST) : undefined,
          log,
        });
        server.config.logger.info(`[abax] сервер Abax подключён к dev-серверу, данные: ${dataDir}`);
        return srv;
      })());
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        const pathname = url.split('?')[0] ?? '';
        if (own && /^\/labs\/calls(?:\/|$)/.test(pathname)) {
          const callsOn = truthy(process.env.ABAX_CALLS_ENABLED) || (truthy(process.env.ABAX_CALLS_DEV_MODE) && process.env.NODE_ENV !== 'production');
          if (!callsOn) {
            res.statusCode = 404;
            res.end('Not Found');
            return;
          }
        }
        if (/^\/labs\/calls(?:\?|$)/.test(url)) {
          const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
          res.writeHead(302, { Location: `/labs/calls/${query}` });
          res.end();
          return;
        }
        const catalog = /^\/api\/task-catalog(?:[/?]|$)/.test(url);
        const api = url.startsWith('/api/') || (url.startsWith('/j/') && String(req.headers.accept ?? '').includes('application/json'));
        if (!catalog && !(own && api)) { next(); return; }
        start().then(srv => srv.handler(req, res), next);
      });
      if (own) server.httpServer?.on('upgrade', (req, socket, head) => {
        if (!(req.url ?? '').startsWith('/ws/room/')) return;
        start().then(srv => { if (!srv.handleUpgrade(req, socket, head)) socket.destroy(); }, () => socket.destroy());
      });
      server.httpServer?.once('close', () => { void started?.then(srv => srv.close()); });
    },
  };
}

let livekitHttpOrigin = '';
try {
  if (process.env.LIVEKIT_URL) {
    const lk = new URL(process.env.LIVEKIT_URL);
    if (lk.protocol === 'ws:') lk.protocol = 'http:';
    else if (lk.protocol === 'wss:') lk.protocol = 'https:';
    if (lk.protocol === 'http:' || lk.protocol === 'https:') livekitHttpOrigin = lk.origin;
  }
} catch { /* неверный LIVEKIT_URL */ }

export default defineConfig(({ command }) => ({
  plugins: [abaxDevServer(), {
    name: 'abax-plan-prices',
    transformIndexHtml(html) {
      for (const period of BILLING_PERIODS) {
        html = html.replaceAll(`%ABAX_DAYS_${period}%`, String(PERIOD_DAYS[period]));
        for (const plan of PAID_PLANS) {
          html = html.replaceAll(`%ABAX_PRICE_${plan}_${period}%`, formatRub(PRICES[plan][period]));
        }
      }
      return html;
    },
  }, {
    name: 'abax-lab-assets',
    generateBundle() {
      if (!labsBuild) return;
      // Стенд формирует адреса примеров во время выполнения.
      const samples = 'labs/audio/samples';
      for (const name of readdirSync(samples)) {
        if (!name.endsWith('.wav') && name !== 'README.md') continue;
        const fileName = samples + '/' + name;
        this.emitFile({ type: 'asset', fileName, source: readFileSync(fileName) });
      }
      const file = '.preview-models/rnnoise.wasm';
      if (existsSync(file)) {
        this.emitFile({ type: 'asset', fileName: 'preview-models/rnnoise.wasm', source: readFileSync(file) });
      }
    },
  }, {
    // сервер на другом адресе должен быть разрешён в CSP страницы (connect-src)
    name: 'abax-csp-api',
    transformIndexHtml(html, ctx) {
      if (previewBuild) html = html.replace('<script src="metrika.js"></script>', '');
      let out = apiOrigin ? html.replace("connect-src 'self'", `connect-src 'self' ${apiOrigin}`) : html;
      const isCallsLab = /labs[\\/]calls[\\/]index\.html$/.test(ctx?.filename ?? '');
      if (isCallsLab && livekitHttpOrigin && !out.includes(livekitHttpOrigin)) {
        out = out.replace("connect-src 'self'", `connect-src 'self' ${livekitHttpOrigin} ${livekitHttpOrigin.replace(/^http/, 'ws')}`);
      }
      return out;
    },
  }],
  base: './',
  build: {
    target: 'es2022', outDir: 'dist',
    rollupOptions: {
      input: {
        board: resolve(__dirname, 'index.html'),
        contacts: resolve(__dirname, 'contacts/index.html'),
        landing: resolve(__dirname, 'landing/index.html'),
        plans: resolve(__dirname, 'plans/index.html'),
        offer: resolve(__dirname, 'offer/index.html'),
        terms: resolve(__dirname, 'terms/index.html'),
        privacy: resolve(__dirname, 'privacy/index.html'),
        ...(labsBuild ? {
          callsLab: resolve(__dirname, 'labs/calls/index.html'),
          labsAudio: resolve(__dirname, 'labs/audio/index.html'),
        } : {}),
      },
    },
  },
  // через https-туннель (PUBLIC_API_URL=https://….ngrok-free.app) dev-сервер должен принимать его имя хоста
  server: { host: '127.0.0.1', port: 5173, strictPort: true, allowedHosts: tunnelHost ? [tunnelHost] : [] },
  define: {
    __ABAX_PREVIEW__: JSON.stringify(previewBuild),
    __APP_VERSION__: JSON.stringify(pkg.version),
    __DEFAULT_API_URL__: JSON.stringify(apiUrl),
    // только `vite` (serve) с встроенным сервером Abax: API на том же адресе, что и страница; в сборке — false
    __API_SAME_ORIGIN__: JSON.stringify(command === 'serve' && ownApi && !!apiUrl),
    // ретранслятор по умолчанию для автора в браузере — как в electron/main.cjs: relayUrl из package.json,
    // DOSKA_RELAY_URL перекрывает (пустая строка — без адреса по умолчанию)
    __DEFAULT_RELAY_URL__: JSON.stringify(process.env.DOSKA_RELAY_URL ?? defaultRelay),
  },
}));
