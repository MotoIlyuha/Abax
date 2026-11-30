import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { SerializedMmlVisitor } from '@mathjax/src/js/core/MmlTree/SerializedMmlVisitor.js';
import { STATE } from '@mathjax/src/js/core/MathItem.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import { mathjax } from '@mathjax/src/js/mathjax.js';
import { SVG } from '@mathjax/src/js/output/svg.js';
import { MAX_MATH_LATEX, MAX_MATH_XML } from './data';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const tex = new TeX({
  packages: ['base', 'ams'],
  maxBuffer: MAX_MATH_LATEX,
  maxTemplateSubtitutions: 1_000,
  formatError: (_jax: unknown, error: Error) => {
    throw error;
  },
});
const doc = mathjax.document('', { InputJax: tex, OutputJax: new SVG({ fontCache: 'local' }) });
const visitor = new SerializedMmlVisitor();

function plain(node: Element): string {
  const children = Array.from(node.children, plain);
  const [first = '', second = '', third = ''] = children;
  switch (node.localName) {
    case 'mi':
    case 'mn':
    case 'mo':
    case 'mtext':
      return node.textContent ?? '';
    case 'mfrac':
      return '(' + first + ')/(' + second + ')';
    case 'msup':
      return first + '^(' + second + ')';
    case 'msub':
      return first + '_(' + second + ')';
    case 'msubsup':
      return first + '_(' + second + ')^(' + third + ')';
    case 'msqrt':
      return '√(' + children.join('') + ')';
    case 'mroot':
      return 'root(' + first + ', ' + second + ')';
    case 'mover':
      return first + '^(' + second + ')';
    case 'munder':
      return first + '_(' + second + ')';
    case 'munderover':
      return first + '_(' + second + ')^(' + third + ')';
    case 'mtable':
      return children.join('; ');
    case 'mtr':
      return children.join(', ');
    case 'mspace':
      return ' ';
    default:
      return children.join('');
  }
}

export function typesetMath(latex: string, color: string) {
  if (!latex.trim() || latex.length > MAX_MATH_LATEX) throw new Error('Формула слишком длинная');
  const safeColor = /^#[0-9a-f]{6}$/i.test(color) ? color : '#1f2329';
  tex.reset();
  const mml = doc.convert(latex, { end: STATE.COMPILED });
  const mathml = visitor.visitTree(mml);
  if (mathml.length > MAX_MATH_XML) throw new Error('Формула слишком длинная');
  const math = plain(new DOMParser().parseFromString(mathml, 'application/xml').documentElement).trim();
  if (!math) throw new Error('Формула пуста');
  tex.reset();
  const wrapper = doc.convert(latex);
  const svg = adaptor.tags(wrapper, 'svg')[0];
  if (!svg) throw new Error('Не удалось отобразить формулу');
  const [, , width, height] = String(adaptor.getAttribute(svg, 'viewBox')).split(/\s+/).map(Number);
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) throw new Error('Пустое изображение формулы');
  adaptor.setAttribute(svg, 'xmlns', 'http://www.w3.org/2000/svg');
  adaptor.setAttribute(svg, 'width', Math.min(2048, Math.ceil(width / 5)));
  adaptor.setAttribute(svg, 'height', Math.min(2048, Math.ceil(height / 5)));
  adaptor.setAttribute(svg, 'color', safeColor);
  adaptor.append(
    svg,
    adaptor.node(
      'style',
      {},
      [
        adaptor.text(
          '[data-frame],[data-line]{stroke-width:70px;fill:none}.mjx-dashed{stroke-dasharray:140}.mjx-dotted{stroke-linecap:round;stroke-dasharray:0,140}use[data-c]{stroke-width:3px}',
        ),
      ],
      'http://www.w3.org/2000/svg',
    ),
  );
  return { latex, math, mathml, ratio: width / height, svg: adaptor.serializeXML(svg) };
}
