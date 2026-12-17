import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  avatarTipActive,
  avatarTipLeave,
  avatarTipOver,
  buildAvatarStatuses,
  buildCallButtonTooltip,
  resetAvatarTooltip,
  setAvatarTooltip,
  type AvatarTooltipData,
} from '../../src/avatar-tooltip';
import { initTooltips } from '../../src/tooltip';

const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

function setMode(mode: 'off' | 'normal' | 'enhanced'): void {
  document.body.classList.toggle('no-ui-anim', mode === 'off');
  document.body.classList.toggle('no-motion', mode !== 'enhanced');
}

function makeAvatar(left: number, top: number, data: AvatarTooltipData): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'user-avatar presence-avatar';
  b.title = data.name;
  b.getBoundingClientRect = () =>
    ({
      left,
      top,
      width: 42,
      height: 42,
      right: left + 42,
      bottom: top + 42,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
  setAvatarTooltip(b, data);
  document.body.appendChild(b);
  return b;
}

function over(el: Element): void {
  const e = new MouseEvent('pointerover', { bubbles: true });
  Object.defineProperty(e, 'pointerType', { value: 'mouse' });
  el.dispatchEvent(e);
}

function out(el: Element, to: Element | null): void {
  const e = new MouseEvent('pointerout', { bubbles: true, relatedTarget: to });
  Object.defineProperty(e, 'pointerType', { value: 'mouse' });
  el.dispatchEvent(e);
}

const tip = () => document.getElementById('avatar-tip') as HTMLDivElement | null;
const plainTip = () => document.getElementById('tooltip') as HTMLDivElement | null;

beforeAll(() => initTooltips());

beforeEach(() => {
  setMode('enhanced');
  resetAvatarTooltip();
});

afterEach(() => {
  resetAvatarTooltip();
  document.body.textContent = '';
  setMode('enhanced');
  vi.useRealTimers();
});

describe('buildAvatarStatuses', () => {
  it('собирает статусы с иконками и тонами в предсказуемом порядке', () => {
    const list = buildAvatarStatuses({
      self: false,
      pageName: 'Алгебра',
      away: true,
      raisedHand: true,
      speaking: true,
      connection: 'excellent',
      cursorHidden: true,
    });
    expect(list.map((s) => [s.id, s.text, s.tone])).toEqual([
      ['page', 'Страница «Алгебра»', 'neutral'],
      ['away', 'Отошёл', 'away'],
      ['hand', 'Рука поднята', 'hand'],
      ['speaking', 'Говорит', 'ok'],
      ['connection', 'Отличная связь', 'ok'],
      ['cursor-hidden', 'Курсор скрыт', 'muted'],
    ]);
    for (const s of list) expect(s.icon).toContain('<svg');
  });

  it('скрытая страница заменяет название страницы, а для self страница не выводится', () => {
    const hidden = buildAvatarStatuses({ pageName: 'Секрет', hiddenPage: true });
    expect(hidden.map((s) => s.text)).toEqual(['На скрытой странице']);

    const selfList = buildAvatarStatuses({ self: true, pageName: 'Страница 1', connection: 'poor' });
    expect(selfList.map((s) => [s.id, s.text, s.tone])).toEqual([['connection', 'Слабая связь', 'warn']]);

    expect(buildAvatarStatuses({ self: true, connection: 'unknown' })).toEqual([]);
  });
});

describe('buildCallButtonTooltip', () => {
  it('собирает бейдж «Звонки» с количеством участников и качеством связи', () => {
    const idle = buildCallButtonTooltip({});
    expect(idle.name).toBe('Звонки');
    expect(idle.statuses).toEqual([]);

    const active = buildCallButtonTooltip({ count: 3, quality: 'excellent', showQuality: true });
    expect(active.name).toBe('Звонки');
    expect(active.bg).toBe('#3273f5');
    expect(active.statuses.map((s) => [s.id, s.text, s.tone])).toEqual([
      ['participants', 'Участников: 3', 'neutral'],
      ['connection', 'Отличная связь', 'ok'],
    ]);
    for (const s of active.statuses) expect(s.icon).toContain('<svg');

    const unknown = buildCallButtonTooltip({ count: 1, quality: 'unknown', showQuality: true });
    expect(unknown.statuses.map((s) => [s.id, s.text, s.tone])).toEqual([
      ['participants', 'Участников: 1', 'neutral'],
      ['connection', 'Нет замера связи', 'muted'],
    ]);
  });
});

describe('подсказка аватара', () => {
  it('перехватывает наведение на аватар вместо обычного #tooltip и безопасно рендерит текст', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setMode('off');
    const a = makeAvatar(200, 12, {
      name: '<b>Тест</b>',
      role: 'Автор',
      bg: '#2160dd',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ pageName: '<i>1</i>', away: true, raisedHand: true }),
    });

    over(a);
    vi.advanceTimersByTime(600);

    expect(plainTip()?.classList.contains('show') ?? false).toBe(false);
    expect(tip()?.dataset.state).toBe('shown');
    expect(tip()!.querySelector('.at-name')!.textContent).toBe('<b>Тест</b>');
    expect(tip()!.querySelector('.at-role')!.textContent).toBe('Автор');
    expect(tip()!.querySelector('b, i')).toBeNull();
    const texts = [...tip()!.querySelectorAll('.at-status-text')].map((n) => n.textContent);
    expect(texts).toEqual(['Страница «<i>1</i>»', 'Отошёл', 'Рука поднята']);
    const badge = tip()!.querySelector<HTMLElement>('.at-badge')!;
    expect(badge.style.backgroundColor).toBe('rgb(33, 96, 221)');
    expect(badge.style.color).toBe('rgb(255, 255, 255)');
  });

  it('при быстром переходе между аватарами бейдж не пропадает и плавно меняет текст, цвет и статусы', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const a = makeAvatar(180, 12, {
      name: 'Анна',
      bg: '#2160dd',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ pageName: 'Страница 1', away: true, raisedHand: true }),
    });
    const b = makeAvatar(240, 12, {
      name: 'Борис',
      role: 'Автор',
      bg: '#087f5b',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ pageName: 'Страница 1', connection: 'good' }),
    });

    over(a);
    vi.advanceTimersByTime(100);
    expect(tip()?.dataset.state).toBe('shown');

    // В начальный момент бейдж стартует из точки (scale(0)), а затем плавно раскрывается
    const badge = tip()!.querySelector<HTMLElement>('.at-badge')!;
    expect(badge.style.transform).toContain('scale(0.0000)');
    await frame();
    expect(badge.style.transform).toContain('scale(');

    // Доводим открытие до стабильного состояния
    for (let i = 0; i < 60; i++) await frame();
    expect(tip()!.querySelector('.at-label.cur .at-name')!.textContent).toBe('Анна');

    // Уходим в зазор между аватарами и быстро переходим на второй — бейдж остаётся открыт
    out(a, document.body);
    vi.advanceTimersByTime(50);
    expect(tip()?.dataset.state).toBe('shown');
    over(b);
    expect(tip()?.dataset.state).toBe('shown');
    // В момент перехода обе подписи присутствуют для плавной смены текста
    expect(tip()!.querySelectorAll('.at-label').length).toBe(2);
    expect(tip()!.querySelector('.at-label.cur .at-name')!.textContent).toBe('Борис');

    // Пружины доводят переход до финала: старый текст и лишние статусы убраны, новый цвет и статусы на месте
    for (let i = 0; i < 90; i++) await frame();
    expect(tip()!.querySelectorAll('.at-label').length).toBe(1);
    expect(tip()!.querySelector('.at-label.cur .at-name')!.textContent).toBe('Борис');
    expect(badge.style.backgroundColor).toBe('rgb(8, 127, 91)');
    const statuses = [...tip()!.querySelectorAll('.at-status-text')].map((n) => n.textContent);
    expect(statuses).toEqual(['Страница «Страница 1»', 'Хорошая связь']);
  });

  it('при пролёте через промежуточный аватар не оставляет фантомных статусов', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const a = makeAvatar(120, 12, {
      name: 'Первый',
      bg: '#2160dd',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ away: true }),
    });
    const b = makeAvatar(180, 12, {
      name: 'Промежуточный',
      bg: '#c92a2a',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ raisedHand: true, speaking: true }),
    });
    const c = makeAvatar(240, 12, {
      name: 'Третий',
      bg: '#6741d9',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ connection: 'excellent' }),
    });

    over(a);
    vi.advanceTimersByTime(100);
    for (let i = 0; i < 40; i++) await frame();

    // Быстрый пролёт A -> B -> C за один кадр
    over(b);
    over(c);
    for (let i = 0; i < 90; i++) await frame();

    expect(tip()!.querySelector('.at-label.cur .at-name')!.textContent).toBe('Третий');
    expect([...tip()!.querySelectorAll('.at-status-text')].map((n) => n.textContent)).toEqual(['Отличная связь']);
  });

  it('обновляет статусы в реальном времени прямо под курсором и прячется при открытии меню', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setMode('off');
    const a = makeAvatar(200, 12, {
      name: 'Иван',
      bg: '#2160dd',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ pageName: 'Страница 1' }),
    });

    avatarTipOver(a);
    vi.advanceTimersByTime(100);
    expect([...tip()!.querySelectorAll('.at-status-text')].map((n) => n.textContent)).toEqual([
      'Страница «Страница 1»',
    ]);

    setAvatarTooltip(a, {
      name: 'Иван',
      bg: '#2160dd',
      fg: '#ffffff',
      statuses: buildAvatarStatuses({ pageName: 'Страница 1', raisedHand: true, speaking: true }),
    });
    expect([...tip()!.querySelectorAll('.at-status-text')].map((n) => n.textContent)).toEqual([
      'Страница «Страница 1»',
      'Рука поднята',
      'Говорит',
    ]);

    a.setAttribute('aria-expanded', 'true');
    avatarTipOver(a);
    expect(tip()?.dataset.state).toBe('hidden');
    expect(avatarTipActive()).toBe(false);
  });

  it('подсказка размещается под слоем шапки, чтобы выходить из-под аватара', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setMode('off');
    const topbar = document.createElement('div');
    topbar.style.position = 'absolute';
    topbar.style.zIndex = '10';
    document.body.appendChild(topbar);
    const a = makeAvatar(200, 12, {
      name: 'Анна',
      bg: '#2160dd',
      fg: '#ffffff',
      statuses: [],
    });
    topbar.appendChild(a);
    avatarTipOver(a);
    vi.advanceTimersByTime(100);
    expect(Number(tip()!.style.zIndex)).toBe(9);
  });

  it('поддерживает режим «Обычные» (CSS-классы входа и переходов)', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setMode('normal');
    const a = makeAvatar(200, 12, {
      name: 'Мария',
      bg: '#ffd43b',
      fg: '#3d2a00',
      statuses: buildAvatarStatuses({ away: true }),
    });
    avatarTipOver(a);
    vi.advanceTimersByTime(100);
    expect(tip()!.classList.contains('at-css')).toBe(true);
    expect(tip()!.querySelector('.at-badge')!.classList.contains('at-enter')).toBe(true);
    expect(tip()!.querySelector('.at-status')!.classList.contains('at-st-enter')).toBe(true);
    avatarTipLeave(true);
    expect(tip()!.dataset.state).toBe('hidden');
  });
});
