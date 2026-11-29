import type { ProjectQuotaEntry, ProjectQuotaSnapshot } from './cloud-sync';
import { closePlansDialog, onPlansDialogClose, openPlansDialog, plansDialogOpen } from './plans-dialog';
import { renderSubscriptionSettings } from './subscription-settings';
import type { QuotaCard } from './board-projects';
import { createQuotaBoardFrame } from './quota-board-view';
import type { Project, ProjectMeta } from './types';

interface QuotaActions {
  renderCard(meta: ProjectMeta, options: QuotaCard): HTMLElement;
  load(id: string): Promise<Project | null>;
  remove(id: string): Promise<void>;
  sync(): Promise<boolean>;
  beforeOpen(): Promise<void>;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, run: () => void, primary = false): HTMLButtonElement {
  const node = element('button', label);
  node.type = 'button';
  node.className = `ob-btn ${primary ? 'ob-primary' : 'ob-skip'}`;
  node.addEventListener('click', run);
  return node;
}

export function createProjectQuotaDialog(actions: QuotaActions) {
  const dialog = element('dialog');
  dialog.id = 'project-quota';
  dialog.setAttribute('aria-labelledby', 'project-quota-title');
  dialog.addEventListener('cancel', e => e.preventDefault());
  dialog.addEventListener('keydown', e => e.stopPropagation());
  const content = element('div');
  content.className = 'pq-content';
  dialog.append(content);

  let snapshot: ProjectQuotaSnapshot | null = null;
  let ownerId: string | null = null;
  let limit = Infinity;
  let opening = false;
  let busy = false;
  let opened = false;
  let error = '';
  let preview: ReturnType<typeof createQuotaBoardFrame> | null = null;
  let cleanView: (() => void) | undefined;
  const marked = new Set<string>();
  const positions = new Map<string, number>();
  const previews = new Map<string, { at: number; project?: Project | null; load: Promise<Project | null> }>();
  let dragged: string | null = null;

  const projects = () => snapshot?.projects ?? [];
  const over = () => projects().length > limit;
  const upgradeText = 'Теперь вы можете сохранить все проекты и создать новые!';

  function clearView(): void {
    cleanView?.();
    cleanView = undefined;
    content.replaceChildren();
  }

  function heading(title: string): HTMLElement {
    const h = element('h2', title);
    h.id = 'project-quota-title';
    h.tabIndex = -1;
    return h;
  }

  function close(): void {
    preview?.dispose();
    dialog.classList.remove('pq-board-view');
    dialog.setAttribute('aria-labelledby', 'project-quota-title');
    dialog.removeAttribute('aria-label');
    content.hidden = false;
    clearView();
    dialog.close();
    dialog.remove();
    opened = false;
    preview = null;
    snapshot = null;
    error = '';
    dragged = null;
    marked.clear();
    positions.clear();
    previews.clear();
  }

  function render(focusId?: string): void {
    if (!opened || preview) return;
    if (!over() && !busy) marked.clear();
    clearView();
    const title = heading('Лимит проектов при синхронизации');
    const message = element('p', limit === Infinity
      ? upgradeText
      : over()
        ? `При синхронизации исчерпан лимит бесплатного тарифа. Всего проектов: ${projects().length}. Можно сохранить до ${limit}.`
        : `Все оставшиеся проекты помещаются в лимит бесплатного тарифа (${limit}).`);
    message.setAttribute('role', 'status');
    const planHint = element('p', 'На платном тарифе можно сохранить неограниченное количество проектов.');
    planHint.className = 'pq-hint';
    planHint.hidden = limit === Infinity;
    const instruction = element('p', 'Перетащите ненужные проекты в «Удалить» или нажмите корзину на карточке. Затем нажмите «Удалить выбранные».');
    instruction.className = 'pq-hint';
    instruction.hidden = !over();
    const lists = element('div');
    lists.className = 'pq-lists';
    lists.append(group(false));
    if (over() || marked.size) lists.append(group(true));
    const alert = element('p', error);
    alert.className = 'pq-error';
    alert.setAttribute('role', 'alert');
    alert.hidden = !error;
    const foot = element('footer');
    const tariffs = button('Тарифы', openTariffs);
    const remove = button('Удалить выбранные', () => { void deleteProjects(projects().filter(p => marked.has(p.meta.id))); });
    const done = button('Готово', () => { void finish(); }, true);
    tariffs.disabled = busy;
    remove.hidden = !marked.size || limit === Infinity;
    remove.disabled = busy;
    done.disabled = busy || over();
    const finishActions = element('div');
    finishActions.className = 'pq-finish-actions';
    finishActions.append(tariffs, done);
    foot.append(remove, finishActions);
    content.append(title, message, planHint, instruction, lists, alert, foot);
    const target = focusId && [...lists.querySelectorAll<HTMLButtonElement>('[data-move]')].find(b => b.dataset.move === focusId);
    if (target) target.focus();
    else title.focus({ preventScroll: true });
  }

  function group(remove: boolean): HTMLElement {
    const section = element('section');
    section.className = remove ? 'pq-group pq-group-remove' : 'pq-group pq-group-keep';
    const rows = projects().filter(p => marked.has(p.meta.id) === remove);
    const list = element('ul');
    list.className = 'home-grid';
    const title = element('h3', remove ? 'Удалить' : 'Сохранить');
    title.id = remove ? 'pq-remove-title' : 'pq-keep-title';
    section.setAttribute('aria-labelledby', title.id);
    section.append(title, list);
    if (!rows.length) section.append(element('p', 'Здесь пока нет проектов'));
    if (over() && !busy) {
      section.addEventListener('dragover', e => {
        if (!dragged || marked.has(dragged) === remove) return;
        e.preventDefault();
        section.classList.add('pq-drop-target');
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      });
      section.addEventListener('dragleave', e => {
        if (!(e.relatedTarget instanceof Node) || !section.contains(e.relatedTarget)) section.classList.remove('pq-drop-target');
      });
      section.addEventListener('drop', e => {
        if (!dragged || marked.has(dragged) === remove) return;
        e.preventDefault();
        const id = dragged;
        dragged = null;
        mark(id, remove);
      });
    }
    for (const entry of rows) list.append(projectRow(entry, remove));
    return section;
  }

  function projectRow(entry: ProjectQuotaEntry, remove: boolean): HTMLElement {
    const { id } = entry.meta;
    const row = element('li');
    row.dataset.project = id;
    row.draggable = over() && !busy;
    row.addEventListener('dragstart', e => {
      if (!row.draggable || !e.dataTransfer) { e.preventDefault(); return; }
      dragged = id;
      e.dataTransfer.setData('text/plain', id);
      e.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragend', () => {
      dragged = null;
      for (const target of content.querySelectorAll('.pq-drop-target')) target.classList.remove('pq-drop-target');
    });
    const data = loadCard(entry);
    const cardOf = () => actions.renderCard(entry.meta, {
      project: data.project ?? null,
      failed: data.project === null,
      positions,
      disabled: busy,
      move: over() ? { restore: remove, run: () => mark(id, !remove) } : undefined,
      open: pageId => { void showPreview(entry, pageId); },
    });
    const card = cardOf();
    if (data.project === undefined) {
      void data.load.then(() => { if (card.isConnected) card.replaceWith(cardOf()); });
    }
    const source = entry.cloud ? (entry.local ? 'В облаке и на устройстве' : 'В облаке') : 'Только на устройстве';
    const status = element('small', source);
    status.className = 'pq-source';
    row.append(card, status);
    return row;
  }

  function loadCard({ meta }: ProjectQuotaEntry) {
    const existing = previews.get(meta.id);
    if (existing?.at === meta.updatedAt) return existing;
    const data = { at: meta.updatedAt, project: undefined as Project | null | undefined,
      load: actions.load(meta.id).catch(() => null) };
    void data.load.then(project => { data.project = project; });
    previews.set(meta.id, data);
    return data;
  }

  function mark(id: string, remove: boolean): void {
    if (remove) marked.add(id);
    else marked.delete(id);
    render(id);
  }

  async function deleteProjects(entries: ProjectQuotaEntry[]): Promise<void> {
    if (busy) return;
    busy = true;
    error = '';
    const owner = ownerId;
    const originalLimit = limit;
    try {
      for (const { meta } of entries) {
        if (ownerId !== owner || limit !== originalLimit) break;
        if (!confirm(`Удалить проект «${meta.name}» со всеми страницами? Это действие нельзя отменить.`)) continue;
        render();
        await actions.remove(meta.id);
        if (snapshot) snapshot.projects = snapshot.projects.filter(p => p.meta.id !== meta.id);
        marked.delete(meta.id);
      }
    } catch {
      error = 'Не удалось удалить проект. Проверьте подключение и попробуйте ещё раз.';
    } finally {
      busy = false;
      render();
    }
  }

  function openTariffs(): void {
    if (plansDialogOpen()) return;
    content.inert = true;
    const off = onPlansDialogClose(() => {
      off();
      content.inert = false;
      render();
    });
    openPlansDialog('projects', undefined, { host: dialog, openPromo });
  }

  function openPromo(): void {
    clearView();
    const title = heading('Промокод');
    const host = element('div');
    content.append(title, host, button('Вернуться', () => render()));
    const view = renderSubscriptionSettings(host, { focusPromo: true, openLogin: () => render() });
    cleanView = () => view.dispose?.();
  }

  async function showPreview(entry: ProjectQuotaEntry, pageId?: string): Promise<void> {
    if (busy || preview) return;
    const owner = ownerId;
    const scroll = content.scrollTop;
    busy = true;
    error = '';
    render();
    const data = loadCard(entry);
    const project = await (data.project === null ? actions.load(entry.meta.id).catch(() => null) : data.load);
    busy = false;
    if (!opened || ownerId !== owner) return;
    function returnToProjects(failed = false): void {
      preview?.dispose();
      preview = null;
      dialog.classList.remove('pq-board-view');
      dialog.setAttribute('aria-labelledby', 'project-quota-title');
      dialog.removeAttribute('aria-label');
      content.hidden = false;
      if (failed) error = 'Не удалось открыть проект. Проверьте подключение и попробуйте ещё раз.';
      render();
      content.scrollTop = scroll;
      const row = [...content.querySelectorAll<HTMLElement>('[data-project]')].find(item => item.dataset.project === entry.meta.id);
      row?.querySelector<HTMLButtonElement>('.pq-view')?.focus({ preventScroll: true });
    }
    if (!project) { returnToProjects(true); return; }
    preview = createQuotaBoardFrame({ project, pageId }, returnToProjects);
    content.hidden = true;
    dialog.classList.add('pq-board-view');
    dialog.removeAttribute('aria-labelledby');
    dialog.setAttribute('aria-label', `Просмотр проекта «${entry.meta.name}»`);
    dialog.append(preview.frame);
  }

  async function finish(): Promise<void> {
    if (busy || over()) return;
    const owner = ownerId;
    busy = true;
    error = '';
    render();
    try {
      const synced = await actions.sync();
      if (!opened || ownerId !== owner) return;
      if (synced && !over()) close();
      else if (!over()) error = 'Не удалось сохранить все проекты в облаке. Проверьте подключение и попробуйте ещё раз.';
    } catch {
      error = 'Не удалось проверить синхронизацию. Попробуйте ещё раз.';
    } finally {
      busy = false;
      render();
    }
  }

  async function present(): Promise<void> {
    if (opening || opened || !over()) return;
    if (document.querySelector('#onboarding, #startup:not([hidden])')) return;
    const owner = ownerId;
    opening = true;
    try {
      await actions.beforeOpen();
      if (ownerId !== owner || !over()) return;
      closePlansDialog();
      document.body.append(dialog);
      dialog.showModal();
      opened = true;
      render();
    } finally {
      opening = false;
    }
  }

  const tryOpen = () => { void present().catch(console.error); };
  const observer = new MutationObserver(tryOpen);
  observer.observe(document.body, { childList: true });
  const startup = document.getElementById('startup');
  if (startup) observer.observe(startup, { attributes: true, attributeFilter: ['hidden'] });

  return {
    update(next: ProjectQuotaSnapshot): void {
      if (next.ownerId !== ownerId) return;
      snapshot = next;
      for (const id of marked) if (!projects().some(p => p.meta.id === id)) marked.delete(id);
      if (!plansDialogOpen() && !busy) render();
      tryOpen();
    },
    account(nextOwner: string | null, nextLimit: number): void {
      if (nextOwner !== ownerId) {
        if (opened) { closePlansDialog(); close(); }
        snapshot = null;
      }
      ownerId = nextOwner;
      if (nextLimit !== limit) {
        limit = nextLimit;
        if (limit === Infinity) marked.clear();
        if (!plansDialogOpen() && !busy) render();
      }
      tryOpen();
    },
  };
}
