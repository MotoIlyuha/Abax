import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { cellKey, changeCells, createTable, insertBand, singleCell } from '../../src/tables/model';
import { applyBoardPatch, diffElements } from '../../src/delta';
import { guardPatch } from '../../src/element-guard';
import type { Page } from '../../src/types';

const cjs = createRequire(import.meta.url)('../../electron/room-guard.cjs');
it.each([guardPatch, cjs.guardPatch as typeof guardPatch])('сохраняет одновременные правки при вставке строки и проверяет авторство', guard => {
  let seq = 0;
  const id = () => String(++seq);
  const t = createTable('table',0,0,id);
  const page: Page = { id:'p',name:'Доска',grid:'none',elements:[t] };
  const edit = (r: number, c: number, text: string) => changeCells(t,singleCell(r,c),() => ({text}));
  const a = insertBand(edit(0,0,'Первый'),'rows',0,id());
  const b = edit(1,0,'Второй');
  let current = page;
  const send = (el: typeof t, protect = false) => {
    const patch = { t:'patch' as const,pageId:'p',rev:1,ops:diffElements([t],[el]) };
    const result = guard(current,patch,{privileged:false,principal:'u:b',protect});
    current = applyBoardPatch(current,result.patch);
    return result.refused.ids;
  };
  send(a); send(b);
  const merged = current.elements[0] as typeof t;
  expect(merged.rows.map(b => b.id)).toEqual(a.rows.map(b => b.id));
  expect(merged.cells[cellKey(merged,1,0)].text).toBe('Первый');
  expect(merged.cells[cellKey(merged,2,0)].text).toBe('Второй');
  send(edit(1,0,'Последний'));
  expect((current.elements[0] as typeof t).cells[cellKey(t,1,0)].text).toBe('Последний');
  expect(send(edit(0,1,'Чужая правка'),true)).toEqual(['table']);
});
