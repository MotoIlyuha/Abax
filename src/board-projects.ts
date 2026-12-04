import type { Camera, Element, GridMode, Page, Project, ProjectMeta } from './types';
import { finishLocalPlanePlayback } from './coordinate-plane-playback';
import {
  state,
  update,
  setView,
  uid,
  canCloneCurrentProject,
  addPage,
  deletePage,
  renamePage,
  openProject,
  blankProject,
  blankPage,
  projectMeta,
  realPageId,
  canAddPageTo,
  PAGE_LIMIT_TEXT,
} from './state';
import { storage } from './storage';
import { parseProject } from './file';
import { imagesLoaded } from './renderer';
import { type AABB } from './geom';
import { collabActive, isHost } from './collab';
import { showToast } from './about';
import { createIconButton, paintIcon } from './icon-button';
import { capitalize, dayLabel, pagesLabel } from './format';
import { canCreateProject, isOverProjectLimit, PLAN_LIMITS } from './limits';
import { limitsEnforced, userPlan } from './plan';
import { proBadge, requestUpgrade } from './pro-badge';
import { openProjectDialog, type FirstProjectStep, type ProjectFormValues } from './project-dialog';
import { PAGE_NAME_MAX, PROJECT_NAME_MAX, defaultProjectName, planNote } from './project-names';
import { pushNotice } from './notify-center';
import { CONFLICT_DRAFT_TEXT, CONFLICT_TEXT, cloudStorage, openFresh, type ConflictResolution } from './cloud-sync';
import { STARTER_PROJECT_NAME, clearStarter, isPristineStarterProject, markStarter, starterId } from './sync-state';
import { incomingInvitesSection, refreshIncomingInvites } from './incoming-invites';
import { ICONS } from './icons';
import { closeIconPicker } from './icon-picker';

export interface QuotaCard {
  project: Project | null;
  failed: boolean;
  positions: Map<string, number>;
  disabled: boolean;
  move?: { restore: boolean; run(): void };
  open(pageId?: string): void;
}

/** Та же карточка, что на главной, с отдельными действиями для выбора проектов при синхронизации. */

interface BoardProjectHooks {
  profileButton: () => HTMLButtonElement;
  fitContent: () => void;
  saveCamera: () => void;
  restoreCamera: () => boolean;
  renderPageThumb: (page: Page, canvas: HTMLCanvasElement) => { cam: Camera; content: AABB | null };
  renderPages: () => void;
  refresh: () => void;
}

export function createBoardProjects(hooks: BoardProjectHooks) {
  const { profileButton, fitContent, saveCamera, restoreCamera, renderPageThumb, renderPages, refresh } = hooks;

  // ----- Сохранение -----

  let saveTimer = 0;
  function cancelSave(): void {
    clearTimeout(saveTimer);
  }

  async function saveNow(): Promise<void> {
    cancelSave();
    // просмотр по ссылке ничего не записывает: в проекте зрителя нет скрытых страниц и ответов
    if (state.linkMode) {
      state.dirty = false;
      return;
    }
    if (!state.dirty) return;
    state.dirty = false;
    await storage.save(state.project);
    const meta = projectMeta(state.project);
    state.projects = [meta, ...state.projects.filter((m) => m.id !== meta.id)];
    localStorage.setItem('doska.last', JSON.stringify({ pid: state.project.id, pageId: realPageId() }));
    renderPages();
  }

  function scheduleSave(): void {
    if (!state.dirty) return;
    cancelSave();
    saveTimer = window.setTimeout(() => {
      void saveNow();
    }, 600);
  }

  function wireProjectPersistence(): void {
    // уход в фон (свернули окно, на планшете — кнопка «Домой» или «Назад»): сохраняем сразу,
    // не дожидаясь таймера — система может выгрузить приложение раньше
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        saveCamera();
        void saveNow();
      }
    });
    window.addEventListener('beforeunload', saveCamera);
    window.addEventListener('pagehide', () => {
      finishLocalPlanePlayback();
      void saveNow();
    });
  }

  /** Можно открыть проект из файла: не просмотр по ссылке и не гость чужой доски. */
  function canOpenProjectFile(): boolean {
    return state.linkMode === null && state.collabRole !== 'guest';
  }

  /**
   * Проект из файла .json (скачанный «Скачать проект как файл»): проверка parseProject и открытие копией —
   * с новым id, чтобы не перезаписать свой проект с тем же id; права доступа и закрепление не переносятся.
   */
  async function importProjectFile(f: File): Promise<void> {
    if (!canOpenProjectFile()) return;
    let parsed: Project | null = null;
    try {
      parsed = parseProject(JSON.parse(await f.text()));
    } catch {
      parsed = null;
    }
    if (!parsed) {
      showToast('Это не файл проекта Abax');
      return;
    }
    if (limitsEnforced() && !canCreateProject(userPlan(), state.projects.length)) {
      requestUpgrade('projects');
      return;
    }
    finishLocalPlanePlayback();
    await saveNow();
    saveCamera();
    rememberOpenProject();
    const now = Date.now();
    const { permissions: _p, pinned: _pin, ...rest } = parsed;
    const p: Project = { ...rest, id: uid(), createdAt: now, updatedAt: now, ownerPlan: userPlan() };
    await storage.save(p);
    state.projects = [projectMeta(p), ...state.projects];
    openProject(p);
    if (!state.linkMode) localStorage.setItem('doska.last', JSON.stringify({ pid: p.id, pageId: realPageId() }));
    refresh();
    fitContent();
    showToast(`Проект «${p.name}» открыт`);
  }

  /** Выбор файла проекта (.json) — строка «Файл проекта» режима «Импорт». */
  function openProjectFile(): void {
    if (!canOpenProjectFile()) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) void importProjectFile(f);
    };
    input.click();
  }

  /** «Скачать проект как файл»: весь проект — файлом .json (пункт меню экспорта и режим «Экспорт» панели). */
  async function downloadProjectFile(): Promise<void> {
    if (!canCloneCurrentProject()) {
      showToast('Автор запретил сохранение проекта');
      return;
    }
    await saveNow();
    const project = state.project;
    const url = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name || 'Abax'}.json`;
    a.click();
    if (project.pages.some((page) => page.elements.some((el) => el.type === 'math'))) {
      showToast('Чтобы открыть формулы из файла, нужна версия Abax с инструментом «Рукописная формула»');
    }
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ----- Домашняя страница: проекты -----

  /**
   * Неоткрытые проекты, загруженные ради превью страниц; at — updatedAt из метаданных на момент загрузки
   * (разошлось — перезагружаем). project = null — файл не прочитался.
   */
  const homeProjects = new Map<string, { at: number; project: Project | null }>();
  const homeLoading = new Set<string>();
  /** Превью страниц на домашней: холсты переживают перестройку списка, перерисовываются по изменению. */
  const homeThumbs = new Map<string, { cv: HTMLCanvasElement; shot: { elements: Element[]; grid: GridMode } | null }>();

  /** Проект для карточки на домашней: открытый — из состояния, остальные — из кэша (null — ещё грузится). */
  function homeProject(meta: ProjectMeta): Project | null {
    if (state.project.id === meta.id) return state.project;
    const cached = homeProjects.get(meta.id);
    return cached && cached.at === meta.updatedAt ? cached.project : null;
  }

  function homeProjectFailed(meta: ProjectMeta): boolean {
    const cached = homeProjects.get(meta.id);
    return !!cached && cached.at === meta.updatedAt && !cached.project;
  }

  /** Догружает проекты, превью которых ещё нет, и перестраивает список. */
  function loadHomeProjects(): void {
    const missing = state.projects.filter(
      (m) => m.id !== state.project.id && !homeLoading.has(m.id) && homeProjects.get(m.id)?.at !== m.updatedAt,
    );
    if (missing.length === 0) return;
    for (const m of missing) homeLoading.add(m.id);
    void Promise.all(
      missing.map(async (m) => {
        const project = await storage.load(m.id).catch(() => null);
        homeProjects.set(m.id, { at: m.updatedAt, project });
        homeLoading.delete(m.id);
      }),
    ).then(() => {
      if (state.view === 'home') renderHome();
    });
  }

  /** Уходим из открытого проекта: его текущий вид — превью на домашней без повторной загрузки. */
  function rememberOpenProject(): void {
    homeProjects.set(state.project.id, { at: state.project.updatedAt, project: state.project });
  }

  /** Правка неоткрытого проекта: загрузить, изменить, сохранить; метаданные и превью — следом. */
  async function editClosedProject(id: string, edit: (p: Project) => Project, touch = true): Promise<Project | null> {
    const loaded = await storage.load(id);
    if (!loaded) return null;
    const p = edit(loaded);
    if (touch) p.updatedAt = Date.now();
    await storage.save(p);
    homeProjects.set(id, { at: p.updatedAt, project: p });
    state.projects = state.projects.map((m) => (m.id === id ? projectMeta(p) : m));
    return p;
  }

  async function openProjectHandler(project: Project, pageId?: string): Promise<void> {
    finishLocalPlanePlayback();
    await saveNow();
    saveCamera();
    if (project.id !== state.project.id) rememberOpenProject();
    openProject(project, pageId);
    if (!state.linkMode) localStorage.setItem('doska.last', JSON.stringify({ pid: project.id, pageId: realPageId() }));
    refresh();
    if (!restoreCamera()) fitContent();
  }

  /** Открывает проект с домашней (на заданной странице или первой). */
  async function openFromHome(projectId: string, pageId?: string): Promise<void> {
    // свой проект с учётом облака: на сервере версия могла стать новее (правки с другого устройства или учеников в комнате)
    const p = state.project.id === projectId ? state.project : await openFresh(projectId);
    if (p) await openProjectHandler(p, pageId);
  }

  /**
   * Проект из облака — на холст (SPEC_NIGHT5 §2.3, §2.4). keepView — обновление открытого проекта: та же страница и камера,
   * несохранённое состояние открытой версии отбрасывается (вызывающий проверил, что своих правок нет или они в копии).
   */
  async function showCloudProject(project: Project, opts: { keepView?: boolean } = {}): Promise<void> {
    homeProjects.delete(project.id);
    const meta = projectMeta(project);
    state.projects = [meta, ...state.projects.filter((m) => m.id !== meta.id)];
    if (opts.keepView && project.id === state.project.id) {
      cancelSave();
      state.dirty = false;
      const camera = { ...state.camera };
      openProject(project, realPageId());
      state.camera = camera;
      refresh();
      update();
    } else {
      await openProjectHandler(project);
    }
    document.dispatchEvent(new CustomEvent('doska:projects-changed'));
  }

  let replacingStarter = false;

  /**
   * Стартовая заглушка уступает место облачному проекту (SPEC_NIGHT5 §2.1): открыт нетронутый автоматически созданный
   * проект, а на сервере у пользователя есть проекты — открывается самый свежий, заглушка удаляется только с устройства.
   */
  async function replaceStarterWithCloud(metas: ProjectMeta[]): Promise<void> {
    const sid = starterId();
    const cloud = cloudStorage();
    if (!sid || !cloud || replacingStarter || state.linkMode || state.collabRole !== null) return;
    if (state.project.id !== sid || !isPristineStarterProject(state.project, sid)) return;
    const latest = metas.filter((m) => m.id !== sid).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!latest) return;
    replacingStarter = true;
    try {
      const p = await openFresh(latest.id);
      // пока проект грузился, пользователь мог начать рисовать — тогда заглушка уже его доска
      if (!p || starterId() !== sid || state.project.id !== sid || !isPristineStarterProject(state.project, sid))
        return;
      cancelSave();
      state.dirty = false;
      await openProjectHandler(p);
      await cloud.removeLocal(sid);
      clearStarter(sid);
      homeProjects.delete(sid);
      state.projects = [projectMeta(p), ...state.projects.filter((m) => m.id !== sid && m.id !== p.id)];
      document.dispatchEvent(new CustomEvent('doska:projects-changed'));
    } finally {
      replacingStarter = false;
    }
  }

  /**
   * Можно ли сохранить офлайн-правки копией: копия — новый проект, и конфликт не должен создавать проекты в обход лимита
   * тарифа (тогда правки — черновиком при проекте, src/conflict-draft.ts).
   */
  function canCopyOnConflict(): boolean {
    return !limitsEnforced() || canCreateProject(userPlan(), state.projects.length);
  }

  /**
   * Офлайн-конфликт разрешён: открытая доска — серверная версия, тост с переходом к копии (SPEC_NIGHT5 §2.4)
   * или с действиями над черновиком.
   */
  function applyCloudConflict(r: ConflictResolution): void {
    homeProjects.delete(r.id);
    if (state.project.id === r.id && !state.linkMode && state.collabRole === null)
      void showCloudProject(r.project, { keepView: true });
    else document.dispatchEvent(new CustomEvent('doska:projects-changed'));
    const copyId = r.copy?.id;
    if (copyId)
      pushNotice({
        title: CONFLICT_TEXT,
        level: 'warn',
        icon: 'offline',
        action: {
          label: 'Открыть копию',
          run: () => {
            void openFromHome(copyId);
          },
        },
      });
    else conflictDraftNotice(r.id, CONFLICT_DRAFT_TEXT);
  }

  /** Уведомление с действиями над черновиком офлайн-конфликта (после конфликта и по клику на индикатор в шапке). */
  function conflictDraftNotice(id: string, title: string, quiet = false): void {
    pushNotice({
      title,
      body: 'Можно оставить свою версию вместо облачной или скачать её файлом',
      level: 'warn',
      icon: 'offline',
      quiet,
      action: {
        label: 'Оставить мою версию',
        run: () => {
          void restoreConflictDraft(id);
        },
      },
      actions: [
        {
          label: 'Скачать файлом',
          run: () => {
            void downloadConflictDraft(id);
          },
        },
        {
          label: 'Удалить',
          run: () => {
            discardConflictDraft(id);
          },
        },
      ],
    });
  }

  /** «Оставить мою версию»: черновик заменяет облачную версию проекта (тот же проект, без нового). */
  async function restoreConflictDraft(id: string): Promise<void> {
    const cloud = cloudStorage();
    const draft = await cloud?.conflictDraft(id);
    if (!cloud || !draft) {
      showToast('Черновика уже нет');
      return;
    }
    const open = state.project.id === id;
    if (open && (state.linkMode || state.collabRole !== null)) {
      showToast('Сначала завершите совместную работу');
      return;
    }
    if (
      !confirm(
        `Заменить проект «${draft.name}» вашими офлайн-правками?\n\nПравки, сделанные на другом устройстве, пропадут.`,
      )
    )
      return;
    const next: Project = { ...draft, updatedAt: Date.now() };
    if (open) await showCloudProject(next, { keepView: true });
    else {
      state.projects = [projectMeta(next), ...state.projects.filter((m) => m.id !== id)];
      document.dispatchEvent(new CustomEvent('doska:projects-changed'));
    }
    await storage.save(next);
    cloud.discardConflictDraft(id);
    showToast('Оставлена ваша версия проекта');
  }

  /** «Скачать файлом»: черновик — файлом .json (его можно открыть как проект, когда лимит позволит). */
  async function downloadConflictDraft(id: string): Promise<void> {
    const draft = await cloudStorage()?.conflictDraft(id);
    if (!draft) {
      showToast('Черновика уже нет');
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.name || 'Abax'} (офлайн-правки).json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function discardConflictDraft(id: string): void {
    const cloud = cloudStorage();
    if (!cloud || !confirm('Удалить офлайн-правки? Вернуть их не получится.')) return;
    cloud.discardConflictDraft(id);
  }

  /** «Новый проект»: окно «Создать проект» (название, страница, смайл), затем — сам проект. */
  function newProjectHandler(): void {
    if (limitsEnforced() && !canCreateProject(userPlan(), state.projects.length)) {
      requestUpgrade('projects');
      return;
    }
    openProjectDialog({
      namePlaceholder: defaultProjectName(state.projects.map((m) => m.name)),
      pagePlaceholder: 'Страница 1',
      planNote: planNote(userPlan(), limitsEnforced()),
      onSubmit: (v) => {
        void createProjectHandler(v);
      },
    });
  }

  async function createProjectHandler(v: ProjectFormValues): Promise<void> {
    // пока окно было открыто, лимит мог исчерпаться (проект пришёл из облака)
    if (limitsEnforced() && !canCreateProject(userPlan(), state.projects.length)) {
      requestUpgrade('projects');
      return;
    }
    finishLocalPlanePlayback();
    await saveNow();
    saveCamera();
    rememberOpenProject();
    const blank = blankProject(v.name);
    const p: Project = { ...blank, pages: [{ ...blank.pages[0], name: v.page }], ownerPlan: userPlan() };
    if (v.icon) p.icon = v.icon;
    await storage.save(p);
    state.projects = [projectMeta(p), ...state.projects];
    openProject(p);
    refresh();
    fitContent();
  }

  async function deleteProjectHandler(id: string): Promise<void> {
    const meta = state.projects.find((m) => m.id === id);
    if (!meta) return;
    // проектов больше, чем разрешено на free: удалённый заново не создать
    const overLimit = limitsEnforced() && isOverProjectLimit(userPlan(), state.projects.length);
    const msg = overLimit
      ? `Удалить проект «${meta.name}» со всеми страницами?\n\nУ вас больше проектов, чем разрешено на бесплатном тарифе (${PLAN_LIMITS.free.maxProjects}). Заново создать удалённый проект не получится, пока не оформлена подписка Pro. Оформите подписку, чтобы снять ограничение.`
      : `Удалить проект «${meta.name}» со всеми страницами?`;
    if (!confirm(msg)) return;
    await storage.remove(id);
    await forgetDeletedProject(id);
  }

  async function deleteProjectForQuota(id: string): Promise<void> {
    const cloud = cloudStorage();
    if (!cloud) throw new Error('no-cloud');
    await cloud.removeForQuota(id);
    await forgetDeletedProject(id);
    document.dispatchEvent(new CustomEvent('doska:projects-changed'));
  }

  async function forgetDeletedProject(id: string): Promise<void> {
    homeProjects.delete(id);
    carouselPos.delete(id);
    if (openedMap()[id]) {
      delete openedMap()[id];
      saveOpened();
    }
    state.projects = state.projects.filter((m) => m.id !== id);
    if (state.project.id === id) {
      // удаляют из списка проектов — там и остаёмся
      const view = state.view;
      cancelSave();
      clearStarter(id);
      let p = state.projects.length ? await storage.load(state.projects[0].id).catch(() => null) : null;
      if (!p) {
        p = blankProject(STARTER_PROJECT_NAME);
        markStarter(p.id);
        await storage.save(p);
        state.projects = [projectMeta(p), ...state.projects];
      }
      openProject(p, undefined, view);
      localStorage.setItem('doska.last', JSON.stringify({ pid: p.id, pageId: realPageId() }));
      refresh();
      fitContent();
    }
    renderHome();
  }

  async function renameProjectHandler(id: string, name: string): Promise<void> {
    const meta = state.projects.find((m) => m.id === id);
    if (!meta) return;
    meta.name = name;
    state.projects = [...state.projects];
    if (state.project.id === id) {
      state.project = { ...state.project, name };
      await storage.save(state.project);
    } else {
      await editClosedProject(id, (p) => ({ ...p, name }), false);
    }
    renderHome();
    renderPages();
  }

  /**
   * Шаг окна первого входа «Создайте свой первый проект!»: только пока открыт стартовый проект первого запуска
   * (вошли в аккаунт и он заменился облачным — шага нет). Новый проект не создаётся — стартовый переименовывается.
   */
  function firstProjectStep(): FirstProjectStep | null {
    const id = starterId();
    if (!id || state.project.id !== id || state.linkMode || state.collabRole !== null) return null;
    return {
      namePlaceholder: state.project.name,
      pagePlaceholder: state.project.pages[0]?.name ?? 'Страница 1',
      icon: state.project.icon ?? null,
      planNote: planNote(userPlan(), limitsEnforced()),
      apply: (v) => {
        void applyFirstProject(id, v);
      },
    };
  }

  async function applyFirstProject(id: string, v: ProjectFormValues): Promise<void> {
    // пока шло знакомство, стартовый проект мог смениться облачным
    if (state.project.id !== id) return;
    await saveNow();
    const first = state.project.pages[0];
    if (first && first.name !== v.page) renamePage(first.id, v.page);
    const next: Project = { ...state.project, name: v.name };
    if (v.icon) next.icon = v.icon;
    else delete next.icon;
    state.project = next;
    await storage.save(state.project);
    state.projects = state.projects.map((m) => (m.id === id ? projectMeta(state.project) : m));
    renderPages();
    refresh();
  }

  /** Закрепить проект в избранном или открепить (дата изменения не трогается — это не правка содержимого). */
  async function togglePinnedHandler(id: string): Promise<void> {
    const meta = state.projects.find((m) => m.id === id);
    if (!meta) return;
    const pinned = meta.pinned ? undefined : true;
    if (state.project.id === id) {
      await saveNow();
      state.project = { ...state.project, pinned };
      await storage.save(state.project);
      state.projects = state.projects.map((m) => (m.id === id ? projectMeta(state.project) : m));
    } else {
      await editClosedProject(id, (p) => ({ ...p, pinned }), false);
    }
    renderHome();
  }

  async function homeAddPage(projectId: string): Promise<void> {
    const target =
      state.project.id === projectId
        ? state.project
        : homeProject(state.projects.find((m) => m.id === projectId) ?? ({ id: '', updatedAt: 0 } as ProjectMeta));
    if (target && !canAddPageTo(target)) {
      showToast(PAGE_LIMIT_TEXT);
      return;
    }
    if (state.project.id === projectId) {
      await saveNow();
      addPage();
      await saveNow();
    } else {
      await editClosedProject(projectId, (p) => ({
        ...p,
        pages: [...p.pages, blankPage(`Страница ${p.pages.length + 1}`)],
      }));
    }
    renderHome();
  }

  async function homeDeletePage(projectId: string, pageId: string): Promise<void> {
    if (state.project.id === projectId) {
      const page = state.project.pages.find((p) => p.id === pageId);
      if (!page || !confirm(`Удалить страницу «${page.name}»?`)) return;
      await saveNow();
      deletePage(pageId);
      await saveNow();
      renderHome();
      return;
    }
    const meta = state.projects.find((m) => m.id === projectId);
    const page = meta && homeProject(meta)?.pages.find((p) => p.id === pageId);
    if (!page || !confirm(`Удалить страницу «${page.name}»?`)) return;
    await editClosedProject(projectId, (p) => {
      const pages = p.pages.filter((pg) => pg.id !== pageId);
      return { ...p, pages: pages.length > 0 ? pages : [blankPage('Страница 1')] };
    });
    renderHome();
  }

  async function homeRenamePage(projectId: string, pageId: string, name: string): Promise<void> {
    if (state.project.id === projectId) {
      renamePage(pageId, name);
      await saveNow();
    } else {
      await editClosedProject(projectId, (p) => ({
        ...p,
        pages: p.pages.map((pg) => (pg.id === pageId ? { ...pg, name } : pg)),
      }));
    }
    renderHome();
  }

  /** Иконка проекта (null — убрать); дата изменения не трогается — это не правка содержимого. */
  async function setProjectIconHandler(id: string, icon: string | null): Promise<void> {
    const withIcon = (p: Project): Project => {
      const next = { ...p };
      if (icon) next.icon = icon;
      else delete next.icon;
      return next;
    };
    if (state.project.id === id) {
      await saveNow();
      state.project = withIcon(state.project);
      await storage.save(state.project);
      state.projects = state.projects.map((m) => (m.id === id ? projectMeta(state.project) : m));
    } else {
      await editClosedProject(id, withIcon, false);
    }
    renderHome();
    renderPages();
  }

  /** Кнопка-иконка проекта на домашней: клик — окно выбора иконки, как в Miro (src/icon-button.ts). */
  function projectIconButton(meta: ProjectMeta, variant: 'badge' | 'row'): HTMLButtonElement {
    return createIconButton({
      className: `project-icon ${variant}`,
      value: meta.icon ?? null,
      title: (v) => (v ? 'Сменить иконку' : 'Добавить иконку'),
      stopPropagation: true,
      onPick: (icon) => {
        void setProjectIconHandler(meta.id, icon);
      },
    }).el;
  }

  // ----- Последнее открытие: на этом устройстве, по проектам -----

  const OPENED_KEY = 'doska.opened';
  /** Когда проект открывали в последний раз и на какой странице. */
  type OpenedMap = Record<string, { at: number; page: string }>;
  let opened: OpenedMap | null = null;
  /** Проект и страница, уже записанные в «последнее открытие» (сбрасывается на домашней). */
  let openedKey = '';

  function openedMap(): OpenedMap {
    if (opened) return opened;
    try {
      const v: unknown = JSON.parse(localStorage.getItem(OPENED_KEY) || '{}');
      opened = v && typeof v === 'object' ? (v as OpenedMap) : {};
    } catch {
      opened = {};
    }
    return opened;
  }

  function saveOpened(): void {
    try {
      localStorage.setItem(OPENED_KEY, JSON.stringify(openedMap()));
    } catch {
      /* хранилище недоступно — без истории */
    }
  }

  /**
   * Открытый на доске проект и страница — в «последнее открытие» (при входе в проект и смене страницы)
   * и в doska.last: с них приложение и запустится, даже если на доске ничего не меняли.
   */
  function noteOpened(): void {
    if (state.view !== 'board' || state.linkMode || (collabActive() && !isHost())) {
      openedKey = '';
      return;
    }
    const key = `${state.project.id}:${realPageId()}`;
    if (key === openedKey) return;
    openedKey = key;
    openedMap()[state.project.id] = { at: Date.now(), page: realPageId() };
    saveOpened();
    try {
      localStorage.setItem('doska.last', JSON.stringify({ pid: state.project.id, pageId: realPageId() }));
    } catch {
      /* хранилище недоступно — запустимся с последнего сохранённого */
    }
  }

  // ----- Домашняя страница: вид сеткой и списком -----

  const HOME_VIEW_KEY = 'doska.homeView';
  type HomeView = 'grid' | 'list';

  function homeView(): HomeView {
    try {
      return localStorage.getItem(HOME_VIEW_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  }

  function setHomeView(v: HomeView): void {
    try {
      localStorage.setItem(HOME_VIEW_KEY, v);
    } catch {
      /* вид не запомнится */
    }
    renderHome();
  }

  function homeKey(): string {
    return (
      state.projects
        .map((m) => `${m.id}:${m.name}:${m.updatedAt}:${m.pageCount}:${m.pinned ? 1 : 0}:${m.icon ?? ''}`)
        .join('#') + `@${state.project.id}@${homeView()}`
    );
  }

  /** Холст превью страницы: перерисовывается, только если содержимое или фон поменялись. */
  function homeThumb(page: Page): HTMLCanvasElement {
    let entry = homeThumbs.get(page.id);
    if (!entry) {
      entry = { cv: document.createElement('canvas'), shot: null };
      homeThumbs.set(page.id, entry);
    }
    const t = entry;
    if (!t.shot || t.shot.elements !== page.elements || t.shot.grid !== page.grid) {
      const shot = { elements: page.elements, grid: page.grid };
      t.shot = shot;
      renderPageThumb(page, t.cv);
      // картинки неоткрытого проекта ещё грузятся — дорисуем, когда загрузятся
      void imagesLoaded(page.elements)?.then(() => {
        if (t.shot === shot) renderPageThumb(page, t.cv);
      });
    }
    return t.cv;
  }

  function renderHome(): void {
    const home = document.getElementById('home')!;
    const scroll = home.scrollTop;
    home.textContent = '';
    const view = homeView();
    home.dataset.view = view;
    const head = document.createElement('div');
    head.className = 'home-head';
    const logo = document.createElement('button');
    logo.className = 'home-logo';
    logo.type = 'button';
    logo.title = 'Вернуться к доске';
    logo.setAttribute('aria-label', 'Вернуться к доске');
    logo.innerHTML = `<span class="home-logo-image"><img src="logo.svg" alt="" /></span><span class="home-logo-back" aria-hidden="true">${ICONS.homeBack}</span>`;
    logo.addEventListener('click', () => setView('board'));
    const h = document.createElement('h1');
    h.textContent = 'Проекты';
    const tools = document.createElement('div');
    tools.className = 'home-tools';
    const views = document.createElement('div');
    views.className = 'home-views';
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', 'Вид');
    for (const [v, icon, title] of [
      ['grid', ICONS.grid, 'Сеткой'],
      ['list', ICONS.list, 'Списком'],
    ] as const) {
      const b = document.createElement('button');
      b.className = 'home-view';
      b.dataset.view = v;
      b.title = title;
      b.innerHTML = icon;
      b.setAttribute('aria-pressed', String(v === view));
      b.addEventListener('click', () => setHomeView(v));
      views.appendChild(b);
    }
    const newBtn = document.createElement('button');
    newBtn.className = 'new-project';
    newBtn.innerHTML = ICONS.plus;
    newBtn.append('Новый проект');
    // четвёртый проект на бесплатном тарифе — бейдж Pro
    newBtn.appendChild(
      proBadge('projects', {
        className: 'new-project-pro',
        needed: state.projects.length >= PLAN_LIMITS.free.maxProjects,
      }),
    );
    newBtn.addEventListener('click', () => {
      newProjectHandler();
    });
    const tutor = document.createElement('a');
    tutor.className = 'home-tutor';
    tutor.href = '?route=tutor';
    tutor.textContent = 'Abax Tutor';
    tutor.title = 'Кабинет репетитора (календарь и ученики)';
    tools.append(tutor, views, newBtn, profileButton());
    head.append(logo, h, tools);
    home.appendChild(head);
    // приглашения по почте (SPEC_NIGHT5 §7): карточки над проектами; список обновляется не чаще раза в 30 с
    const invitesBlock = incomingInvitesSection();
    if (invitesBlock) home.appendChild(invitesBlock);
    void refreshIncomingInvites();
    const pinned = state.projects.filter((m) => m.pinned);
    const rest = state.projects.filter((m) => !m.pinned);
    const seen = new Set<string>();
    if (pinned.length > 0) home.appendChild(homeSection('Избранное', pinned, view, seen));
    if (rest.length > 0 || pinned.length === 0)
      home.appendChild(homeSection(pinned.length > 0 ? 'Остальные проекты' : '', rest, view, seen));
    for (const id of homeThumbs.keys()) if (!seen.has(id)) homeThumbs.delete(id);
    home.scrollTop = scroll;
    loadHomeProjects();
  }

  /** Раздел домашней: заголовок (если есть) и проекты — карточками или строками списка. */
  function homeSection(title: string, metas: ProjectMeta[], view: HomeView, seen: Set<string>): HTMLElement {
    const section = document.createElement('section');
    section.className = 'home-section';
    if (title) {
      const h = document.createElement('h2');
      h.className = 'home-section-title';
      h.textContent = title;
      section.appendChild(h);
    }
    if (view === 'grid') {
      const grid = document.createElement('div');
      grid.className = 'home-grid';
      for (const meta of metas) grid.appendChild(projectCard(meta, seen));
      section.appendChild(grid);
      return section;
    }
    const list = document.createElement('div');
    list.className = 'home-list';
    const head = document.createElement('div');
    head.className = 'home-list-head';
    for (const text of ['', 'Название', 'Страниц', 'Открыт', '']) {
      const c = document.createElement('span');
      c.textContent = text;
      head.appendChild(c);
    }
    list.appendChild(head);
    for (const meta of metas) list.appendChild(projectRow(meta));
    section.appendChild(list);
    return section;
  }

  function projectCardIconAction(title: string, icon: string, run: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'project-del';
    button.title = title;
    button.innerHTML = icon;
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      run();
    });
    return button;
  }

  /** Звёздочка «в избранное» и корзина — у карточки и у строки списка. */
  function projectActions(meta: ProjectMeta): HTMLButtonElement[] {
    const pin = document.createElement('button');
    pin.className = 'project-pin';
    pin.title = meta.pinned ? 'Убрать из избранного' : 'Закрепить в избранном';
    pin.setAttribute('aria-pressed', String(!!meta.pinned));
    pin.innerHTML = ICONS.star;
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      void togglePinnedHandler(meta.id);
    });
    const del = projectCardIconAction('Удалить проект', ICONS.trash, () => {
      void deleteProjectHandler(meta.id);
    });
    return [pin, del];
  }

  /**
   * Клик по карточке или строке открывает проект на странице page(); по названию — с задержкой:
   * это может быть начало двойного клика (переименование).
   */
  function wireProjectOpen(host: HTMLElement, meta: ProjectMeta, page: () => string | undefined): void {
    let timer = 0;
    host.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('button, input, .carousel-page')) return;
      clearTimeout(timer);
      const delay = t.closest('.project-name') ? 300 : 0;
      timer = window.setTimeout(() => {
        void openFromHome(meta.id, page());
      }, delay);
    });
    host.querySelector('.project-name')!.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      clearTimeout(timer);
      startProjectRename(host, meta.id, meta.name);
    });
  }

  function quotaProjectCard(meta: ProjectMeta, options: QuotaCard): HTMLElement {
    return projectCard(meta, undefined, options);
  }

  /** Карусель страниц с иконкой проекта, под ней название и сведения. */
  function projectCard(meta: ProjectMeta, seen?: Set<string>, quota?: QuotaCard): HTMLElement {
    const card = document.createElement('div');
    card.className = 'project-card';
    card.classList.toggle('pinned', !quota && !!meta.pinned);
    card.classList.toggle('current', state.project.id === meta.id);
    const preview = document.createElement('div');
    preview.className = 'project-preview';
    const project = quota ? quota.project : homeProject(meta);
    if (project) {
      if (seen) for (const page of project.pages) seen.add(page.id);
      buildCarousel(preview, project, quota?.positions);
    } else {
      const empty = document.createElement('div');
      empty.className = 'project-preview-empty';
      // пока проект грузится — пустое превью; не прочитался — так и пишем
      if (quota ? quota.failed : homeProjectFailed(meta)) empty.textContent = 'Не удалось загрузить страницы';
      preview.appendChild(empty);
    }
    const value = project?.icon ?? meta.icon;
    if (!quota) preview.appendChild(projectIconButton(meta, 'badge'));
    else if (value) {
      const icon = document.createElement('span');
      icon.className = 'project-icon badge';
      paintIcon(icon, value);
      preview.append(icon);
    }
    const title = document.createElement('div');
    title.className = 'project-title';
    const name = document.createElement('span');
    name.className = 'project-name';
    name.textContent = meta.name;
    title.append(name);
    if (quota) {
      const view = document.createElement('button');
      view.className = 'pq-view';
      view.type = 'button';
      view.textContent = 'Просмотр';
      view.setAttribute('aria-label', `Просмотр проекта «${meta.name}»`);
      view.disabled = quota.disabled;
      view.addEventListener('click', () => quota.open(project?.pages[quota.positions.get(meta.id) ?? 0]?.id));
      title.append(view);
      if (quota.move) {
        const { restore, run } = quota.move;
        const label = restore ? 'Вернуть проект' : 'Удалить проект';
        const move = projectCardIconAction(label, restore ? ICONS.undo : ICONS.trash, run);
        move.setAttribute('aria-label', `${label} «${meta.name}»`);
        move.classList.toggle('pq-restore', restore);
        move.disabled = quota.disabled;
        move.dataset.move = meta.id;
        title.append(move);
      }
    } else {
      name.title = 'Двойной клик - переименовать';
      title.append(...projectActions(meta));
    }
    const info = document.createElement('div');
    info.className = 'project-info';
    info.textContent = `${pagesLabel(meta.pageCount)} · изменён ${dayLabel(meta.updatedAt)}`;
    card.append(preview, title, info);
    if (!quota) wireProjectOpen(card, meta, () => project?.pages[carouselPos.get(meta.id) ?? 0]?.id);
    return card;
  }

  /** Строка списка: иконка, название и дата изменения, число страниц, последнее открытие, действия. */
  function projectRow(meta: ProjectMeta): HTMLElement {
    const row = document.createElement('div');
    row.className = 'project-card project-row';
    row.classList.toggle('pinned', !!meta.pinned);
    row.classList.toggle('current', state.project.id === meta.id);
    const main = document.createElement('div');
    main.className = 'project-main';
    const name = document.createElement('span');
    name.className = 'project-name';
    name.textContent = meta.name;
    name.title = 'Двойной клик - переименовать';
    const info = document.createElement('span');
    info.className = 'project-info';
    info.textContent = `Изменён ${dayLabel(meta.updatedAt)}`;
    main.append(name, info);
    const pages = document.createElement('span');
    pages.className = 'project-cell project-pages';
    pages.textContent = String(meta.pageCount);
    const last = openedMap()[meta.id];
    const openedCell = document.createElement('span');
    openedCell.className = 'project-cell project-opened';
    openedCell.textContent = last ? capitalize(dayLabel(last.at)) : '-';
    const actions = document.createElement('div');
    actions.className = 'project-actions';
    actions.append(...projectActions(meta));
    row.append(projectIconButton(meta, 'row'), main, pages, openedCell, actions);
    wireProjectOpen(row, meta, () => openedMap()[meta.id]?.page);
    return row;
  }

  /** Позиция карусели по проектам: пока открыта домашняя; при входе на неё — с последней открытой страницы. */
  const carouselPos = new Map<string, number>();

  /** С какой страницы начинать карусель: последняя открытая на этом устройстве, у открытого проекта — текущая. */
  function carouselStart(project: Project): number {
    const page = openedMap()[project.id]?.page ?? (state.project.id === project.id ? state.pageId : undefined);
    return Math.max(
      0,
      project.pages.findIndex((p) => p.id === page),
    );
  }

  /**
   * Карусель страниц в превью карточки: стрелки и точки (листается и пальцем), номер и название страницы
   * (двойной клик — переименовать), добавить и удалить страницу. Клик по превью открывает показанную страницу.
   */
  function buildCarousel(preview: HTMLElement, project: Project, quotaPositions?: Map<string, number>): void {
    const pages = project.pages;
    const positions = quotaPositions ?? carouselPos;
    const last = pages.length - 1;
    const track = document.createElement('div');
    track.className = 'carousel-track';
    const slides = pages.map((pg) => {
      const slide = document.createElement('div');
      slide.className = 'carousel-slide';
      slide.dataset.page = pg.id;
      track.appendChild(slide);
      return slide;
    });
    const label = document.createElement('div');
    label.className = 'carousel-page';
    if (!quotaPositions) label.title = 'Двойной клик - переименовать страницу';
    const num = document.createElement('span');
    num.className = 'page-num';
    const pageName = document.createElement('span');
    pageName.className = 'carousel-name';
    label.append(num, pageName);
    const arrow = (cls: string, icon: string, title: string, step: number): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = cls;
      b.title = title;
      b.innerHTML = icon;
      b.addEventListener('click', () => go(i + step));
      return b;
    };
    const prev = arrow('carousel-prev', ICONS.chevronLeft, 'Предыдущая страница', -1);
    const next = arrow('carousel-next', ICONS.chevron, 'Следующая страница', 1);
    const dots = document.createElement('div');
    dots.className = 'carousel-dots';
    dots.hidden = pages.length < 2;
    const dotEls = pages.map((pg, k) => {
      const d = document.createElement('button');
      d.className = 'carousel-dot';
      d.title = pg.name;
      d.addEventListener('click', () => go(k));
      dots.appendChild(d);
      return d;
    });
    preview.append(track, label, prev, next, dots);

    let i = Math.min(last, positions.get(project.id) ?? carouselStart(project));
    const show = () => {
      positions.set(project.id, i);
      track.style.transform = `translateX(${-i * 100}%)`;
      // холсты превью — только у показанной страницы и соседних: проект может быть большим
      for (let k = Math.max(0, i - 1); k <= Math.min(last, i + 1); k++) {
        if (slides[k].firstChild) continue;
        const page = pages[k];
        if (quotaPositions) {
          const thumb = document.createElement('canvas');
          renderPageThumb(page, thumb);
          void imagesLoaded(page.elements)?.then(() => {
            if (thumb.isConnected) renderPageThumb(page, thumb);
          });
          slides[k].appendChild(thumb);
        } else slides[k].appendChild(homeThumb(page));
      }
      num.textContent = String(i + 1);
      pageName.textContent = pages[i].name;
      prev.hidden = i === 0;
      next.hidden = i === last;
      dotEls.forEach((d, k) => d.classList.toggle('active', k === i));
    };
    const go = (k: number) => {
      i = Math.max(0, Math.min(last, k));
      track.classList.add('animate');
      show();
    };
    show();

    // пальцем: смахнуть влево или вправо; смахивание — не клик
    let swipe: { x: number; y: number } | null = null;
    let swiped = false;
    preview.addEventListener('pointerdown', (e) => {
      swipe = { x: e.clientX, y: e.clientY };
      swiped = false;
    });
    preview.addEventListener('pointerup', (e) => {
      if (!swipe) return;
      const dx = e.clientX - swipe.x,
        dy = e.clientY - swipe.y;
      swipe = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        swiped = true;
        go(i + (dx < 0 ? 1 : -1));
      }
    });
    preview.addEventListener('click', (e) => {
      // кнопки карусели — не открытие страницы
      if (
        swiped ||
        (e.target as HTMLElement).closest('.carousel-prev, .carousel-next, .carousel-dots, .carousel-tools')
      ) {
        e.stopPropagation();
        swiped = false;
      }
    });
    if (!quotaPositions) {
      const tools = document.createElement('div');
      tools.className = 'carousel-tools';
      const add = document.createElement('button');
      add.className = 'carousel-add';
      add.title = 'Новая страница';
      add.innerHTML = ICONS.plus;
      add.addEventListener('click', () => {
        carouselPos.set(project.id, pages.length);
        void homeAddPage(project.id);
      });
      const del = document.createElement('button');
      del.className = 'carousel-del';
      del.title = 'Удалить страницу';
      del.innerHTML = ICONS.del;
      del.addEventListener('click', () => {
        void homeDeletePage(project.id, pages[i].id);
      });
      tools.append(add, del);
      preview.append(tools);
      label.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        startCarouselRename(pageName, project.id, pages[i].id, pages[i].name);
      });
    }
  }

  function startProjectRename(card: HTMLElement, projectId: string, oldName: string): void {
    const nameEl = card.querySelector('.project-name')!;
    const input = document.createElement('input');
    input.className = 'project-rename';
    input.value = oldName;
    input.maxLength = PROJECT_NAME_MAX;
    input.spellcheck = false;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (v && v !== oldName) void renameProjectHandler(projectId, v);
      else renderHome();
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') {
        done = true;
        renderHome();
      }
    });
  }

  function startCarouselRename(nameEl: HTMLElement, projectId: string, pageId: string, oldName: string): void {
    const input = document.createElement('input');
    input.value = oldName;
    input.maxLength = PAGE_NAME_MAX;
    input.spellcheck = false;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (v && v !== oldName) void homeRenamePage(projectId, pageId, v);
      else renderHome();
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') {
        done = true;
        renderHome();
      }
    });
  }

  let lastHomeKey = '';

  function syncHome(onEnter: () => void): void {
    const home = document.getElementById('home')!;
    const isHome = state.view === 'home';
    if (home.hidden === isHome) {
      home.hidden = !isHome;
      if (isHome) {
        carouselPos.clear();
        lastHomeKey = '';
        onEnter();
      }
      closeIconPicker();
    }
    noteOpened();
    if (!isHome) return;
    const key = homeKey();
    if (key !== lastHomeKey) {
      lastHomeKey = key;
      renderHome();
    }
  }

  return {
    saveNow,
    scheduleSave,
    wireProjectPersistence,
    canOpenProjectFile,
    importProjectFile,
    openProjectFile,
    downloadProjectFile,
    showCloudProject,
    replaceStarterWithCloud,
    canCopyOnConflict,
    applyCloudConflict,
    conflictDraftNotice,
    deleteProjectForQuota,
    renameProjectHandler,
    firstProjectStep,
    setProjectIconHandler,
    syncHome,
    renderHome,
    quotaProjectCard,
  };
}
