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
