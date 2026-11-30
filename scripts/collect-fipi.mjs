import { createHash } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';
import { extractCard, saveAsset } from './sample-fipi-content.mjs';

const exams = ['oge', 'ege'];
const timeout = 20000;
const frameSelector = 'iframe[src*="questions.php"], frame[src*="questions.php"]';
const { values } = parseArgs({ options: {
  output: { type: 'string', default: '.data/fipi-export' },
  exam: { type: 'string' },
  bank: { type: 'string' },
  'max-pages': { type: 'string' },
  'page-size': { type: 'string', default: '100' },
  'link-attachments': { type: 'boolean' },
  'delay-ms': { type: 'string', default: '1000' },
  'retry-incomplete': { type: 'boolean' },
  'refresh-pages': { type: 'boolean' },
  'refresh-metadata': { type: 'boolean' },
  'inventory-only': { type: 'boolean' },
  help: { type: 'boolean' },
} });

if (values.help) {
  console.log('node scripts/collect-fipi.mjs [--output каталог] [--exam oge|ege] [--bank название-или-ID] [--max-pages N] [--page-size N] [--delay-ms N] [--link-attachments] [--retry-incomplete] [--refresh-pages] [--inventory-only]');
  console.log('Повторный запуск с тем же --output продолжает с сохранённой страницы. Выгрузка не меняет базу Abax.');
  console.log('--refresh-metadata повторно считывает свойства уже собранных карточек без типа ответа.');
  process.exit(0);
}

function positive(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(`Параметр ${label} должен быть целым числом больше нуля.`);
  return number;
}

const delay = positive(values['delay-ms'], '--delay-ms');
const pageSize = positive(values['page-size'], '--page-size');
if (pageSize > 100) throw new Error('ФИПИ выдаёт не более 100 заданий на странице.');
let remaining = values['max-pages'] === undefined ? Infinity : positive(values['max-pages'], '--max-pages');
if (values.exam && !exams.includes(values.exam)) throw new Error('Для --exam укажите oge или ege.');
const output = resolve(values.output);
await mkdir(output, { recursive: true });
const db = new Database(join(output, 'progress.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS banks (
    bank TEXT PRIMARY KEY, exam TEXT NOT NULL, subject TEXT NOT NULL,
    expected INTEGER, page_size INTEGER, last_error TEXT
  );
  CREATE TABLE IF NOT EXISTS pages (
    bank TEXT NOT NULL REFERENCES banks(bank), page INTEGER NOT NULL, fingerprint TEXT NOT NULL, found INTEGER NOT NULL,
    PRIMARY KEY (bank, page), UNIQUE (bank, fingerprint)
  );
  CREATE TABLE IF NOT EXISTS tasks (
    bank TEXT NOT NULL REFERENCES banks(bank), guid TEXT NOT NULL, code TEXT NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (bank, guid)
  );
  CREATE TABLE IF NOT EXISTS incomplete (
    bank TEXT NOT NULL REFERENCES banks(bank), page INTEGER NOT NULL, code TEXT NOT NULL, reason TEXT NOT NULL,
    PRIMARY KEY (bank, page, code)
  );
`);

const register = db.prepare('INSERT INTO banks (bank, exam, subject) VALUES (?, ?, ?) ON CONFLICT(bank) DO UPDATE SET subject = excluded.subject');
const nextPage = db.prepare('SELECT COALESCE(MAX(page) + 1, 0) FROM pages WHERE bank = ?').pluck();
const oldPage = db.prepare('SELECT fingerprint FROM pages WHERE bank = ? AND page = ?').pluck();
const issues = db.prepare('SELECT page, code FROM incomplete WHERE bank = ? ORDER BY page, code');
const priorTask = db.prepare('SELECT payload FROM tasks WHERE bank = ? AND guid = ?').pluck();
const savePage = db.transaction((bank, page, fingerprint, codes, results) => {
  db.prepare('INSERT INTO pages VALUES (?, ?, ?, ?) ON CONFLICT(bank, page) DO NOTHING').run(bank, page, fingerprint, codes.length);
  for (const result of results) {
    if (result.task) {
      db.prepare('INSERT INTO tasks VALUES (?, ?, ?, ?) ON CONFLICT(bank, guid) DO UPDATE SET code = excluded.code, payload = excluded.payload')
        .run(bank, result.task.source.guid, result.code, JSON.stringify(result.task));
      if (!result.reason) db.prepare('DELETE FROM incomplete WHERE bank = ? AND page = ? AND code = ?').run(bank, page, result.key);
    } else {
      if (values['refresh-pages']) db.prepare('DELETE FROM tasks WHERE bank = ? AND guid = ?').run(bank, result.guid);
    }
    if (result.reason) {
      db.prepare('INSERT OR REPLACE INTO incomplete VALUES (?, ?, ?, ?)').run(bank, page, result.key, result.reason);
    }
  }
});

function indexUrl(exam) {
  return new URL(`https://${exam}.fipi.ru/bank/index.php`);
}

function shortError(error) {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0];
}

async function visit(page, url) {
  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout });
  if (!response?.ok() || new URL(response.url()).origin !== url.origin) {
    throw new Error(`Не удалось открыть ${url.href}: HTTP ${response?.status()}.`);
  }
}

async function configure(page) {
  const network = await page.context().newCDPSession(page);
  await network.send('Network.enable');
  await network.send('Network.setBlockedURLs', { urls: ['*://*/lib/mml/mathjax-4/*'] });
}

async function retry(run) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === 2) throw error;
      await sleep(Math.max(delay, 1500) * 2 ** attempt);
    }
  }
}

async function inventory(page, exam) {
  return retry(async () => {
    await visit(page, indexUrl(exam));
    const banks = await page.locator('ul.projects.active > li[id^="p_"]').evaluateAll(nodes => nodes.flatMap(node => {
      const id = /^p_([0-9a-f]{32})$/i.exec(node.id)?.[1];
      const subject = node.textContent.trim();
      return id && subject ? [{ bank: id.toUpperCase(), subject }] : [];
    }));
    if (!banks.length || new Set(banks.map(row => row.bank)).size !== banks.length) {
      throw new Error(`Некорректный список предметов ${exam.toUpperCase()}.`);
    }
    return banks.map(row => ({ ...row, exam }));
  });
}

async function bankInfo(page, bank) {
  const url = indexUrl(bank.exam);
  url.searchParams.set('proj', bank.bank);
  await visit(page, url);
  const count = await page.locator('#qcount_block').filter({ hasText: /\d/ }).innerText({ timeout });
  const expected = Number(count.match(/:\s*([\d\s\u00a0]+)/)?.[1].replace(/\D/g, '') ?? NaN);
  if (!Number.isSafeInteger(expected) || expected < 0) throw new Error('Не удалось прочитать счётчик заданий.');
  const frame = new URL(await page.locator(frameSelector).first().getAttribute('src', { timeout }), url);
  if (frame.origin !== url.origin || frame.pathname !== '/bank/questions.php' || frame.searchParams.get('proj') !== bank.bank) {
    throw new Error('Неожиданный адрес страницы заданий.');
  }
  frame.searchParams.delete('init_filter_themes');
  frame.searchParams.set('pagesize', String(pageSize));
  const saved = db.prepare('SELECT expected, page_size FROM banks WHERE bank = ?').get(bank.bank);
  if (saved.expected !== null && (saved.expected !== expected || saved.page_size !== pageSize)) {
    throw new Error(`Счётчик банка изменился (${saved.expected} заданий было, ${expected} сейчас). Для новой выгрузки укажите другой --output.`);
  }
  db.prepare('UPDATE banks SET expected = ?, page_size = ?, last_error = NULL WHERE bank = ?').run(expected, pageSize, bank.bank);
  return { url, frame, expected, pageSize };
}

function taskExam(bank) {
  if (bank.exam === 'ege' && bank.subject === 'Математика. Базовый уровень') return 'ege_base';
  if (bank.exam === 'ege' && bank.subject === 'Математика. Профильный уровень') return 'ege_prof';
  return bank.exam;
}

async function collectPage(page, bank, info, index, onlyCodes) {
  const url = new URL(info.frame);
  url.searchParams.set('page', String(index));
  await visit(page, url);
  const cards = page.locator('.qblock[id]');
  const rows = await cards.evaluateAll(nodes => nodes.map((node, position) => ({
    code: /^q([0-9a-f]{6})$/i.exec(node.id)?.[1].toUpperCase() ?? '',
    guid: node.querySelector('form[id^=checkform] input[name=guid]')?.value.toUpperCase() ?? '',
    position,
  })));
  const codes = rows.map(row => row.code);
  const repetitions = new Map();
  for (const code of codes) repetitions.set(code, (repetitions.get(code) ?? 0) + 1);
  const size = Math.min(info.pageSize, info.expected - index * info.pageSize);
  if (rows.length !== size || rows.some(row => !row.code)) {
    throw new Error(`Страница ${index + 1}: ожидалось ${size} карточек с кодами ФИПИ, получено ${rows.length}.`);
  }
  const fingerprint = createHash('sha256').update(codes.join(',')).digest('hex');
  const previous = oldPage.get(bank.bank, index);
  if (previous && previous !== fingerprint) throw new Error(`Список заданий на странице ${index + 1} изменился. Нужен новый --output.`);
  await page.locator('.qblock img[loading=lazy]').evaluateAll(nodes => nodes.forEach(node => { node.loading = 'eager'; }));
  await page.waitForFunction(() => [...document.querySelectorAll('.qblock img')].every(node => node.complete),
    undefined, { timeout: 12000 }).catch(error => {
    if (error.name !== 'TimeoutError') throw error;
  });
  const results = [];
  const downloaded = new Map();
  async function collectCard({ code, guid: sourceGuid, position, key }) {
    const card = cards.nth(position);
    try {
      const { guid, hint, kes, answerType, content, images, shared } = await card.evaluate(extractCard, code, { timeout });
      const assets = [];
      const assetIssues = [];
      const saved = previous ? priorTask.get(bank.bank, guid.toUpperCase()) : undefined;
      const savedAssets = saved ? new Map(JSON.parse(saved).assets.filter(asset => asset.file).map(asset => [asset.url, asset])) : null;
      for (const image of images) {
        const original = savedAssets?.get(image.url);
        if (original) {
          assets.push(original);
          continue;
        }
        if (!image.width && !image.missing && values['link-attachments']) {
          assets.push({ ...image, external: true });
          continue;
        }
        try {
          if (!downloaded.has(image.url)) downloaded.set(image.url, saveAsset(card, image, info.url, output));
          assets.push(await downloaded.get(image.url));
        } catch (error) {
          assetIssues.push(shortError(error));
          assets.push({ ...image, missing: true });
        }
      }
      const source = new URL(info.url);
      source.searchParams.set('qid', code);
      return { code, key, guid: sourceGuid, reason: assetIssues.length ? assetIssues.join(' | ') : undefined, task: {
        exam: taskExam(bank), subject: bank.subject, number: null,
        source: { provider: 'fipi', projectId: bank.bank, code, guid: guid.toUpperCase(), url: source.href, page: index + 1, position: position + 1 },
        hint, kes, answerType, answer: null, content: { version: 1, blocks: content }, shared, assets,
        ...(assetIssues.length ? { issues: assetIssues } : {}),
      } };
    } catch (error) {
      return { code, key, guid: sourceGuid, reason: shortError(error) };
    }
  }
  const indexed = rows.map(row => ({
    ...row, key: repetitions.get(row.code) > 1 ? row.code + '@' + row.guid : row.code,
  }));
  const selection = onlyCodes ? indexed.filter(row => onlyCodes.has(row.key)) : indexed;
  for (let from = 0; from < selection.length; from += 4) {
    results.push(...await Promise.all(selection.slice(from, from + 4).map(collectCard)));
  }
  savePage.immediate(bank.bank, index, fingerprint, codes, results);
  console.log(`${bank.exam.toUpperCase()} · ${bank.subject} · страница ${index + 1}/${Math.ceil(info.expected / info.pageSize)} · заданий ${results.length} · требуют проверки ${results.filter(row => row.reason).length}`);
}

async function refreshMetadata(page, bank) {
  const pending = new Set(db.prepare(`SELECT guid FROM tasks WHERE bank = ?
    AND json_type(payload, '$.answerType') = 'null'`).pluck().all(bank.bank));
  if (!pending.size) return;
  const info = await retry(() => bankInfo(page, bank));
  const update = db.prepare(`UPDATE tasks SET payload = json_set(payload, '$.hint', ?, '$.kes', json(?), '$.answerType', ?,
    '$.source.page', ?, '$.source.position', ?) WHERE bank = ? AND guid = ?`);
  const pages = nextPage.get(bank.bank);
  const startSize = pending.size;
  for (let index = 0; pending.size && remaining && index < pages; index++) {
    await sleep(delay);
    await retry(async () => {
      const url = new URL(info.frame);
      url.searchParams.set('page', String(index));
      await visit(page, url);
      const cards = page.locator('.qblock[id]');
      const rows = await cards.evaluateAll(nodes => nodes.map(node => ({
        code: node.id.slice(1).toUpperCase(),
        guid: node.querySelector('form[id^=checkform] input[name=guid]')?.value.toUpperCase() ?? '',
      })));
      const fingerprint = createHash('sha256').update(rows.map(row => row.code).join(',')).digest('hex');
      if (oldPage.get(bank.bank, index) !== fingerprint) throw new Error(`Список заданий на странице ${index + 1} изменился.`);
      for (const [position, { code, guid }] of rows.entries()) {
        if (!pending.has(guid)) continue;
        const data = await cards.nth(position).evaluate(extractCard, { code, metadataOnly: true }, { timeout });
        if (data.answerType) {
          update.run(data.hint, JSON.stringify(data.kes), data.answerType, index + 1, position + 1, bank.bank, guid);
          pending.delete(guid);
        }
      }
    });
    remaining--;
  }
  console.log(`${bank.exam.toUpperCase()} · ${bank.subject} · восстановлено свойств: ${startSize - pending.size}, осталось: ${pending.size}`);
}

async function writeExport(file, records) {
  const dest = join(output, file);
  const temp = dest + '.' + process.pid + '.tmp';
  try {
    const handle = await open(temp, 'wx');
    try {
      for (const record of records) await handle.writeFile(record + '\n');
    } finally {
      await handle.close();
    }
    await rename(temp, dest);
  } finally {
    await rm(temp, { force: true });
  }
}

async function collectBanks(page, selection) {
  for (const bank of selection) {
    if (!remaining) break;
    try {
      if (values['refresh-metadata']) {
        await refreshMetadata(page, bank);
        continue;
      }
      const info = await retry(() => bankInfo(page, bank));
      const pending = new Map();
      if (values['refresh-pages']) {
        const end = nextPage.get(bank.bank);
        for (let index = 0; remaining && index < end; index++) {
          await sleep(delay);
          await retry(() => collectPage(page, bank, info, index));
          remaining--;
        }
      } else if (values['retry-incomplete']) {
        for (const { page, code } of issues.all(bank.bank)) {
          if (!pending.has(page)) pending.set(page, new Set());
          pending.get(page).add(code);
        }
      }
      for (const [index, codes] of pending) {
        if (!remaining) break;
        await sleep(delay);
        await retry(() => collectPage(page, bank, info, index, codes));
        remaining--;
      }
      for (let index = nextPage.get(bank.bank); remaining && index < Math.ceil(info.expected / info.pageSize); index++) {
        await sleep(delay);
        await retry(() => collectPage(page, bank, info, index));
        remaining--;
      }
    } catch (error) {
      const message = shortError(error);
      db.prepare('UPDATE banks SET last_error = ? WHERE bank = ?').run(message, bank.bank);
      console.error(`${bank.subject}: ${message}`);
    }
  }
}

const discoveryErrors = [];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await configure(page);
  const discovered = [];
  for (const exam of values.exam ? [values.exam] : exams) {
    try {
      const found = await inventory(page, exam);
      for (const bank of found) register.run(bank.bank, bank.exam, bank.subject);
      discovered.push(...found);
      console.log(`${exam.toUpperCase()}: найдено банков по предметам ${found.length}`);
    } catch (error) {
      discoveryErrors.push({ exam, reason: shortError(error) });
    }
  }
  const filter = values.bank?.toLocaleLowerCase('ru');
  const selected = discovered.filter(bank => !filter || [bank.bank, bank.subject].some(value => value.toLocaleLowerCase('ru').includes(filter)));
  if (filter && !selected.length) discoveryErrors.push({ reason: 'По --bank не найдено ни одного банка.' });
  if (!values['inventory-only']) {
    if (remaining === Infinity && !values.exam) {
      await Promise.all(exams.map(async exam => {
        const worker = await browser.newPage();
        await configure(worker);
        if (values['refresh-metadata']) {
          await worker.route('**/*', route => ['document', 'script'].includes(route.request().resourceType()) ? route.continue() : route.abort());
        }
        try {
          await collectBanks(worker, selected.filter(bank => bank.exam === exam));
        } finally {
          await worker.close();
        }
      }));
    } else {
      await collectBanks(page, selected);
    }
  }

  const banks = db.prepare(`
    SELECT b.*, (SELECT COUNT(*) FROM pages p WHERE p.bank = b.bank) AS pages,
      (SELECT COALESCE(SUM(found), 0) FROM pages p WHERE p.bank = b.bank) AS found,
      (SELECT COUNT(*) FROM tasks t WHERE t.bank = b.bank) AS exported,
      (SELECT COUNT(*) FROM incomplete i WHERE i.bank = b.bank) AS incomplete,
      (SELECT COUNT(*) FROM incomplete i WHERE i.bank = b.bank AND NOT EXISTS
        (SELECT 1 FROM tasks t WHERE t.bank = i.bank AND
          (t.code = i.code OR t.code || '@' || t.guid = i.code))) AS omitted,
      (SELECT COUNT(DISTINCT json_extract(a.value, '$.url')) FROM tasks t, json_each(t.payload, '$.assets') a
        WHERE t.bank = b.bank AND json_extract(a.value, '$.external') = 1) AS linkedAssets
    FROM banks b ORDER BY b.exam, b.subject
  `).all().map(bank => ({
    ...bank,
    duplicates: bank.found - bank.exported - bank.omitted,
    pagesComplete: bank.expected !== null && bank.found === bank.expected
      && bank.pages === Math.ceil(bank.expected / bank.page_size) && !bank.last_error,
    complete: bank.expected !== null && bank.found === bank.expected && bank.exported === bank.expected && !bank.last_error && !bank.incomplete,
  }));
  const report = { banks, discoveryErrors };
  const records = db.prepare('SELECT payload FROM tasks ORDER BY bank, code').pluck().iterate();
  await writeExport('tasks.jsonl', records);
  const incomplete = db.prepare('SELECT bank, page + 1 AS page, code, reason FROM incomplete ORDER BY bank, page, code').iterate();
  await writeExport('incomplete.jsonl', (function* () {
    for (const record of incomplete) yield JSON.stringify(record);
  })());
  await writeExport('report.json', [JSON.stringify(report, null, 2)]);
  console.log(join(output, 'report.json'));
  const selectedIds = new Set(selected.map(bank => bank.bank));
  if (discoveryErrors.length || !values['inventory-only'] && banks.some(bank =>
    selectedIds.has(bank.bank) && (bank.last_error || bank.incomplete || !values['max-pages'] && !bank.complete))) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  db.close();
}
