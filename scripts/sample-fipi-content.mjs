import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// Пробная выборка для сравнения форматов. Файлы выгрузки не входят в каталог Abax.
const ogeMath = 'DE0E276E497AB3784C3FC4CC20248DC0';
const samples = [
  ['oge', ogeMath, '45B944'],
  ['oge', ogeMath, '4F5745'],
  ['oge', ogeMath, '494C47'],
  ['oge', ogeMath, 'FADB4B'],
  ['ege_base', 'E040A72A1A3DABA14C90C97E0B6EE7DC', '402147'],
];

export function extractCard(card, input) {
  const code = typeof input === 'string' ? input : input.code;
  const hint = card.querySelector('.hint')?.textContent.trim() ?? '';
  let properties = card.nextElementSibling;
  while (properties && !properties.matches('.qblock, [id^="i"]')) properties = properties.nextElementSibling;
  if (properties?.id.toUpperCase() !== 'I' + code.toUpperCase()) {
    properties = document.getElementById('i' + card.id.slice(1)) ?? document.getElementById('i' + code);
  }
  const propertyRows = [...(properties?.querySelectorAll('tr') ?? [])];
  const kesRow = propertyRows.find(row => /^КЭС\s*:/i.test(row.cells[0]?.textContent.trim() ?? ''));
  const kes = (kesRow?.cells[1]?.innerText ?? '').split('\n').flatMap(line => {
    const match = /^(\d+(?:\.\d+)*)\s+(.+)$/.exec(line.trim());
    return match ? [{ code: match[1], title: match[2] }] : [];
  });
  const answerType = propertyRows.find(row => /^Тип ответа\s*:/i.test(row.cells[0]?.textContent.trim() ?? ''))
    ?.cells[1]?.innerText.trim() ?? null;
  const metadata = { hint, kes, answerType };
  if (typeof input !== 'string' && input.metadataOnly) return metadata;

  const form = card.querySelector('form[id^="checkform"]');
  const guid = form?.querySelector('input[name="guid"]')?.value;
  const statement = form?.querySelector('.cell_0');
  if (!statement || !/^[0-9a-f]{32}$/i.test(guid ?? '')) {
    throw new Error(`У задания ${code} не найдено условие или GUID.`);
  }
  const images = [];
  const ignored = 'script, style, input, button, select, textarea, .hint';
  const styles = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline',
    s: 'strike', strike: 'strike', sup: 'superscript', sub: 'subscript' };
  const mathTags = new Set('math mstyle semantics mrow mi mn mo mtext mspace mfrac msqrt mroot msup msub msubsup mfenced munder mover munderover mtable mtr mlabeledtr mtd mphantom mpadded mmultiscripts mprescripts none menclose merror ms malignmark maligngroup'.split(' '));
  const mathAttrs = [
    'display', 'displaystyle', 'scriptlevel', 'mathvariant', 'open', 'close', 'separators', 'width', 'height', 'depth',
    'linethickness', 'bevelled', 'stretchy', 'symmetric', 'fence', 'separator', 'form', 'largeop', 'movablelimits',
    'lspace', 'rspace', 'accent', 'accentunder', 'notation', 'rowalign', 'columnalign', 'rowspan', 'columnspan',
  ];

  function formula(node) {
    const tag = node.localName.replace(/^m:/, '');
    if (!mathTags.has(tag)) throw new Error(`Неподдерживаемый элемент формулы ${tag} в ${code}.`);
    const attrs = Object.fromEntries(mathAttrs.filter(name => node.hasAttribute(name))
      .map(name => [name, node.getAttribute(name)]));
    const children = [...node.childNodes].flatMap(child => {
      if (child.nodeType === Node.TEXT_NODE) {
        return child.nodeValue.trim() ? [child.nodeValue] : [];
      }
      if (!(child instanceof Element) || /^(m:)?annotation(-xml)?$/.test(child.localName)) return [];
      return [formula(child)];
    });
    return { tag, ...(Object.keys(attrs).length ? { attrs } : {}), children };
  }

  function inline(node, marks = []) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue.replace(/\s+/gu, ' ');
      return text ? [{ type: 'text', text, ...(marks.length ? { marks } : {}) }] : [];
    }
    if (!(node instanceof Element) || node.matches(ignored)) return [];
    if (node.localName === 'br') return [{ type: 'break' }];
    if (node.localName === 'math' || node.localName === 'm:math') {
      return [{ type: 'math', mathml: formula(node) }];
    }
    if (node.localName === 'img') {
      const url = node.currentSrc || node.src;
      if (/\.(?:mp3|wav|ogg|m4a|mp4|webm)(?:[?#]|$)/i.test(url)) {
        const asset = images.length;
        images.push({ url });
        return [{ type: 'attachment', asset, label: node.alt || url.split('/').pop() }];
      }
      const asset = images.length;
      const fallback = code === '4F5745' ? 'Чертёж прямоугольной трапеции' : '';
      const alt = node.alt && node.alt !== 'undefined' ? node.alt : fallback;
      images.push({ url, width: node.naturalWidth, height: node.naturalHeight,
        ...(!node.naturalWidth || !node.naturalHeight ? { missing: true } : {}) });
      return [{ type: 'image', asset, alt }];
    }
    if (node.matches('audio, video, a[href], iframe, object, embed, svg, canvas, mjx-container')) {
      const value = node.getAttribute('href') ?? node.getAttribute('src') ?? node.getAttribute('data')
        ?? node.querySelector('source')?.getAttribute('src') ?? '';
      const resource = /^javascript:/i.test(value) ? /['"]([^'"]*\/docs\/[^'"]+)['"]/i.exec(value)?.[1] : value;
      if (resource) {
        const resolved = new URL(resource, document.baseURI);
        if (resolved.origin === location.origin && resolved.pathname.startsWith('/docs/')) {
          const asset = images.length;
          images.push({ url: resolved.href });
          return [{ type: 'attachment', asset, label: node.textContent.trim() || resolved.pathname.split('/').pop() }];
        }
      }
      if (node.localName !== 'a' || /^javascript:/i.test(value)) {
        throw new Error(`Неподдерживаемое вложение или разметка ${node.localName} в ${code}.`);
      }
    }
    const mark = styles[node.localName];
    return [...node.childNodes].flatMap(child => inline(child, mark ? [...marks, mark] : marks));
  }

  function blocks(root) {
    const result = [];
    let runs = [];
    function flush() {
      while (runs[0]?.type === 'text' && !runs[0].text.trim()) runs.shift();
      while (runs.at(-1)?.type === 'text' && !runs.at(-1).text.trim()) runs.pop();
      if (runs[0]?.type === 'text') runs[0].text = runs[0].text.trimStart();
      if (runs.at(-1)?.type === 'text') runs.at(-1).text = runs.at(-1).text.trimEnd();
      if (runs.length) {
        result.push(runs.length === 1 && runs[0].type === 'image' ? runs[0] : { type: 'paragraph', content: runs });
      }
      runs = [];
    }
    for (const node of root.childNodes) {
      if (node instanceof HTMLTableElement) {
        flush();
        // Одноколоночные таблицы в этой выборке служат обёртками разметки ФИПИ.
        const rows = [...node.rows].map(row => [...row.cells]);
        const layout = !node.hasAttribute('border') && !node.querySelector('th')
          || ['4F5745', '496A40'].includes(code) && rows.length === 1 && node.querySelector('img');
        if (layout && rows.length && rows.every(row => row.length === 1 && row[0].rowSpan === 1 && row[0].colSpan === 1)) {
          result.push(...rows.flatMap(([cell]) => blocks(cell)));
        } else if (code === 'FADB4B' && rows.length === 1 && rows[0].length === 6
          && rows[0].filter((_, i) => i % 2 === 0).every(cell => /^[АБВ1-3]\)$/.test(cell.textContent.trim()))) {
          // В карточке на соответствие каждая пара ячеек образует пункт с меткой.
          const cells = rows[0];
          result.push({ type: 'options', items: [0, 2, 4].map(i => ({
            label: cells[i].textContent.trim(),
            content: blocks(cells[i + 1]).map(block => block.type === 'image'
              ? { ...block, alt: block.alt || 'График ' + cells[i].textContent.trim().slice(0, -1) }
              : block),
          })) });
        } else {
          result.push({ type: 'table', rows: rows.map((row, i) => row.map(cell => ({
            header: cell.localName === 'th' || (code === '402147' && i === 0),
            rowSpan: cell.rowSpan, colSpan: cell.colSpan, content: blocks(cell),
          }))) });
        }
      } else if (node instanceof Element && node.matches('ul, ol')) {
        flush();
        result.push({ type: 'list', ordered: node.localName === 'ol', start: node.localName === 'ol' ? node.start : undefined,
          items: [...node.children].filter(item => item.localName === 'li').map(item => blocks(item)) });
      } else if (node instanceof Element && node.matches('div, p') && !node.matches(ignored)) {
        flush();
        result.push(...blocks(node));
      } else {
        runs.push(...inline(node));
      }
    }
    flush();
    return result;
  }

  const content = blocks(statement);
  for (const table of form.querySelectorAll('.distractors-table')) {
    const items = [...table.rows].map(row => {
      const control = row.cells[0]?.querySelector('input[type=radio], input[type=checkbox]');
      const description = row.cells[row.cells.length - 1];
      if (row.cells.length < 2 || !control) throw new Error(`Необычная разметка вариантов ответа в ${code}.`);
      const label = row.cells.length > 2 ? row.cells[1].textContent.trim() : '';
      return { label, value: control.value, content: blocks(description) };
    });
    if (items.length) content.push({ type: 'options', items });
    const instruction = table.nextSibling?.textContent.trim();
    if (instruction) content.push({ type: 'paragraph', content: [{ type: 'text', text: instruction }] });
  }
  if (!content.length) throw new Error(`У задания ${code} пустое условие.`);
  let shared = null;
  for (let sibling = card.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
    if (!sibling.matches('.qblock:not([id])')) continue;
    const marker = [...sibling.querySelectorAll('script')].map(node => node.textContent).join('\n')
      .match(/(?:^|[^a-z0-9])docs\/[0-9a-f]{32}\/docs\/([0-9a-f]{32})\//im);
    if (marker) shared = { guid: marker[1].toUpperCase(), hint: sibling.querySelector('.hint')?.textContent.trim() ?? '', blocks: blocks(sibling) };
    break;
  }
  return { guid, ...metadata, content, images, shared };
}

export async function saveAsset(card, image, pageUrl, output) {
  const url = new URL(image.url);
  if (url.origin !== pageUrl.origin) throw new Error(`Рисунок расположен на другом сайте: ${url.href}`);
  // Запрос в контексте фрейма сохраняет оригинал и использует ту же сессию, что и карточка.
  const { data, mime, dimensions } = await card.evaluate(async (_card, { href, decode }) => {
    const response = await fetch(href, { mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Файл недоступен: HTTP ${response.status} (${href}).`);
    const blob = await response.blob();
    if (!blob.size || blob.size > 64 * 1024 * 1024) throw new Error('Файл пуст или больше 64 МБ.');
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (!decode) return { data, mime: blob.type };
    const bitmap = await createImageBitmap(blob);
    const dimensions = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { data, mime: blob.type, dimensions };
  }, { href: url.href, decode: Boolean(image.missing) });
  const { missing, ...metadata } = { ...image, ...dimensions };
  const bytes = Buffer.from(data, 'base64');
  const signature = bytes.subarray(0, 8).toString('hex');
  const type = signature === '89504e470d0a1a0a' ? 'png'
    : signature.startsWith('ffd8ff') ? 'jpg'
    : /^47494638(?:37|39)61/.test(signature) ? 'gif'
    : signature.startsWith('52494646') && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
  if (metadata.width && (!type || type === 'png' && (bytes.length < 24 || bytes.readUInt32BE(16) !== metadata.width || bytes.readUInt32BE(20) !== metadata.height))) {
    throw new Error(`Неожиданный формат или размер рисунка: ${url.href}`);
  }
  if (/^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml)/i.test(mime)) throw new Error(`Неподдерживаемый MIME файла: ${mime}.`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = metadata.width ? `images/${sha256}.${type}` : `attachments/${sha256}`;
  await mkdir(join(output, metadata.width ? 'images' : 'attachments'), { recursive: true });
  const destination = join(output, file);
  const exists = async () => (await stat(destination).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  }))?.size === bytes.length;
  if (!await exists()) {
    const temp = destination + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, destination).catch(async error => {
        if (!await exists()) throw error;
      });
    } finally {
      await rm(temp, { force: true });
    }
  }
  return { ...metadata, file, sha256, mime };
}

async function main() {
  const output = resolve(process.argv[2] ?? '.data/fipi-pilot');
  await mkdir(join(output, 'images'), { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // Считываем исходный MathML до преобразования в разметку MathJax.
    await page.route('**/lib/mml/mathjax-4/**', route => route.abort());
    const tasks = [];
    for (const [exam, projectId, code] of samples) {
      const host = exam === 'oge' ? 'oge' : 'ege';
      const url = new URL(`https://${host}.fipi.ru/bank/index.php`);
      url.search = new URLSearchParams({ proj: projectId, qid: code }).toString();
      const response = await page.goto(url.href, { waitUntil: 'load', timeout: 15000 });
      if (!response?.ok()) throw new Error(`Не удалось открыть ${code}: HTTP ${response?.status()}.`);
      const card = page.frameLocator('iframe[src*="questions.php"]').locator(`#q${code}`);
      const { guid, hint, kes, content, images } = await card.evaluate(extractCard, code, { timeout: 10000 });
      const assets = [];
      for (const image of images) assets.push(await saveAsset(card, image, url, output));
      tasks.push({
        exam, subject: 'math', source: { provider: 'fipi', projectId, code, guid, url: url.href },
        hint, kes, content: { version: 1, blocks: content }, assets,
      });
      console.log(`${code}: блоков ${content.length}, рисунков ${assets.length}`);
    }
    await writeFile(join(output, 'tasks.json'), JSON.stringify(tasks, null, 2) + '\n');
    console.log(join(output, 'tasks.json'));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
