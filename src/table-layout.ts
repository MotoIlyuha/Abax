import { cellKey, singleCell, type CellRange, type TableBand, type TableEl } from './table';
import { wrapText } from './geom';
import { styledSegments } from './text-runs';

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
  ctx.save();
  if (table.radius) {
    ctx.beginPath();
    ctx.roundRect(outer.x, outer.y, outer.w, outer.h, table.radius);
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
    ctx.strokeStyle = cell?.border || '#cbd0d6';
    ctx.lineWidth = 1;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    if (!cell?.text) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    ctx.translate(box.x, box.y);
    if (cell.vertical) { ctx.translate(box.w, 0); ctx.rotate(Math.PI / 2); }
    const w = cell.vertical ? box.h : box.w, h = cell.vertical ? box.w : box.h;
    const size = cell.size || 16, step = size * 1.25;
    const lines = wrapText(cell.text, size, Math.max(1, w - 16), cell.bold, cell.italic);
    let y = cell.valign === 'bottom' ? h - lines.length * step - 8 : cell.valign === 'middle' ? (h - lines.length * step) / 2 : 8;
    let offset = 0;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    for (const [index, line] of lines.entries()) {
      const start = cell.text.indexOf(line, offset);
      const segments = styledSegments({ ...cell, color: cell.color || '#20242a' }, start, start + line.length);
      const parts = segments.map(s => {
        const font = (s.style.italic ? 'italic ' : '') + (s.style.bold ? 'bold ' : '') + size + 'px ' + (cell.font || 'sans-serif');
        ctx.font = font;
        const text = cell.text.slice(s.from, s.to);
        return { ...s.style, font, text, width: ctx.measureText(text).width };
      });
      const prefix = cell.list === 'number' ? String(index + 1) + '. ' : cell.list === 'bullet' ? '• ' : '';
      const prefixWidth = ctx.measureText(prefix).width;
      const width = parts.reduce((n, p) => n + p.width, prefixWidth);
      let x = cell.align === 'right' ? w - 8 - width : cell.align === 'center' ? (w - width) / 2 : 8;
      if (prefix) { ctx.fillStyle = cell.color || '#20242a'; ctx.fillText(prefix, x, y); x += prefixWidth; }
      for (const part of parts) {
        const background = part.background || cell.background;
        if (background) { ctx.fillStyle = background; ctx.fillRect(x, y, part.width, step); }
        ctx.font = part.font;
        ctx.fillStyle = part.color;
        ctx.fillText(part.text, x, y);
        x += part.width;
      }
      offset = start + line.length;
      y += step;
    }
    ctx.restore();
  }
  ctx.restore();
}
