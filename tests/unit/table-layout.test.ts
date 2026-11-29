import { expect, it, vi } from 'vitest';
import { cellKey, createTable, mergeCells } from '../../src/tables/model';
import { drawTable } from '../../src/tables/render';
import { tableLayout } from '../../src/tables/geometry';

it('рассчитывает координаты и определяет ячейку без зависимости от Canvas', () => {
  let id = 0;
  const table = createTable('table', 10, 20, () => String(++id), 2, 2);
  table.columns[0].size = 100;
  table.rows[1].size = 80;
  const layout = tableLayout(table);
  expect(layout.rect({ top: 0, left: 0, bottom: 1, right: 1 })).toEqual({ x: 10, y: 20, w: 340, h: 140 });
  expect(layout.locate(110, 80)).toEqual({ top: 1, bottom: 1, left: 1, right: 1 });
  expect(layout.locate(350, 160)).toBeNull();
});

it('рисует дуги рамками четырёх угловых ячеек с учётом объединений', () => {
  let id = 0;
  const table = mergeCells(createTable('table', 0, 0, () => String(++id)), {
    top: 0, left: 1, bottom: 1, right: 2,
  });
  table.radius = 50;
  table.cells[cellKey(table, 0, 0)] = { text: '', border: '#dd0000' };
  table.cells[cellKey(table, 0, 1)] = { text: '', border: '#00dd00' };
  table.cells[cellKey(table, 2, 2)] = { text: '', border: '#0000dd' };
  const paths: { color: string; commands: string[] }[] = [];
  let commands: string[] = [];
  const ctx = {
    strokeStyle: '', save: vi.fn(), restore: vi.fn(), beginPath() { commands = []; }, roundRect: vi.fn(),
    clip: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo() { commands.push('line'); },
    arc: vi.fn((..._args: number[]) => { commands.push('arc'); }),
    stroke() { paths.push({ color: this.strokeStyle, commands }); },
  };
  drawTable(ctx as unknown as CanvasRenderingContext2D, table);
  const corners = paths.filter(path => path.commands.includes('arc'));
  expect(corners.map(path => path.color)).toEqual(['#dd0000', '#00dd00', '#0000dd', '#cbd0d6']);
  expect(corners.every(path => path.commands.includes('line'))).toBe(true);
  expect(ctx.arc.mock.calls.map(call => call.slice(0, 3))).toEqual([
    [50, 50, 50], [670, 50, 50], [670, 130, 50], [50, 130, 50],
  ]);
});
