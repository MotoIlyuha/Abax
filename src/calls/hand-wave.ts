import { menuMotion } from '../menu-motion';
import { holdNoticePreviews } from '../notify-center';
import type { CallRaisedHand } from './types';

// Google Animated Noto Emoji, CC BY 4.0. Источник и лицензия в noto-wave.md.
const waveUrl = new URL('./noto-wave.gif', import.meta.url).href;
const COOLDOWN = 15_000;
const SHOW = 2000;
const FLIGHT = 560;

interface Wave {
  raisedAt: number;
  badge: HTMLCanvasElement;
  play: () => void;
  cancel: () => void;
  landed: Promise<boolean>;
}

export function createHandWaves(target: (identity: string) => HTMLElement | null) {
  const waves = new Map<string, Wave>();
  const lastRaise = new Map<string, number>();
  const queue: Wave[] = [];
  let session: string | null = null;
  let wasHost = false;
  let playing: Wave | undefined;

  function advance() {
    if (playing) return;
    playing = queue.shift();
    playing?.play();
  }

  function start(raisedAt: number, animate: boolean): Wave {
    const badge = document.createElement('canvas');
    badge.width = badge.height = 64;
    badge.className = 'ua-wave';
    badge.setAttribute('aria-hidden', 'true');
    badge.style.visibility = 'hidden';
    const img = new Image();
    img.className = 'bc-wave';
    img.alt = '';
    let release: (() => void) | undefined;
    let resolve: (shown: boolean) => void;
    const landed = new Promise<boolean>((done) => {
      resolve = done;
    });
    let frame = 0,
      timer = 0,
      finished = false;
    function finish(shown: boolean) {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      img.remove();
      const index = queue.indexOf(wave);
      if (index >= 0) queue.splice(index, 1);
      if (playing === wave) {
        playing = undefined;
        queueMicrotask(advance);
      }
      if (shown) {
        badge.style.visibility = '';
        badge.classList.add('ua-wave-landed');
      }
      release?.();
      resolve(shown);
    }
    const wave: Wave = {
      raisedAt,
      badge,
      play() {
        if (animate) release = holdNoticePreviews();
        timer = window.setTimeout(fallback, 4000);
        img.src = waveUrl;
      },
      landed,
      cancel() {
        finish(false);
        badge.remove();
      },
    };
    function fallback() {
      const ctx = badge.getContext('2d');
      if (ctx) {
        ctx.font = '52px sans-serif';
        ctx.fillText('👋', 0, 52);
      }
      finish(true);
    }
    img.onerror = fallback;
    img.onload = () => {
      if (finished) return;
      clearTimeout(timer);
      // Canvas фиксирует первый кадр GIF, чтобы миниатюра не мелькала постоянно.
      badge.getContext('2d')?.drawImage(img, 0, 0, 64, 64);
      if (!animate || menuMotion() === 'off' || document.hidden) return finish(true);
      const size = Math.min(144, innerWidth * 0.28, innerHeight * 0.22);
      const x = innerWidth - 20 - size / 2;
      const y = 76 + size / 2;
      img.style.width = size + 'px';
      img.style.left = x - size / 2 + 'px';
      img.style.top = y - size / 2 + 'px';
      document.body.append(img);
      timer = window.setTimeout(() => {
        const begin = performance.now();
        const tick = (now: number) => {
          const progress = Math.min(1, Math.max(0, (now - begin) / FLIGHT));
          const t = progress * progress * (3 - 2 * progress);
          const rect = badge.getBoundingClientRect();
          if (!rect.width || menuMotion() === 'off') return finish(true);
          const dx = rect.left + rect.width / 2 - x;
          const dy = rect.top + rect.height / 2 - y;
          const arc = Math.min(92, innerWidth * 0.16) * 4 * t * (1 - t);
          img.style.transform = `translate(${dx * t - arc}px,${dy * t + arc * 0.55}px) scale(${1 - t + (t * rect.width) / size})`;
          if (progress === 1) finish(true);
          else frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        timer = window.setTimeout(() => finish(true), FLIGHT + 150);
      }, SHOW);
    };
    if (animate) queue.push(wave);
    else wave.play();
    return wave;
  }
  function bind() {
    for (const [identity, w] of waves) {
      const node = target(identity);
      if (node && node !== w.badge.parentElement) node.append(w.badge);
      else if (!node && w.badge.parentElement) w.badge.remove();
    }
  }
  function sync(hands: readonly CallRaisedHand[], callId: string | null, host: boolean) {
    if (session !== callId || (wasHost && !host)) {
      for (const w of waves.values()) w.cancel();
      waves.clear();
      lastRaise.clear();
      session = callId;
    }
    wasHost = host;
    for (const [id, w] of waves) {
      if (hands.some((h) => h.identity === id && h.raisedAt === w.raisedAt)) continue;
      w.cancel();
      waves.delete(id);
    }
    // Время сервера позволяет отличить повторное поднятие даже после задержки сети.
    const added = hands.filter((h) => !waves.has(h.identity)).sort((a, b) => a.raisedAt - b.raisedAt);
    for (const { identity, raisedAt } of added) {
      const previous = lastRaise.get(identity);
      const animate = host && (previous === undefined || raisedAt - previous >= COOLDOWN);
      if (host) lastRaise.set(identity, raisedAt);
      waves.set(identity, start(raisedAt, animate));
    }
    advance();
    bind();
  }
  return { sync, bind, landed: (id: string) => waves.get(id)?.landed };
}
