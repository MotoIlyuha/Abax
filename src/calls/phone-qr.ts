// QR версии 6-L в байтовом режиме: 2 блока по 68 байт данных и 18 байт коррекции.
// Для локальной ссылки с UUID и токеном хватает 134 байт. Маска 0, формат L/0.
const size = 41;

function multiply(a: number, b: number): number {
  let result = 0;
  while (b) {
    if (b & 1) result ^= a;
    a <<= 1;
    if (a & 256) a ^= 0x11d;
    b >>= 1;
  }
  return result;
}

// Остаток от деления на порождающий полином Рида-Соломона в поле GF(256).
function withParity(block: number[]): number[] {
  let generator = [1];
  for (let i = 0, root = 1; i < 18; i++, root = multiply(root, 2)) {
    const next = [...generator, 0];
    generator.forEach((v, j) => {
      next[j + 1] ^= multiply(v, root);
    });
    generator = next;
  }
  const work = [...block, ...Array<number>(18).fill(0)];
  for (let i = 0; i < block.length; i++) {
    const factor = work[i];
    generator.forEach((v, j) => {
      work[i + j] ^= multiply(v, factor);
    });
  }
  return block.concat(work.slice(block.length));
}

export function phoneQr(text: string): number[][] | null {
  const bytes = new TextEncoder().encode(text);
  if (!bytes.length || bytes.length > 134) return null;
  // 4 бита режима, 8 бит длины, текст и 4 нулевых бита завершения.
  const data = [0x40 | (bytes.length >> 4)];
  let tail = bytes.length & 15;
  for (const byte of bytes) {
    data.push((tail << 4) | (byte >> 4));
    tail = byte & 15;
  }
  data.push(tail << 4);
  for (let i = 0; data.length < 136; i++) data.push(i % 2 ? 0x11 : 0xec);
  const a = withParity(data.slice(0, 68));
  const b = withParity(data.slice(68));
  const stream = a.flatMap((v, i) => [v, b[i]]);

  const grid = Array.from({ length: size }, () => Array<number>(size).fill(-1));
  for (let i = 0; i < size; i++) grid[i][6] = grid[6][i] = 1 - (i % 2);
  // Три поисковых квадрата с разделителями и один выравнивающий.
  for (const [x, y] of [
    [3, 3],
    [37, 3],
    [3, 37],
    [34, 34],
  ]) {
    const small = x === 34;
    const r = small ? 2 : 4;
    for (let j = -r; j <= r; j++)
      for (let i = -r; i <= r; i++) {
        if (x + i < 0 || y + j < 0 || x + i >= size || y + j >= size) continue;
        const d = Math.max(Math.abs(i), Math.abs(j));
        grid[y + j][x + i] = Number(small ? d !== 1 : d !== 2 && d !== 4);
      }
  }
  for (let i = 0; i < 15; i++) {
    const bit = (0x77c4 >> i) & 1;
    if (i < 8) grid[i < 6 ? i : i + 1][8] = bit;
    else grid[8][i === 8 ? 7 : 14 - i] = bit;
    if (i < 8) grid[8][size - 1 - i] = bit;
    else grid[size - 15 + i][8] = bit;
  }
  grid[size - 8][8] = 1;
  // Заполняем пары столбцов от правого нижнего угла, обходя служебные модули.
  let index = 0,
    up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let row = 0; row < size; row++) {
      const y = up ? size - 1 - row : row;
      for (const x of [right, right - 1]) {
        if (grid[y][x] !== -1) continue;
        const bit = ((stream[index >> 3] ?? 0) >> (7 - (index % 8))) & 1;
        grid[y][x] = bit ^ Number((x + y) % 2 === 0);
        index++;
      }
    }
    up = !up;
  }
  return grid;
}

// В dev-сборке адрес телефона задаёт локальный запуск, а не параметры ссылки.
export function phoneOrigin(origin: string, configured?: string): string | null {
  try {
    const page = new URL(origin);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(page.hostname);
    if (!local) return page.protocol === 'https:' ? page.origin : null;
    if (!configured) return null;
    const target = new URL(configured);
    if (target.protocol !== 'https:' || target.href !== target.origin + '/') return null;
    // Только адреса домашних сетей. Не передаём приглашение внешним узлам.
    return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(target.hostname) &&
      /^\d+\.\d+\.\d+\.\d+$/.test(target.hostname)
      ? target.origin
      : null;
  } catch {
    return null;
  }
}

export function phoneLink(token: string, origin: string): string | null {
  const url = new URL(origin);
  if (
    url.protocol !== 'https:' ||
    /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(url.hostname) ||
    !/^[\w-]{24}$/.test(token)
  )
    return null;
  return url.origin + '/#phone=' + token;
}

export function phoneCanvas(grid: number[][]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'QR-код для подключения телефона к звонку');
  const scale = 4;
  canvas.width = canvas.height = (size + 8) * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  grid.forEach((row, y) =>
    row.forEach((bit, x) => {
      if (bit) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
    }),
  );
  return canvas;
}
