const COLLAPSED_HEIGHT = 208;

export function createStatementFolder() {
  const syncs = new Map<Element, () => void>();
  const observer = new ResizeObserver(entries => {
    for (const { target } of entries) syncs.get(target)?.();
  });
  let nextId = 0;
  return {
    wrap(statement: HTMLElement, prefix: string): HTMLElement {
      const wrapper = document.createElement('div');
      wrapper.className = 'task-statement-fold';
      const viewport = document.createElement('div');
      viewport.className = 'task-statement-viewport';
      viewport.style.setProperty('--task-statement-height', COLLAPSED_HEIGHT + 'px');
      viewport.id = prefix + '-statement-' + ++nextId;
      viewport.append(statement);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'task-statement-toggle';
      toggle.setAttribute('aria-controls', viewport.id);
      toggle.hidden = true;
      wrapper.append(viewport, toggle);
      let expanded = false;
      const sync = (): void => {
        // Закрытая панель и отфильтрованные карточки не имеют размеров.
        if (!statement.offsetWidth) return;
        const long = statement.offsetHeight > COLLAPSED_HEIGHT;
        const collapsed = long && !expanded;
        toggle.hidden = !long;
        toggle.textContent = expanded ? 'Свернуть' : 'Показать полностью';
        toggle.setAttribute('aria-expanded', String(expanded));
        viewport.classList.toggle('is-collapsed', collapsed);
        for (const control of statement.querySelectorAll<HTMLElement>('.task-bank-table[tabindex], a[href]')) {
          control.tabIndex = collapsed ? -1 : 0;
        }
      };
      toggle.addEventListener('click', () => {
        expanded = !expanded;
        sync();
        if (!expanded) toggle.scrollIntoView({ block: 'nearest' });
      });
      syncs.set(statement, sync);
      observer.observe(statement);
      return wrapper;
    },
    clear(): void {
      observer.disconnect();
      syncs.clear();
    },
  };
}
