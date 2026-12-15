import test from 'node:test';
import assert from 'node:assert/strict';
import { wifiConfig } from './livekit-wifi.mjs';

test('После смены адреса LiveKit выбирает только указанный адаптер', () => {
  const interfaces = { vpn: [{ address: '10.0.0.8' }], wlan: [{ address: '192.168.1.2' }, { address: '::1' }] };
  assert.match(wifiConfig('wlan', interfaces), /192\.168\.1\.2\/32/);
  interfaces.wlan[0].address = '172.16.0.2';
  const next = wifiConfig('wlan', interfaces);
  assert.match(next, /172\.16\.0\.2\/32/);
  assert.doesNotMatch(next, /10\.0\.0\.8|192\.168\.1\.2/);
});

test('Отсутствие единственного адреса не разрешает слушать все интерфейсы', () => {
  for (const rows of [[], [{ address: '127.0.0.1' }], [{ address: '10.1.0.2' }, { address: '10.1.0.3' }]]) {
    assert.throws(() => wifiConfig('wlan', { wlan: rows }));
  }
  assert.throws(() => wifiConfig('missing', {}));
});
