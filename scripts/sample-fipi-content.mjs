import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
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

function extractCard(card, code) {
  const form = card.querySelector('form[id^="checkform"]');
  const guid = form?.querySelector('input[name="guid"]')?.value;
  const statement = form?.querySelector('.cell_0');
  if (!statement || !/^[0-9a-f]{32}$/i.test(guid ?? '')) {
    throw new Error(`У задания ${code} не найдено условие или GUID.`);
  }
  const images = [];
  const ignored = 'script, style, input, button, select, textarea, iframe';
  const styles = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline',
    s: 'strike', strike: 'strike', sup: 'superscript', sub: 'subscript' };
  const mathTags = new Set('math mstyle semantics mrow mi mn mo mtext mspace mfrac msqrt mroot msup msub msubsup mfenced munder mover munderover mtable mtr mtd'.split(' '));
  const mathAttrs = ['displaystyle', 'mathvariant', 'open', 'close', 'separators', 'width'];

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
      if (!node.naturalWidth || !node.naturalHeight) throw new Error(`Рисунок задания ${code} не загрузился.`);
      const asset = images.length;
      const fallback = code === '4F5745' ? 'Чертёж прямоугольной трапеции' : '';
      const alt = node.alt && node.alt !== 'undefined' ? node.alt : fallback;
      images.push({ url: node.currentSrc, width: node.naturalWidth, height: node.naturalHeight });
      return [{ type: 'image', asset, alt }];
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
        if (rows.length && rows.every(row => row.length === 1 && row[0].rowSpan === 1 && row[0].colSpan === 1)) {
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
      } else if (node instanceof Element && node.matches('div, p')) {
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
  const optionRows = [...form.querySelectorAll('.distractors-table tr')];
  if (optionRows.length) {
    content.push({ type: 'options', items: optionRows.map(row => ({
      label: row.cells[1].textContent.trim(),
      content: blocks(row.cells[2]),
    })) });
    const instruction = optionRows[0].closest('table').nextSibling?.textContent.trim();
    if (instruction) content.push({ type: 'paragraph', content: [{ type: 'text', text: instruction }] });
  }
  if (!content.length) throw new Error(`У задания ${code} пустое условие.`);
  const hint = card.querySelector('.hint')?.textContent.trim() ?? '';
  const properties = document.getElementById('i' + code);
  const kesRow = [...(properties?.querySelectorAll('tr') ?? [])]
    .find(row => /^КЭС\s*:/i.test(row.cells[0]?.textContent.trim() ?? ''));
  const kes = (kesRow?.cells[1]?.innerText ?? '').split('\n').flatMap(line => {
    const match = /^(\d+(?:\.\d+)*)\s+(.+)$/.exec(line.trim());
    return match ? [{ code: match[1], title: match[2] }] : [];
  });
  return { guid, hint, kes, content, images };
}

async function saveAsset(card, image, pageUrl, output) {
  const url = new URL(image.url);
  if (url.origin !== pageUrl.origin) throw new Error(`Рисунок расположен на другом сайте: ${url.href}`);
  // Запрос в контексте фрейма сохраняет оригинал и использует ту же сессию, что и карточка.
  const bytes = Buffer.from(await card.evaluate(async (_card, href) => {
    const response = await fetch(href, { mode: 'same-origin' });
    if (!response.ok) throw new Error(`Не удалось скачать рисунок: HTTP ${response.status}.`);
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  }, url.href));
  if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
    || bytes.readUInt32BE(16) !== image.width || bytes.readUInt32BE(20) !== image.height) {
    throw new Error(`Неожиданный формат или размер рисунка: ${url.href}`);
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = `images/${sha256}.png`;
  await writeFile(join(output, file), bytes);
  return { ...image, file, sha256 };
}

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
