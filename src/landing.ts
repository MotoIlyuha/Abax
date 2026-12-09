/*
 * Минимальное поведение лендинга: тема, видео в hero, вкладки, срок оплаты.
 * Без фреймворков и без innerHTML: только тексты, атрибуты и классы.
 */

type Theme = 'light' | 'dark';
type Period = 'month' | 'quarter' | 'year';

const THEME_KEY = 'abax-landing-theme';
const PERIOD_LABEL: Record<Period, string> = {
  month: 'за месяц',
  quarter: 'за 3 месяца',
  year: 'за год',
};
const PERIOD_MONTHS: Record<Period, number> = { month: 1, quarter: 3, year: 12 };

const root = document.documentElement;
const scheme = window.matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const themeButton = document.querySelector<HTMLButtonElement>('[data-theme-toggle]');
const heroVideo = document.querySelector<HTMLVideoElement>('#hero-video');
const stage = document.querySelector<HTMLElement>('.stage');
const videoToggle = document.querySelector<HTMLButtonElement>('[data-video-toggle]');
const shotImages = Array.from(document.querySelectorAll<HTMLImageElement>('img[data-src-light]'));

function readStoredTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function storeTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* приватный режим: тема просто не запомнится */
  }
}

function currentTheme(): Theme {
  const stored = readStoredTheme();
  if (stored) return stored;
  const attribute = root.dataset.theme;
  if (attribute === 'light' || attribute === 'dark') return attribute;
  return scheme.matches ? 'dark' : 'light';
}

function applyTheme(theme: Theme, persist: boolean): void {
  root.dataset.theme = theme;
  if (persist) storeTheme(theme);
  if (themeButton) {
    const dark = theme === 'dark';
    themeButton.setAttribute('aria-pressed', String(dark));
    themeButton.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
  }
  swapImages(theme);
  swapVideo(theme);
}

function swapImages(theme: Theme): void {
  for (const image of shotImages) {
    const next = theme === 'dark' ? image.dataset.srcDark : image.dataset.srcLight;
    if (next && image.getAttribute('src') !== next) image.setAttribute('src', next);
  }
}

function swapVideo(theme: Theme): void {
  if (!heroVideo) return;
  const poster = theme === 'dark' ? heroVideo.dataset.posterDark : heroVideo.dataset.posterLight;
  if (poster) heroVideo.setAttribute('poster', poster);

  const sources = Array.from(heroVideo.querySelectorAll<HTMLSourceElement>('source[data-src-light]'));
  let changed = false;
  for (const source of sources) {
    const next = theme === 'dark' ? source.dataset.srcDark : source.dataset.srcLight;
    if (!next) continue;
    if (source.getAttribute('src') === next) continue;
    source.setAttribute('src', next);
    changed = true;
  }
  if (!changed) return;

  const resumeAt = heroVideo.currentTime;
  const wasPlaying = !heroVideo.paused;
  heroVideo.load();
  heroVideo.addEventListener(
    'loadedmetadata',
    () => {
      if (resumeAt > 0 && Number.isFinite(resumeAt)) {
        try {
          heroVideo.currentTime = Math.min(resumeAt, heroVideo.duration || resumeAt);
        } catch {
          /* браузер может отказать до полной загрузки, это не критично */
        }
      }
      if (wasPlaying && !shouldStayPaused()) void playVideo();
    },
    { once: true },
  );
}

/* Шапка: капсула прижимается и получает плотную тень после прокрутки */

function initHeader(): void {
  const topbar = document.querySelector<HTMLElement>('.topbar');
  if (!topbar) return;

  let frame = 0;
  const sync = (): void => {
    frame = 0;
    topbar.classList.toggle('is-scrolled', window.scrollY > 6);
  };
  const queue = (): void => {
    if (frame === 0) frame = window.requestAnimationFrame(sync);
  };

  window.addEventListener('scroll', queue, { passive: true });
  sync();
}

/* Видео в hero */

let manuallyPaused = false;

function shouldStayPaused(): boolean {
  return manuallyPaused || reducedMotion.matches;
}

function syncVideoUi(): void {
  if (!stage || !videoToggle || !heroVideo) return;
  const paused = heroVideo.paused;
  stage.classList.toggle('is-paused', paused);
  const label = paused ? (reducedMotion.matches ? 'Показать анимацию' : 'Воспроизвести') : 'Пауза';
  videoToggle.setAttribute('aria-label', label);
  videoToggle.setAttribute('title', label);
}

async function playVideo(): Promise<void> {
  if (!heroVideo) return;
  try {
    await heroVideo.play();
  } catch {
    manuallyPaused = true;
    syncVideoUi();
  }
}

function initVideo(): void {
  if (!heroVideo || !videoToggle || !stage) return;

  if (reducedMotion.matches) {
    manuallyPaused = true;
    heroVideo.removeAttribute('autoplay');
  } else {
    void playVideo();
  }
  syncVideoUi();

  heroVideo.addEventListener('play', syncVideoUi);
  heroVideo.addEventListener('pause', syncVideoUi);

  videoToggle.addEventListener('click', () => {
    if (heroVideo.paused) {
      manuallyPaused = false;
      void playVideo();
    } else {
      manuallyPaused = true;
      heroVideo.pause();
    }
    syncVideoUi();
  });

  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
      manuallyPaused = true;
      heroVideo.pause();
    }
    syncVideoUi();
  });
}

/* Вкладки сценариев */

function initTabs(): void {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>("[role='tab']"));
  if (tabs.length === 0) return;

  const select = (tab: HTMLButtonElement, focus: boolean): void => {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      other.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(other.getAttribute('aria-controls') ?? '');
      if (panel) panel.hidden = !selected;
    }
    if (focus) tab.focus();
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab, false));
    tab.addEventListener('keydown', (event) => {
      const key = (event as KeyboardEvent).key;
      let next = index;
      if (key === 'ArrowRight' || key === 'ArrowDown') next = (index + 1) % tabs.length;
      else if (key === 'ArrowLeft' || key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
      else if (key === 'Home') next = 0;
      else if (key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      const target = tabs[next];
      if (target) select(target, true);
    });
  });
}

/* Тарифы: срок оплаты */

function parseRub(text: string): number | null {
  const digits = text.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : null;
}

function formatRub(value: number): string {
  return `${value.toLocaleString('ru-RU')} ₽`;
}

function metaFor(period: Period, monthly: number | null, savings: number, percent: number): string {
  if (period === 'month' || monthly === null) return 'Разовая оплата, без автопродления';
  if (savings <= 0) return `${formatRub(monthly)} в месяц`;
  return `${formatRub(monthly)} в месяц, выгода ${formatRub(savings)} (${percent}%)`;
}

function initPricing(): void {
  const switchRoot = document.querySelector<HTMLElement>('[data-period-switch]');
  const buttons = switchRoot ? Array.from(switchRoot.querySelectorAll<HTMLButtonElement>('button[data-period]')) : [];
  const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-plan]'));

  if (buttons.length === 0 || cards.length === 0) return;

  const prices = new Map<HTMLElement, Record<Period, number | null>>();
  for (const card of cards) {
    const table: Record<Period, number | null> = { month: null, quarter: null, year: null };
    for (const period of Object.keys(PERIOD_MONTHS) as Period[]) {
      const cell = card.querySelector<HTMLElement>(`[data-period-row='${period}'] dd`);
      if (cell) table[period] = parseRub(cell.textContent ?? '');
    }
    prices.set(card, table);
  }

  const apply = (period: Period): void => {
    for (const button of buttons) {
      const active = button.dataset.period === period;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }

    for (const card of cards) {
      const table = prices.get(card);
      if (!table) continue;
      const total = table[period];
      if (total === null) continue;

      const amount = card.querySelector<HTMLElement>('[data-amount]');
      const term = card.querySelector<HTMLElement>('[data-term]');
      const meta = card.querySelector<HTMLElement>('[data-meta]');
      if (amount) amount.textContent = formatRub(total);
      if (term) term.textContent = PERIOD_LABEL[period];

      const monthTotal = table.month;
      const monthly = monthTotal === null ? null : Math.round(total / PERIOD_MONTHS[period]);
      const savings = monthTotal === null ? 0 : monthTotal * PERIOD_MONTHS[period] - total;
      const percent =
        savings > 0 && monthTotal !== null ? Math.round((savings / (monthTotal * PERIOD_MONTHS[period])) * 100) : 0;
      if (meta) meta.textContent = metaFor(period, monthly, savings, percent);

      for (const row of Array.from(card.querySelectorAll<HTMLElement>('[data-period-row]'))) {
        row.classList.toggle('is-active', row.dataset.periodRow === period);
        if (row.dataset.periodRow === period) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      }
    }
  };

  apply('month');

  for (const button of buttons) {
    button.addEventListener('click', () => {
      const period = button.dataset.period;
      if (period === 'month' || period === 'quarter' || period === 'year') apply(period);
    });
  }
}

/* Старт */

applyTheme(currentTheme(), false);

if (themeButton) {
  themeButton.addEventListener('click', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
  });
}

scheme.addEventListener('change', () => {
  if (!readStoredTheme()) applyTheme(scheme.matches ? 'dark' : 'light', false);
});

initHeader();
initVideo();
initTabs();
initPricing();
