import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures';
import { cellKey, type TableEl } from '../src/table';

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
  await page.getByRole('button',{name:'Цвет ячеек и текста'}).click();
  await page.getByRole('button',{name:'#ffdc4a',exact:true}).click();
  await board.dblclick({x:300,y:285});
  await page.keyboard.insertText('Красный текст');
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+Shift+ArrowRight');
  await page.getByRole('button',{name:'Цвет ячеек и текста'}).click();
  await page.locator('.table-popup').getByRole('button',{name:'Текст',exact:true}).click();
  await page.getByRole('button',{name:'#bd0a0a',exact:true}).click();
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

test('ручки строк и столбцов перемещают таблицу, а клик выделяет диапазон', async ({board,page}) => {
  await board.tool('j');
  await board.click({x:260,y:260});
  const read = async () => (await board.elements())[0] as TableEl;
  for (const name of ['Выделить строки','Выделить столбцы','Выделить таблицу']) {
    const handle = page.getByRole('button',{name,exact:true});
    const before = await read();
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width/2+30,box.y+box.height/2+20,{steps:5});
    await page.mouse.up();
    expect((await read()).x).toBeCloseTo(before.x+30);
    expect((await read()).y).toBeCloseTo(before.y+20);
    await expect(page.locator('.table-range')).toBeVisible();
  }
  await page.getByRole('button',{name:'Выделить строки',exact:true}).click();
  const range = (await page.locator('.table-range').boundingBox())!;
  expect(range.width).toBeCloseTo(720);
  await page.getByRole('button',{name:'Выделить таблицу',exact:true}).click();
  await expect(page.locator('.table-range')).toBeHidden();
});
