import { ICONS } from '../icons';
import { paintIcon } from '../icon-button';
import type { ProjectMeta } from '../types';
import { desktopTitlebar, rememberDesktopHome } from './titlebar';

const TABS_KEY = 'doska.desktopProjectTabs';

function readTabs(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(TABS_KEY) ?? '[]');
    if (Array.isArray(value)) return [...new Set(value.filter((id): id is string => typeof id === 'string'))];
  } catch {
    // Повреждённое или недоступное хранилище: начинаем с активного проекта.
  }
  return [];
}

function button(label: string, className = ''): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.title = label;
  node.setAttribute('aria-label', label);
  return node;
}

interface TabState {
  projects: readonly ProjectMeta[];
  active: string | null;
  available: boolean;
}

interface TabActions {
  state(): TabState;
  home(): Promise<boolean>;
  open(id: string): Promise<boolean>;
  create(): void;
  error(): void;
}

export function mountProjectTabs(actions: TabActions): (() => void) | undefined {
  const bar = desktopTitlebar();
  const nav = bar?.querySelector<HTMLElement>('#desktop-projects');
  if (!nav) return;
  const home = nav.querySelector<HTMLButtonElement>('#desktop-home')!;
  const add = nav.querySelector<HTMLButtonElement>('#desktop-add-project')!;
  const strip = nav.querySelector<HTMLElement>('#desktop-tabs')!;
  home.innerHTML = ICONS.home;
  add.innerHTML = ICONS.plus;
  const menu = document.createElement('div');
  menu.id = 'desktop-tab-menu';
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'menu');
  nav.append(menu);

  let ids = readTabs();
  let active: string | null = null;
  let catalog: readonly ProjectMeta[] = [];
  let previousView: boolean | undefined;
  let renderKey = '';
  let renderedIds: readonly string[] | undefined;
  let busy = false;

  function setTabs(next: string[]): void {
    if (next.length === ids.length && next.every((id, i) => ids[i] === id)) return;
    ids = next;
    try {
      localStorage.setItem(TABS_KEY, JSON.stringify(ids));
    } catch {
      // Вкладки работают и без хранилища.
    }
  }

  async function navigate(run: () => Promise<unknown>): Promise<void> {
    if (busy || !actions.state().available) return;
    busy = true;
    try {
      await run();
    } catch {
      actions.error();
    } finally {
      busy = false;
      sync();
    }
  }

  function closeTabs(closing: readonly string[]): void {
    void navigate(async () => {
      if (active && closing.includes(active)) {
        const index = ids.indexOf(active);
        const neighbor =
          ids.slice(index + 1).find((id) => !closing.includes(id)) ??
          ids
            .slice(0, index)
            .reverse()
            .find((id) => !closing.includes(id));
        if (!(await (neighbor ? actions.open(neighbor) : actions.home()))) return;
      }
      setTabs(ids.filter((id) => !closing.includes(id)));
    });
  }

  function closeContextMenu(target: EventTarget | null): void {
    if (menu.popover !== 'manual' || !menu.matches(':popover-open')) return;
    if (target instanceof Node && menu.contains(target)) return;
    menu.hidePopover();
  }

  document.addEventListener('pointerdown', (event) => closeContextMenu(event.target), true);
  menu.addEventListener('focusout', (event) => closeContextMenu(event.relatedTarget));
  window.addEventListener('blur', () => closeContextMenu(null));

  function openMenu(
    anchor: HTMLButtonElement,
    label: string,
    entries: [string, () => void][],
    popover: 'auto' | 'manual' = 'auto',
  ): void {
    if (menu.matches(':popover-open')) menu.hidePopover();
    // В ранних Chromium отпускание ПКМ автоматически закрывает только что открытый popover.
    menu.popover = popover;
    menu.setAttribute('aria-label', label);
    menu.replaceChildren(
      ...entries.map(([text, run]) => {
        const item = button(text);
        item.textContent = text;
        item.tabIndex = -1;
        item.setAttribute('role', 'menuitem');
        item.addEventListener('click', () => {
          menu.hidePopover();
          anchor.focus({ preventScroll: true });
          run();
        });
        return item;
      }),
    );
    menu.onkeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        menu.hidePopover();
        anchor.focus({ preventScroll: true });
        return;
      }
      const items = [...menu.querySelectorAll('button')];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const offsets = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 };
      if (!Object.hasOwn(offsets, event.key)) return;
      event.preventDefault();
      items[(offsets[event.key as keyof typeof offsets] + items.length) % items.length]?.focus();
    };
    const rect = anchor.getBoundingClientRect();
    menu.style.top = `${rect.bottom + 4}px`;
    menu.showPopover();
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.querySelector('button')?.focus({ preventScroll: true });
  }

  home.onclick = () => {
    void navigate(actions.home);
  };
  add.onclick = () => {
    if (busy) return;
    if (menu.matches(':popover-open')) {
      menu.hidePopover();
      return;
    }
    openMenu(add, 'Добавить вкладку', [
      ['Создать проект', actions.create],
      ...catalog
        .filter(({ id }) => !ids.includes(id))
        .map(({ id, name }): [string, () => void] => [
          name,
          () => {
            void navigate(() => actions.open(id));
          },
        ]),
    ]);
  };
  strip.addEventListener(
    'wheel',
    (event) => {
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    },
    { passive: false },
  );

  function sync(): void {
    const next = actions.state();
    nav!.hidden = !next.available;
    if (!next.available) {
      if (menu.matches(':popover-open')) menu.hidePopover();
      return;
    }
    if (catalog === next.projects && active === next.active && renderedIds === ids) return;
    catalog = next.projects;
    const projectById = new Map(catalog.map((project) => [project.id, project]));
    const retained = ids.filter((id) => projectById.has(id));
    const activeChanged = active !== next.active;
    active = next.active;
    if (active && projectById.has(active) && !retained.includes(active)) retained.push(active);
    setTabs(retained);
    const isHome = active === null;
    if (isHome !== previousView) {
      rememberDesktopHome(isHome);
      previousView = isHome;
    }

    renderedIds = ids;
    const tabs = ids.map((id) => projectById.get(id)!);
    const key = JSON.stringify([active, tabs.map(({ id, name, icon }) => [id, name, icon])]);
    if (key === renderKey) return;
    renderKey = key;
    const focused = document.activeElement?.closest<HTMLElement>('.desktop-tab');
    const focusedId = focused?.dataset.project;
    const focusedClose = document.activeElement?.classList.contains('desktop-tab-close');
    let activeButton: HTMLButtonElement | undefined;
    let focusTarget: HTMLButtonElement | undefined;
    strip.replaceChildren(
      ...tabs.map(({ id, name, icon }, index) => {
        const tab = document.createElement('div');
        tab.className = 'desktop-tab';
        tab.dataset.project = id;
        const open = button(name, 'desktop-tab-open');
        if (id === active) {
          open.setAttribute('aria-current', 'true');
          activeButton = open;
        }
        const label = document.createElement('span');
        label.className = 'desktop-tab-name';
        label.textContent = name;
        const symbol = document.createElement('span');
        symbol.className = 'desktop-tab-icon';
        symbol.setAttribute('aria-hidden', 'true');
        paintIcon(symbol, icon);
        open.append(symbol, label);
        open.onclick = () => {
          if (id !== active) void navigate(() => actions.open(id));
        };

        const close = button(`Закрыть вкладку «${name}»`, 'desktop-tab-close');
        close.textContent = '×';
        close.onclick = () => closeTabs([id]);
        if (id === focusedId) focusTarget = focusedClose ? close : open;
        tab.append(open, close);
        const context = () => {
          const entries: [string, () => void][] = [['Закрыть', () => closeTabs([id])]];
          if (ids.length > 1) entries.push(['Закрыть другие', () => closeTabs(ids.filter((other) => other !== id))]);
          if (index < ids.length - 1) entries.push(['Закрыть справа', () => closeTabs(ids.slice(index + 1))]);
          openMenu(open, name, entries, 'manual');
        };
        tab.oncontextmenu = (event) => {
          event.preventDefault();
          context();
        };
        tab.onkeydown = (event) => {
          if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
          event.preventDefault();
          context();
        };
        return tab;
      }),
    );
    if (focusedId) (focusTarget ?? activeButton ?? add).focus({ preventScroll: true });
    if (activeChanged || !focusedId) activeButton?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  sync();
  return sync;
}
