import type { Project } from './types';

const route = '#quota-preview';
const origin = location.origin;
const target = origin === 'null' ? '*' : origin;

interface PreviewBoard {
  project: Project;
  pageId?: string;
}

export function isQuotaBoardFrame(): boolean {
  return window.parent !== window && location.hash === route;
}

/** Доска просмотра работает отдельно от редактируемой доски и её комнаты. */
export function createQuotaBoardFrame(
  board: PreviewBoard,
  onReturn: (failed?: boolean) => void,
): { frame: HTMLIFrameElement; dispose(): void } {
  const frame = document.createElement('iframe');
  frame.title = 'Просмотр проекта';
  const url = new URL(location.href);
  url.search = '';
  url.hash = route;
  frame.src = url.href;
  const timer = window.setTimeout(() => onReturn(true), 12000);
  function receive(event: MessageEvent): void {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    if (event.data === 'quota-preview-request') {
      frame.contentWindow?.postMessage({ type: 'quota-preview-board', board }, target);
    } else if (event.data === 'quota-preview-open') {
      clearTimeout(timer);
    } else if (event.data === 'quota-preview-return') onReturn();
  }
  window.addEventListener('message', receive);
  return {
    frame,
    dispose() {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      frame.remove();
    },
  };
}

export function requestQuotaBoard(): Promise<PreviewBoard> {
  return new Promise(resolve => {
    function receive(event: MessageEvent): void {
      if (event.source !== window.parent || event.origin !== origin || event.data?.type !== 'quota-preview-board') return;
      window.removeEventListener('message', receive);
      resolve(event.data.board);
    }
    window.addEventListener('message', receive);
    window.parent.postMessage('quota-preview-request', target);
  });
}

export function notifyQuotaBoard(state: 'open' | 'return'): void {
  window.parent.postMessage(`quota-preview-${state}`, target);
}
