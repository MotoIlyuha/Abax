import { expect, it, vi } from 'vitest';
import { cellKey, createTable, mergeCells } from '../../src/table';
import { drawTable } from '../../src/table-layout';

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
