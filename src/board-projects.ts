import { confirmCallExit } from './board-call';
import type { Camera, Page, Project, ProjectMeta } from './types';
import { finishLocalPlanePlayback } from './coordinate-plane-playback';
import { finishLocalTrigPlayback } from './trigonometric-circle-playback';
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
import { gestureActive } from './gesture';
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
import { createSpringSelect, type SpringSelect } from './spring-select';
import { createHomeTierButton } from './tier-button';
import { publicInfoLink } from './public-info';
import { RELEASES_URL } from './desktop-app';
import { REPO_URL } from './updates';
import { renderHomeExamples } from './home-examples';
import { openProjectDialog, type FirstProjectStep, type ProjectFormValues } from './project-dialog';
import { PAGE_NAME_MAX, PROJECT_NAME_MAX, defaultProjectName, planNote } from './project-names';
import { pushNotice } from './notify-center';
import { CONFLICT_DRAFT_TEXT, CONFLICT_TEXT, cloudStorage, openFresh, type ConflictResolution } from './cloud-sync';
import {
  STARTER_PROJECT_NAME,
  SYNC_STATUS_TEXT,
  clearStarter,
  isPristineStarterProject,
  markStarter,
  starterId,
} from './sync-state';
import { incomingInvitesSection, refreshIncomingInvites } from './incoming-invites';
import { ICONS, MORE_ICON, NOTICE_ICONS, UPLOAD_ICON } from './icons';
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
  openTutor: () => void;
  fitContent: () => void;
  saveCamera: () => void;
  restoreCamera: () => boolean;
  renderPageThumb: (page: Page, canvas: HTMLCanvasElement, quality?: 'detail') => { cam: Camera; content: AABB | null };
  renderPages: () => void;
  refresh: () => void;
}

export function createBoardProjects(hooks: BoardProjectHooks) {
  const { profileButton, openTutor, fitContent, saveCamera, restoreCamera, renderPageThumb, renderPages, refresh } =
    hooks;

  // ----- Сохранение -----

  let saveTimer = 0;
  let pendingSave: Promise<unknown> | undefined;
  function cancelSave(): void {
    clearTimeout(saveTimer);
  }

  async function saveNow(): Promise<void> {
    cancelSave();
    while (pendingSave) await pendingSave;
    // просмотр по ссылке ничего не записывает: в проекте зрителя нет скрытых страниц и ответов
    if (state.linkMode) {
      state.dirty = false;
      return;
    }
    if (!state.dirty) return;
    state.dirty = false;
    try {
      pendingSave = storage.save(state.project);
      await pendingSave;
    } catch (error) {
      state.dirty = true;
      throw error;
    } finally {
      pendingSave = undefined;
    }
    const meta = projectMeta(state.project);
    state.projects = [meta, ...state.projects.filter((m) => m.id !== meta.id)];
    localStorage.setItem('doska.last', JSON.stringify({ pid: state.project.id, pageId: realPageId() }));
    renderPages();
  }

  function scheduleSave(): void {
    if (!state.dirty) return;
    cancelSave();
    saveTimer = window.setTimeout(() => {
      if (gestureActive()) {
        scheduleSave();
        return;
      }
      void saveNow().catch((error) => {
        console.error('Не удалось автосохранить проект', error);
      });
    }, 600);
  }

  function wireProjectPersistence(): void {
    // уход в фон (свернули окно, на планшете — кнопка «Домой» или «Назад»): сохраняем сразу,
    // не дожидаясь таймера — система может выгрузить приложение раньше
    const updateConnection = () => {
      if (state.view === 'home') renderHome();
    };
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    cloudStorage()?.onStatus(scheduleHomeSync);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        saveCamera();
        void saveNow();
      }
    });
    window.addEventListener('beforeunload', saveCamera);
    window.addEventListener('pagehide', () => {
      finishLocalPlanePlayback();
      finishLocalTrigPlayback();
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
    const project = await createProjectCopy(parsed);
    if (project) showToast(`Проект «${project.name}» открыт`);
  }

  function projectLimitReached(): boolean {
    return limitsEnforced() && !canCreateProject(userPlan(), state.projects.length);
  }

  function freeProjectLimitReached(): boolean {
    return userPlan() === 'free' && projectLimitReached();
  }

  const CLEARED_CATALOG_KEY = 'doska.clearedCatalogStarter';

  function clearedCatalogStarter(): Project | null {
    const project = state.project;
    try {
      return localStorage.getItem(CLEARED_CATALOG_KEY) === project.id && isPristineStarterProject(project, starterId())
        ? project
        : null;
    } catch {
      return null;
    }
  }

  async function removeClearedStarter(project: Project): Promise<void> {
    const starter = clearedCatalogStarter();
    if (!starter || starter.id === project.id) return;
    const cloud = cloudStorage();
    await (cloud ? cloud.removeLocal(starter.id) : storage.remove(starter.id));
    clearStarter(starter.id);
    state.projects = state.projects.filter((meta) => meta.id !== starter.id);
  }

  let copying = false;
  async function createProjectCopy(source: Project, name = source.name): Promise<Project | null> {
    if (copying) return null;
    if (projectLimitReached()) {
      requestUpgrade('projects');
      return null;
    }
    if (!confirmCallExit()) return null;
    copying = true;
    try {
      finishLocalPlanePlayback();
      finishLocalTrigPlayback();
      await saveNow();
      if (projectLimitReached()) {
        requestUpgrade('projects');
        return null;
      }
      saveCamera();
      rememberOpenProject();
      const now = Date.now();
      const { permissions: _permissions, pinned: _pinned, ...data } = structuredClone(source);
      const project: Project = { ...data, id: uid(), name, createdAt: now, updatedAt: now, ownerPlan: userPlan() };
      await storage.save(project);
      await removeClearedStarter(project).catch(() => undefined);
      state.projects = [projectMeta(project), ...state.projects];
      openProject(project);
      refresh();
      fitContent();
      return project;
    } catch {
      showToast('Не удалось сохранить копию проекта');
      return null;
    } finally {
      copying = false;
    }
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
    exportProject(state.project);
  }

  function exportProject(project: Project): void {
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
  type HomeThumb = {
    cv: HTMLCanvasElement;
    shot: Pick<Page, 'elements' | 'grid' | 'backgroundColor' | 'coordLabels'> | null;
  };
  const homeThumbs = new Map<string, Map<string, HomeThumb>>();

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

  /** Загружает только проекты рядом с видимой частью каталога. */
  function loadHomeProject(meta: ProjectMeta, retry = false): void {
    if (homeLoading.has(meta.id) || (!retry && homeProjects.get(meta.id)?.at === meta.updatedAt)) return;
    homeLoading.add(meta.id);
    void storage
      .load(meta.id)
      .catch(() => null)
      .then((project) => {
        homeLoading.delete(meta.id);
        if (state.projects.find((item) => item.id === meta.id)?.updatedAt !== meta.updatedAt) {
          const current = state.projects.find((item) => item.id === meta.id);
          if (current && state.view === 'home') loadHomeProject(current);
          return;
        }
        homeProjects.set(meta.id, { at: meta.updatedAt, project });
        if (state.view !== 'home') return;
        const card = [...document.querySelectorAll<HTMLElement>('#home .home-grid .project-card')].find(
          (node) => node.dataset.project === meta.id,
        );
        if (card && (retry || (!card.contains(document.activeElement) && !card.querySelector(':popover-open')))) {
          const keepFocus = card.contains(document.activeElement);
          const replacement = projectCard(meta);
          card.replaceWith(replacement);
          if (keepFocus) replacement.focus({ preventScroll: true });
          scheduleHomeSync();
        } else if (card) {
          card.addEventListener(
            'focusout',
            () => {
              requestAnimationFrame(() => {
                if (card.isConnected && !card.contains(document.activeElement)) {
                  card.replaceWith(projectCard(meta));
                  scheduleHomeSync();
                }
              });
            },
            { once: true },
          );
        }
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

  function stillOnProject(): () => boolean {
    const { project, view, linkMode, collabRole } = state;
    return () =>
      state.project.id === project.id &&
      state.view === view &&
      state.linkMode === linkMode &&
      state.collabRole === collabRole;
  }

  async function saveBeforeNavigation(current: () => boolean): Promise<boolean> {
    do {
      finishLocalPlanePlayback();
      finishLocalTrigPlayback();
      await saveNow();
      if (!current()) return false;
    } while (state.dirty);
    saveCamera();
    return true;
  }

  async function goHome(): Promise<boolean> {
    if (state.view === 'home') return true;
    if (!confirmCallExit() || !(await saveBeforeNavigation(stillOnProject()))) return false;
    setView('home');
    return true;
  }

  async function openProjectHandler(project: Project, pageId?: string, available = () => true): Promise<boolean> {
    const source = state.project;
    const sameProject = project.id === source.id;
    if (!sameProject && !confirmCallExit()) return false;
    const current = stillOnProject();
    if (!(await saveBeforeNavigation(() => current() && available()))) return false;
    if (!sameProject) rememberOpenProject();
    openProject(project === source ? state.project : project, pageId);
    if (!state.linkMode) localStorage.setItem('doska.last', JSON.stringify({ pid: project.id, pageId: realPageId() }));
    refresh();
    if (!restoreCamera()) fitContent();
    return true;
  }

  /** Открыть выбранную при входе доску на последней просмотренной странице. */
  async function openRecentProject(id: string): Promise<boolean> {
    return openFromHome(id, openedMap()[id]?.page);
  }

  /** Открывает проект с домашней (на заданной странице или первой). */
  async function openFromHome(projectId: string, pageId?: string, available = () => true): Promise<boolean> {
    // свой проект с учётом облака: на сервере версия могла стать новее (правки с другого устройства или учеников в комнате)
    const current = stillOnProject();
    if (!available()) return false;
    const p = state.project.id === projectId ? state.project : await openFresh(projectId);
    if (!current() || !available()) return false;
    if (p) return openProjectHandler(p, pageId, available);
    showToast('Не удалось открыть проект');
    return false;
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
      if (!(await openProjectHandler(p))) return;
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
    if (!confirmCallExit()) return;
    // пока окно было открыто, лимит мог исчерпаться (проект пришёл из облака)
    if (limitsEnforced() && !canCreateProject(userPlan(), state.projects.length)) {
      requestUpgrade('projects');
      return;
    }
    const current = stillOnProject();
    if (!(await saveBeforeNavigation(current))) return;
    const blank = blankProject(v.name);
    const p: Project = { ...blank, pages: [{ ...blank.pages[0], name: v.page }], ownerPlan: userPlan() };
    if (v.icon) p.icon = v.icon;
    await storage.save(p);
    if (current()) await removeClearedStarter(p).catch(() => undefined);
    state.projects = [projectMeta(p), ...state.projects];
    // Пока записывался новый проект, на прежней доске могли появиться правки.
    if (!current() || !(await saveBeforeNavigation(current))) {
      document.dispatchEvent(new CustomEvent('doska:projects-changed'));
      return;
    }
    rememberOpenProject();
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
        if (state.projects.length === 0) localStorage.setItem(CLEARED_CATALOG_KEY, p.id);
        await storage.save(p);
        state.projects = [projectMeta(p), ...state.projects];
      }
      openProject(p, undefined, view);
      localStorage.setItem('doska.last', JSON.stringify({ pid: p.id, pageId: realPageId() }));
      refresh();
      fitContent();
    }
    renderHome();
    document.dispatchEvent(new CustomEvent('doska:projects-changed'));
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
    document.dispatchEvent(new CustomEvent('doska:projects-changed'));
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

  async function homeAddPage(projectId: string, target: Project): Promise<void> {
    if (!canAddPageTo(target)) {
      showToast(PAGE_LIMIT_TEXT);
      return;
    }
    if (state.project.id === projectId) {
      await saveNow();
      addPage();
      await saveNow();
    } else {
      await editClosedProject(projectId, (p) =>
        canAddPageTo(p) ? { ...p, pages: [...p.pages, blankPage('Страница ' + (p.pages.length + 1))] } : p,
      );
    }
    renderHome();
  }

  async function homeDeletePage(projectId: string, page: Page): Promise<void> {
    if (!confirm('Удалить страницу «' + page.name + '»?')) return;
    const pageId = page.id;
    if (state.project.id === projectId) {
      await saveNow();
      deletePage(pageId);
      await saveNow();
      renderHome();
      return;
    }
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
    document.querySelector<HTMLElement>('#home .home-view[aria-pressed=true]')?.focus({ preventScroll: true });
  }

  const homeSorts = ['updated', 'opened', 'name'] as const;
  type HomeSort = (typeof homeSorts)[number];
  let sort: HomeSort = 'updated';
  try {
    const saved = localStorage.getItem('doska.homeSort');
    sort = homeSorts.find((option) => option === saved) ?? sort;
  } catch {
    /* сохранение настроек может быть недоступно */
  }
  let query = '';
  let examplesExpanded = false;

  function sortedProjects(): ProjectMeta[] {
    const compareName = new Intl.Collator('ru', { numeric: true }).compare;
    const starter = clearedCatalogStarter();
    return state.projects
      .filter((meta) => meta.id !== starter?.id)
      .sort((a, b) => {
        if (sort === 'name') return compareName(a.name, b.name);
        const order = sort === 'opened' ? (openedMap()[b.id]?.at ?? 0) - (openedMap()[a.id]?.at ?? 0) : 0;
        return order || b.updatedAt - a.updatedAt || compareName(a.name, b.name);
      });
  }

  function updateHomeSync(): void {
    if (state.view !== 'home') return;
    const cloud = cloudStorage();
    const home = document.getElementById('home');
    if (!cloud || !home) return;
    const metas = new Map(state.projects.map((meta) => [meta.id, meta]));
    let canRetry = false;
    for (const card of home.querySelectorAll<HTMLElement>('.project-card[data-project]')) {
      const meta = metas.get(card.dataset.project ?? '');
      const badge = card.querySelector<HTMLElement>('.home-sync-status');
      if (!meta || !badge) continue;
      const status = cloud.status(homeProject(meta) ?? meta);
      if (status === 'offline') canRetry = true;
      badge.hidden = status === 'hidden' || status === 'synced';
      badge.textContent = status === 'hidden' || status === 'synced' ? '' : SYNC_STATUS_TEXT[status];
    }
    const retry = home.querySelector<HTMLButtonElement>('.home-sync-retry');
    if (retry) {
      retry.hidden = !canRetry;
      const notices = retry.parentElement;
      if (notices) notices.hidden = !canRetry && notices.childNodes.length === 1;
    }
  }

  let homeSyncFrame = 0;
  function scheduleHomeSync(): void {
    if (state.view !== 'home' || homeSyncFrame) return;
    homeSyncFrame = requestAnimationFrame(() => {
      homeSyncFrame = 0;
      updateHomeSync();
    });
  }

  let previewObserver: IntersectionObserver | null = null;
  let catalogObserver: IntersectionObserver | null = null;
  let homeSortDropdown: SpringSelect | null = null;

  function homeKey(): string {
    return (
      state.projects
        .map((m) => `${m.id}:${m.name}:${m.updatedAt}:${m.pageCount}:${m.pinned ? 1 : 0}:${m.icon ?? ''}`)
        .join('#') + `@${state.project.id}@${homeView()}`
    );
  }

  /** Холст превью страницы: перерисовывается, только если содержимое или фон поменялись. */
  function homeThumb(projectId: string, page: Page): HTMLCanvasElement {
    let thumbs = homeThumbs.get(projectId);
    if (!thumbs) homeThumbs.set(projectId, (thumbs = new Map()));
    let entry = thumbs.get(page.id);
    if (!entry) {
      entry = { cv: document.createElement('canvas'), shot: null };
      thumbs.set(page.id, entry);
    }
    const t = entry;
    if (
      !t.shot ||
      t.shot.elements !== page.elements ||
      t.shot.grid !== page.grid ||
      t.shot.backgroundColor !== page.backgroundColor ||
      t.shot.coordLabels !== page.coordLabels
    ) {
      const shot = {
        elements: page.elements,
        grid: page.grid,
        backgroundColor: page.backgroundColor,
        coordLabels: page.coordLabels,
      };
      t.shot = shot;
      renderPageThumb(page, t.cv);
      // картинки неоткрытого проекта ещё грузятся — дорисуем, когда загрузятся
      void imagesLoaded(page.elements, true)?.then(() => {
        if (t.shot === shot) renderPageThumb(page, t.cv);
      });
    }
    return t.cv;
  }

  function renderHome(): void {
    const home = document.getElementById('home')!;
    const scroll = home.scrollTop;
    homeSortDropdown?.close(true);
    previewObserver?.disconnect();
    catalogObserver?.disconnect();
    const menu = home.querySelector(':popover-open');
    if (menu instanceof HTMLElement) menu.hidePopover();
    home.textContent = '';
    const view = homeView();
    home.dataset.view = view;
    const frame = document.createElement('main');
    frame.className = 'home-frame';
    home.append(frame);
    previewObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          previewObserver?.unobserve(entry.target);
          entry.target.dispatchEvent(new Event('home-preview-visible'));
        }
      },
      { root: home, rootMargin: '240px' },
    );
    catalogObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          catalogObserver?.unobserve(entry.target);
          const id = (entry.target as HTMLElement).dataset.project;
          const meta = state.projects.find((candidate) => candidate.id === id);
          if (meta) loadHomeProject(meta);
        }
      },
      { root: home, rootMargin: '240px' },
    );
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
    const accountControls = document.createElement('div');
    accountControls.className = 'home-account';
    accountControls.append(createHomeTierButton(), profileButton());
    head.append(logo, h, accountControls);
    frame.append(head);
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
      b.setAttribute('aria-label', title);
      b.innerHTML = icon;
      b.setAttribute('aria-pressed', String(v === view));
      b.addEventListener('click', () => setHomeView(v));
      views.appendChild(b);
    }
    const newBtn = document.createElement('button');
    newBtn.className = 'new-project';
    newBtn.innerHTML = ICONS.plus;
    newBtn.append('Новый проект');
    newBtn.append(proBadge('projects', { className: 'home-limit-pro', needed: freeProjectLimitReached() }));
    newBtn.addEventListener('click', newProjectHandler);
    const filters = document.createElement('div');
    filters.className = 'home-filters';
    const catalog = document.createElement('div');
    catalog.className = 'home-catalog';
    homeSortDropdown = createSpringSelect({
      className: 'home-sort',
      label: 'Сортировка проектов',
      options: [
        { value: 'updated', label: 'По изменению' },
        { value: 'opened', label: 'По открытию' },
        { value: 'name', label: 'По названию' },
      ],
      value: sort,
      onChange: (choice) => {
        sort = homeSorts.find((value) => value === choice) ?? 'updated';
        try {
          localStorage.setItem('doska.homeSort', sort);
        } catch {
          /* настройка останется до закрытия страницы */
        }
        renderCatalog(catalog, view);
      },
    });
    filters.append(views, homeSortDropdown.el);
    const actions = document.createElement('div');
    actions.className = 'home-create';
    const importButton = homeButton('Импорт', UPLOAD_ICON, openProjectFile);
    actions.append(importButton, newBtn);
    tools.append(filters, actions);
    frame.append(tools);

    const notices = document.createElement('div');
    notices.className = 'home-notices';
    if (projectLimitReached()) {
      const limit = PLAN_LIMITS[userPlan()].maxProjects;
      const limitNotice = document.createElement('div');
      limitNotice.className = 'home-limit-notice';
      limitNotice.append(
        homeButton(`Достигнут лимит проектов (${limit}). Посмотреть тарифы`, ICONS.crown, () =>
          requestUpgrade('projects'),
        ),
      );
      notices.append(limitNotice);
    }
    if (!navigator.onLine) notices.append('Нет подключения. Доступны проекты, сохранённые на устройстве.');
    const syncRetry = homeButton('Повторить синхронизацию', ICONS.redo, () => {
      void cloudStorage()
        ?.flushNow()
        .catch(() => showToast('Не удалось синхронизировать проекты'));
    });
    syncRetry.classList.add('home-sync-retry');
    syncRetry.hidden = true;
    notices.hidden = !notices.hasChildNodes();
    notices.append(syncRetry);
    frame.append(notices);
    const invitesBlock = incomingInvitesSection();
    if (invitesBlock) frame.appendChild(invitesBlock);
    void refreshIncomingInvites();

    if (state.projects.length >= 12) {
      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'home-search';
      search.placeholder = 'Поиск по названию';
      search.setAttribute('aria-label', search.placeholder);
      search.value = query;
      search.addEventListener('input', () => {
        query = search.value;
        renderCatalog(catalog, view);
      });
      filters.append(search);
    } else query = '';
    frame.append(catalog);
    renderCatalog(catalog, view);

    const discovery = document.createElement('details');
    discovery.className = 'home-discovery';
    discovery.open = state.projects.length < 8 || examplesExpanded;
    const summary = document.createElement('summary');
    summary.textContent = 'Примеры досок';
    discovery.append(summary);
    const content = document.createElement('div');
    discovery.append(content);
    const showExamples = () => {
      if (discovery.open && !content.hasChildNodes()) {
        renderHomeExamples(
          content,
          (project) => createProjectCopy(project),
          renderPageThumb,
          () => {
            if (!projectLimitReached()) return true;
            requestAnimationFrame(() => requestUpgrade('projects'));
            return false;
          },
          freeProjectLimitReached,
        );
      }
    };
    discovery.addEventListener('toggle', () => {
      if (state.projects.length >= 8) examplesExpanded = discovery.open;
      showExamples();
    });
    frame.append(discovery);
    showExamples();

    const footer = document.createElement('footer');
    footer.className = 'home-footer';
    footer.append(
      homeButton('Abax Tutor', ICONS.bookOpen, openTutor),
      homeButton('Тарифы', '', () => requestUpgrade()),
      externalLink(RELEASES_URL, 'Скачать приложение'),
      publicInfoLink('contacts', 'Контакты'),
      publicInfoLink('privacy', 'Конфиденциальность'),
      publicInfoLink('terms', 'Условия использования'),
      externalLink(REPO_URL, 'GitHub'),
    );
    const version = document.createElement('span');
    version.textContent = `Abax ${__APP_VERSION__}`;
    footer.append(version);
    frame.append(footer);
    home.scrollTop = scroll;
    updateHomeSync();
  }

  function externalLink(href: string, label: string): HTMLAnchorElement {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function homeButton(label: string, icon: string, run: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'home-action';
    button.innerHTML = icon;
    button.append(label);
    button.addEventListener('click', run);
    return button;
  }

  function renderCatalog(catalog: HTMLElement, view: HomeView): void {
    catalog.replaceChildren();
    catalogObserver?.disconnect();
    previewObserver?.disconnect();
    const seen = new Set(state.projects.map((meta) => meta.id));
    for (const id of homeProjects.keys()) if (!seen.has(id)) homeProjects.delete(id);
    for (const id of homeThumbs.keys()) if (!seen.has(id)) homeThumbs.delete(id);

    const search = query.trim().toLocaleLowerCase('ru');
    const projects = sortedProjects().filter((meta) => meta.name.toLocaleLowerCase('ru').includes(search));
    if (projects.length === 0) {
      const empty = document.createElement('section');
      empty.className = 'home-empty';
      const title = document.createElement('h2');
      title.textContent = search ? 'Проекты не найдены' : 'Здесь будут ваши проекты';
      const copy = document.createElement('p');
      copy.textContent = search
        ? 'Попробуйте другое название.'
        : 'Создайте доску, импортируйте файл Abax или откройте один из примеров ниже.';
      empty.append(title, copy);
      catalog.append(empty);
      return;
    }
    const pinned = projects.filter((meta) => meta.pinned);
    const rest = projects.filter((meta) => !meta.pinned);
    if (pinned.length) catalog.append(homeSection('Избранное', pinned, view));
    if (rest.length) catalog.append(homeSection(pinned.length ? 'Остальные проекты' : '', rest, view));
    updateHomeSync();
  }

  /** Раздел домашней: заголовок (если есть) и проекты — карточками или строками списка. */
  function homeSection(title: string, metas: ProjectMeta[], view: HomeView): HTMLElement {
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
      for (const meta of metas) {
        const card = projectCard(meta);
        grid.append(card);
        if (!homeProject(meta) && !homeProjectFailed(meta)) catalogObserver?.observe(card);
      }
      section.appendChild(grid);
      return section;
    }
    const list = document.createElement('div');
    list.className = 'home-list';
    const head = document.createElement('div');
    head.className = 'home-list-head';
    for (const text of ['', 'Название', 'Страниц', 'Изменён', '']) {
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

  function projectActions(meta: ProjectMeta, card: HTMLElement, pageIndex: () => number): HTMLElement {
    const host = document.createElement('div');
    host.className = 'home-project-actions';
    const panel = document.createElement('div');
    panel.className = 'home-project-menu popup-menu';
    panel.popover = 'auto';
    const trigger = homeButton('', MORE_ICON, () => {
      if (panel.matches(':popover-open')) {
        panel.hidePopover();
        return;
      }
      fill();
      panel.showPopover();
      const bounds = trigger.getBoundingClientRect();
      const top =
        bounds.bottom + panel.offsetHeight + 8 <= window.innerHeight
          ? bounds.bottom + 4
          : Math.max(8, bounds.top - panel.offsetHeight - 4);
      panel.style.top = top + 'px';
      panel.style.left = Math.max(8, bounds.right - panel.offsetWidth) + 'px';
      panel.querySelector('button')?.focus({ preventScroll: true });
    });
    trigger.classList.add('home-project-more');
    trigger.title = 'Действия проекта';
    trigger.setAttribute('aria-label', 'Действия проекта «' + meta.name + '»');
    trigger.setAttribute('aria-expanded', 'false');
    panel.addEventListener('toggle', () =>
      trigger.setAttribute('aria-expanded', String(panel.matches(':popover-open'))),
    );
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        panel.hidePopover();
        trigger.focus({ preventScroll: true });
      }
    });
    const action = (label: string, icon: string, run: () => void) =>
      homeButton(label, icon, () => {
        panel.hidePopover();
        trigger.focus({ preventScroll: true });
        run();
      });
    const load = async (run: (project: Project) => void | Promise<unknown>) => {
      try {
        const project = state.project.id === meta.id ? state.project : await openFresh(meta.id);
        if (project) await run(project);
        else showToast('Не удалось загрузить проект');
      } catch {
        showToast('Не удалось выполнить действие с проектом');
      }
    };
    function fill(): void {
      const shown = homeProject(meta)?.pages[pageIndex()];
      panel.replaceChildren(
        action('Открыть', ICONS.homeBack, () => void openFromHome(meta.id, shown?.id ?? openedMap()[meta.id]?.page)),
        action('Переименовать', NOTICE_ICONS.rename, () => startProjectRename(card, meta.id, meta.name)),
        action(
          meta.pinned ? 'Убрать из избранного' : 'В избранное',
          ICONS.star,
          () => void togglePinnedHandler(meta.id),
        ),
        action('Дублировать', ICONS.duplicate, () => {
          if (projectLimitReached()) {
            requestUpgrade('projects');
            return;
          }
          void load((project) => createProjectCopy(project, project.name.slice(0, PROJECT_NAME_MAX - 8) + ' (копия)'));
        }),
        action('Экспортировать файл', ICONS.export, () => void load(exportProject)),
      );
      const remove = action('Удалить проект', ICONS.trash, () => void deleteProjectHandler(meta.id));
      remove.classList.add('home-remove');
      panel.append(remove);
    }
    host.append(trigger, panel);
    return host;
  }

  function editPageName(label: HTMLElement, project: Project, page: Page): void {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'project-rename';
    input.maxLength = PAGE_NAME_MAX;
    input.value = page.name;
    input.setAttribute('aria-label', 'Название страницы');
    label.replaceWith(input);
    input.focus();
    input.select();
    let editing = true;
    const close = (save: boolean) => {
      if (!editing) return;
      editing = false;
      const name = input.value.trim();
      input.replaceWith(label);
      if (save && name && name !== page.name) void homeRenamePage(project.id, page.id, name);
    };
    input.addEventListener('blur', () => close(true));
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(event.key === 'Enter');
    });
  }

  /**
   * Клик по карточке или строке открывает проект на странице page(); по названию — с задержкой:
   * это может быть начало двойного клика (переименование).
   */
  function wireProjectOpen(host: HTMLElement, meta: ProjectMeta, page: () => string | undefined): void {
    let timer = 0;
    host.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('button, input, .carousel-page, .home-project-menu')) return;
      clearTimeout(timer);
      const delay = t.closest('.project-name') ? 300 : 0;
      timer = window.setTimeout(() => {
        void openFromHome(meta.id, page());
      }, delay);
    });
    host.tabIndex = 0;
    host.setAttribute('aria-label', meta.name);
    host.addEventListener('keydown', (e) => {
      if (e.target !== host || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      void openFromHome(meta.id, page());
    });
    host.querySelector('.project-name')!.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      clearTimeout(timer);
      startProjectRename(host, meta.id, meta.name);
    });
  }

  function quotaProjectCard(meta: ProjectMeta, options: QuotaCard): HTMLElement {
    return projectCard(meta, options);
  }

  /** Карусель страниц с иконкой проекта, под ней название и сведения. */
  function projectCard(meta: ProjectMeta, quota?: QuotaCard): HTMLElement {
    const card = document.createElement('div');
    card.className = 'project-card';
    card.dataset.project = meta.id;
    card.classList.toggle('pinned', !quota && !!meta.pinned);
    card.classList.toggle('current', state.project.id === meta.id);
    const preview = document.createElement('div');
    preview.className = 'project-preview';
    const project = quota ? quota.project : homeProject(meta);
    if (project) {
      buildCarousel(preview, project, quota?.positions);
    } else {
      const empty = document.createElement('div');
      empty.className = 'project-preview-empty';
      // пока проект грузится — пустое превью; не прочитался — так и пишем
      if (quota ? quota.failed : homeProjectFailed(meta)) {
        empty.textContent = 'Превью недоступно';
        if (!quota) empty.append(homeButton('Повторить', '', () => loadHomeProject(meta, true)));
      } else empty.classList.add('home-preview-loading');
      preview.appendChild(empty);
    }
    const value = project?.icon ?? meta.icon;
    if (!quota) preview.append(projectIconButton(meta, 'badge'));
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
      const pin = projectCardIconAction(
        meta.pinned ? 'Убрать из избранного' : 'Закрепить в избранном',
        ICONS.star,
        () => void togglePinnedHandler(meta.id),
      );
      pin.className = 'project-pin';
      pin.setAttribute('aria-pressed', String(!!meta.pinned));
      const remove = projectCardIconAction('Удалить проект', ICONS.trash, () => void deleteProjectHandler(meta.id));
      title.append(
        pin,
        remove,
        projectActions(meta, card, () => carouselPos.get(meta.id) ?? 0),
      );
    }
    const info = document.createElement('div');
    info.className = 'project-info';
    info.textContent = `${pagesLabel(meta.pageCount)} · изменён ${dayLabel(meta.updatedAt)}`;
    card.append(preview, title, info);
    if (!quota) card.append(syncBadge());
    if (!quota) wireProjectOpen(card, meta, () => project?.pages[carouselPos.get(meta.id) ?? 0]?.id);
    return card;
  }

  /** Строка списка: иконка, название и дата изменения, число страниц, последнее открытие, действия. */
  function projectRow(meta: ProjectMeta): HTMLElement {
    const row = document.createElement('div');
    row.className = 'project-card project-row';
    row.dataset.project = meta.id;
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
    info.textContent = `${pagesLabel(meta.pageCount)} · изменён ${dayLabel(meta.updatedAt)}`;
    main.append(name, info, syncBadge());
    const pages = document.createElement('span');
    pages.className = 'project-cell project-pages';
    pages.textContent = String(meta.pageCount);
    const openedCell = document.createElement('span');
    openedCell.className = 'project-cell project-opened';
    openedCell.textContent = capitalize(dayLabel(meta.updatedAt));
    const actions = document.createElement('div');
    actions.className = 'project-actions';
    actions.append(projectActions(meta, row, () => 0));
    row.append(projectIconButton(meta, 'row'), main, pages, openedCell, actions);
    wireProjectOpen(row, meta, () => openedMap()[meta.id]?.page);
    return row;
  }

  function syncBadge(): HTMLSpanElement {
    const badge = document.createElement('span');
    badge.className = 'home-sync-status';
    badge.hidden = true;
    return badge;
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

    let i = Math.min(last, positions.get(project.id) ?? (quotaPositions ? carouselStart(project) : 0));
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
        } else slides[k].appendChild(homeThumb(project.id, page));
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
    if (quotaPositions) show();
    else {
      num.textContent = String(i + 1);
      pageName.textContent = pages[i].name;
      prev.hidden = i === 0;
      next.hidden = i === last;
      preview.addEventListener('home-preview-visible', show, { once: true });
      previewObserver?.observe(preview);
      const tools = document.createElement('div');
      tools.className = 'carousel-tools';
      const add = projectCardIconAction('Новая страница', ICONS.plus, () => {
        if (canAddPageTo(project)) carouselPos.set(project.id, pages.length);
        void homeAddPage(project.id, project);
      });
      add.className = 'carousel-add';
      const remove = projectCardIconAction(
        'Удалить страницу',
        ICONS.del,
        () => void homeDeletePage(project.id, pages[i]),
      );
      remove.className = 'carousel-del';
      tools.append(add, remove);
      preview.append(tools);
      label.title = 'Двойной клик - переименовать страницу';
      label.addEventListener('dblclick', () => editPageName(pageName, project, pages[i]));
    }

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

  let lastHomeKey = '';

  function syncHome(onEnter: () => void): void {
    const home = document.getElementById('home')!;
    const isHome = state.view === 'home';
    if (home.hidden === isHome) {
      home.hidden = !isHome;
      if (!isHome) {
        homeSortDropdown?.close(true);
        previewObserver?.disconnect();
        catalogObserver?.disconnect();
        for (const pages of homeThumbs.values()) {
          for (const thumb of pages.values()) {
            thumb.cv.width = 0;
            thumb.cv.height = 0;
            thumb.shot = null;
          }
        }
        homeThumbs.clear();
        homeProjects.clear();
        home.textContent = '';
      }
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
    goHome,
    newProjectHandler,
    openProjectTab: (id: string) =>
      openFromHome(id, openedMap()[id]?.page, () => state.projects.some((m) => m.id === id)),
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
    openRecentProject,
    quotaProjectCard,
  };
}
