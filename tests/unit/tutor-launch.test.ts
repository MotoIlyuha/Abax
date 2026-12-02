import { expect, it, vi } from 'vitest';
import { launchesTutor, mountTelegram, telegramData } from '../../src/tutor-launch';
it('выбирает кабинет по адресу и окружению, сохраняет переход на доску и приглашение', () => {
  for (const url of [
    'https://a.test/tutor',
    'https://a.test/?route=tutor',
    'https://tutor.a.test/',
    'https://a.test/#tgWebAppData=signed',
  ])
    expect(launchesTutor(url)).toBe(true);
  for (const url of [
    'https://a.test/',
    'https://tutor.a.test/?route=board',
    'https://tutor.a.test/j/abc',
    'https://tutor.a.test/?route=collab',
  ])
    expect(launchesTutor(url)).toBe(false);
  expect(telegramData('https://a.test/#tgWebAppData=x%3D1%26y%3D2')).toBe('x=1&y=2');
});

it('сохраняет светлую палитру кабинета при тёмной теме Telegram', () => {
  const root = document.createElement('div');
  const events: Record<string, () => void> = {};
  const app = {
    colorScheme: 'dark',
    themeParams: { bg_color: '#111111', text_color: '#eeeeee' },
    onEvent: (name: string, fn: () => void) => { events[name] = fn; },
  };
  vi.stubGlobal('Telegram', { WebApp: app });
  try {
    mountTelegram(root, () => {});
    expect(root.style.getPropertyValue('--tu-tg-bg-color')).toBe('');
    expect(root.dataset.scheme).toBeUndefined();
    expect(events.themeChanged).toBeUndefined();
    expect(events.safeAreaChanged).toBeTypeOf('function');
  } finally { vi.unstubAllGlobals(); }
});

it('игнорирует цвета Telegram Desktop при запуске и обновлении темы', () => {
  const root = document.createElement('div');
  const original = location.href;
  const params = new URLSearchParams({
    tgWebAppData: 'signed',
    tgWebAppThemeParams: JSON.stringify({ bg_color: '#17212b', text_color: '#f5f5f5', button_color: '#5288c1' }),
  });
  history.replaceState(null, '', '#' + params);
  vi.stubGlobal('TelegramWebviewProxy', { postEvent: vi.fn() });
  try {
    mountTelegram(root, () => {});
    expect(root.style.getPropertyValue('--tu-tg-bg-color')).toBe('');
    expect(root.style.getPropertyValue('--tu-tg-text-color')).toBe('');
    expect(root.dataset.scheme).toBeUndefined();
    const bridge = window as Window & { TelegramGameProxy_receiveEvent?: (type: string, data: unknown) => void };
    bridge.TelegramGameProxy_receiveEvent?.('theme_changed', { theme_params: { bg_color: '#ffffff' } });
    expect(root.style.getPropertyValue('--tu-tg-bg-color')).toBe('');
    expect(root.style.getPropertyValue('--tu-tg-text-color')).toBe('');
    expect(root.dataset.scheme).toBeUndefined();
  } finally {
    history.replaceState(null, '', original);
    delete (window as Window & { Telegram?: unknown }).Telegram;
    delete (window as Window & { TelegramGameProxy_receiveEvent?: unknown }).TelegramGameProxy_receiveEvent;
    vi.unstubAllGlobals();
  }
});
