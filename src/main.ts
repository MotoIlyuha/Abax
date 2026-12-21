// Мост для сборки Tauri должен быть первым: storage.ts читает window.doskaAPI при загрузке модуля.
import './desktop/tauri-bridge';
import { desktopStartsOnHome, initDesktopTitlebar } from './desktop/titlebar';
import { confirmDevice, watchDeviceSession } from './devices';
import { isTokenShaped } from './access';
import { initPanelGrips } from './panel-grip';
import './style.css';
import { appHref, launchesTutor } from './tutor-launch';
import { initRenderer, requestRender } from './renderer';
import { initController } from './controller';
import { initApp, importPdfFromDataUrl, openAllSettings, saveNow, deleteProjectForQuota, quotaProjectCard } from './app';
import { state, openProject, blankProject, projectMeta, onChange, undo, redo } from './state';
import { storage, setStorage } from './storage';
import { startCollab, connectCollab, netStorage, closedNotice, showCollabNotice, relayNotice, type CollabClosedDetail } from './collab';
import { cloudTransport, parseCloudInvite } from './collab-transport';
import { initTooltips } from './tooltip';
import { startUpdateChecks } from './update-notice';
import { initAppIcon } from './app-icon';
import { linkModeOf, parseBoardUrl } from './router';
import { enterLinkView, openQuotaBoard, startLinkViewCamera } from './link-view-ui';
import { joinCloudInvite, watchOwnerRoom } from './cloud-room';
import { cloudEnabled, currentSession, restoreBrowserSession, sharedSessionOrigin } from './api-client';
import { localGuestTransport, localRoomCode } from './local-transport';
import { startLocalRoom } from './browser-host';
import { initCloudSync, mergeRemoteMetas, openFresh, startBackgroundSync } from './cloud-sync';
import { myCursorId, profileName } from './profile';
import { account, onAccountChange, startProfileSync, syncAccount } from './profile-sync';
import { resumeMerge } from './account-merge';
import { completePendingAuth, type AuthOutcome } from './auth';
import { dismissOnboarding, needsOnboarding, openOnboarding } from './onboarding';
import { refreshProfessionalPreferences } from './pro-tools-preferences';
import { applyCloudConflict, canCopyOnConflict, firstProjectStep, openRecentProject, openProfileAfterAuth, replaceStarterWithCloud } from './app';
import { STARTER_PROJECT_NAME, clearStarter, markStarter } from './sync-state';
import { roomFullInfo, showRoomFullModal } from './room-full';
import { refreshIncomingInvites } from './incoming-invites';
import { pushNotice } from './notify-center';
import { showAnalyticsBanner } from './analytics-consent';
import { createProjectQuotaDialog } from './project-quota-dialog';
import { closeSettingsDialog } from './settings-dialog';
import { PLAN_LIMITS } from './limits';
import { ICONS } from './icons';
import { isQuotaBoardFrame, notifyQuotaBoard, requestQuotaBoard } from './quota-board-view';

/**
 * Уведомление гостю, когда комната закрылась или отказала. Мест нет (4402/4430) — окно «Комната заполнена»
 * (SPEC_NIGHT5 §7); у облачного приглашения его показывает joinCloudInvite (там же — «только для чтения»).
 */
function watchGuestClose(opts: { roomFullHandled?: boolean } = {}): void {
  document.addEventListener('doska:collab-closed', ev => {
    const detail = (ev as CustomEvent<CollabClosedDetail>).detail;
    const full = roomFullInfo(detail);
    if (full) {
      if (!opts.roomFullHandled) showRoomFullModal({ ...full, onRetry: () => location.reload() });
      return;
    }
    const notice = closedNotice(detail.code, detail.neverOpened === true);
    showCollabNotice(notice.title, notice.text);
  });
}

function placeBoardReturn(back: HTMLElement): void {
  const projectGroup = document.querySelector('.project-group');
  if (!projectGroup) return;
  const position = () => { back.style.left = `${Math.round(projectGroup.getBoundingClientRect().left)}px`; };
  position();
  window.addEventListener('resize', position);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(position).observe(projectGroup);
}

function takeDeviceLink(): string | undefined {
  const key = /^#device=([a-zA-Z0-9_-]{32})$/.exec(location.hash)?.[1];
  if (key) history.replaceState(history.state, '', location.pathname + location.search);
  return key;
}

async function boot(): Promise<void> {
  if (launchesTutor()) { await (await import('./tutor-app')).bootTutor(); return; }
  initTooltips();
  initPanelGrips();
  initAppIcon();
  const canvas = document.getElementById('board') as HTMLCanvasElement;

  if (isQuotaBoardFrame()) {
    const { project, pageId } = await requestQuotaBoard();
    openQuotaBoard(project, pageId);
    initRenderer(canvas);
    initApp(canvas);
    initController(canvas);
    onChange(() => requestRender());
    const back = document.getElementById('quota-view-return') as HTMLButtonElement;
    back.insertAdjacentHTML('afterbegin', ICONS.homeBack);
    back.hidden = false;
    back.addEventListener('click', () => notifyQuotaBoard('return'));
    placeBoardReturn(back);
    startLinkViewCamera({ mode: 'view-project', projectId: project.id });
    afterStartup = () => { back.focus({ preventScroll: true }); notifyQuotaBoard('open'); };
    return;
  }

  // guest-режим: ссылка совместной работы — в локальной сети (?room=CODE, клиент раздаёт компьютер
  // автора) или через интернет (#relay=…&r=…, клиент на GitHub Pages, сообщения через ретранслятор)
  const pairing = takeDeviceLink();
  const q = new URLSearchParams(location.search);
  const roomCode = q.get('room');
  const invite = roomCode ? null : parseCloudInvite(location.hash);
  // приглашение есть, но испорчено или неполное (например, без ключа) — объясняем, а не открываем молча пустую доску
  const brokenInvite = !roomCode && !invite && /(^#|&)relay=/.test(location.hash);
  if (roomCode || invite) {
    // имя из URL (тестовое окно) или автогенерация — БЕЗ window.prompt,
    // который блокирует boot в Electron BrowserWindow
    const name = q.get('name') || invite?.name || profileName() || `Гость ${Math.floor(Math.random() * 90 + 10)}`;
    // подписка до подключения: отказ может прийти сразу после открытия канала
    watchGuestClose();
    const localCode = localRoomCode(roomCode);
    if (invite) await connectCollab(cloudTransport(invite.relayUrl, invite.room, invite.key, name, relayNotice, myCursorId()), false);
    else if (localCode) await connectCollab(localGuestTransport(localCode, name, undefined, myCursorId()), false);
    else await startCollab(`ws://${location.host}/ws?code=${encodeURIComponent(roomCode!)}`, false, name);
    setStorage(netStorage);
    initRenderer(canvas);
    initApp(canvas);
    initController(canvas);
    onChange(() => requestRender());
    document.body.classList.add('collab-guest');
    (window as unknown as Record<string, unknown>).__doska = { state, undo, redo, requestRender, notify: pushNotice };
    return;
  }

  if (brokenInvite) {
    showCollabNotice('Неверная ссылка', 'Ссылка-приглашение повреждена или скопирована не полностью. Попросите автора прислать её заново.');
  }

  // ссылка просмотра: /p/…, ?route=project|page — без своей доски на запуске и без записи на устройство
  const phone = new URLSearchParams(location.hash.slice(1)).get('phone');
  const route = isTokenShaped(phone) ? { mode: 'collab' as const, token: phone } : parseBoardUrl(location.href);
  let viewRoute = linkModeOf(route) ? route : null;

  // облако (если настроено): проекты устройства уходят на сервер, серверные появляются в списке
  const projectQuota = () => {
    const me = account();
    if (viewRoute || !me || me.user.isAnonymous) return null;
    return { ownerId: me.user.id, limit: me.limitsEnforced ? PLAN_LIMITS[me.plan].maxProjects : Infinity };
  };
  const cloud = initCloudSync({
    onRemoteProjects: (remote, unavailable) => {
      state.projects = mergeRemoteMetas(state.projects.filter(p => !unavailable.has(p.id)), remote);
      document.dispatchEvent(new CustomEvent('doska:projects-changed'));
    },
    // открыта нетронутая стартовая доска, а в облаке есть проекты — открыть самый свежий (SPEC_NIGHT5 §2.1)
    onSynced: metas => { void replaceStarterWithCloud(metas).catch(() => {}); },
    // офлайн-правки поверх версии с другого устройства — в копию (SPEC_NIGHT5 §2.4)
    onConflict: applyCloudConflict,
    // копия сверх лимита проектов не создаётся: правки — черновиком при проекте
    canCopyOnConflict,
    projectQuota,
    onProjectQuota: snapshot => quotaDialog?.update(snapshot),
  });
  const quotaDialog = !viewRoute && cloud ? createProjectQuotaDialog({
    renderCard: quotaProjectCard,
    load: id => state.project.id === id ? Promise.resolve(state.project) : cloud.load(id),
    remove: deleteProjectForQuota,
    sync: () => cloud.syncProjectQuota(),
    beforeOpen: async () => {
      await saveNow();
      closeSettingsDialog();
    },
  }) : null;
  if (quotaDialog) {
    const updateQuotaAccount = () => {
      const quota = projectQuota();
      quotaDialog.account(quota?.ownerId ?? null, quota?.limit ?? Infinity);
    };
    onAccountChange(updateQuotaAccount);
    updateQuotaAccount();
  }

  // вернулись от провайдера входа (#abaxAuth=…) — завершить вход до открытия доски
  if (!viewRoute && sharedSessionOrigin()) await restoreBrowserSession();
  const authOutcome = viewRoute ? null : await completePendingAuth();

  let metas = await storage.list();
  if (viewRoute) {
    state.projects = metas;
    await enterLinkView(viewRoute);
  } else if (route.mode === 'collab' && route.token) {
    if (!cloudEnabled()) {
      showCollabNotice('Ссылка не поддерживается', 'Приглашения по коду пока не работают. Попросите автора прислать ссылку заново.');
    } else {
      // приглашение /j/:token: гость входит в облачную комнату; не вышло — проект для чтения; не открылось — обычная доска
      state.projects = metas;
      watchGuestClose({ roomFullHandled: true });
      const outcome = await joinCloudInvite(route.token, q.get('name') || profileName() || `Гость ${Math.floor(Math.random() * 90 + 10)}`);
      if (outcome === 'room') {
        setStorage(netStorage);
        initRenderer(canvas);
        initApp(canvas);
        initController(canvas);
        onChange(() => requestRender());
        document.body.classList.add('collab-guest');
        (window as unknown as Record<string, unknown>).__doska = { state, undo, redo, requestRender, notify: pushNotice };
        return;
      }
      if (outcome === 'view') viewRoute = { mode: 'view-project', projectId: state.project.id };
    }
  }
  if (!viewRoute) {
    let last: { pid?: string; pageId?: string } = {};
    try {
      last = JSON.parse(localStorage.getItem('doska.last') || '{}');
    } catch { /* нет сохранённой позиции */ }
    const tutorPid = q.get('tutorProject');
    if (q.get('route') === 'board') {
      const back = document.getElementById('tutor-return') as HTMLAnchorElement;
      back.hidden = false; back.href = appHref('tutor');
      placeBoardReturn(back);
      if (tutorPid) last = { pid: tutorPid, pageId: q.get('tutorPage') ?? undefined };
    }
    let project = last.pid ? await openFresh(last.pid) : null;
    if (tutorPid && !project) throw new Error('tutor-board-unavailable');
    if (!project && metas.length > 0) project = await storage.load(metas[0].id);
    if (!project) {
      // стартовая заглушка: пока пользователь в ней ничего не сделал, в облако она не уходит (SPEC_NIGHT5 §2.1)
      project = blankProject(STARTER_PROJECT_NAME);
      markStarter(project.id);
      await storage.save(project);
    }
    if (!metas.some(m => m.id === project!.id)) {
      metas = [projectMeta(project), ...metas];
    }
    state.projects = metas;
    openProject(project, last.pageId, !tutorPid && desktopStartsOnHome() ? 'home' : 'board');
  }

  initRenderer(canvas);
  initApp(canvas);
  initController(canvas);
  onChange(() => requestRender());
  // обновления — только здесь: гость совместной работы (ветка выше) открыл приложение автора
  startUpdateChecks();
  // тариф с сервера и начальная синхронизация проектов (без настроенного облака — ничего не делают)
  // тариф и профиль аккаунта (SPEC_NIGHT4 §8), затем фоновая синхронизация проектов
  const restoring = !!currentSession() && ((!authOutcome && needsOnboarding()) ||
    (authOutcome?.mode === 'link' && !authOutcome.ok));
  const synced = syncAccount().then(() => { startBackgroundSync(); startProfileSync(); void refreshIncomingInvites(true); });
  if (pairing || restoring || authOutcome?.resume?.merge) await synced;
  window.addEventListener('focus', refreshProfessionalPreferences);
  window.addEventListener('online', refreshProfessionalPreferences);
  // вошли или вышли без перезагрузки (почта, выход) — проекты аккаунта появляются в списке
  document.addEventListener('doska:account-changed', () => { startBackgroundSync(); void refreshIncomingInvites(true); });
  // автор подключается к облачной комнате своего проекта, пока у проекта есть приглашение
  if (!viewRoute) {
    watchOwnerRoom();
    watchDeviceSession(() => { closeSettingsDialog(); dismissOnboarding(); }, () => openAllSettings('profile'));
  }
  if (viewRoute) {
    startLinkViewCamera(viewRoute);
    // из просмотра в просмотр — без перезагрузки; во всё остальное (своя доска, совместная работа) — с ней
    const onNavigate = () => {
      const next = parseBoardUrl(location.href);
      if (!linkModeOf(next)) { location.reload(); return; }
      void enterLinkView(next).then(() => startLinkViewCamera(next));
    };
    window.addEventListener('popstate', onNavigate);
    window.addEventListener('hashchange', onNavigate);
  } else {
    // со своей доски на ссылку просмотра или приглашение — перезагрузка: у них другой запуск
    const onNavigate = () => {
      const key = takeDeviceLink();
      if (key) { confirmDevice(key); return; }
      if (parseBoardUrl(location.href).mode !== 'none') location.reload();
    };
    window.addEventListener('popstate', onNavigate);
    window.addEventListener('hashchange', onNavigate);
  }

  // отладочный доступ для smoke-тестов
  (window as unknown as Record<string, unknown>).__doska = { state, undo, redo, requestRender, importPdfFromDataUrl, startLocalRoom, notify: pushNotice };

  // окно первого входа — на обычной доске (не в просмотре по ссылке), когда интерфейс уже показан
  if (pairing && !viewRoute) afterStartup = () => { if (!account() || account()?.user.isAnonymous) startOnboarding(authOutcome); confirmDevice(pairing); };
  else if (!viewRoute) afterStartup = q.has('tutorProfile') && !authOutcome ? () => openAllSettings('profile') : () => startOnboarding(authOutcome);
}

/** Что сделать, когда экран загрузки скрыт. */
let afterStartup: (() => void) | null = null;

/** Окно первого входа: возврат от провайдера (шаг 2 или ошибка на шаге 1), раздел «Профиль» или первое знакомство. */
function startOnboarding(outcome: AuthOutcome | null): void {
  // Тестовая доска нужна для приглашений и звонков ещё до первого рисунка.
  function onTestLogin(): void {
    if (!firstProjectStep()) return;
    clearStarter(state.project.id);
    startBackgroundSync();
  }
  const resume = outcome?.resume ?? null;
  if (outcome && resume?.where === 'onboarding') {
    const showProfile = outcome.ok || (outcome.mode === 'link' && !!account() && !account()?.user.isAnonymous);
    openOnboarding({ step: showProfile ? 2 : 1, resume: { ...resume, merge: undefined }, error: outcome.ok || resume.merge ? null : outcome.error, project: firstProjectStep, openRecentProject, onTestLogin, onDone: showAnalyticsBanner });
  } else if (outcome && resume?.where === 'settings') {
    if (resume.merge) openAllSettings('profile');
    else openProfileAfterAuth(outcome);
    showAnalyticsBanner();
  } else if (needsOnboarding()) {
    openOnboarding({ project: firstProjectStep, openRecentProject, onTestLogin, onDone: showAnalyticsBanner });
  } else showAnalyticsBanner();
  resumeMerge(outcome);
}

// Метка в документе общая даже для копий скрипта, загруженных по разным адресам.
if (!document.documentElement.hasAttribute('data-abax-started')) {
  document.documentElement.setAttribute('data-abax-started', '');
  initDesktopTitlebar();
  void boot().then(() => {
    // Дождаться отрисовки холста, прежде чем открывать готовый интерфейс.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const next = afterStartup;
      afterStartup = null;
      if (next) next();
      else if (!document.body.classList.contains('tutor-mode')) showAnalyticsBanner();
      document.getElementById('startup')!.hidden = true;
    }));
  }).catch((error: unknown) => {
    console.error('Не удалось запустить приложение', error);
    const status = document.getElementById('startup-message')!;
    status.textContent = 'Не удалось загрузить приложение.';
    if (error instanceof Error && error.message === 'tutor-board-unavailable') {
      status.textContent = 'Не удалось открыть закреплённую доску. ';
      const back = document.createElement('a'); back.href = appHref('tutor'); back.textContent = 'В кабинет Tutor';
      status.append(back);
    }
    document.getElementById('startup-retry')!.hidden = false;
  });
}
