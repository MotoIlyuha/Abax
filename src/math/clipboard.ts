import { MAX_MATH_LATEX, MAX_MATH_XML } from './data';

const MAX_CLIPBOARD_HTML = 1_000_000;
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const equationTag = /<(?:math|m:omath)(?=[\s>])/i;
const officeConditional = /<!--\[if\s+(?:(?:gte|gt)\s+)?msEquation(?:\s+\d+)?\s*\]>([\s\S]*?)<!\[endif\]-->/gi;
const officeConditions = /(?:<!--|<!)\[if\s+([^\]]+)\]>|(?:<!--)?<!\[endif\](?:-->|>)/gi;
const officeTextWrappers = new Set(['span', 'i', 'b', 'em', 'strong', 'u', 'font']);

const symbols: Record<string, string> = {
  '\\': '\\backslash ',
  '{': '\\{',
  '}': '\\}',
  '#': '\\#',
  $: '\\$',
  '%': '\\%',
  '&': '\\&',
  _: '\\_',
  '^': '\\textasciicircum ',
  '~': '\\textasciitilde ',
  '−': '-',
  '∑': '\\sum ',
  '∏': '\\prod ',
  '∐': '\\coprod ',
  '∫': '\\int ',
  '∬': '\\iint ',
  '∭': '\\iiint ',
  '∮': '\\oint ',
  '⋃': '\\bigcup ',
  '⋂': '\\bigcap ',
  '\u2061': '',
  '\u2062': '',
  '\u2063': '',
};

function token(text: string): string {
  return Array.from(text, (char) => (Object.hasOwn(symbols, char) ? symbols[char] : char)).join('');
}

function fence(value: string): string {
  const delimiters: Record<string, string> = {
    '': '.',
    '‖': '\\Vert ',
    '⟨': '\\langle ',
    '⟩': '\\rangle ',
    '⌊': '\\lfloor ',
    '⌋': '\\rfloor ',
    '⌈': '\\lceil ',
    '⌉': '\\rceil ',
  };
  if (Object.hasOwn(delimiters, value)) return delimiters[value];
  if ('()[]{}|'.includes(value) && value.length === 1) return token(value);
  throw new Error('Неизвестный разделитель формулы');
}

function matrix(rows: string[][], environment: 'matrix' | 'gathered' = 'matrix'): string {
  return `\\begin{${environment}}${rows.map((row) => row.join('&')).join('\\\\')}\\end{${environment}}`;
}

function fraction(numerator: string, denominator: string, noBar: boolean): string {
  return `${noBar ? '\\genfrac{}{}{0pt}{}' : '\\frac'}{${numerator}}{${denominator}}`;
}

function convert(node: Element, depth = 0): string {
  if (depth > 48) throw new Error('Слишком много уровней вложенности формулы');
  const name = node.localName;
  const children = Array.from(node.children);
  const read = (child: Element) => convert(child, depth + 1);
  const all = () => children.map(read).join('');
  const at = (index: number) => {
    const child = children[index];
    if (!child) throw new Error('Неполная формула');
    return read(child);
  };

  if (node.namespaceURI === MATHML_NS) {
    switch (name) {
      case 'math':
      case 'mrow':
      case 'mstyle':
        return all();
      case 'mi':
      case 'mn':
      case 'mo':
        return token(node.textContent?.trim() ?? '');
      case 'mtext':
        return `\\text{${token(node.textContent ?? '')}}`;
      case 'mspace':
        return '\\;';
      case 'semantics':
        return at(0);
      case 'mfrac':
        return fraction(at(0), at(1), /^0(?:\.0+)?(?:px|pt|em|ex|%)?$/.test(node.getAttribute('linethickness') ?? ''));
      case 'msqrt':
        return `\\sqrt{${all()}}`;
      case 'mroot':
        return `\\sqrt[{${at(1)}}]{${at(0)}}`;
      case 'msub':
        return `{${at(0)}}_{${at(1)}}`;
      case 'msup':
        return `{${at(0)}}^{${at(1)}}`;
      case 'msubsup':
        return `{${at(0)}}_{${at(1)}}^{${at(2)}}`;
      case 'mover':
        return `\\overset{${at(1)}}{${at(0)}}`;
      case 'munder':
        return `\\underset{${at(1)}}{${at(0)}}`;
      case 'munderover':
        return `\\overset{${at(2)}}{\\underset{${at(1)}}{${at(0)}}}`;
      case 'mfenced': {
        const separators = Array.from((node.getAttribute('separators') ?? ',').replace(/\s/g, ''));
        const contents = children.map(
          (child, i) => (i ? token(separators[Math.min(i - 1, separators.length - 1)] ?? '') : '') + read(child),
        );
        return `\\left${fence(node.getAttribute('open') ?? '(')}${contents.join('')}\\right${fence(node.getAttribute('close') ?? ')')}`;
      }
      case 'mtable':
        return matrix(children.map((row) => Array.from(row.children, read)));
      case 'mtd':
        return all();
    }
  } else if (name.startsWith('m:')) {
    const nodes = (part: string) => children.filter((child) => child.localName === `m:${part}`);
    const get = (part: string) => {
      const child = nodes(part)[0];
      return child ? read(child) : '';
    };
    const prop = (group: string, key: string) => nodes(group)[0]?.querySelector(`m\\:${key}`)?.getAttribute('m:val');
    const contents = () =>
      children
        .filter(
          (child) =>
            officeTextWrappers.has(child.localName) ||
            (child.localName.startsWith('m:') && !child.localName.endsWith('pr')),
        )
        .map(read)
        .join('');
    switch (name.slice(2)) {
      case 'omath':
      case 'e':
      case 'num':
      case 'den':
      case 'sub':
      case 'sup':
      case 'deg':
      case 'lim':
      case 'fname':
        return contents();
      case 'r':
        // В HTML из буфера Word пишет символы прямо в m:r, иногда внутри тегов оформления.
        return token(node.textContent?.trim() ?? '');
      case 'f':
        return fraction(get('num'), get('den'), prop('fpr', 'type') === 'noBar');
      case 'rad': {
        const degree = get('deg');
        return degree ? `\\sqrt[{${degree}}]{${get('e')}}` : `\\sqrt{${get('e')}}`;
      }
      case 'ssub':
        return `{${get('e')}}_{${get('sub')}}`;
      case 'ssup':
        return `{${get('e')}}^{${get('sup')}}`;
      case 'ssubsup':
        return `{${get('e')}}_{${get('sub')}}^{${get('sup')}}`;
      case 'spre':
        return `{}_{${get('sub')}}^{${get('sup')}}{${get('e')}}`;
      case 'd': {
        const begin = fence(prop('dpr', 'begchr') ?? '(');
        const end = fence(prop('dpr', 'endchr') ?? ')');
        const separator = token(prop('dpr', 'sepchr') ?? '|');
        return `\\left${begin}${nodes('e').map(read).join(separator)}\\right${end}`;
      }
      case 'm':
        return matrix(
          nodes('mr').map((row) =>
            Array.from(row.children)
              .filter((cell) => cell.localName === 'm:e')
              .map(read),
          ),
        );
      case 'eqarr':
        return matrix(
          nodes('e').map((item) => [read(item)]),
          'gathered',
        );
      case 'func':
        return `\\operatorname{${get('fname')}}{${get('e')}}`;
      case 'limlow':
        return `\\underset{${get('lim')}}{${get('e')}}`;
      case 'limupp':
        return `\\overset{${get('lim')}}{${get('e')}}`;
      case 'nary': {
        const sub = get('sub');
        const sup = get('sup');
        const char = token(prop('narypr', 'chr') ?? '∫');
        const limits = prop('narypr', 'limloc') === 'undOvr' ? '\\limits' : '';
        return `${char}${limits}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''}{${get('e')}}`;
      }
      case 'bar':
        return `\\${prop('barpr', 'pos') === 'bot' ? 'underline' : 'overline'}{${get('e')}}`;
      case 'acc': {
        const accent = (
          { '\u0302': 'hat', '\u0303': 'tilde', '\u0307': 'dot', '\u0308': 'ddot', '\u20d7': 'vec' } as Record<
            string,
            string
          >
        )[prop('accpr', 'chr') ?? '\u0302'];
        if (accent) return `\\${accent}{${get('e')}}`;
        break;
      }
      case 'box':
        return get('e');
      case 'borderbox':
        return `\\boxed{${get('e')}}`;
    }
  } else if (officeTextWrappers.has(name)) return all();
  throw new Error('Неизвестный элемент формулы');
}

function withoutOfficeFallback(html: string): string {
  // В запасном представлении Word размещает вложенные условия для VML и обычной картинки.
  const parts: string[] = [];
  let cursor = 0;
  let depth = 0;
  let start = 0;
  for (const match of html.matchAll(officeConditions)) {
    if (match[1]) {
      if (depth) depth++;
      else if (/^!\s*msEquation\s*$/i.test(match[1])) {
        start = match.index;
        depth = 1;
      }
    } else if (depth && --depth === 0) {
      parts.push(html.slice(cursor, start));
      cursor = match.index + match[0].length;
    }
  }
  parts.push(html.slice(cursor));
  return parts.join('');
}

function standaloneEquation(markup: string): Element | null {
  if (markup.length > MAX_CLIPBOARD_HTML || !equationTag.test(markup)) return null;
  // Word прячет формулу и её запасное представление в условных комментариях Office.
  const html = withoutOfficeFallback(markup.replace(officeConditional, (_, equation: string) => equation)).replace(
    /<((?:m|w):[\w]+)\b([^<>]*?)\s*\/>/gi,
    '<$1$2></$1>',
  );
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const formulas = doc.body.querySelectorAll('math, m\\:omath');
  if (formulas.length !== 1 || doc.body.querySelector('table')) return null;
  const formula = formulas[0];
  if (formula.outerHTML.length > MAX_MATH_XML) return null;
  formula.remove();
  for (const style of doc.body.querySelectorAll('style')) style.remove();
  // Смешанное выделение остаётся в обычном пути вставки, чтобы не потерять соседний текст.
  if (doc.body.textContent?.replace(/[\s\u200b-\u200f]/g, '') || doc.body.querySelector('img, svg, object'))
    return null;
  return formula;
}

export function readClipboardFormula(data: Pick<DataTransfer, 'getData'>): string | null {
  const html = data.getData('text/html');
  const plain = data.getData('text/plain').trim();
  const formula =
    standaloneEquation(html) ?? (/^(?:<\?xml[^>]*>\s*)?<math[\s>]/i.test(plain) ? standaloneEquation(plain) : null);
  if (!formula) return null;
  try {
    const latex = convert(formula).trim();
    return latex.length > 0 && latex.length <= MAX_MATH_LATEX ? latex : null;
  } catch {
    return null;
  }
}
