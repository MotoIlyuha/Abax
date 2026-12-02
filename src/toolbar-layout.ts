import { toolbarRows, type ToolbarConfig, type ToolbarItem } from './toolbar';

/** Собирает элементы и разделители в островки для доски и предпросмотра. */
export function toolbarIslands(config: ToolbarConfig): (ToolbarItem | 'separator')[][] {
  const islands: (ToolbarItem | 'separator')[][] = [[]];
  for (const row of toolbarRows(config, 'items')) {
    if (row.type === 'island') islands.push([]);
    else if (row.type === 'separator') islands[islands.length - 1].push('separator');
    else if (row.type === 'tool' || (row.type === 'group' && row.tools.length)) islands[islands.length - 1].push(row);
  }
  return islands.filter((island) => island.some((item) => item !== 'separator'));
}

export function createToolbarIsland(): HTMLElement {
  const island = document.createElement('div');
  island.className = 'toolbar-island';
  const content = document.createElement('div');
  content.className = 'tool-group toolbar-island-content';
  island.append(content);
  return island;
}

/** Прокрутка островка останавливается на границе кнопки. */
export function enableIslandScroll(island: HTMLElement): () => void {
  const content = island.firstElementChild as HTMLElement;
  const sync = () => {
    const horizontal = getComputedStyle(content).flexDirection === 'row';
    const controls = [...content.querySelectorAll<HTMLElement>('.tool:not([hidden])')].filter(
      (control) => control.getClientRects().length,
    );
    island.classList.toggle('can-scroll', controls.length > 3);
    const last = controls.at(-1);
    const viewport = horizontal ? content.clientWidth : content.clientHeight;
    let padding = 0;
    if (last && viewport) {
      const position = (control: HTMLElement) => (horizontal ? control.offsetLeft : control.offsetTop);
      const end = position(last) + (horizontal ? last.offsetWidth : last.offsetHeight);
      if (end - position(controls[0]) > viewport) {
        const firstWhole = controls.find((control) => end - position(control) <= viewport);
        if (firstWhole) padding = viewport - (end - position(firstWhole));
      }
    }
    const axis = horizontal ? 'paddingRight' : 'paddingBottom';
    const other = horizontal ? 'paddingBottom' : 'paddingRight';
    if (content.style[other]) content.style[other] = '';
    if (content.style[axis] !== padding + 'px') content.style[axis] = padding + 'px';
    const offset = horizontal ? content.scrollLeft : content.scrollTop;
    const max = horizontal ? content.scrollWidth - content.clientWidth : content.scrollHeight - content.clientHeight;
    island.classList.toggle('more-before', offset > 1);
    island.classList.toggle('more-after', offset < max - 1);
  };
  const observer = new ResizeObserver(sync);
  observer.observe(content);
  const visibility = new MutationObserver(sync);
  visibility.observe(content, { subtree: true, attributeFilter: ['hidden'] });
  content.addEventListener('scroll', sync, { passive: true });
  return () => {
    content.removeEventListener('scroll', sync);
    observer.disconnect();
    visibility.disconnect();
  };
}
