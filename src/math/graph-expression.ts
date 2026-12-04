import { GRAPH_LIMITS } from '../coordinate-plane-graphs';
import { DEFAULT_PARAMETER, PARAMETER_LIMITS, PARAMETER_SYMBOL } from '../coordinate-plane-parameters';
import { parseMathLatex } from './expression';

type Fn = (x: number) => number;
type Interval = [number, number];
type Range = (x: Interval) => Interval;
type Values = readonly number[];
interface Term {
  at: (x: number, values: Values) => number;
  range: (x: Interval, values: Values) => Interval;
  constant?: number;
}
export interface GraphFunction {
  variables: readonly string[];
  evaluate: Fn;
  continuousOn: (lo: number, hi: number) => boolean;
  closedBoundaryAt?: (x: number) => boolean;
}
type GraphError =
  'empty' | 'syntax' | 'complexity' | 'equation' | 'variable' | 'parameters' | 'unsupported' | 'domain' | 'unavailable';
export type GraphExpression =
  | {
      latex: string;
      function: GraphFunction;
      parameters: readonly string[];
      bind: (values: Readonly<Record<string, number>>) => GraphFunction;
    }
  | { latex: string; code: GraphError; message: string };

const messages: Record<GraphError, string> = {
  empty: 'Введите выражение от x',
  syntax: 'Проверьте запись формулы',
  complexity: 'Выражение слишком сложное',
  equation: 'Введите явную функцию: y = f(x), f(x) = выражение или выражение от x',
  variable: 'Это обозначение нельзя использовать как переменную графика',
  parameters: 'Достигнут лимит переменных',
  domain: 'Функция не имеет действительного значения',
  unsupported: 'Эта операция пока не поддерживается',
  unavailable: 'Не удалось загрузить математический модуль',
};

const invalidDomain = (): Interval => [NaN, NaN];
const bounded = (a: number, b: number): Interval => [Math.min(a, b), Math.max(a, b)];
const containsZero = ([lo, hi]: Interval) => lo <= 0 && hi >= 0;
const crosses = ([lo, hi]: Interval, offset: number, period: number) =>
  Math.ceil((lo - offset) / period) <= Math.floor((hi - offset) / period);
const product = (a: Interval, b: Interval): Interval => {
  const values = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return [Math.min(...values), Math.max(...values)];
};
const sum = (a: Interval, b: Interval): Interval => [a[0] + b[0], a[1] + b[1]];
const absRange = (a: Interval): Interval =>
  containsZero(a) ? [0, Math.max(-a[0], a[1])] : bounded(Math.abs(a[0]), Math.abs(a[1]));
const cosRange = (a: Interval): Interval => {
  if (!a.every(Number.isFinite)) return [-1, 1];
  const [min, max] = bounded(Math.cos(a[0]), Math.cos(a[1]));
  return [crosses(a, Math.PI, 2 * Math.PI) ? -1 : min, crosses(a, 0, 2 * Math.PI) ? 1 : max];
};
const sinRange = (a: Interval): Interval => cosRange([a[0] - Math.PI / 2, a[1] - Math.PI / 2]);

function realPower(base: number, exponent: number): number {
  return base === 0 && exponent === 0 ? NaN : Math.pow(base, exponent);
}

function powerRange(a: Interval, b: Interval, exponent: number | undefined): Interval {
  if (Number.isInteger(exponent)) {
    const n = exponent!;
    if (containsZero(a) && n <= 0) return invalidDomain();
    const [min, max] = bounded(realPower(a[0], n), realPower(a[1], n));
    return containsZero(a) && n % 2 === 0 ? [0, max] : [min, max];
  }
  if (!(a[0] >= 0) || (a[0] === 0 && b[0] <= 0)) return invalidDomain();
  const values = [realPower(a[0], b[0]), realPower(a[0], b[1]), realPower(a[1], b[0]), realPower(a[1], b[1])];
  return [Math.min(...values), Math.max(...values)];
}

class Rejected extends Error {
  constructor(readonly code: GraphError) {
    super(messages[code]);
  }
}

function operands(node: unknown): unknown[] | undefined {
  if (Array.isArray(node)) return node;
  if (node && typeof node === 'object' && 'fn' in node && Array.isArray(node.fn)) return node.fn;
  return undefined;
}

function isSymbol(node: unknown, name: string): boolean {
  return node === name || (!!node && typeof node === 'object' && 'sym' in node && node.sym === name);
}

function isFunctionLeft(node: unknown): boolean {
  const left = operands(node);
  const arg = operands(left?.[2]);
  return (
    left?.length === 3 &&
    left[0] === 'InvisibleOperator' &&
    isSymbol(left[1], 'f') &&
    arg?.length === 2 &&
    arg[0] === 'Delimiter' &&
    isSymbol(arg[1], 'x')
  );
}

function constant(value: number): Term {
  if (!Number.isFinite(value)) throw new Rejected('unsupported');
  return { at: () => value, range: () => [value, value], constant: value };
}

function unary(term: Term, at: (value: number) => number, range: Range): Term {
  return {
    at: (x, values) => {
      const value = term.at(x, values);
      return Number.isFinite(value) ? at(value) : NaN;
    },
    range: (x, values) => range(term.range(x, values)),
    constant: term.constant === undefined ? undefined : at(term.constant),
  };
}

function binary(
  left: Term,
  right: Term,
  at: (a: number, b: number) => number,
  range: (a: Interval, b: Interval) => Interval,
): Term {
  return {
    at: (x, values) => {
      const a = left.at(x, values);
      const b = right.at(x, values);
      return Number.isFinite(a) && Number.isFinite(b) ? at(a, b) : NaN;
    },
    range: (x, values) => range(left.range(x, values), right.range(x, values)),
    constant:
      left.constant === undefined || right.constant === undefined ? undefined : at(left.constant, right.constant),
  };
}

function compileGraphExpression(latex: string, tree: unknown): GraphExpression {
  let remaining = 128;
  const variables = new Set<string>();
  const parameters = new Map<string, number>();
  const guards: Term['range'][] = [];
  const closedBoundaries: Array<(x: number, values: Values) => boolean> = [];
  function visit(node: unknown, depth: number): Term {
    if (--remaining < 0 || depth > 24) throw new Rejected('complexity');
    if (typeof node === 'number') return constant(node);
    if (node && typeof node === 'object' && 'num' in node && typeof node.num === 'string')
      return constant(Number(node.num));
    if (isSymbol(node, 'x')) {
      variables.add('x');
      return { at: (x) => x, range: (x) => x };
    }
    if (isSymbol(node, 'Pi')) return constant(Math.PI);
    if (isSymbol(node, 'ExponentialE') || isSymbol(node, 'e')) return constant(Math.E);
    if (isSymbol(node, 'EulerGamma')) return constant(0.5772156649015329);
    const symbol =
      typeof node === 'string' ? node : node && typeof node === 'object' && 'sym' in node ? node.sym : undefined;
    if (typeof symbol === 'string') {
      if (!PARAMETER_SYMBOL.test(symbol)) throw new Rejected('variable');
      const index = parameters.get(symbol) ?? parameters.size;
      parameters.set(symbol, index);
      if (parameters.size > PARAMETER_LIMITS.count) throw new Rejected('parameters');
      return { at: (_, values) => values[index], range: (_, values) => [values[index], values[index]] };
    }
    const op = operands(node);
    if (!op) throw new Rejected(typeof node === 'string' ? 'variable' : 'syntax');
    if (op[0] === 'Error') throw new Rejected('syntax');
    if (['Equal', 'NotEqual', 'Less', 'Greater', 'LessEqual', 'GreaterEqual', 'And'].includes(String(op[0])))
      throw new Rejected('equation');
    const args = op.slice(1).map((child) => visit(child, depth + 1));
    const [a, b] = args;
    function one(): Term {
      if (args.length !== 1) throw new Rejected('syntax');
      return a;
    }
    function two(): [Term, Term] {
      if (args.length !== 2) throw new Rejected('syntax');
      return [a, b];
    }
    function withDomain(term: Term): Term {
      if (term.constant !== undefined && !Number.isFinite(term.constant)) throw new Rejected('domain');
      guards.push(term.range);
      return term;
    }
    const increasing =
      (fn: Fn): Range =>
      ([lo, hi]) => [fn(lo), fn(hi)];
    // Проверяем только невозможность на всей оси. Для настраиваемых
    // коэффициентов граница остаётся неизвестной до подстановки значений.
    const upperBound = (term: Term) => term.range([-Infinity, Infinity], [])[1];
    const log = (fn: Fn) => {
      const argument = one();
      if (upperBound(argument) <= 0) throw new Rejected('domain');
      return withDomain(unary(argument, fn, ([lo, hi]) => (lo > 0 ? [fn(lo), fn(hi)] : invalidDomain())));
    };
    const divide = (left: Term, right: Term) => {
      if (right.constant === 0) throw new Rejected('domain');
      return withDomain(
        binary(
          left,
          right,
          (x, y) => x / y,
          (x, y) => (containsZero(y) ? invalidDomain() : product(x, [1 / y[1], 1 / y[0]])),
        ),
      );
    };
    const power = (left: Term, right: Term) => {
      if (!Number.isInteger(right.constant))
        closedBoundaries.push((x, values) => left.at(x, values) === 0 && right.at(x, values) > 0);
      const term = binary(left, right, realPower, (x, y) => powerRange(x, y, y[0] === y[1] ? y[0] : undefined));
      return Number.isInteger(right.constant) && right.constant! > 0 ? term : withDomain(term);
    };
    switch (op[0]) {
      case 'Delimiter':
        return one();
      case 'Add':
      case 'Multiply':
      case 'InvisibleOperator': {
        if (args.length < 2) throw new Rejected('syntax');
        return op[0] === 'Add'
          ? args.reduce((l, r) => binary(l, r, (x, y) => x + y, sum))
          : args.reduce((l, r) => binary(l, r, (x, y) => x * y, product));
      }
      case 'Subtract':
        return binary(
          ...two(),
          (x, y) => x - y,
          (x, y) => [x[0] - y[1], x[1] - y[0]],
        );
      case 'Negate':
        return unary(
          one(),
          (n) => -n,
          ([lo, hi]) => [-hi, -lo],
        );
      case 'Divide':
        return divide(...two());
      case 'Power':
        return power(...two());
      case 'Square':
        return power(one(), constant(2));
      case 'Sqrt': {
        const radicand = one();
        if (upperBound(radicand) < 0) throw new Rejected('domain');
        closedBoundaries.push((x, values) => radicand.at(x, values) === 0);
        return withDomain(unary(radicand, Math.sqrt, increasing(Math.sqrt)));
      }
      case 'Root': {
        two();
        const n = b.constant;
        if (n !== undefined && Number.isInteger(n) && n > 0 && n % 2 !== 0) {
          const root = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 1 / n);
          return unary(a, root, increasing(root));
        }
        return power(a, divide(constant(1), b));
      }
      case 'Abs':
        return unary(one(), Math.abs, absRange);
      case 'Sin':
        return unary(one(), Math.sin, sinRange);
      case 'Cos':
        return unary(one(), Math.cos, cosRange);
      case 'Tan':
        return withDomain(
          unary(
            one(),
            (x) => (Math.abs(Math.cos(x)) <= Number.EPSILON ? NaN : Math.tan(x)),
            (x) => (crosses(x, Math.PI / 2, Math.PI) ? invalidDomain() : increasing(Math.tan)(x)),
          ),
        );
      case 'Exp':
        return unary(one(), Math.exp, increasing(Math.exp));
      case 'Ln':
        return log(Math.log);
      case 'Lb':
        return log(Math.log2);
      case 'Lg':
      case 'Log10':
        return log(Math.log10);
      case 'Log': {
        if (args.length === 1) return log(Math.log10);
        two();
        return divide(
          withDomain(unary(a, Math.log, increasing(Math.log))),
          withDomain(unary(b, Math.log, increasing(Math.log))),
        );
      }
      default:
        throw new Rejected('unsupported');
    }
  }

  try {
    let right = tree;
    const root = operands(tree);
    if (root?.[0] === 'Equal') {
      if (root.length !== 3 || (!isSymbol(root[1], 'y') && !isFunctionLeft(root[1]))) throw new Rejected('equation');
      right = root[2];
    }
    const term = visit(right, 0);
    if (term.constant !== undefined && !Number.isFinite(term.constant)) throw new Rejected('domain');
    const names = [...parameters.keys()];
    const independent = [...variables];
    function bind(input: Readonly<Record<string, number>>): GraphFunction {
      const values = names.map((name) => {
        const value = Object.hasOwn(input, name) ? input[name] : DEFAULT_PARAMETER.value;
        const [min, max] = PARAMETER_LIMITS.value;
        return Number.isFinite(value) && value >= min && value <= max ? value : NaN;
      });
      return {
        variables: independent,
        evaluate(x) {
          if (!Number.isFinite(x)) return NaN;
          const y = term.at(x, values);
          return Number.isFinite(y) ? y : NaN;
        },
        closedBoundaryAt: closedBoundaries.length
          ? (x) => closedBoundaries.some((check) => check(x, values))
          : undefined,
        continuousOn(lo, hi) {
          return guards.every((range) => {
            const [a, b] = range([lo, hi], values);
            return !Number.isNaN(a) && !Number.isNaN(b) && (a !== -Infinity || b !== Infinity);
          });
        },
      };
    }
    return { latex, function: bind({}), parameters: names, bind };
  } catch (error) {
    const code = error instanceof Rejected ? error.code : 'syntax';
    return { latex, code, message: messages[code] };
  }
}

export async function analyzeGraphExpression(latex: string): Promise<GraphExpression> {
  const parsed = await parseMathLatex(latex, GRAPH_LIMITS.latexLength);
  if ('code' in parsed) return { ...parsed, message: messages[parsed.code] };
  return compileGraphExpression(latex, parsed.tree);
}
