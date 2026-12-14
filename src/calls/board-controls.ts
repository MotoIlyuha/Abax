import { pushNotice } from '../notify-center';
import { normalizeCallError } from './errors';
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}
export function label(b: HTMLButtonElement, t: string) {
  b.title = t;
  b.setAttribute('aria-label', t);
}
export function button(text: string, run: () => unknown, icon = '') {
  const b = el('button', '', icon ? '' : text);
  b.type = 'button';
  label(b, text);
  if (icon) b.innerHTML = icon;
  b.onclick = async () => {
    if (b.disabled || b.ariaBusy === 'true') return;
    b.ariaBusy = 'true';
    try {
      await run();
    } catch (e) {
      pushNotice({ title: normalizeCallError(e).message, level: 'warn' });
    } finally {
      b.ariaBusy = 'false';
    }
  };
  return b;
}
