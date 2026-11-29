import { singleCell, type CellRange, type TableBand, type TableEl } from './model';

function edges(start: number, bands: TableBand[]): number[] {
  const result = [start];
  for (const band of bands) result.push(result[result.length - 1] + band.size);
  return result;
}
export function tableLayout(t: TableEl) {
  const xs = edges(t.x, t.columns),
    ys = edges(t.y, t.rows);
  function rect(range: CellRange) {
    const x = xs[range.left],
      y = ys[range.top];
    return { x, y, w: xs[range.right + 1] - x, h: ys[range.bottom + 1] - y };
  }
  function locate(x: number, y: number) {
    const r = ys.findIndex((v) => v > y) - 1,
      c = xs.findIndex((v) => v > x) - 1;
    return r >= 0 && c >= 0 ? singleCell(r, c) : null;
  }
  return { xs, ys, rect, locate };
}
