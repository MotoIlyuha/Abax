import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHandWaves } from '../../src/calls/hand-wave';
import { menuMotion } from '../../src/menu-motion';

vi.mock('../../src/menu-motion', () => ({ menuMotion: vi.fn(() => 'normal') }));

const hand = (identity: string, raisedAt: number) => ({ identity, displayName: identity, raisedAt });
const a = hand('a', 1000),
  b = hand('b', 1100),
  c = hand('c', 1200);
const large = () => document.querySelectorAll('.bc-wave').length;
const marked = (id: string) => !!document.querySelector('#' + id + ' .ua-wave-landed');
let waves: ReturnType<typeof createHandWaves>;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="a"></div><div id="b"></div><div id="c"></div>';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 20, 20));
  vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLImageElement) {
    this.dispatchEvent(new Event('load'));
  });
  waves = createHandWaves((id) => document.getElementById(id));
});
afterEach(() => {
  waves.sync([], null, false);
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

it('участники сразу видят только значки с классом для подпрыгивания', async () => {
  waves.sync([a, b], 'room', false);
  expect(large()).toBe(0);
  expect(marked('a') && marked('b')).toBe(true);
  await expect(waves.landed('a')).resolves.toBe(true);
});

it('у ведущего показы идут по времени поднятия без наложения даже во время перелёта', async () => {
  waves.sync([b, a], 'room', true);
  const first = waves.landed('a');
  waves.sync([a, b], 'room', true);
  expect(waves.landed('a')).toBe(first);
  expect(large()).toBe(1);
  await vi.advanceTimersByTimeAsync(2300);
  expect(large()).toBe(1);
  expect(marked('a') || marked('b')).toBe(false);
  await vi.advanceTimersByTimeAsync(500);
  expect(marked('a')).toBe(true);
  expect(marked('b')).toBe(false);
  expect(large()).toBe(1);
  await vi.advanceTimersByTimeAsync(2800);
  expect(large()).toBe(0);
  expect(marked('b')).toBe(true);
});

it('отменяет текущий и ожидающий показы без устаревших уведомлений', async () => {
  waves.sync([a, b, c], 'room', true);
  const first = waves.landed('a'),
    second = waves.landed('b');
  waves.sync([c], 'room', true);
  await expect(first).resolves.toBe(false);
  await expect(second).resolves.toBe(false);
  expect(large()).toBe(1);
  await vi.advanceTimersByTimeAsync(2800);
  expect(marked('c')).toBe(true);
  expect(large()).toBe(0);
});

it('повтор через 14999 мс даёт значок без показа, ровно через 15000 мс показ доступен', async () => {
  waves.sync([a], 'room', true);
  waves.sync([], 'room', true);
  waves.sync([hand('a', 15999)], 'room', true);
  expect(marked('a')).toBe(true);
  expect(large()).toBe(0);
  await expect(waves.landed('a')).resolves.toBe(true);
  waves.sync([hand('a', 15999), hand('b', 16000)], 'room', true);
  expect(large()).toBe(1);
  expect(marked('b')).toBe(false);
  waves.sync([hand('a', 30999)], 'room', true);
  expect(large()).toBe(1);
  expect(marked('a')).toBe(false);
});

it('новый звонок не наследует очередь и ограничение предыдущего', async () => {
  waves.sync([a, b], 'room', true);
  const waiting = waves.landed('b');
  waves.sync([hand('a', 2000)], 'next', true);
  await expect(waiting).resolves.toBe(false);
  expect(large()).toBe(1);
  expect(marked('a')).toBe(false);
});

it('при потере роли ведущего остаются только значки', () => {
  waves.sync([a, b], 'room', true);
  waves.sync([a, b], 'room', false);
  expect(large()).toBe(0);
  expect(marked('a') && marked('b')).toBe(true);
});

it('при выключенных анимациях не задерживает значки', async () => {
  vi.mocked(menuMotion).mockReturnValueOnce('off').mockReturnValueOnce('off');
  waves.sync([a, b], 'room', true);
  await vi.advanceTimersByTimeAsync(0);
  expect(large()).toBe(0);
  expect(marked('a') && marked('b')).toBe(true);
});
