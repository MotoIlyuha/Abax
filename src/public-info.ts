/** В веб-версии используем страницы текущей сборки, в Electron открываем их в браузере. */
export function publicInfoUrl(page: 'plans' | 'offer' | 'privacy' | 'contacts' | 'terms'): string {
  const base = location.protocol === 'file:' ? 'https://board.abaxboard.ru/' : document.baseURI;
  return new URL(`${page}/index.html`, base).href;
}

export function publicInfoLink(page: Parameters<typeof publicInfoUrl>[0], text: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = publicInfoUrl(page);
  link.textContent = text;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
