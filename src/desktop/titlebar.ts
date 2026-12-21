const MODE_KEY = 'doska.desktopTitlebarMode';
const HOME_KEY = 'doska.desktopStartOnHome';

export function desktopTitlebar(): HTMLElement | null {
  const bar = document.getElementById('desktop-titlebar');
  const electron = (window as Window & { abaxWindowTitlebar?: boolean }).abaxWindowTitlebar === true;
  return bar && (electron || !bar.hidden) ? bar : null;
}

export function desktopTitlebarAutohides(): boolean {
  return document.getElementById('desktop-titlebar')?.hasAttribute('data-autohide') ?? false;
}

export function setDesktopTitlebarAutohide(value: boolean): void {
  const bar = document.getElementById('desktop-titlebar');
  bar?.toggleAttribute('data-autohide', value);
  bar?.removeAttribute('data-mouse-hover');
  try {
    localStorage.setItem(MODE_KEY, value ? 'auto' : 'always');
  } catch {
    // Настройка продолжает действовать до закрытия окна.
  }
}

export function desktopStartsOnHome(): boolean {
  try {
    return !!desktopTitlebar() && localStorage.getItem(HOME_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberDesktopHome(home: boolean): void {
  try {
    if (home) localStorage.setItem(HOME_KEY, '1');
    else localStorage.removeItem(HOME_KEY);
  } catch {
    // Хранилище недоступно.
  }
}

export function initDesktopTitlebar(): void {
  const bar = document.getElementById('desktop-titlebar');
  if (!bar) return;
  try {
    bar.toggleAttribute('data-autohide', localStorage.getItem(MODE_KEY) === 'auto');
  } catch {
    // По умолчанию заголовок виден всегда.
  }
  bar.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'mouse' && bar.hasAttribute('data-autohide')) {
      bar.setAttribute('data-mouse-hover', '');
    }
  });
  // Нативная область перетаскивания Electron не посылает события указателя в DOM.
  document.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' && bar.hasAttribute('data-mouse-hover') && event.clientY >= bar.offsetHeight) {
      bar.removeAttribute('data-mouse-hover');
    }
  });
  window.addEventListener('blur', () => bar.removeAttribute('data-mouse-hover'));
}
