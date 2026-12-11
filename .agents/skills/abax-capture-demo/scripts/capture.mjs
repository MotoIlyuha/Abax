import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [scenarioArg, outputArg, mode] = process.argv.slice(2);
if (!scenarioArg || !outputArg || !['screenshot', 'video'].includes(mode)) {
  throw new Error('Использование: node capture.mjs <scenario.mjs> <output-dir> screenshot|video');
}
const root = process.cwd();
const output = path.resolve(outputArg);
const requireFromRoot = createRequire(path.join(root, 'package.json'));
const { chromium } = requireFromRoot('@playwright/test');
const vite = path.join(path.dirname(requireFromRoot.resolve('vite/package.json')), 'bin', 'vite.js');
const scenario = await import(pathToFileURL(path.resolve(scenarioArg)).href);
if (typeof scenario.default !== 'function') throw new Error('Сценарий должен экспортировать default-функцию');
await mkdir(output, { recursive: true });
const port = await new Promise((resolve, reject) => {
  const socket = net.createServer();
  socket.once('error', reject);
  socket.listen(0, '127.0.0.1', () => {
    const port = socket.address().port;
    socket.close((error) => (error ? reject(error) : resolve(port)));
  });
});
const url = `http://127.0.0.1:${port}/`;
const server = spawn(process.execPath, [vite, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root,
  env: { ...process.env, DOSKA_RELAY_URL: '' },
  stdio: 'inherit',
});
let browser;
let context;
try {
  const deadline = Date.now() + 120_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) throw new Error('Vite завершился до готовности');
    try {
      const response = await fetch(url);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* сервер ещё запускается */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error('Сервер не ответил вовремя');
  browser = await chromium.launch();
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'ru-RU',
    ...(mode === 'video' ? { recordVideo: { dir: output, size: { width: 1440, height: 900 } } } : {}),
  });
  const page = await context.newPage();
  const caption = async (text) =>
    page.evaluate((value) => {
      let node = document.getElementById('abax-demo-caption');
      if (!node) {
        node = document.createElement('div');
        node.id = 'abax-demo-caption';
        Object.assign(node.style, {
          position: 'fixed',
          bottom: '32px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: '2147483647',
          padding: '12px 20px',
          borderRadius: '12px',
          background: '#172033',
          color: 'white',
          font: '20px sans-serif',
          pointerEvents: 'none',
        });
        document.body.appendChild(node);
      }
      node.textContent = value;
    }, text);
  await scenario.default({ page, context, url, output, caption });
  if (mode === 'screenshot') await page.screenshot({ path: path.join(output, 'demo.png') });
  const video = page.video();
  await context.close();
  context = undefined;
  const artifact = video ? await video.path() : path.join(output, 'demo.png');
  await writeFile(path.join(output, 'capture.json'), JSON.stringify({ url, artifact, mode }, null, 2));
  console.log(`Демо: ${artifact}`);
} finally {
  if (context) await context.close();
  if (browser) await browser.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
  }
}
