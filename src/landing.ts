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
root.classList.add('has-js');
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

const PANEL_ANIMATION_MS = 260;

function animatePanel(panel: HTMLElement): void {
  if (reducedMotion.matches) return;
  panel.classList.remove('is-entering');
  void panel.offsetWidth;
  panel.classList.add('is-entering');
  window.setTimeout(() => panel.classList.remove('is-entering'), PANEL_ANIMATION_MS + 80);
}

function initTabs(): void {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>("[role='tab']"));
  if (tabs.length === 0) return;

  const list = tabs[0]?.parentElement ?? null;
  const indicator = list?.querySelector<HTMLElement>('.tabs__indicator') ?? null;

  const moveIndicator = (): void => {
    if (!list || !indicator) return;
    const active = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true');
    if (!active) return;
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.height = `${active.offsetHeight}px`;
    indicator.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
    list.classList.add('is-ready');
  };

  const select = (tab: HTMLButtonElement, focus: boolean): void => {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      other.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(other.getAttribute('aria-controls') ?? '');
      if (!panel) continue;
      const wasHidden = panel.hidden;
      panel.hidden = !selected;
      if (selected && wasHidden) animatePanel(panel);
    }
    moveIndicator();
    if (focus) tab.focus();
  };

  moveIndicator();

  if (list) {
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => moveIndicator());
      observer.observe(list);
    } else {
      window.addEventListener('resize', moveIndicator, { passive: true });
    }
  }

  void document.fonts?.ready.then(() => moveIndicator());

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
  const indicator = switchRoot?.querySelector<HTMLElement>('.switch__indicator') ?? null;

  if (buttons.length === 0 || cards.length === 0) return;

  const moveIndicator = (): void => {
    if (!switchRoot || !indicator) return;
    const active = buttons.find((button) => button.classList.contains('is-active'));
    if (!active) return;
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.height = `${active.offsetHeight}px`;
    indicator.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
    switchRoot.classList.add('is-ready');
  };

  const prices = new Map<HTMLElement, Record<Period, number | null>>();
  for (const card of cards) {
    const table: Record<Period, number | null> = { month: null, quarter: null, year: null };
    for (const period of Object.keys(PERIOD_MONTHS) as Period[]) {
      const cell = card.querySelector<HTMLElement>(`[data-period-row='${period}'] dd`);
      if (cell) table[period] = parseRub(cell.textContent ?? '');
    }
    prices.set(card, table);
  }

  const apply = (period: Period, animate = false): void => {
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
      if (amount) {
        amount.textContent = formatRub(total);
        if (animate && !reducedMotion.matches) {
          amount.classList.remove('is-updating');
          void amount.offsetWidth;
          amount.classList.add('is-updating');
        }
      }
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
    moveIndicator();
  };

  apply('month');
  moveIndicator();

  if (switchRoot) {
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => moveIndicator());
      observer.observe(switchRoot);
    } else {
      window.addEventListener('resize', moveIndicator, { passive: true });
    }
  }

  void document.fonts?.ready.then(() => moveIndicator());

  for (const button of buttons) {
    button.addEventListener('click', () => {
      const period = button.dataset.period;
      if (period === 'month' || period === 'quarter' || period === 'year') apply(period, true);
    });
  }
}

/* Живой график с параметром: пересчёт кривой и точек пересечения */

const GRAPH_SCALE = 30;
const GRAPH_LEFT = 30;
const GRAPH_TOP = 14;
const GRAPH_X_MIN = -2.8;
const GRAPH_X_MAX = 5;
const GRAPH_Y_MIN = -3.4;
const GRAPH_Y_MAX = 5.6;
const MINUS = '\u2212';

function graphX(x: number): number {
  return GRAPH_LEFT + (x - GRAPH_X_MIN) * GRAPH_SCALE;
}

function graphY(y: number): number {
  return GRAPH_TOP + (GRAPH_Y_MAX - y) * GRAPH_SCALE;
}

function decimal(value: number, digits = 2): string {
  return value.toFixed(digits).replace('.', ',').replace('-', MINUS);
}

function parabolaPath(a: number): string {
  const limit = Math.sqrt((GRAPH_Y_MAX + 2) / a);
  const from = Math.max(GRAPH_X_MIN, -limit);
  const to = Math.min(GRAPH_X_MAX, limit);
  const parts: string[] = [];
  for (let x = from; x <= to + 1e-6; x += 0.04) {
    const px = graphX(x).toFixed(1);
    const py = graphY(a * x * x - 2).toFixed(1);
    parts.push(`${parts.length === 0 ? 'M' : 'L'}${px} ${py}`);
  }
  return parts.join('');
}

function initGraphDemo(): void {
  const input = document.querySelector<HTMLInputElement>('[data-graph-a]');
  if (!input) return;

  const parabola = document.querySelector<SVGPathElement>('[data-graph-parabola]');
  const pointA = document.querySelector<SVGCircleElement>('[data-graph-point="a"]');
  const pointB = document.querySelector<SVGCircleElement>('[data-graph-point="b"]');
  const rootA = document.querySelector<SVGCircleElement>('[data-graph-root="a"]');
  const rootB = document.querySelector<SVGCircleElement>('[data-graph-root="b"]');
  const valueOut = document.querySelector<HTMLElement>('[data-graph-value]');
  const rootsOut = document.querySelector<HTMLElement>('[data-graph-roots]');
  const pointsOut = document.querySelector<HTMLElement>('[data-graph-points]');

  const render = (a: number): void => {
    parabola?.setAttribute('d', parabolaPath(a));

    /* корни параболы из ax² − 2 = 0 */
    const parabolaRoot = Math.sqrt(2 / a);

    /* точки пересечения параболы с прямой y = x + 1 */
    const crossRoot = Math.sqrt(1 + 12 * a);
    const first = (1 - crossRoot) / (2 * a);
    const second = (1 + crossRoot) / (2 * a);

    const placeCross = (node: SVGCircleElement | null, x: number): void => {
      if (!node) return;
      node.setAttribute('cx', graphX(x).toFixed(1));
      node.setAttribute('cy', graphY(x + 1).toFixed(1));
    };
    const placeRoot = (node: SVGCircleElement | null, x: number): void => {
      if (!node) return;
      node.setAttribute('cx', graphX(x).toFixed(1));
      node.setAttribute('cy', graphY(0).toFixed(1));
    };
    placeCross(pointA, first);
    placeCross(pointB, second);
    placeRoot(rootA, -parabolaRoot);
    placeRoot(rootB, parabolaRoot);

    if (valueOut) valueOut.textContent = decimal(a);
    if (rootsOut) rootsOut.textContent = `${decimal(-parabolaRoot)} и ${decimal(parabolaRoot)}`;
    if (pointsOut) {
      pointsOut.textContent = `(${decimal(first)}; ${decimal(first + 1)}) и (${decimal(second)}; ${decimal(second + 1)})`;
    }
    input.setAttribute(
      'aria-valuetext',
      `a равно ${decimal(a)}, корни параболы ${decimal(-parabolaRoot)} и ${decimal(parabolaRoot)}, точки пересечения с прямой ${decimal(first)} и ${decimal(second)}`,
    );
  };

  const initial = Number.parseFloat(input.value);
  render(Number.isFinite(initial) ? initial : 1);

  input.addEventListener('input', () => {
    const value = Number.parseFloat(input.value);
    if (Number.isFinite(value)) render(value);
  });
}

/* Тригонометрическая окружность */

type TrigAngle = 30 | 45 | 60 | 90 | 120 | 180;

const TRIG_EXACT: Record<TrigAngle, { sin: string; cos: string }> = {
  30: { sin: '1/2', cos: '√3/2' },
  45: { sin: '√2/2', cos: '√2/2' },
  60: { sin: '√3/2', cos: '1/2' },
  90: { sin: '1', cos: '0' },
  120: { sin: '√3/2', cos: `${MINUS}1/2` },
  180: { sin: '0', cos: `${MINUS}1` },
};

const TRIG_CENTER = 110;
const TRIG_RADIUS = 80;
const TRIG_ARC_RADIUS = 26;
const TRIG_LABEL_RADIUS = 46;

function initTrigDemo(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-trig]'));
  if (buttons.length === 0) return;

  const radius = document.querySelector<SVGPathElement>('[data-trig-radius]');
  const arc = document.querySelector<SVGPathElement>('[data-trig-arc]');
  const sinLine = document.querySelector<SVGPathElement>('[data-trig-sin]');
  const cosLine = document.querySelector<SVGPathElement>('[data-trig-cos]');
  const point = document.querySelector<SVGCircleElement>('[data-trig-point]');
  const angleLabel = document.querySelector<SVGTextElement>('[data-trig-angle]');
  const sinOut = document.querySelector<HTMLElement>('[data-trig-sin-value]');
  const cosOut = document.querySelector<HTMLElement>('[data-trig-cos-value]');
  const approxOut = document.querySelector<HTMLElement>('[data-trig-approx]');

  const render = (degrees: number, label: string): void => {
    const radians = (degrees * Math.PI) / 180;
    const x = TRIG_CENTER + TRIG_RADIUS * Math.cos(radians);
    const y = TRIG_CENTER - TRIG_RADIUS * Math.sin(radians);
    const arcX = TRIG_CENTER + TRIG_ARC_RADIUS * Math.cos(radians);
    const arcY = TRIG_CENTER - TRIG_ARC_RADIUS * Math.sin(radians);

    radius?.setAttribute('d', `M${TRIG_CENTER} ${TRIG_CENTER}L${x.toFixed(1)} ${y.toFixed(1)}`);
    arc?.setAttribute(
      'd',
      `M${TRIG_CENTER + TRIG_ARC_RADIUS} ${TRIG_CENTER}A${TRIG_ARC_RADIUS} ${TRIG_ARC_RADIUS} 0 ${
        degrees > 180 ? 1 : 0
      } 0 ${arcX.toFixed(1)} ${arcY.toFixed(1)}`,
    );
    sinLine?.setAttribute('d', `M${x.toFixed(1)} ${TRIG_CENTER}V${y.toFixed(1)}`);
    cosLine?.setAttribute('d', `M${TRIG_CENTER} ${y.toFixed(1)}H${x.toFixed(1)}`);
    point?.setAttribute('cx', x.toFixed(1));
    point?.setAttribute('cy', y.toFixed(1));

    if (angleLabel) {
      const half = radians / 2;
      const offset = TRIG_LABEL_RADIUS * Math.cos(half);
      /* при 180° подпись встала бы ровно на ось Y, поэтому сдвигаем её вправо */
      const labelX = Math.abs(offset) < 2 ? TRIG_CENTER + 12 : TRIG_CENTER + offset;
      const labelY = TRIG_CENTER - TRIG_LABEL_RADIUS * Math.sin(half);
      angleLabel.setAttribute('x', labelX.toFixed(1));
      angleLabel.setAttribute('y', (labelY + 3).toFixed(1));
      angleLabel.setAttribute('text-anchor', 'start');
      angleLabel.textContent = label;
    }

    const exact = TRIG_EXACT[degrees as TrigAngle];
    if (exact) {
      if (sinOut) sinOut.textContent = exact.sin;
      if (cosOut) cosOut.textContent = exact.cos;
    }
    if (approxOut) {
      approxOut.textContent = `${degrees}° · sin ≈ ${decimal(Math.sin(radians))}, cos ≈ ${decimal(Math.cos(radians))}`;
    }
  };

  for (const button of buttons) {
    button.addEventListener('click', () => {
      const degrees = Number(button.dataset.trig);
      if (!Number.isFinite(degrees)) return;
      for (const other of buttons) {
        const active = other === button;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-pressed', String(active));
      }
      render(degrees, button.textContent?.trim() ?? '');
    });
  }
}

/* Ответ на задание в макете кабинета */

function initTaskAnswer(): void {
  const card = document.querySelector<HTMLElement>('.task-card');
  const toggle = document.querySelector<HTMLButtonElement>('[data-answer-toggle]');
  const label = document.querySelector<HTMLElement>('[data-answer-label]');
  if (!card || !toggle) return;

  toggle.addEventListener('click', () => {
    const open = !card.classList.contains('is-open');
    card.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (label) label.textContent = open ? 'Скрыть от ученика' : 'Показать ответ и решение';
  });
}

/* Вопросы: плавное раскрытие панели через переход высоты */

const FAQ_ANIMATION_MS = 300;

function initFaq(): void {
  const toggles = Array.from(document.querySelectorAll<HTMLButtonElement>('.faq__toggle'));

  for (const toggle of toggles) {
    const item = toggle.closest<HTMLElement>('.faq__item');
    const body = item?.querySelector<HTMLElement>('.faq__body');
    if (!item || !body) continue;

    let timer = 0;

    const settle = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        body.style.height = '';
      }, FAQ_ANIMATION_MS + 120);
    };

    toggle.addEventListener('click', () => {
      window.clearTimeout(timer);
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));

      if (reducedMotion.matches) {
        item.classList.toggle('is-open', open);
        body.style.height = '';
        return;
      }

      if (open) {
        item.classList.add('is-open');
        body.style.height = 'auto';
        const height = body.offsetHeight;
        body.style.height = '0px';
        void body.offsetHeight;
        body.style.height = `${height}px`;
      } else {
        body.style.height = `${body.offsetHeight}px`;
        void body.offsetHeight;
        item.classList.remove('is-open');
        body.style.height = '0px';
      }

      settle();
    });
  }
}

/* Деликатное появление секций при прокрутке */

const REVEAL_SELECTOR =
  '[data-reveal-item], [data-reveal-group], .section__head, .tabs, .band__text, .tariff, .faq, .pricing__note';

function initReveal(): void {
  if (reducedMotion.matches) return;
  if (!('IntersectionObserver' in window)) return;

  const fold = window.innerHeight;
  const targets = Array.from(document.querySelectorAll<HTMLElement>(REVEAL_SELECTOR));
  const hidden = targets.filter((element) => element.getBoundingClientRect().top > fold);
  if (hidden.length === 0) return;

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const element = entry.target as HTMLElement;
        element.classList.add('is-in');
        observer.unobserve(element);
      }
    },
    { rootMargin: '0px 0px -6% 0px', threshold: 0.04 },
  );

  for (const element of hidden) {
    element.classList.add('reveal');
    observer.observe(element);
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
initGraphDemo();
initTrigDemo();
initTaskAnswer();
initFaq();
initPricing();
initReveal();
