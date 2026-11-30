/** Проверка полезной нагрузки формулы для хаба Electron. Паритет с sanitizeElement покрыт тестом. */
function validMathElement(el) {
  if (![el.x, el.y, el.w, el.h].every(Number.isFinite) || el.w <= 0 || el.h <= 0) return false;
  if (typeof el.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(el.color)) return false;
  if (typeof el.latex !== 'string' || !el.latex.trim() || el.latex.length > 4096) return false;
  if (typeof el.math !== 'string' || !el.math || el.math.length > 65536) return false;
  if (el.source === 'keyboard' || (el.source === 'handwritten' && el.strokes === undefined)) return true;
  if (el.source !== 'handwritten' || !Array.isArray(el.strokes) || !el.strokes.length || el.strokes.length > 256) return false;
  let count = 0;
  return el.strokes.every((stroke) =>
    Array.isArray(stroke) && stroke.length && (count += stroke.length) <= 8192 &&
    stroke.every(p => p && Number.isFinite(p.x) && Math.abs(p.x) <= 1e5 && Number.isFinite(p.y) && Math.abs(p.y) <= 1e5 &&
      Number.isFinite(p.p) && p.p >= 0 && p.p <= 1));
}

module.exports = { validMathElement };
