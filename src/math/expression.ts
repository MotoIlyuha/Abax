import type { MathJsonExpression } from '@cortex-js/compute-engine/latex-syntax';
import type { MathEl } from '../types';

/** LaTeX остаётся источником выражения для любого способа ввода. */
export function mathExpression(element: Pick<MathEl, 'latex'>): string {
  return element.latex;
}

/** Вычислительный движок передаётся вызывающей стороной. Формула при ошибке остаётся доступной. */
export function parseMathExpression<T>(
  element: Pick<MathEl, 'latex'>,
  parse: (latex: string) => T,
): { latex: string; expression: T } | { latex: string; error: unknown } {
  const latex = mathExpression(element);
  try {
    return { latex, expression: parse(latex) };
  } catch (error) {
    return { latex, error };
  }
}

type ParsedLatex =
  | { latex: string; tree: MathJsonExpression }
  | { latex: string; code: 'empty' | 'syntax' | 'complexity' | 'unavailable' };

let parser: Promise<{ parse(latex: string): MathJsonExpression | null }> | undefined;

export function canonicalMathLatex(latex: string): string {
  // MathLive может вернуть имя, введённое с физической клавиатуры, обычными буквами.
  return latex
    .trim()
    .replace(
      /(^|[^a-zA-Z\\])(sin|cos|tan|ln|log|exp)(?=\s*(?:\(|\\left\s*\(|\\mleft\s*\())/g,
      (_, prefix: string, name: string) => prefix + '\\' + name,
    );
}

/** MathLive и UniMERNet используют один формат. Исходная строка нужна для хранения и диагностики. */
export async function parseMathLatex(latex: string, maxLength: number): Promise<ParsedLatex> {
  if (!latex.trim()) return { latex, code: 'empty' };
  if (latex.length > maxLength) return { latex, code: 'complexity' };
  let depth = 0;
  for (const ch of latex) {
    if ('{(['.includes(ch) && ++depth > 24) return { latex, code: 'complexity' };
    if ('})]'.includes(ch)) depth = Math.max(0, depth - 1);
  }
  parser ??= import('@cortex-js/compute-engine/latex-syntax').then(({ LatexSyntax }) => new LatexSyntax());
  let syntax: Awaited<NonNullable<typeof parser>>;
  try {
    syntax = await parser;
  } catch {
    parser = undefined;
    return { latex, code: 'unavailable' };
  }
  try {
    const tree = syntax.parse(canonicalMathLatex(latex));
    return tree === null ? { latex, code: 'syntax' } : { latex, tree };
  } catch {
    return { latex, code: 'syntax' };
  }
}

export function keyboardRevision(
  original: MathEl,
  expression: Pick<MathEl, 'latex' | 'math' | 'mathml'>,
  ratio: number,
): MathEl {
  if (original.latex === expression.latex) return original;
  const updated = { ...original, latex: expression.latex, math: expression.math, mathml: expression.mathml };
  // Высота задаёт масштаб, а центр остаётся на месте при смене пропорций.
  updated.w = original.h * ratio;
  updated.x += (original.w - updated.w) / 2;
  delete updated.strokes;
  delete updated.inkWidth;
  return updated;
}
