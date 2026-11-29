import { cellKey, singleCell, type CellRange, type TableBand, type TableEl } from './table';
import { tableTextLines } from './table-text';

const defaultBorder = '#cbd0d6';

function edges(start: number, bands: TableBand[]): number[] {
  const result = [start];
  for (const band of bands) result.push(result[result.length - 1] + band.size);
  return result;
}
export function tableLayout(t: TableEl) {
  const xs = edges(t.x, t.columns), ys = edges(t.y, t.rows);
  function rect(range: CellRange) {
    const x = xs[range.left], y = ys[range.top];
    return { x, y, w: xs[range.right + 1] - x, h: ys[range.bottom + 1] - y };
  }
  function locate(x: number, y: number) {
    const r = ys.findIndex(v => v > y) - 1, c = xs.findIndex(v => v > x) - 1;
    return r >= 0 && c >= 0 ? singleCell(r, c) : null;
  }
  return { xs, ys, rect, locate };
}

export function drawTable(ctx: CanvasRenderingContext2D, table: TableEl): void {
  const layout = tableLayout(table);
  const outer = layout.rect({ top: 0, left: 0, bottom: table.rows.length - 1, right: table.columns.length - 1 });
  const radius = Math.min(table.radius ?? 0, outer.w / 2, outer.h / 2);
  ctx.save();
  if (radius > 0) {
    ctx.beginPath();
    ctx.roundRect(outer.x, outer.y, outer.w, outer.h, radius);
    ctx.clip();
  }
  const covered = new Map<number, CellRange>();
  for (const range of table.merges) {
    for (let r = range.top; r <= range.bottom; r++) for (let c = range.left; c <= range.right; c++) covered.set(r * table.columns.length + c, range);
  }
  for (let r = 0; r < table.rows.length; r++) for (let c = 0; c < table.columns.length; c++) {
    const merged = covered.get(r * table.columns.length + c);
    if (merged && (merged.top !== r || merged.left !== c)) continue;
    const box = layout.rect(merged ?? singleCell(r, c));
    const cell = table.cells[cellKey(table, r, c)];
    ctx.fillStyle = cell?.fill || '#ffffff';
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeStyle = cell?.border || defaultBorder;
    ctx.lineWidth = 1;
    if (radius > 0) {
      const right = box.x + box.w, bottom = box.y + box.h;
      ctx.beginPath();
      if (box.y > outer.y) { ctx.moveTo(box.x, box.y); ctx.lineTo(right, box.y); }
      if (right < outer.x + outer.w) { ctx.moveTo(right, box.y); ctx.lineTo(right, bottom); }
      if (bottom < outer.y + outer.h) { ctx.moveTo(right, bottom); ctx.lineTo(box.x, bottom); }
      if (box.x > outer.x) { ctx.moveTo(box.x, bottom); ctx.lineTo(box.x, box.y); }
      ctx.stroke();
    } else ctx.strokeRect(box.x, box.y, box.w, box.h);
    if (!cell?.text) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    ctx.translate(box.x, box.y);
    if (cell.vertical) { ctx.translate(box.w, 0); ctx.rotate(Math.PI / 2); }
    const w = cell.vertical ? box.h : box.w, h = cell.vertical ? box.w : box.h;
    const size = cell.size || 16, step = size * 1.25;
    const lines = tableTextLines(cell, Math.max(1, w - 16));
    let y = cell.valign === 'bottom' ? h - lines.length * step - 8 : cell.valign === 'middle' ? (h - lines.length * step) / 2 : 8;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    for (const { width, parts } of lines) {
      let x = cell.align === 'right' ? w - 8 - width : cell.align === 'center' ? (w - width) / 2 : 8;
      for (const part of parts) {
        const background = part.background || cell.background;
        if (background) { ctx.fillStyle = background; ctx.fillRect(x, y, part.width, step); }
        ctx.font = part.font;
        ctx.fillStyle = part.color;
        ctx.fillText(part.text, x, y);
        if (part.underline) ctx.fillRect(x, y + size, part.width, Math.max(1, size / 16));
        if (part.strike) ctx.fillRect(x, y + size * .55, part.width, Math.max(1, size / 16));
        x += part.width;
      }
      y += step;
    }
    ctx.restore();
  }
  ctx.restore();

  if (radius <= 0) return;
  const lastRow = table.rows.length - 1;
  const lastColumn = table.columns.length - 1;
  const colorAt = (row: number, column: number) => {
    const merged = covered.get(row * table.columns.length + column);
    return table.cells[cellKey(table, merged?.top ?? row, merged?.left ?? column)]?.border || defaultBorder;
  };
  const left = outer.x, top = outer.y, right = left + outer.w, bottom = top + outer.h;
  let color: string | undefined;
  const useColor = (next: string, x: number, y: number) => {
    if (color === next) return;
    if (color !== undefined) ctx.stroke();
    color = next;
    ctx.strokeStyle = next;
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const corner = (row: number, column: number, x: number, y: number, quarter: number) => {
    const angle = quarter * Math.PI / 2;
    useColor(colorAt(row, column), x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
    ctx.arc(x, y, radius, angle, angle + Math.PI / 2);
  };
  // Дуги и прямые идут одним путём до смены цвета рамки.
  const side = (horizontal: boolean, fixed: number, band: number, reverse: boolean) => {
    const edges = horizontal ? layout.xs : layout.ys;
    const count = edges.length - 1;
    const min = edges[0] + radius, max = edges[count] - radius;
    for (let i = 0; i < count; i++) {
      const index = reverse ? count - 1 - i : i;
      const from = Math.max(edges[index], min), to = Math.min(edges[index + 1], max);
      if (from >= to) continue;
      const start = reverse ? to : from, end = reverse ? from : to;
      const next = horizontal ? colorAt(band, index) : colorAt(index, band);
      useColor(next, horizontal ? start : fixed, horizontal ? fixed : start);
      ctx.lineTo(horizontal ? end : fixed, horizontal ? fixed : end);
    }
  };

  ctx.save();
  ctx.lineWidth = 1;
  ctx.lineCap = 'butt';
  corner(0, 0, left + radius, top + radius, 2);
  side(true, top, 0, false);
  corner(0, lastColumn, right - radius, top + radius, 3);
  side(false, right, lastColumn, false);
  corner(lastRow, lastColumn, right - radius, bottom - radius, 0);
  side(true, bottom, lastRow, true);
  corner(lastRow, 0, left + radius, bottom - radius, 1);
  side(false, left, 0, true);
  ctx.stroke();
  ctx.restore();
}
