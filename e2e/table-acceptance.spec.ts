import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures';
import { cellKey, type TableEl } from '../src/tables/model';

for (const percent of [50, 100, 200]) {
  test('попадание, вставка с четырёх сторон и перенос при масштабе ' + percent + '%', async ({board,page}) => {
    await page.locator('#zoom-label').click();
    await page.locator('[data-zoom="' + percent + '"]').click();
    await board.settleCamera();
    const cam = (await board.state()).camera;
    expect(cam.zoom).toBeCloseTo(percent / 100);
    const x = cam.x + 220/cam.zoom, y = cam.y + 275/cam.zoom;
    await page.locator('[data-tool="table"]').click();
    await board.click({ x, y });
    await board.click({x:x+270,y:y+85});
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Образец');
    await page.keyboard.press('Tab');
    const read = async () => (await board.elements())[0] as TableEl;
    const before = await read();
    expect(before.cells[cellKey(before,1,1)].text).toBe('Образец');
    await board.click({x:x+30,y:y+30});
    for (const name of ['Вставить строку выше','Вставить строку ниже','Вставить столбец слева','Вставить столбец справа']) {
      await page.getByRole('button',{name,exact:true}).click();
    }
    const grown = await read();
    expect(grown.rows).toHaveLength(5);
    expect(grown.columns).toHaveLength(5);
    const grip = (await page.getByRole('button',{name:'Выделить таблицу',exact:true}).boundingBox())!;
    await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
    await page.mouse.down();
    await page.mouse.move(grip.x+grip.width/2+45,grip.y+grip.height/2+60,{steps:5});
    await page.mouse.up();
    expect((await read()).x).toBeCloseTo(grown.x+45/cam.zoom);
    expect((await read()).y).toBeCloseTo(grown.y+60/cam.zoom);
  });
}

test('выделение фрагмента, сохранение, PNG и очистка диапазона с повтором', async ({board,page}) => {
  await board.tool('j');
  await board.click({x:260,y:260});
  await page.getByRole('button',{name:'Цвет ячеек, рамки и текста'}).click();
  await page.locator('.ctx-panel[data-kind=style] .ctx-all-colors [data-c="#ffdc4a"]').click();
  await page.keyboard.press('Escape');
  await board.dblclick({x:300,y:285});
  await page.keyboard.insertText('Красный текст');
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+Shift+ArrowRight');
  await page.getByRole('button',{name:'Цвет ячеек, рамки и текста'}).click();
  await page.locator('.ctx-panel[data-kind=style]').getByRole('tab',{name:'Текст',exact:true}).click();
  await page.locator('.ctx-panel[data-kind=style] .ctx-all-colors [data-c="#bd0a0a"]').click();
  await page.locator('.table-editor').press('Tab');
  const read = async () => (await board.elements())[0] as TableEl;
  const t = await read(), firstKey = cellKey(t,0,0);
  expect(t.cells[firstKey].runs?.[0]).toMatchObject({color:'#bd0a0a'});
  await page.keyboard.press('Control+s');
  await page.reload();
  await board.ready();
  expect((await read()).cells).toEqual(t.cells);
  const [dl] = await Promise.all([page.waitForEvent('download'),board.exportPng()]);
  const bytes = await readFile((await dl.path())!);
  const colors = await page.evaluate(async data => {
    const img = await createImageBitmap(new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], {type:'image/png'}));
    const canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img,0,0);
    const pixels = ctx.getImageData(0,0,img.width,img.height).data;
    let fill = 0, red = 0;
    for(let i=0;i<pixels.length;i+=4) {
      if(pixels[i]===255 && pixels[i+1]===220 && pixels[i+2]===74) fill++;
      if(pixels[i]===189 && pixels[i+1]===10 && pixels[i+2]===10) red++;
    }
    return {fill,red};
  },bytes.toString('base64'));
  expect(colors.fill).toBeGreaterThan(100);
  expect(colors.red).toBeGreaterThan(0);
  await board.tool('v');
  await board.click({x:300,y:285});
  await page.keyboard.press('Delete');
  expect((await read()).cells[firstKey]).toMatchObject({fill:'#ffdc4a',text:''});
  await page.keyboard.press('Control+z');
  expect((await read()).cells).toEqual(t.cells);
  await page.keyboard.press('Control+y');
  expect((await read()).cells[firstKey].text).toBe('');
});


test('ручки перемещают строки и столбцы внутри таблицы и сохраняют клик', async ({board,page}) => {
  await board.tool('j');
  await board.click({x:200,y:250});
  const read = async () => (await board.elements())[0] as TableEl;
  const before = await read();
  for (const [name, dx, dy] of [['Выделить строки', 0, 160], ['Выделить столбцы', 650, 0]] as const) {
    await board.click({x:230,y:280});
    const box = (await page.getByRole('button',{name,exact:true}).boundingBox())!;
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width/2+dx,box.y+box.height/2+dy,{steps:8});
    await expect(page.locator('.table-drop-line')).toBeVisible();
    const preview = page.locator('.table-drag-preview');
    await expect(preview).toBeVisible();
    const previewBox = (await preview.boundingBox())!;
    expect(previewBox.x).toBeCloseTo(box.x + box.width / 2 + dx + 14);
    expect(previewBox.y).toBeCloseTo(box.y + box.height / 2 + dy + 14);
    await page.mouse.up();
    await expect(preview).toBeHidden();
    const current = await read();
    expect(current.x).toBe(before.x);
    expect(current.y).toBe(before.y);
  }
  const moved = await read();
  expect(moved.rows.map(b => b.id)).toEqual([before.rows[1].id,before.rows[2].id,before.rows[0].id]);
  expect(moved.columns.map(b => b.id)).toEqual([before.columns[1].id,before.columns[2].id,before.columns[0].id]);
  await page.keyboard.press('Control+z');
  expect((await read()).columns).toEqual(before.columns);
  await page.keyboard.press('Control+z');
  expect((await read()).rows).toEqual(before.rows);
  await board.click({x:230,y:280});
  await page.getByRole('button',{name:'Выделить строки',exact:true}).click();
  expect((await page.locator('.table-range').boundingBox())!.width).toBeCloseTo(720);
  await page.getByRole('button',{name:'Выделить таблицу',exact:true}).click();
  await expect(page.locator('.table-range')).toBeVisible();
  const full = (await page.locator('.table-range').boundingBox())!;
  expect(full.width).toBeCloseTo(720);
  expect(full.height).toBeCloseTo(180);
  await expect(page.locator('#quick-menu').getByRole('button', { name: 'Удалить таблицу', exact: true })).toBeVisible();
});
