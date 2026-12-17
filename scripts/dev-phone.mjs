// Два входа в одну мастерскую. На Wi-Fi отдаём только сборку и гостевые маршруты, без файлов Vite.
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import { resolve } from 'node:path';
import { createServer, preview } from 'vite';

const env = process.env;
const phone = new URL(env.VITE_ABAX_PHONE_ORIGIN);
const ip = phone.hostname;
const nic = Object.values(networkInterfaces())
  .flat()
  .find((n) => n.address === ip && !n.internal);
if (
  env.NODE_ENV !== 'development' ||
  env.ABAX_CALLS_DEV_MODE !== '1' ||
  !nic ||
  !isIPv4(ip) ||
  !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ||
  phone.protocol !== 'https:' ||
  !phone.port ||
  phone.origin !== env.VITE_ABAX_PHONE_ORIGIN ||
  env.LIVEKIT_URL !== 'wss://' + phone.host ||
  !env.LIVEKIT_INTERNAL_URL
) {
  throw new Error('Проверьте адрес HTTPS в локальной сети и профиль звонков');
}
const port = Number(env.PORT || 5173);
const local = 'http://127.0.0.1:' + port;
env.DOSKA_API_URL = env.PUBLIC_WEB_URL = env.PUBLIC_API_URL = local;
env.ALLOWED_ORIGINS = [local, 'http://localhost:' + port, phone.origin].join(',');
env.ABAX_DEV_SERVER = '1';
const outDir = resolve(env.ABAX_PHONE_DIST);
if (!readFileSync(resolve(outDir, 'index.html'), 'utf8').includes('/assets/'))
  throw new Error('Для телефона нужна сборка Vite');
const tls = { cert: readFileSync(env.ABAX_PHONE_CERT), key: readFileSync(env.ABAX_PHONE_KEY) };
const rtc = '^/rtc(?:/v1)?(?:/validate)?(?:[?]|$)';
const media = {
  target: env.LIVEKIT_INTERNAL_URL.replace(/^ws/, 'http'),
  ws: true,
  changeOrigin: true,
  configure(proxy) {
    const stripCookies = (req) => req.removeHeader('cookie');
    proxy.on('proxyReq', stripCookies);
    proxy.on('proxyReqWs', stripCookies);
  },
};
const desktop = await createServer({ server: { host: '127.0.0.1', port, strictPort: true, proxy: { [rtc]: media } } });
await desktop.listen();

const inLan = (addr) =>
  isIPv4(addr) &&
  addr
    .split('.')
    .every((octet, i) => ((Number(octet) ^ Number(ip.split('.')[i])) & Number(nic.netmask.split('.')[i])) === 0);
const allowed = (req) => {
  return (
    req.headers.host === phone.host &&
    (!req.headers.origin || req.headers.origin === phone.origin) &&
    inLan(req.socket.remoteAddress)
  );
};
const guest =
  '^/api/(?:billing|auth/anon|invites/[A-Za-z0-9_-]{24}|assets(?:/[a-f0-9]+)?|projects/[A-Za-z0-9_-]+/call/status|calls/(?:config|[a-f0-9-]+/(?:info|token|state|hand|leave|admission/(?:request|cancel))))(?:[?]|$)';
const room = '^/ws/room/[^/?]+$';
await preview({
  configFile: false,
  publicDir: false,
  build: { outDir },
  appType: 'mpa',
  plugins: [
    {
      name: 'abax-phone-lan',
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          if (!allowed(req)) return res.writeHead(403).end();
          if (req.url.startsWith('/api/') && !new RegExp(guest).test(req.url)) return res.writeHead(404).end();
          next();
        });
        // Не принимаем соединения из других подсетей, в том числе при переходе на WebSocket.
        server.httpServer.on('connection', (socket) => {
          if (!inLan(socket.remoteAddress)) socket.destroy();
        });
        server.httpServer.on('upgrade', (req, socket) => {
          if (
            !allowed(req) ||
            req.headers.origin !== phone.origin ||
            ![rtc, room].some((pattern) => new RegExp(pattern).test(req.url))
          ) {
            // Обработчик прокси Vite вызывается следом и не должен пересылать запрос.
            req.url = '';
            socket.destroy();
          }
        });
      },
    },
  ],
  preview: {
    host: ip,
    port: Number(phone.port),
    strictPort: true,
    https: tls,
    cors: false,
    proxy: {
      [guest]: { target: local, changeOrigin: true },
      [room]: { target: local, changeOrigin: true, ws: true },
      [rtc]: media,
    },
  },
});

console.log('Мастерская открыта на ' + local + '. Для телефона выберите «Звонок с QR-кодом».');
