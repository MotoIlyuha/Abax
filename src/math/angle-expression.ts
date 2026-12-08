import limits from '../../shared/trigonometric-circle-limits.json';
import type { TrigonometricCircleUnit } from '../types';

export type AngleParseResult =
  | { ok: true; radians: number; usedPi: boolean; usedDeg: boolean }
  | { ok: false; code: 'empty' | 'syntax' | 'domain' | 'range'; message: string };

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'pi' }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'frac' }
  | { kind: 'lbrace' }
  | { kind: 'rbrace' };

const MAX_EXPR_LENGTH = 128;
const MAX_DEPTH = 16;

function normalizeInput(raw: string): { body: string; suffix: 'deg' | 'rad' | null } {
  let s = raw
    .trim()
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .replace(/[\u00b7\u22c5\u00d7]/g, '*')
    .replace(/\s+/g, '');
  let suffix: 'deg' | 'rad' | null = null;
  if (s.endsWith('^\\circ') || s.endsWith('^{\\circ}')) {
    suffix = 'deg';
    s = s.replace(/\^(?:\{\\circ\}|\\circ)$/, '');
  } else if (s.endsWith('°')) {
    suffix = 'deg';
    s = s.slice(0, -1);
  } else if (/град\.?$/i.test(s)) {
    suffix = 'deg';
    s = s.replace(/град\.?$/i, '');
  } else if (/deg$/i.test(s)) {
    suffix = 'deg';
    s = s.replace(/deg$/i, '');
  } else if (/рад\.?$/i.test(s)) {
    suffix = 'rad';
    s = s.replace(/рад\.?$/i, '');
  } else if (/rad$/i.test(s)) {
    suffix = 'rad';
    s = s.replace(/rad$/i, '');
  }
  return { body: s, suffix };
}

function tokenize(body: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i++;
      continue;
    }
    if (ch === '{') {
      tokens.push({ kind: 'lbrace' });
      i++;
      continue;
    }
    if (ch === '}') {
      tokens.push({ kind: 'rbrace' });
      i++;
      continue;
    }
    if (ch === 'π' || ch === 'Π') {
      tokens.push({ kind: 'pi' });
      i++;
      continue;
    }
    if (ch === '\\') {
      if (body.startsWith('\\pi', i) && !/[a-zA-Z]/.test(body[i + 3] ?? '')) {
        tokens.push({ kind: 'pi' });
        i += 3;
        continue;
      }
      if (body.startsWith('\\tfrac', i)) {
        tokens.push({ kind: 'frac' });
        i += 6;
        continue;
      }
      if (body.startsWith('\\frac', i)) {
        tokens.push({ kind: 'frac' });
        i += 5;
        continue;
      }
      return null;
    }
    if ((ch === 'p' || ch === 'P') && body.slice(i, i + 2).toLowerCase() === 'pi') {
      if (/[a-zA-Z]/.test(body[i + 2] ?? '')) return null;
      tokens.push({ kind: 'pi' });
      i += 2;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.' || ch === ',') {
      let j = i;
      let dots = 0;
      let digits = 0;
      while (j < body.length) {
        const c = body[j];
        if (c >= '0' && c <= '9') {
          digits++;
          j++;
        } else if (c === '.' || c === ',') {
          dots++;
          if (dots > 1) return null;
          j++;
        } else {
          break;
        }
      }
      if (!digits) return null;
      const numStr = body.slice(i, j).replace(',', '.');
      const value = Number(numStr);
      if (!Number.isFinite(value)) return null;
      tokens.push({ kind: 'num', value });
      i = j;
      continue;
    }
    return null;
  }
  return tokens;
}

function startsAtom(token: Token | undefined): boolean {
  return !!token && (token.kind === 'num' || token.kind === 'pi' || token.kind === 'lparen' || token.kind === 'frac');
}

/**
 * Безопасно разбирает числовое или математическое выражение угла (поддерживает π, дроби и °).
 * Не использует eval или Function.
 */
export function parseAngleExpression(input: string, defaultUnit: TrigonometricCircleUnit): AngleParseResult {
  if (typeof input !== 'string') {
    return { ok: false, code: 'syntax', message: 'Введите число или выражение с π' };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, code: 'empty', message: 'Введите значение угла' };
  }
  if (trimmed.length > MAX_EXPR_LENGTH) {
    return { ok: false, code: 'syntax', message: 'Выражение слишком длинное' };
  }

  const { body, suffix } = normalizeInput(trimmed);
  if (!body) {
    return { ok: false, code: 'syntax', message: 'Введите число или выражение с π' };
  }
  const tokens = tokenize(body);
  if (!tokens || tokens.length === 0) {
    return { ok: false, code: 'syntax', message: 'Некорректное выражение угла' };
  }

  const usedPi = tokens.some((t) => t.kind === 'pi');
  let pos = 0;
  let depth = 0;
  let divZero = false;

  function peek(): Token | undefined {
    return tokens![pos];
  }
  function next(): Token | undefined {
    return tokens![pos++];
  }

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      const t = peek();
      if (t?.kind === 'op' && (t.value === '+' || t.value === '-')) {
        next();
        const right = parseTerm();
        if (right === null) return null;
        left = t.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parseUnary();
    if (left === null) return null;
    while (true) {
      const t = peek();
      if (t?.kind === 'op' && (t.value === '*' || t.value === '/')) {
        next();
        const right = parseUnary();
        if (right === null) return null;
        if (t.value === '/') {
          if (Math.abs(right) < 1e-15) {
            divZero = true;
            return null;
          }
          left = left / right;
        } else {
          left = left * right;
        }
      } else if (startsAtom(t)) {
        // Неявное умножение: 3π, 2(π/3), (π/6)2
        const right = parseUnary();
        if (right === null) return null;
        left = left * right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary(): number | null {
    const t = peek();
    if (t?.kind === 'op' && (t.value === '+' || t.value === '-')) {
      next();
      if (++depth > MAX_DEPTH) return null;
      const val = parseUnary();
      depth--;
      if (val === null) return null;
      return t.value === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parseBraced(): number | null {
    if (next()?.kind !== 'lbrace') return null;
    if (++depth > MAX_DEPTH) return null;
    const val = parseExpr();
    depth--;
    if (val === null || next()?.kind !== 'rbrace') return null;
    return val;
  }

  function parsePrimary(): number | null {
    const t = peek();
    if (!t) return null;
    if (t.kind === 'num') {
      next();
      return t.value;
    }
    if (t.kind === 'pi') {
      next();
      return Math.PI;
    }
    if (t.kind === 'lparen') {
      next();
      if (++depth > MAX_DEPTH) return null;
      const val = parseExpr();
      depth--;
      if (val === null || next()?.kind !== 'rparen') return null;
      return val;
    }
    if (t.kind === 'frac') {
      next();
      const num = parseBraced();
      if (num === null) return null;
      const den = parseBraced();
      if (den === null) return null;
      if (Math.abs(den) < 1e-15) {
        divZero = true;
        return null;
      }
      return num / den;
    }
    return null;
  }

  const rawValue = parseExpr();
  if (divZero) {
    return { ok: false, code: 'domain', message: 'Деление на ноль недопустимо' };
  }
  if (rawValue === null || pos !== tokens.length || !Number.isFinite(rawValue)) {
    return { ok: false, code: 'syntax', message: 'Проверьте запись угла (например, 3π/4 или 45)' };
  }

  const usedDeg = suffix === 'deg' || (suffix === null && !usedPi && defaultUnit === 'deg');
  let radians = usedDeg ? (rawValue * Math.PI) / 180 : rawValue;
  if (!Number.isFinite(radians)) {
    return { ok: false, code: 'range', message: 'Значение угла вне допустимых границ' };
  }
  if (Math.abs(radians) < 1e-14) radians = 0;

  // Привязываем к точному кратному π/12, если ошибка только от плавающей точки
  const twelfths = Math.round(radians / (Math.PI / 12));
  if (Math.abs(radians - twelfths * (Math.PI / 12)) < 1e-12) {
    radians = twelfths === 0 ? 0 : twelfths * (Math.PI / 12);
  }

  const [minAngle, maxAngle] = limits.angle;
  if (radians < minAngle || radians > maxAngle) {
    return { ok: false, code: 'range', message: 'Угол выходит за допустимые пределы' };
  }

  return { ok: true, radians, usedPi, usedDeg };
}
