import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { phoneLink, phoneOrigin, phoneQr } from '../../src/calls/phone-qr';

const origin = 'https://192.168.0.2:5443';
const id = '12345678-1234-1234-1234-123456789012';
const url = origin + '/labs/calls/#call=' + id + '&join=abcdefghijklmnopqrstuvwx';

describe('Гостевой QR-код звонка', () => {
  it('на компьютере выбирает частный HTTPS-адрес, на телефоне сохраняет текущий сервер', () => {
    for (const local of ['http://127.0.0.1:5271', 'http://localhost:5271']) {
      expect(phoneOrigin(local, origin)).toBe(origin);
      for (const invalid of [
        undefined,
        'http://192.168.1.2',
        'https://192.168.1.example.org',
        'https://example.org',
        'bad',
      ]) {
        expect(phoneOrigin(local, invalid)).toBeNull();
      }
    }
    expect(phoneOrigin(origin, 'https://10.0.0.1')).toBe(origin);
  });

  it('кодирует ссылку с полями коррекции и служебными метками', () => {
    // Эталонный код прочитан независимым декодером OpenCV.
    const grid = phoneQr(url)!;
    expect(grid).toHaveLength(41);
    expect(createHash('sha256').update(grid.flat().join('')).digest('hex')).toBe(
      '2b692517800607ce614630b5caa02700a979ba60e2dbb62a83bc2fd00b51c1e6',
    );
    expect(phoneQr('a'.repeat(134))).not.toBeNull();
    expect(phoneQr('я'.repeat(68))).toBeNull();
  });

  it('передаёт временный токен только во фрагменте адреса доски', () => {
    const token = 'abcdefghijklmnopqrstuvwx';
    expect(phoneLink(token, origin)).toBe(origin + '/#phone=' + token);
    expect(phoneLink(token + '&x', origin)).toBeNull();
    for (const host of ['https://localhost', 'https://127.0.0.1', 'http://example.org']) {
      expect(phoneLink(token, host)).toBeNull();
    }
  });
});
