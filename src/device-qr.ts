// QR Model 2, версия 5-L. Один блок из 108 байтов данных и 26 проверочных байтов.
// Адрес входа содержит только ASCII. На длинных адресах доступен ручной ввод.
export function deviceMatrix(url: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(url);
  if (bytes.length > 106) return null;
  const data = [64 | (bytes.length >> 4)];
  let tail = bytes.length << 4;
  for (const b of bytes) {
    data.push((tail & 240) | (b >> 4));
    tail = b << 4;
  }
  data.push(tail & 240);
  for (let i = 0; data.length < 108; i++) data.push(i % 2 ? 17 : 236);
  function mul(a: number, b: number) {
    let value = 0;
    while (b) {
      if (b & 1) value ^= a;
      a = (a << 1) ^ (a & 128 ? 285 : 0);
      b >>= 1;
    }
    return value;
  }
  let poly = [1],
    root = 1;
  for (let i = 0; i < 26; i++) {
    const next = [...poly, 0];
    poly.forEach((v, j) => (next[j + 1] ^= mul(v, root)));
    poly = next;
    root = mul(root, 2);
  }
  const block = [...data, ...Array<number>(26).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const c = block[i];
    poly.forEach((v, j) => (block[i + j] ^= mul(c, v)));
  }
  data.push(...block.slice(108));
  const size = 37;
  const grid = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  for (let i = 0; i < size; i++) grid[i][6] = grid[6][i] = i % 2 === 0;
  for (const [x, y] of [
    [3, 3],
    [33, 3],
    [3, 33],
    [30, 30],
  ]) {
    const small = x === 30;
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++) {
        const d = Math.max(Math.abs(i), Math.abs(j));
        if (grid[y + i]?.[x + j] === undefined || (small && d > 2)) continue;
        grid[y + i][x + j] = small ? d !== 1 : d !== 2 && d !== 4;
      }
  }
  // Формат L, маска 0.
  for (let i = 0; i < 15; i++) {
    const bit = !!(0x77c4 & (1 << i));
    if (i < 8) grid[i < 6 ? i : i + 1][8] = bit;
    else grid[8][i === 8 ? 7 : 14 - i] = bit;
    if (i < 8) grid[8][36 - i] = bit;
    else grid[22 + i][8] = bit;
  }
  grid[29][8] = true;
  let index = 0,
    up = true;
  for (let right = 36; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let row = 0; row < size; row++) {
      const y = up ? 36 - row : row;
      for (let x = right; x >= right - 1; x--) {
        if (grid[y][x] !== null) continue;
        const bit = !!(data[index >> 3] & (128 >> (index % 8)));
        grid[y][x] = bit !== ((x + y) % 2 === 0);
        index++;
      }
    }
    up = !up;
  }
  return grid.map((row) => row.map(Boolean));
}
export function deviceQr(url: string) {
  const grid = deviceMatrix(url);
  if (!grid) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 360;
  canvas.setAttribute('aria-label', 'QR-код для входа');
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 360, 360);
  ctx.fillStyle = 'black';
  grid.forEach((row, y) =>
    row.forEach((bit, x) => {
      if (bit) ctx.fillRect((x + 4) * 8, (y + 4) * 8, 8, 8);
    }),
  );
  return canvas;
}
