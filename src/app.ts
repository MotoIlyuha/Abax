import { mountProjectTabs } from './desktop/project-tabs';
import { persistStyle, restoreStyle, restoreSettings, persistSettings } from './board-preferences';
import { finishLocalPlanePlayback, graphExportSnapshot } from './coordinate-plane-playback';
import { finishLocalTrigPlayback, trigExportSnapshot } from './trigonometric-circle-playback';
import { documentText } from './document-text';
import { renderPdfPages } from './pdf-pages';
import { tableUI, fitTableText } from './tables/ui';
import { mathEditorTarget, mathKeyboardEditorOpen } from './math/keyboard';
import { renderLocalResourceSettings } from './math/model-settings';
import { readTableClipboard, writeTableClipboard, pasteRange } from './tables/clipboard';
import { changeCells, wholeTable } from './tables/model';
import { openOnboarding } from './onboarding';
import { initBoardCalls, callSections } from './board-call';
import { initTopbarFit, topbarFit } from './topbar-fit';
import { analyticsAvailable, renderAnalyticsSettings } from './analytics-consent';
import { startCrop } from './crop';
import type { Camera, Element, GridMode, ImageEl, MathEl, Page, Project, TaskEl, TextEl, ToolId, ToolbarPos } from './types';
import { bindSeriesHold, setStickyTool, stickyTool, supportsSeries } from './sticky-tool';
import { setZoomCounter } from './zoom-counter';
import { initZoomChevron } from './zoom-chevron';
import { claimMenu, closeMenu, drillMenu, menuShown, openMenu, releaseMenu } from './menu-motion';
import { publicInfoLink } from './public-info';
import { attachOverlayScroll } from './overlay-scroll';
import { openDrawer, type Drawer } from './drawer';
import { createStackPanel } from './stack-panel';
import { state, update, onChange, onToolPick, undo, redo, canUndo, canRedo, setTool, setGrid, setCoordLabels, pickTool, setStikyNoteColor, addElement, replaceElements, pushHistory, uid, setSettings, switchPage, addPage, deletePage, renamePage, setSelection, movePage, selectInserted, parseZoomPercent, addDraft, deleteDraft, onDraft, realPageId, canCopyCurrentBoard, canManageTrigCircle, canAddPageTo, projectPlan } from './state';
import { readClipboardText, type PastedText } from './paste-text';
import { doskaApi } from './storage';
import { isNativeApp, sharePng } from './native';
import { RELEASES_URL, openDesktopApp } from './desktop-app';
import { bankTaskHeight, renderScene, contentBBox, imageEpoch, imagesLoaded, linkView, mathPicture, presentCanvas, renderNow, refreshBoardFonts, advanceRecursion, onBoardFrame } from './renderer';
import { readClipboardFormula } from './math/clipboard';
import { easeInOut, linkCameras, lockInput, newPageLink, zoomDuration, zoomPath } from './page-links';
import { makeSortable, reordering } from './reorder';
import { capturePageTransition } from './page-transition';
import { boardSettingsLabel, renderBoardMotionSettings } from './board-settings';
import { type AABB, aabbUnion, STIKY_NOTE_W, STIKY_NOTE_H, STIKY_NOTE_FOLD } from './geom';
import { initNotifyButton } from './notify-button';
import { initNotifyStack } from './notify-stack';
import { allPagesHidden, canTouchElement, collabActive, collabUsers, isHost, myCollabCaps, myCollabId, myColor, noteSelection, PRESENCE_EVENT, readOnly, startHostConnection, stopCollab, type CollabGotoDetail, type CollabSummonDetail } from './collab';
import { animateCameraTo, cameraAnimating, clampZoom } from './camera-anim';
import { stopFollowByUser } from './follow';
import { fillPageAvatars, initCollabPresence } from './collab-presence';
import { closePresent, openPresent, presentOpen } from './present';
import { DEVICES_ICON, renderDevices } from './devices';
import { renderProfileSettings } from './profile-settings';
import { authErrorText, logout, type AuthOutcome } from './auth';
import { myAvatar, myCursorId, onProfileChange, profileName } from './profile';
import { onAccountChange, signedIn } from './profile-sync';
import { createUserAvatar } from './avatar';
import { closeAvatarMenu, openAvatarMenu, type AvatarMenuEntry } from './avatar-menu';
import { PLAN_TITLES } from './billing';
import { type ToolbarGroup, onToolbarChange, restoreToolbar, toolDef, toolTip, visibleToolbar } from './toolbar';
const hasVisibleTool = (id: ToolId): boolean =>
  visibleToolbar().items.some(item => (item.type === 'tool' ? item.id === id : item.tools.includes(id)));
import { mountProfessionalTools } from './pro-tools-panel';
import { onProfessionalPreferencesChange } from './pro-tools-preferences';
import { canDropTool, toolDropElement } from './tool-drop';
import { intoPlane, planeAt, withPlaneContents } from './coordinate-plane-content';
import { addSettingsSection, closeSettingsDialog, mobileSettingsLayout, openSettingsDialog, removeSettingsSection, settingsDialogOpen, type SectionView, type SettingsSection } from './settings-dialog';
import { experimentalHeadIcon, experimentsShown, renderExperimental, setExperimentsShown, setRecursionDiscovered } from './experimental';
import { createToolbarIsland, enableIslandScroll, toolbarIslands } from './toolbar-layout';
import { renderToolbarEditor } from './toolbar-editor';
import { GRIP_ROOM, clampFloat, dragFloat, floatSide, orientOfPos, rotateFloat, type Area, type ToolbarFloat } from './toolbar-float';
import { BAR_LAYOUT_EVENT, notifyBarsLayout } from './floating-bounds';
import { renderHotkeysSettings } from './hotkeys-settings';
import { DRAFT_KEY, comboLabel, macKeys } from './hotkeys';
import { renderAbout, showToast } from './about';
import { createIconButton, type IconButton } from './icon-button';
import { eyedropperActive } from './eyedropper';
import { copySelection, duplicateSelection as duplicateInPlace, pasteFromMemory, pasteFromSystem } from './clipboard';
import { morphLeave } from './morph-tooltip';
import { initMorphPages, morphPagesOpen, morphPagesReset, morphPagesSync } from './morph-pages';
import { hideHeldTooltip, showHeldTooltip } from './tooltip';
import { copyBoardLink, registerLinkViewHooks } from './link-view-ui';
import { isOverPageLimit, PLAN_LIMITS } from './limits';
import { devModeEnabled, limitsEnforced, onPlanChange, userPlan } from './plan';
import { proBadge, refreshProBadges, requestUpgrade, setProBadgeNeeded, setUpgradeHandler, startProBadges } from './pro-badge';
import { openPlansDialog, setPlansDialogHooks } from './plans-dialog';
import { appHref } from './tutor-launch';
import { renderSubscriptionSettings } from './subscription-settings';
import { mountTierButton, onTierHiddenChange, setTierHidden, tierHidden } from './tier-button';
import { refreshBilling } from './subscription';
import { wireTopName, type TopName } from './topbar-names';
import { PAGE_NAME_MAX, PROJECT_NAME_MAX } from './project-names';
import { setPanelActions } from './panel-actions';
import { setChatAttachActions } from './chat-attach-view';
import { registerPanelModes } from './panel-modes';
import { draggedBankTask, initTasksPanel, setTasksButtonHidden, tasksButtonHidden } from './tasks-panel';
import { plainTaskStatement, richTaskHeight, RICH_TASK_W, snapshotTaskContent } from './task-board-content';
import { catalogSourceLabel, type CatalogTask } from '../shared/task-catalog';
import { SIDE_PANEL_NARROW, closeSidePanel, onSidePanel, openSidePanel, registerPanelMode, sidePanelMode, sidePanelOpen, toggleSidePanel } from './side-panel';
import { setNotifyTab } from './notify-panel';
import { initTips, type TipInput } from './tips';
import type { TipAction, TipContext } from './tips-catalog';
import { initSyncIndicator } from './sync-indicator';
import { openShareDialog as openShareDialogUi, type ShareApi } from './share-dialog';
import { onCancelInteraction } from './interaction';
import { incomingInvites, onIncomingInvites } from './incoming-invites';
import { addGestureProbe } from './gesture';
import { initTaskOverlay, isTeacher } from './task-overlay';
import { canAnnotate, initCommentsUi } from './comments-ui';
import { initAnnotLayer } from './annot-layer';
import { initAttention } from './attention';
import { initNoteNotices } from './note-notices';
import { openTaskDialog, taskDialogOpen, type TaskFormValues } from './task-dialog';
import { EXAM_LABELS, TASK_H, TASK_W, createTaskElement, fipiUrl } from './task-element';
import { createToggleSwitch, setToggleChecked } from './toggle-switch';
import { BACKGROUND_ICON, BACK_ARROW_ICON, COORD_ICON_ZERO, GRID_ICONS, GRIP_ICON, ICONS, PANEL_COLLAPSE_ICON, PROFILE_ICON, GUIDES_ICON, INTERACTIONS_ICON, SMOOTH_PAN_ICON, SNAP_ICON, PROPORTIONAL_ICON } from './icons';
import { setTopbarGroupHidden } from './topbar-hide';
import { browserSetRights, browserShareStatus, startBrowserCloud, startBrowserHost, stopBrowserCloud, stopBrowserHost } from './browser-host';
import { createSelectionMenus, type ToolDropOptions } from './selection-menus';
import { createBoardProjects } from './board-projects';

/** Иконка фона; у координатной плоскости ноль виден, пока деления не скрыты. */
function gridIcon(g: GridMode, coordLabels = true): string {
  return g === 'coord' && coordLabels ? COORD_ICON_ZERO : GRID_ICONS[g];
}

/** Последний выбранный инструмент группы (по id группы) — его иконку показывает кнопка группы. */
const lastGroupTool: Record<string, ToolId> = {};

/** Группа, кнопка которой сейчас на панели инструментов. */
function toolbarGroup(id: string): ToolbarGroup | undefined {
  return visibleToolbar().items.find((it): it is ToolbarGroup => it.type === 'group' && it.id === id && it.tools.length > 0);
}

let canvas: HTMLCanvasElement;
let lastPagesKey = '';
let lastSelectionKey = '';

/**
 * Режим анимаций на классах body: «выкл» гасит появление панелей (no-ui-anim) и пружины (no-motion);
 * «обычные» — только пружины; «улучшенные» — ничего не гасит.
 */
function applyAnimationMode(): void {
  const mode = state.settings.animationMode;
  document.body.classList.toggle('no-ui-anim', mode === 'off');
  document.body.classList.toggle('no-motion', mode !== 'enhanced');
  if (mode !== 'enhanced') morphLeave(true);
  morphPagesReset(pagesOpen);
}

/** Кнопки отмены/повтора в шапке прячутся вместе с разделителями вокруг них (см. style.css). */
/** animate — плавно (при «Улучшенных» анимациях), иначе сразу, как при запуске. */
function applyUndoRedoVisibility(animate = false): void {
  const setClass = (hidden: boolean) => document.body.classList.toggle('hide-undo-redo', hidden);
  if (!animate) { setClass(state.settings.hideUndoRedo); return; }
  setTopbarGroupHidden(document.querySelector<HTMLElement>('.undo-group')!, state.settings.hideUndoRedo, setClass);
}

const selectionMenus = createSelectionMenus({
  toolbarGroup,
  toolbarSide,
  copySelectionAsImage,
  canEditBoard,
  editTaskElement,
  duplicateSelection,
  dropClickBlocked,
  pickUpStikyNote,
  startToolDrop,
  refresh,
});
const {
  insideTextMenus,
  beginTextEdit,
  positionEditor,
  closeEditor,
  selectedTextShape,
  isTypingField,
  syncShapeCaret,
  toggleTextFlag,
  ctxLayerEl,
  dockedPanel,
  panelOf,
  closePanel,
  closeCtxPanel,
  openCtxPanel,
  toggleCtxPanel,
  positionCtxPanels,
  syncGroupPanels,
  syncFrameOff,
  renderPresets,
  syncPresetButtons,
  syncStylePanelSelection,
  updateQuickMenu,
} = selectionMenus;

// ----- Фон страницы (выпадающий список с иконками) -----

const GRID_LABELS: Record<GridMode, string> = {
  none: 'Без фона',
  dots: 'Точки',
  square: 'Клетка',
  coord: 'Координатная плоскость',
};

/** Переключатель «Показать деления»: только для координатной плоскости, меняет фон страницы у всех участников. */
function coordLabelsSwitch(): HTMLElement | null {
  if (state.board.grid !== 'coord') return null;
  const row = createToggleSwitch({
    className: 'grid-switch',
    label: 'Показать деления',
    checked: state.board.coordLabels !== false,
    onChange: on => {
      setCoordLabels(on);
      // иконка «Координатная плоскость» в открытых списках меняется сразу (нолик при делениях)
      const icon = gridIcon('coord', on);
      document.querySelectorAll<HTMLElement>('.grid-option[data-grid="coord"]').forEach(b => {
        b.querySelector('svg')?.remove();
        b.insertAdjacentHTML('afterbegin', icon);
      });
      document.querySelectorAll<HTMLElement>('button[data-grid="coord"] > .view-icon').forEach(i => { i.innerHTML = icon; });
      void saveNow();
    },
  });
  row.dataset.tipSetting = 'coordLabels';
  return row;
}

function gridButton(): HTMLElement {
  return document.getElementById('grid-mode')!;
}

function gridMenu(): HTMLElement {
  return document.getElementById('grid-menu')!;
}

/** Кнопка показывает иконку и название текущего фона; перерисовывается только при смене. */
function renderGridButton(): void {
  const btn = gridButton();
  const g = state.board.grid;
  const shown = state.board.coordLabels !== false;
  const icon = gridIcon(g, shown);
  const viewIcon = document.getElementById('view-grid-icon')!;
  if (viewIcon.dataset.icon !== icon) {
    viewIcon.dataset.icon = icon;
    viewIcon.innerHTML = icon;
  }
  const key = `${g}:${shown}`;
  if (btn.dataset.value === key) return;
  btn.dataset.value = key;
  btn.innerHTML = icon;
  const label = document.createElement('span');
  label.textContent = GRID_LABELS[g];
  btn.append(label);
  btn.insertAdjacentHTML('beforeend', ICONS.chevronDown);
}

function closeGridMenu(): void {
  gridMenu().hidden = true;
  gridButton().setAttribute('aria-expanded', 'false');
}

function pickGrid(g: GridMode): void {
  closeGridMenu();
  gridButton().focus();
  if (g === state.board.grid) return;
  setGrid(g);
  void saveNow();
}

function openGridMenu(): void {
  const menu = gridMenu();
  menu.textContent = '';
  for (const g of Object.keys(GRID_LABELS) as GridMode[]) {
    const item = document.createElement('button');
    item.className = 'grid-option';
    item.dataset.grid = g;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(g === state.board.grid));
    item.innerHTML = gridIcon(g, state.board.coordLabels !== false);
    const label = document.createElement('span');
    label.textContent = GRID_LABELS[g];
    item.append(label);
    item.addEventListener('click', () => pickGrid(g));
    menu.appendChild(item);
  }
  const coordSwitch = coordLabelsSwitch();
  if (coordSwitch) menu.appendChild(coordSwitch);
  menu.hidden = false;
  const btn = gridButton();
  btn.setAttribute('aria-expanded', 'true');
  const br = btn.getBoundingClientRect();
  menu.style.left = `${br.left}px`;
  menu.style.top = `${br.bottom + 6}px`;
  menu.style.minWidth = `${br.width}px`;
  menu.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
}

function wireGridPicker(): void {
  const btn = gridButton();
  const menu = gridMenu();
  btn.addEventListener('click', () => {
    if (menu.hidden) openGridMenu();
    else closeGridMenu();
  });
  btn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      openGridMenu();
    }
  });
  // стрелки ходят по пунктам и не долетают до хоткеев холста; Tab закрывает меню
  menu.addEventListener('keydown', e => {
    const items = [...menu.querySelectorAll<HTMLElement>('.grid-option')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (i + 1) % items.length;
    else if (e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'Tab') { closeGridMenu(); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
    items[next].focus();
  });
  document.addEventListener('pointerdown', e => {
    const t = e.target as Node;
    if (!menu.hidden && !menu.contains(t) && !btn.contains(t)) closeGridMenu();
  }, { capture: true });
  window.addEventListener('resize', closeGridMenu);
}

// ----- Настройки доски (поповер) -----

function settingsPopover(): HTMLElement {
  return document.getElementById('settings-popover')!;
}

let settingsPopoverView: SectionView | null = null;

function closeSettings(): void {
  settingsPopoverView?.dispose?.();
  settingsPopoverView = null;
  document.body.classList.remove('settings-popover-open');
  settingsPopover().hidden = true;
}

function openSettings(): void {
  if (mobileSettingsLayout()) { openAllSettings(); return; }
  const pop = settingsPopover();
  document.body.classList.add('settings-popover-open');
  pop.hidden = false;
  pop.textContent = '';
  const title = document.createElement('div');
  title.className = 'ctx-title';
  title.textContent = 'Настройки доски';
  pop.appendChild(title);
  settingsPopoverView = fillBoardSettings(pop);
  pop.append(hideUndoToggle('Скрыть кнопки отмены и повтора', 'grid-switch board-setting-switch'));
  const all = document.createElement('button');
  all.className = 'settings-all';
  all.title = macKeys('Все настройки (Ctrl+,)');
  all.innerHTML = ICONS.settings;
  const allText = document.createElement('span');
  allText.textContent = 'Все настройки';
  all.append(allText);
  all.insertAdjacentHTML('beforeend', ICONS.chevron);
  all.addEventListener('click', () => openAllSettings());
  pop.appendChild(all);
  const btn = document.getElementById('btn-settings')!;
  const br = (btn.closest('.topbar-group') ?? btn).getBoundingClientRect();
  pop.style.left = `${Math.max(8, br.right - pop.offsetWidth)}px`;
  const top = br.bottom + 6;
  pop.style.top = `${top}px`;
  pop.style.maxHeight = `calc(100dvh - ${top + 8}px)`;
}

function profileButton(): HTMLButtonElement {
  const loggedIn = signedIn();
  const name = profileName() || (loggedIn ? 'Профиль' : 'Гость');
  const face = { name, avatar: myAvatar(), cursorId: myCursorId(), bg: 'var(--accent-soft)', fg: 'var(--fg)', status: 'online' as const, title: 'Меню профиля' };
  const b = createUserAvatar(face, 'home-avatar');
  b.classList.toggle('has-invites', incomingInvites().length > 0);
  b.setAttribute('aria-expanded', 'false');
  b.addEventListener('click', () => {
    if (b.getAttribute('aria-expanded') === 'true') { closeAvatarMenu(); return; }
    const entries: AvatarMenuEntry[] = [
      { kind: 'action', id: 'profile', label: loggedIn ? 'Профиль' : 'Войти в аккаунт', icon: ICONS.settings, run: () => openAllSettings('profile') },
      { kind: 'action', id: 'settings', label: 'Настройки', icon: ICONS.settings, run: () => openAllSettings() },
      { kind: 'action', id: 'plans', label: 'Подписка и тарифы', icon: ICONS.crown, run: () => requestUpgrade() },
      { kind: 'action', id: 'tutor', label: 'Abax Tutor', icon: ICONS.bookOpen, run: openTutor },
      { kind: 'action', id: 'download', label: 'Скачать приложение', icon: ICONS.export, run: () => window.open(RELEASES_URL, '_blank', 'noopener,noreferrer') },
    ];
    if (loggedIn) entries.push({ kind: 'sep' }, { kind: 'action', id: 'logout', label: 'Выйти из аккаунта', icon: ICONS.homeBack, run: () => void logout().catch(() => showToast(authErrorText('network'))) });
    openAvatarMenu({ anchor: b, face, name, sub: loggedIn ? PLAN_TITLES[userPlan()] : 'Гостевой режим', entries, onClose: () => b.setAttribute('aria-expanded', 'false') });
    b.setAttribute('aria-expanded', 'true');
  });
  return b;
}

/** Сообщение о входе для раздела «Профиль» (вернулись от провайдера в настройки). */
let profileNotice: { text: string; kind: 'error' | 'info'; until: number } | null = null;

/**
 * Сообщение о входе для «Профиля»: живёт несколько секунд — раздел перерисовывается, когда после запуска
 * приходит ответ сервера об аккаунте, и сообщение не должно пропасть.
 */
export function takeProfileNotice(): { text: string; kind: 'error' | 'info' } | null {
  if (!profileNotice || profileNotice.until < Date.now()) { profileNotice = null; return null; }
  return { text: profileNotice.text, kind: profileNotice.kind };
}

/** Вернулись от провайдера входа, начатого в настройках: открыть «Профиль» и показать итог. */
export function openProfileAfterAuth(outcome: AuthOutcome): void {
  const until = Date.now() + 8000;
  profileNotice = outcome.ok
    ? { text: outcome.mode === 'link' ? 'Способ входа привязан' : 'Вы вошли в аккаунт', kind: 'info', until }
    : { text: authErrorText(outcome.error ?? 'auth-failed'), kind: 'error', until };
  openAllSettings('profile');
}

/** «Есть промокод?» в окне подписки: раздел «Подписка» откроется с фокусом в поле промокода. */
let promoFocusNext = false;
let tips: ReturnType<typeof initTips> | undefined;

/** Окно «Все настройки»; section открывает конкретный раздел. */
export function openAllSettings(section?: string): void {
  closeSettings();
  openSettingsDialog([
    {
      id: 'profile',
      title: 'Профиль',
      icon: PROFILE_ICON,
      render: (host, rerender) => renderProfileSettings(host, rerender, { notice: takeProfileNotice(), openSubscription: () => openAllSettings('subscription') }),
    },
    {
      id: 'devices',
      title: 'Устройства',
      icon: DEVICES_ICON,
      render: host => renderDevices(host, () => openAllSettings('profile')),
    },
    {
      id: 'subscription',
      title: 'Подписка',
      icon: ICONS.crown,
      render: host => {
        const focusPromo = promoFocusNext;
        promoFocusNext = false;
        return renderSubscriptionSettings(host, { openLogin: () => openAllSettings('profile'), focusPromo });
      },
    },
    {
      id: 'general',
      title: 'Доска',
      icon: ICONS.settings,
      render: host => {
        const box = document.createElement('div');
        box.className = 'sd-general';
        host.appendChild(box);
        const view = fillBoardSettings(box);
        const hide = hideSwitches('board-setting-switch');
        const syncFit = () => syncHideSwitchFit(hide.imports, hide.exportButton);
        syncFit();
        document.addEventListener('topbar-fit', syncFit);
        const unsubTier = onTierHiddenChange(on => setToggleChecked(switchInput(hide.tier), on, false));
        box.append(boardSwitchGroup('Скрыть', Object.values(hide)),
          boardSwitchGroup('Взаимодействия', interactionSwitches('board-setting-switch')),
          ...boardMenuSettings());
        return {
          onKey: view.onKey,
          dispose() {
            document.removeEventListener('topbar-fit', syncFit);
            unsubTier();
            view.dispose?.();
          },
        };
      },
    },
    { id: 'toolbar', title: 'Панель инструментов', icon: ICONS.toolbar, render: host => renderToolbarEditor(host, toolbarDetachSetting) },
    {
      id: 'hotkeys',
      title: 'Горячие клавиши',
      icon: ICONS.keyboard,
      render: host => renderHotkeysSettings(host, {
        save: patch => {
          setSettings(patch);
          persistSettings();
          renderPages(); // подсказки кнопки и плитки «новая страница» показывают сочетание
        },
        editToolKeys: () => openAllSettings('toolbar'),
      }),
    },
    ...callSections(),
    { id: 'math-model', title: 'Локальные ресурсы', icon: ICONS.storage, render: renderLocalResourceSettings },
    { id: 'tips', title: 'Советы', icon: ICONS.help, render: host => tips?.renderSettings(host) },
    ...(analyticsAvailable() ? [{
      id: 'privacy', title: 'Конфиденциальность', icon: ICONS.privacy, render: renderAnalyticsSettings,
    }] : []),
    { id: 'about', title: 'О проекте', icon: ICONS.info, render: host => renderAbout(host, showExperiments) },
    ...(devModeEnabled() || experimentsShown() ? [EXPERIMENTAL] : []),
  ], section);
}

function toolbarDetachSetting(): HTMLElement {
  return createToggleSwitch({
    label: 'Разрешить перетаскивать',
    title: 'Ручка над панелью инструментов позволяет переместить её по доске. При отключении панель возвращается на свой край',
    className: 'share-setting share-toggle tbe-toolbar-detach',
    checked: state.settings.toolbarDetachable,
    onChange: checked => {
      const patch = checked ? { toolbarDetachable: true } : { toolbarDetachable: false, toolbarFloat: null };
      setSettings(patch);
      persistSettings();
      applyToolbarPos();
    },
  });
}

function boardMenuSettings(): HTMLElement[] {
  const className = 'grid-switch board-setting-switch';
  const closePages = createToggleSwitch({
    className, label: 'Закрывать после выбора страницы', icon: ICONS.pages,
    checked: state.settings.closePagesOnPick,
    onChange: closePagesOnPick => { setSettings({ closePagesOnPick }); persistSettings(); },
  });
  closePages.dataset.tipSetting = 'closePagesOnPick';
  const showPresent = createToggleSwitch({
    className, label: 'Показывать кнопку «Демонстрация экрана»', icon: ICONS.present,
    checked: state.settings.showPresentInMenu,
    onChange: showPresentInMenu => {
      setSettings({ showPresentInMenu });
      persistSettings();
      const item = document.querySelector<HTMLElement>('#main-menu [data-action="present"]');
      if (item) item.hidden = !showPresentInMenu;
    },
  });
  return [boardSwitchGroup('Список страниц', [closePages]), boardSwitchGroup('Главное меню', [showPresent])];
}

/** Скрытый раздел (см. experimental.ts): открывается, если задержать логотип в «О проекте». */
const EXPERIMENTAL: SettingsSection = {
  id: 'experimental',
  title: 'Экспериментальные',
  icon: ICONS.flask,
  headIcon: experimentalHeadIcon,
  render: host => renderExperimental(host, {
    check: (key, text, hint) => settingCheck(key, text, hint, key === 'thumbViewport' ? () => syncThumbViewport() : undefined),
    hide: () => {
      setExperimentsShown(false);
      setRecursionDiscovered(false);
      setSettings({ recursionEnabled: false });
      persistSettings();
      removeSettingsSection('experimental');
    },
  }),
};

function showExperiments(): void {
  if (experimentsShown()) return;
  setExperimentsShown(true);
  addSettingsSection(EXPERIMENTAL);
}

/** Основные настройки доски — в поповере и в разделе «Доска» окна всех настроек. */
function fillBoardSettings(host: HTMLElement): SectionView {
  return renderBoardMotionSettings(host, state.settings, patch => {
    setSettings(patch);
    persistSettings();
    if (patch.animationMode !== undefined) applyAnimationMode();
  });
}

function boardSwitchGroup(title: string, switches: HTMLLabelElement[]): HTMLElement {
  const section = document.createElement('section');
  section.className = 'board-setting-group';
  section.setAttribute('aria-label', title);
  section.append(boardSettingsLabel(title), ...switches);
  return section;
}

type BoolSetting = 'thumbViewport' | 'pageLinks' | 'recursionEnabled';

/** Флажок настройки доски: меняет и сразу сохраняет. */
function settingCheck(key: BoolSetting, text: string, hint?: string, after?: () => void): HTMLElement {
  const lbl = document.createElement('label');
  lbl.className = 'ctx-check';
  if (hint) lbl.title = hint;
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = state.settings[key];
  cb.addEventListener('change', () => {
    setSettings({ [key]: cb.checked });
    persistSettings();
    after?.();
  });
  const span = document.createElement('span');
  span.textContent = text;
  lbl.append(cb, span);
  return lbl;
}

function applyToolbarPos(): void {
  const tb = document.getElementById('toolbar')!;
  document.body.classList.toggle('toolbar-detachable', state.settings.toolbarDetachable);
  placeToolbar(tb);
  // панель внизу заняла бы место кнопки страниц: кнопка уходит наверх, список — колонкой под ней
  const dock = document.getElementById('pages-dock')!;
  const top = pagesAtTop();
  dock.dataset.side = top ? 'top' : 'bottom';
  dock.dataset.tipSide = top ? 'bottom' : 'top';
  positionCtxPanels();
  notifyBarsLayout();
}

/** Кнопка страниц — слева вверху, список вертикальный (когда панель инструментов внизу). */
function pagesAtTop(): boolean {
  return !state.settings.toolbarFloat && state.settings.toolbarPos === 'bottom';
}

// ----- Откреплённая панель инструментов (src/toolbar-float.ts) -----

/** Сторона, от которой раскладывается всё, что открывается с панели: у откреплённой — по её месту на холсте. */
function toolbarSide(): ToolbarPos {
  return document.getElementById('toolbar')?.dataset.pos as ToolbarPos | undefined ?? state.settings.toolbarPos;
}

/** Холст для откреплённой панели: сверху — под шапкой доски, с местом под ручку. */
function canvasArea(): Area {
  const wrap = document.getElementById('canvas-wrap')!;
  const bar = document.getElementById('topbar');
  const under = bar && bar.offsetHeight ? bar.getBoundingClientRect().bottom - wrap.getBoundingClientRect().top + 6 : 8;
  return { w: wrap.clientWidth, h: wrap.clientHeight, top: Math.max(8, under) + GRIP_ROOM };
}

/** Пристыкованная — у своего края; откреплённая — в своей точке, повёрнутая как сохранено, в пределах холста. */
function placeToolbar(tb: HTMLElement): void {
  const f = state.settings.toolbarFloat;
  tb.classList.toggle('floating', !!f);
  if (!f) {
    tb.style.left = '';
    tb.style.top = '';
    tb.dataset.pos = state.settings.toolbarPos;
    return;
  }
  // сначала ориентация (по ней раскладываются кнопки), потом размер и место
  tb.dataset.pos = f.orient === 'v' ? 'left' : 'top';
  const area = canvasArea();
  const size = { w: tb.offsetWidth, h: tb.offsetHeight };
  const at = area.w > 0 && size.w > 0 ? clampFloat(f, size, area) : f;
  tb.style.left = `${at.x}px`;
  tb.style.top = `${at.y}px`;
  if (area.w > 0) tb.dataset.pos = floatSide(at, size, area);
}

function setToolbarFloat(f: ToolbarFloat | null): void {
  setSettings({ toolbarFloat: f });
  applyToolbarPos();
}

/**
 * Ручка над панелью (видна при наведении, если откреплять разрешено): перенос открепляет панель
 * и поворачивает её, когда она не помещается; простое нажатие — поворачивает на месте;
 * удержание — возвращает откреплённую панель к её краю.
 */
/** Сколько держать ручку, чтобы прикрепить панель обратно (мс). */
const TOOLBAR_HOLD_MS = 500;

function toolbarGrip(tb: HTMLElement): HTMLElement {
  const grip = document.createElement('div');
  grip.className = 'tb-grip';
  grip.title = 'Перетащите, чтобы переместить панель. Нажмите - повернуть, удерживайте - прикрепить обратно к краю';
  grip.innerHTML = GRIP_ICON;
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || !state.settings.toolbarDetachable) return;
    e.preventDefault();
    const wr = document.getElementById('canvas-wrap')!.getBoundingClientRect();
    const tr = tb.getBoundingClientRect();
    // ручка — середина верхнего края; запоминаем, где за неё взялись, чтобы панель не прыгнула
    const offX = e.clientX - (tr.left + tr.width / 2);
    const offY = e.clientY - tr.top;
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let held = false;
    try { grip.setPointerCapture(e.pointerId); } catch { /* синтетический pointer */ }
    tb.classList.add('tb-dragging');
    // удержание без движения: откреплённая панель возвращается к своему краю
    const holdTimer = window.setTimeout(() => {
      if (moved || !state.settings.toolbarFloat) return;
      held = true;
      tb.classList.remove('tb-dragging');
      navigator.vibrate?.(10);
      setToolbarFloat(null);
      persistSettings();
    }, TOOLBAR_HOLD_MS);
    const onMove = (ev: PointerEvent) => {
      if (held) return;
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
      moved = true;
      clearTimeout(holdTimer);
      const cur = state.settings.toolbarFloat;
      const orient = cur?.orient ?? orientOfPos(state.settings.toolbarPos);
      const size = { w: tb.offsetWidth, h: tb.offsetHeight };
      setToolbarFloat(dragFloat(ev.clientX - offX - wr.left, ev.clientY - offY - wr.top, orient, size, canvasArea()));
    };
    const onUp = (ev: PointerEvent) => {
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onUp);
      clearTimeout(holdTimer);
      tb.classList.remove('tb-dragging');
      if (held) return;
      if (!moved && ev.type === 'pointerup') {
        const r = tb.getBoundingClientRect();
        const size = { w: tb.offsetWidth, h: tb.offsetHeight };
        const cur = state.settings.toolbarFloat
          ?? { x: r.left - wr.left, y: r.top - wr.top, orient: orientOfPos(state.settings.toolbarPos) };
        setToolbarFloat(rotateFloat(cur, size, canvasArea()));
      }
      persistSettings();
    };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onUp);
  });
  return grip;
}

// ----- Экспорт PNG -----

export async function copySelectionAsImage(): Promise<void> {
  if (!canCopyCurrentBoard()) { showToast('Автор запретил копирование'); return; }
  const scene = trigExportSnapshot(graphExportSnapshot(state.board.elements, state.pageId), state.pageId);
  const ids = withPlaneContents(state.selection, scene);
  const els = scene.filter(el => ids.has(el.id));
  if (!els.length) return;
  showToast('Копирование...');
  try {
    const bb = contentBBox(els, scene), pad = 8;
    const w = Math.max(1, bb.w + pad * 2), h = Math.max(1, bb.h + pad * 2);
    const scale = Math.min(2, 8000 / Math.max(w, h));
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(w * scale); cv.height = Math.ceil(h * scale);
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('Не удалось создать изображение');
    const api = window.doskaAPI as { copyImage?: (data: string) => Promise<void> } | undefined;
    const makeImage = async (): Promise<Blob> => {
      await imagesLoaded(els, true);
      renderScene(ctx, els, { x: bb.x0 - pad, y: bb.y0 - pad, zoom: 1 }, w, h, scale, 'none', undefined, true, undefined, true, scene);
      return new Promise((resolve, reject) => cv.toBlob(blob => blob ? resolve(blob) : reject(new Error('Не удалось создать изображение')), 'image/png'));
    };
    if (api?.copyImage) {
      const blob = await makeImage();
      const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
      await api.copyImage(data);
    } else {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': makeImage() })]);
    }
    showToast('Скопировано в буфер обмена');
  } catch (err) {
    showToast('Не удалось скопировать изображение');
    console.error(err);
  }
}

/**
 * PNG страницы. scope: 'auto' (как раньше: есть выделение — только оно, иначе вся страница), 'page' — вся страница,
 * 'selection' — только выделенное (режим «Экспорт» боковой панели).
 */
export async function exportPng(scope: 'auto' | 'page' | 'selection' = 'auto'): Promise<void> {
  if (!canCopyCurrentBoard()) { showToast('Автор запретил копирование'); return; }
  const onlySelected = scope === 'selection' || (scope === 'auto' && state.selection.size > 0);
  const scene = trigExportSnapshot(graphExportSnapshot(state.board.elements, state.pageId), state.pageId);
  const ids = withPlaneContents(state.selection, scene);
  const els = onlySelected
    ? scene.filter(e => ids.has(e.id))
    : scene;
  if (els.length === 0) {
    if (scope === 'selection') showToast('Сначала выделите объекты на доске');
    else alert('Страница пуста - нечего экспортировать');
    return;
  }
  const bb = contentBBox(els, scene);
  const pad = 32;
  const bw = bb.w + pad * 2;
  const bh = bb.h + pad * 2;
  const scale = Math.min(2, 8000 / Math.max(bw, bh));
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(bw * scale);
  cv.height = Math.ceil(bh * scale);
  const c = cv.getContext('2d');
  if (!c) return;
  const name = `${state.project.name.trim() || 'abax'} - ${state.board.name.trim() || 'стр'}.png`;
  await imagesLoaded(els, true);
  renderScene(c, els, { x: bb.x0 - pad, y: bb.y0 - pad, zoom: 1 }, bw, bh, scale, 'none', undefined, false, undefined, true, scene);
  const dataUrl = cv.toDataURL('image/png');
  const api = (window as { doskaAPI?: { exportPng(d: string, n: string): Promise<boolean> } }).doskaAPI;
  if (api) {
    await api.exportPng(dataUrl, name);
  } else if (isNativeApp()) {
    await sharePng(dataUrl, name);
  } else {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = name.replace(/—/g, '-');
    a.click();
  }
}

// ----- Импорт PDF -----

/** Документ с диска: PDF — страницами-картинками, Word/Excel/OpenDocument/текст — текстом на доске. */
async function importDocumentFile(file: File): Promise<void> {
  try {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
      await importPdfFromDataUrl(dataUrl);
    } else {
      const text = (await documentText(file)).trim();
      if (!text) throw new Error('Документ не содержит текста');
      const el: TextEl = { id: uid(), type: 'text', text, x: state.camera.x + 40, y: state.camera.y + 40, size: 20, color: '#222222' };
      pushHistory(state.board.elements);
      replaceElements([...state.board.elements, el]);
      selectInserted(el.id);
      fitContent();
    }
  } catch (err) { alert('Не удалось открыть документ: ' + (err instanceof Error ? err.message : String(err))); }
}

export async function importDocument(): Promise<void> {
  if (!canEditBoard()) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.pdf,.docx,.xlsx,.odt,.ods,.txt,.csv,.tsv,.md';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    await importDocumentFile(file);
  };
  input.click();
}

/** Рендерит страницы PDF в картинки и добавляет их на доску. */
export async function importPdfFromDataUrl(dataUrl: string): Promise<void> {
  try {
    const imgs = await renderPdfPages(dataUrl, () => ({ x: state.camera.x + 40, y: state.camera.y + 40 }), uid);
    pushHistory(state.board.elements);
    replaceElements([...state.board.elements, ...imgs]);
    selectInserted(...imgs.map(i => i.id));
    fitContent();
  } catch (err) {
    alert('Не удалось открыть PDF: ' + (err instanceof Error ? err.message : String(err)));
  }
}

// ----- Вставка изображений -----

function pickImageViaInput(): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/*';
  inp.onchange = () => {
    const f = inp.files?.[0];
    if (!f) { resolve(null); return; }
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => resolve(null);
    fr.readAsDataURL(f);
  };
  inp.click();
  return promise;
}

/** Вставляет картинку по dataURL: центрирует на точке (или в центре экрана), вписывает в экран. */
export function insertImageFromDataUrl(dataUrl: string, at?: { x: number; y: number }): void {
  const probe = new Image();
  probe.onload = () => {
    const nw = probe.naturalWidth || 400;
    const nh = probe.naturalHeight || 300;
    const r = canvas.getBoundingClientRect();
    const scale = Math.min(1, 800 / nw, (r.height * 0.6) / nh);
    const w = Math.max(24, nw * scale);
    const h = Math.max(24, nh * scale);
    const cam = state.camera;
    const cx = at ? at.x : cam.x + r.width / (2 * cam.zoom);
    const cy = at ? at.y : cam.y + r.height / (2 * cam.zoom);
    const el: ImageEl = { id: uid(), type: 'image', src: dataUrl, x: cx - w / 2, y: cy - h / 2, w, h };
    pushHistory(state.board.elements);
    replaceElements([...state.board.elements, el]);
    // картинку обычно сразу двигают и масштабируют — включаем выделение
    selectInserted(el.id);
  };
  probe.onerror = () => alert('Не удалось прочитать изображение');
  probe.src = dataUrl;
}

export async function insertImage(): Promise<void> {
  if (!canEditBoard()) return;
  const api = (window as { doskaAPI?: { pickImage(): Promise<string | null> } }).doskaAPI;
  const dataUrl = api ? await api.pickImage() : await pickImageViaInput();
  if (dataUrl) insertImageFromDataUrl(dataUrl);
}

function fileToDataUrl(f: Blob): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result));
  fr.onerror = () => resolve(null);
  fr.readAsDataURL(f);
  return promise;
}

/** Картинка-файл (вставка Ctrl+V, перетаскивание, «Из буфера обмена») — на доску в центр экрана. */
function insertImageFile(f: Blob): void {
  void fileToDataUrl(f).then(d => { if (d) insertImageFromDataUrl(d); });
}

const DOCUMENT_FILE = /\.(pdf|docx|xlsx|odt|ods|txt|csv|tsv|md)$/i;
const PROJECT_FILE = /\.json$/i;

/**
 * Перетащенный файл — на холст или в зону режима «Импорт» боковой панели: изображение, PDF или документ
 * встаёт на доску (нужно право правки), проект .json открывается отдельным проектом.
 */
export function importDroppedFile(f: File): boolean {
  if (PROJECT_FILE.test(f.name) || f.type === 'application/json') { void importProjectFile(f); return true; }
  if (!canEditBoard()) return false;
  if (f.type.startsWith('image/')) insertImageFile(f);
  else if (f.type === 'application/pdf' || DOCUMENT_FILE.test(f.name)) void importDocumentFile(f);
  else { showToast('Этот формат не поддерживается: подойдут PDF, изображение, документ или файл проекта'); return false; }
  return true;
}

/** «Из буфера обмена»: картинка из системного буфера — тем же путём, что вставка Ctrl+V. */
export async function pasteImageFromClipboard(): Promise<void> {
  if (!canEditBoard()) return;
  let items: ClipboardItems;
  try {
    items = await navigator.clipboard.read();
  } catch {
    showToast(macKeys('Нет доступа к буферу обмена - нажмите Ctrl+V на доске'));
    return;
  }
  for (const it of items) {
    const type = it.types.find(t => t.startsWith('image/'));
    if (type) { insertImageFile(await it.getType(type)); return; }
  }
  showToast('В буфере обмена нет изображения');
}

/** Событие буфера обмена относится к доске, а не к полю ввода или окну настроек. */
function boardClipboardEvent(e: ClipboardEvent): boolean {
  return !e.defaultPrevented && state.view === 'board' && !settingsDialogOpen()
    && !mathKeyboardEditorOpen()
    && !isTypingField(e.target) && !isTypingField(document.activeElement);
}

/** Можно менять содержимое активной страницы (в совместной работе — нужно право edit). */
export function canEditBoard(): boolean {
  return state.linkMode === null && !(collabActive() && readOnly());
}

// ----- Задания -----

let toolBeforeTask: ToolId = 'select';
let taskToolPending = false;

/**
 * «Задание» на панели — не режим рисования, а кнопка: инструмент возвращается прежний, открывается форма.
 * true — это было нажатие на неё (дальше onChange ничего не делает).
 */
function interceptTaskTool(): boolean {
  if (state.tool !== 'task') { toolBeforeTask = state.tool; return false; }
  if (!taskToolPending) {
    taskToolPending = true;
    queueMicrotask(() => {
      taskToolPending = false;
      if (state.tool === 'task') setTool(toolBeforeTask);
      openTaskForm(null);
    });
  }
  return true;
}

/** Форма задания: новое (el = null) или правка существующего. Задания добавляет и правит автор, не ученик. */
export function openTaskForm(el: TaskEl | null): void {
  if (state.view !== 'board' || !canEditBoard() || !isTeacher()) return;
  openTaskDialog(el, values => (el ? applyTaskForm(el.id, values) : addTaskFromForm(values)));
}

export function editTaskElement(el: TaskEl): void {
  openTaskForm(el);
}

function addTaskFromForm(v: TaskFormValues): void {
  const r = canvas.getBoundingClientRect();
  const cam = state.camera;
  const el = createTaskElement({
    ...v, taskId: uid(),
    x: cam.x + r.width / (2 * cam.zoom) - TASK_W / 2,
    y: cam.y + r.height / (2 * cam.zoom) - TASK_H / 2,
  });
  addElement(el);
  selectInserted(el.id);
}

let lastBankPage = '';
let bankOffset = 0;

/** Добавляет карточку через общий механизм истории и выделения объектов. */
async function addBankTask(task: CatalogTask, at?: { x: number; y: number }): Promise<void> {
  if (state.view !== 'board' || !canEditBoard() || !isTeacher() || userPlan() !== 'tutor') return;
  const projectId = state.project.id;
  const pageId = state.pageId;
  const r = canvas.getBoundingClientRect();
  const start = state.camera;
  const drop = at ? { x: start.x + (at.x - r.left) / start.zoom, y: start.y + (at.y - r.top) / start.zoom } : null;
  let rich;
  if (task.rich) {
    try { rich = await snapshotTaskContent(task.rich, fileToDataUrl); }
    catch (error) {
      showToast(error instanceof Error && error.message.startsWith('Не удалось') ? error.message : 'Не удалось добавить задание ФИПИ');
      return;
    }
    if (state.project.id !== projectId || state.pageId !== pageId || state.view !== 'board'
      || !canEditBoard() || !isTeacher() || userPlan() !== 'tutor') return;
  }
  const narrow = window.innerWidth < SIDE_PANEL_NARROW;
  const panel = document.getElementById('side-panel');
  const left = !narrow && panel && sidePanelOpen() && sidePanelMode() === 'tasks'
    ? Math.max(r.left, panel.getBoundingClientRect().right + 12) : r.left;
  const cam = state.camera;
  const statementMd = rich ? plainTaskStatement(rich) : task.statementMd;
  const w = rich ? RICH_TASK_W : TASK_W;
  const h = rich ? richTaskHeight(rich) : bankTaskHeight(statementMd, task.illustrations);
  const page = state.project.id + ':' + state.pageId;
  if (lastBankPage !== page) { lastBankPage = page; bankOffset = 0; }
  const visibleWidth = r.right - left;
  const offset = (bankOffset % 5) * 18;
  // При крупном масштабе ограничиваем каскад так, чтобы центр карточки оставался виден.
  const room = (viewport: number, size: number): number =>
    size < viewport - 24 ? (viewport - size) / 2 - 12 : viewport / 8;
  const dx = Math.min(offset, room(visibleWidth, w * cam.zoom));
  const dy = Math.min(offset, room(r.height, h * cam.zoom));
  const x = drop?.x ?? cam.x + (left - r.left + visibleWidth / 2 + dx) / cam.zoom;
  const y = drop?.y ?? cam.y + (r.height / 2 + dy) / cam.zoom;
  const title = (task.exam === 'ege_prof' && task.boardSubject !== 'math' && rich ? 'ЕГЭ' : EXAM_LABELS[task.exam])
    + (task.number === null ? '' : ' № ' + task.number) + (task.code ? ' · ' + catalogSourceLabel(task) : '');
  const source = task.code && fipiUrl(task.sourceUrl);
  const el = createTaskElement({
    taskId: uid(), catalogTaskId: task.id, title, subject: task.boardSubject, subjectLabel: task.subjectName, examType: task.exam, topic: task.topic, w, h,
    ...(source ? { fipiSource: { code: task.code, url: source.href } } : {}),
    ...(task.illustrations?.length ? { statementImages: task.illustrations } : {}),
    ...(rich ? { statementContent: rich, ...(!task.answer.trim() ? { manualReview: true } : {}) } : {}),
    statementMd, answer: task.answer, solutionMd: task.solutionMd, solutionVisibleToStudent: false,
    x: x - w / 2, y: y - h / 2,
  });
  if (!at) bankOffset++;
  if (narrow && sidePanelOpen() && sidePanelMode() === 'tasks') closeSidePanel();
  addElement(el);
  selectInserted(el.id);
}

/** Правка формой: условие, ответ, решение и остальное; положение, размер, попытки и ввод ученика остаются. */
function applyTaskForm(id: string, v: TaskFormValues): void {
  const prev = state.board.elements;
  const next = prev.map(e => {
    if (e.id !== id || e.type !== 'task') return e;
    const { answerUnit: _u, codeSnippet: _c, solutionMd: _s, manualReview: _m, ...rest } = e;
    return {
      ...rest, subject: v.subject, examType: v.examType, topic: v.topic, statementMd: v.statementMd, answer: v.answer,
      ...(e.statementContent && !v.answer ? { manualReview: true } : {}),
      ...(v.answerUnit !== undefined ? { answerUnit: v.answerUnit } : {}),
      ...(v.codeSnippet !== undefined ? { codeSnippet: v.codeSnippet } : {}),
      ...(v.solutionMd !== undefined ? { solutionMd: v.solutionMd } : {}),
    } as Element;
  });
  pushHistory(prev);
  replaceElements(next);
}

/** Видимая область холста в координатах сцены. */
export function viewRect(): AABB {
  const r = canvas.getBoundingClientRect();
  const cam = state.camera;
  return { x0: cam.x, y0: cam.y, x1: cam.x + r.width / cam.zoom, y1: cam.y + r.height / cam.zoom };
}

/** Ctrl+D: копия выделенного со сдвигом, выделение переходит на неё. */
export function duplicateSelection(): void {
  if (!canEditBoard()) return;
  duplicateInPlace();
}

/** Вставляет текст из буфера обмена на холст в центр видимой области. */
function pasteTextOnBoard(pt: PastedText): void {
  const v = viewRect();
  const size = Math.round(Math.min(120, Math.max(8, pt.size ?? 20)));
  const longest = pt.text.split('\n').reduce((m, l) => Math.max(m, l.length), 0);
  const w = longest > 50 ? Math.min(560, (v.x1 - v.x0) * 0.7) : undefined;
  const el: TextEl = {
    id: uid(), type: 'text', text: pt.text,
    x: (v.x0 + v.x1) / 2 - (w ?? 0) / 2, y: (v.y0 + v.y1) / 2 - size * 1.25 / 2,
    size, color: pt.color ?? state.style.color,
  };
  if (w) el.w = w;
  if (pt.bold) el.bold = true;
  if (pt.italic) el.italic = true;
  if (pt.runs) el.runs = pt.runs;
  pushHistory(state.board.elements);
  replaceElements([...state.board.elements, el]);
  selectInserted(el.id);
}

async function pasteFormulaOnBoard(latex: string): Promise<void> {
  const { pageId, style, project } = state;
  const view = viewRect();
  const { color } = style;
  const stillOnBoard = () => state.view === 'board' && state.project.id === project.id && state.pageId === pageId && canEditBoard();
  try {
    const picture = await mathPicture(latex, color).promise;
    if (!stillOnBoard()) return;
    const height = Math.min(42, (view.x1 - view.x0) * 0.8 / picture.ratio, (view.y1 - view.y0) * 0.8);
    if (!(height > 0)) return;
    const width = height * picture.ratio;
    const element: MathEl = {
      id: uid(), type: 'math', source: 'keyboard', color,
      latex: picture.latex, math: picture.math, mathml: picture.mathml,
      x: (view.x0 + view.x1 - width) / 2, y: (view.y0 + view.y1 - height) / 2, w: width, h: height,
    };
    addElement(element);
    selectInserted(element.id);
  } catch {
    if (stillOnBoard()) showToast('Не удалось вставить формулу');
  }
}

function wireImageInput(): void {
  document.getElementById('btn-image')!.addEventListener('click', () => { void insertImage(); });
  // Ctrl+C / Ctrl+X / Ctrl+V: элементы доски и картинки из буфера обмена
  const copyOrCut = (e: ClipboardEvent, cut: boolean) => {
    if (!boardClipboardEvent(e)) return;
    // выделенный текст интерфейса копируется как обычно
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    if (cut && !canEditBoard()) return;
    const active = tableUI?.table;
    if (active && e.clipboardData) {
      if (!canCopyCurrentBoard()) return;
      writeTableClipboard(e.clipboardData, active, tableUI.range, true);
      if (cut) tableUI.write(changeCells(active, tableUI.range, c => ({ ...c, text: '', runs: undefined })));
      e.preventDefault();
      return;
    }
    const single = state.selection.size === 1 ? state.board.elements.find(el => state.selection.has(el.id)) : null;
    if (copySelection(e.clipboardData, cut)) {
      if (single?.type === 'table' && e.clipboardData) writeTableClipboard(e.clipboardData, single, wholeTable(single), false);
      e.preventDefault();
    }
  };
  document.addEventListener('copy', e => copyOrCut(e, false));
  document.addEventListener('cut', e => copyOrCut(e, true));
  document.addEventListener('paste', e => {
    if (!boardClipboardEvent(e) || !canEditBoard()) return;
    // скопированное на доске важнее картинки: системный буфер хранит последнее копирование
    if (pasteFromSystem(e.clipboardData, viewRect())) { e.preventDefault(); return; }
    if (!tableUI?.table && e.clipboardData) {
      const formula = readClipboardFormula(e.clipboardData);
      if (formula) { e.preventDefault(); void pasteFormulaOnBoard(formula); return; }
    }
    if (e.clipboardData) {
      try {
        const active = tableUI?.table;
        const source = readTableClipboard(e.clipboardData, !!active, uid);
        if (source) {
          e.preventDefault();
          if (active) {
            const { next, dest } = pasteRange(active, tableUI.range, source, uid);
            const fitted = fitTableText(next, dest);
            tableUI.write(fitted);
            tableUI.activate(fitted, dest);
          } else {
            const v = viewRect(), cam = state.camera;
            const table = fitTableText({ ...source, id: uid(),
              x: state.hover ? cam.x + state.hover.x / cam.zoom : (v.x0 + v.x1) / 2,
              y: state.hover ? cam.y + state.hover.y / cam.zoom : (v.y0 + v.y1) / 2 }, wholeTable(source));
            addElement(table);
            selectInserted(table.id);
            tableUI.activate(table);
          }
          return;
        }
      } catch (err) {
        e.preventDefault();
        showToast(err instanceof Error ? err.message : 'Не удалось вставить таблицу');
        return;
      }
    }
    for (const it of e.clipboardData?.items ?? []) {
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) {
          e.preventDefault();
          insertImageFile(f);
          return;
        }
      }
    }
    const captioned = selectionMenus.selectedCaption();
    const text = captioned && e.clipboardData?.getData('text/plain');
    if (captioned && text) {
      e.preventDefault();
      beginTextEdit({ el: captioned });
      selectionMenus.pasteText(text);
      return;
    }
    // текст из буфера: ложится на холст с абзацами, списками, жирным/курсивом, цветом и размером
    const pt = readClipboardText(e.clipboardData);
    if (pt) { e.preventDefault(); pasteTextOnBoard(pt); return; }
    if (pasteFromMemory(viewRect())) e.preventDefault();
  });
  // перетаскивание файла на доску
  const wrap = document.getElementById('canvas-wrap')!;
  wrap.addEventListener('dragover', e => e.preventDefault());
  wrap.addEventListener('drop', e => {
    e.preventDefault();
    const task = draggedBankTask(e.dataTransfer);
    if (task) { void addBankTask(task, { x: e.clientX, y: e.clientY }); return; }
    const f = e.dataTransfer?.files?.[0];
    if (f) importDroppedFile(f);
  });
}

// ----- Камера -----

/** Куда плавно едет камера сейчас (центр и масштаб): повторные «+»/«−» складываются, а не теряют шаги. */
let viewGoal: { cx: number; cy: number; zoom: number } | null = null;

/** Плавно перевести камеру: центр экрана — в мировую точку, масштаб — в zoom (без анимаций — сразу). */
function glideView(cx: number, cy: number, zoom: number): void {
  viewGoal = { cx, cy, zoom: clampZoom(zoom) };
  animateCameraTo(cx, cy, viewGoal.zoom);
}

/** Плавный масштаб относительно центра холста: кнопки «+»/«−», пункты 50…800 %, «Другой масштаб». */
function zoomCenterSmooth(zoom: number): void {
  stopFollowByUser();
  const r = canvas.getBoundingClientRect();
  const goal = cameraAnimating() ? viewGoal : null;
  const cam = state.camera;
  glideView(goal?.cx ?? cam.x + r.width / 2 / cam.zoom, goal?.cy ?? cam.y + r.height / 2 / cam.zoom, zoom);
}

/** Масштаб, к которому идёт камера: текущий или конечный у идущего перелёта. */
function zoomGoal(): number {
  return cameraAnimating() && viewGoal ? viewGoal.zoom : state.camera.zoom;
}

/** «Показать всё»; smooth — плавный перелёт (по действию пользователя), иначе мгновенно (открытие страницы). */
export function fitContent(smooth = false): void {
  const r = canvas.getBoundingClientRect();
  const els = state.board.elements;
  if (els.length === 0) {
    if (smooth) { glideView(0, 0, 1); return; }
    state.camera = { x: -r.width / 2, y: -r.height / 2, zoom: 1 };
    update();
    return;
  }
  const bb = contentBBox(els);
  const zoom = Math.max(0.05, Math.min(1.5, Math.min(r.width / (bb.w + 160), r.height / (bb.h + 160))));
  if (smooth) { glideView(bb.x0 + bb.w / 2, bb.y0 + bb.h / 2, zoom); return; }
  state.camera = {
    zoom,
    x: bb.x0 + bb.w / 2 - r.width / (2 * zoom),
    y: bb.y0 + bb.h / 2 - r.height / (2 * zoom),
  };
  update();
}

// Положение просмотра хранится локально, отдельно от содержимого общего проекта.
function cameraKey(projectId: string, pageId: string): string {
  return `doska.camera.${encodeURIComponent(projectId)}.${encodeURIComponent(pageId)}`;
}

/** Камеры черновиков — только в памяти: на диске им не место. */
const draftCameras = new Map<string, Camera>();

function saveCamera(): void {
  if (linkTransit || state.linkMode) return;
  if (onDraft()) { draftCameras.set(state.pageId, { ...state.camera }); return; }
  try { localStorage.setItem(cameraKey(state.project.id, state.pageId), JSON.stringify(state.camera)); }
  catch { /* просмотр продолжает работать, даже если хранилище недоступно */ }
}

function restoreCamera(): boolean {
  // по ссылке просмотра положение камеры не запоминается и не берётся с устройства
  if (state.linkMode) return false;
  if (onDraft()) {
    const camera = draftCameras.get(state.pageId);
    if (!camera) return false;
    state.camera = { ...camera };
    update();
    return true;
  }
  try {
    const camera = JSON.parse(localStorage.getItem(cameraKey(state.project.id, state.pageId)) || 'null') as Camera | null;
    if (!camera || !Number.isFinite(camera.x) || !Number.isFinite(camera.y) ||
        !Number.isFinite(camera.zoom) || camera.zoom <= 0) return false;
    state.camera = { x: camera.x, y: camera.y, zoom: camera.zoom };
    update();
    return true;
  } catch { return false; }
}

// ----- Страницы и проекты -----

/** Холсты, на которых играет переход между страницами: основной и окно демонстрации. */
function transitionCanvases(): HTMLCanvasElement[] {
  const pc = presentCanvas();
  return pc ? [canvas, pc] : [canvas];
}

/** Номер страницы в списке; черновики стоят правее всех страниц. */
function pageIndex(pageId: string): number {
  const i = state.project.pages.findIndex(p => p.id === pageId);
  if (i >= 0) return i;
  const d = state.drafts.findIndex(p => p.id === pageId);
  return d >= 0 ? state.project.pages.length + d : -1;
}

/** Смена активной страницы (переключение, новая, удаление) — с анимацией перехода из настроек. */
function changePage(change: () => void): void {
  const fromId = state.pageId;
  saveCamera();
  const from = pageIndex(fromId);
  const board = state.view === 'board';
  const mode = state.settings.pageTransition;
  const play = board ? capturePageTransition(mode, [canvas]) : null;
  // окну демонстрации страница меняется, только если зрители увидят другую (черновик им не показывают)
  const pc = presentCanvas();
  const playPresent = board && pc ? capturePageTransition(mode, [pc]) : null;
  const shownBefore = realPageId();
  change();
  refresh();
  if (state.pageId !== fromId) {
    if (!restoreCamera()) fitContent();
    if (!state.linkMode) localStorage.setItem('doska.last', JSON.stringify({ pid: state.project.id, pageId: realPageId() }));
  }
  // кадр новой страницы — сразу и начисто, не дожидаясь покоя камеры
  renderNow();
  const dir = pageIndex(state.pageId) >= from ? 1 : -1;
  if (play && state.pageId !== fromId) play(dir);
  if (playPresent && realPageId() !== shownBefore) playPresent(dir);
}

// ----- Страницы на холсте (раздел «Экспериментальные», см. page-links.ts) -----

/** Сколько растворяется кадр «до» после перехода по странице на холсте (мс; как у перехода «Затухание»). */
const LINK_FADE_MS = 280;
/** Идёт переход по странице на холсте: новый не начинается. */
let linkTransit = false;

/**
 * Клик по странице на холсте: превью плавно приближается на весь экран, и открывается сама страница —
 * в том же положении, поэтому переход бесшовный. Пока он идёт, ввод заблокирован.
 */
export async function openPageLink(el: ImageEl, duringDrag = false): Promise<void> {
  if (linkTransit || !el.page || state.view !== 'board') return;
  const page = state.project.pages.find(p => p.id === el.page);
  if (!page) return;
  if (page.id === state.pageId) { setRecursionDiscovered(true); if (!state.settings.recursionEnabled) advanceRecursion(el); return; }
  saveCamera();
  linkTransit = true;
  const unlock = duringDrag ? () => {} : lockInput();
  setSelection([]);
  const r = canvas.getBoundingClientRect();
  const { fill, target } = linkCameras(el, page, r.width, r.height, linkView(page, el.w / el.h));
  const from = { ...state.camera };
  const ms = zoomDuration(from, fill);
  const t0 = performance.now();
  await new Promise<void>(resolve => {
  const step = (now: number) => {
    const t = Math.min(1, (now - t0) / ms);
    state.camera = zoomPath(from, fill, easeInOut(t));
    update();
    // каждый кадр начисто: растянутый кэш сцены размылся бы
    renderNow();
    if (t < 1) { requestAnimationFrame(step); return; }
    void (async () => {
      try {
        await saveNow();
        // кадр «до» растворяется поверх страницы: отличаются только поля вокруг превью и его рамка
        const play = capturePageTransition('fade', transitionCanvases());
        switchPage(page.id);
        if (!restoreCamera()) { state.camera = target; update(); }
        if (!state.linkMode) localStorage.setItem('doska.last', JSON.stringify({ pid: state.project.id, pageId: realPageId() }));
        refresh();
        renderNow();
        play?.(1);
        if (play) await new Promise(res => setTimeout(res, LINK_FADE_MS));
      } finally {
        unlock();
        linkTransit = false;
        saveCamera();
        resolve();
      }
    })();
  };
  requestAnimationFrame(step);
  });
}

/** Карточка страницы, вынесенная из списка: её превью едет за указателем. */
function pageCardGhost(item: HTMLElement): HTMLElement {
  const ghost = document.createElement('div');
  ghost.className = 'page-ghost';
  const src = item.querySelector<HTMLCanvasElement>('.page-thumb canvas');
  const cv = document.createElement('canvas');
  if (src && src.width > 0) {
    cv.width = src.width;
    cv.height = src.height;
    cv.getContext('2d')?.drawImage(src, 0, 0);
  }
  ghost.appendChild(cv);
  return ghost;
}

/** Страницу из списка бросили на холст — там появляется её превью (а мимо холста — ничего). */
function dropPageOnCanvas(index: number, x: number, y: number): void {
  const page = state.project.pages[index];
  if (!page || state.view !== 'board' || !canEditBoard() || document.elementFromPoint(x, y) !== canvas) return;
  if (page.id === state.pageId) setRecursionDiscovered(true);
  const r = canvas.getBoundingClientRect();
  const cam = state.camera;
  const el = newPageLink(uid(), page, { x: (x - r.left) / cam.zoom + cam.x, y: (y - r.top) / cam.zoom + cam.y }, cam, r.width, r.height);
  addElement(el);
  selectInserted(el.id);
}

/** Перейти к участнику: его страница, затем плавный перелёт камеры к точке (SPEC_NIGHT5 §8). */
async function goToCollabPoint(d: CollabGotoDetail): Promise<void> {
  if (state.view !== 'board' || !state.project.pages.some(p => p.id === d.pageId)) return;
  if (d.pageId !== state.pageId) await switchPageHandler(d.pageId);
  if (state.pageId !== d.pageId) return;
  if (d.x !== undefined && d.y !== undefined) animateCameraTo(d.x, d.y, d.zoom, d.ms);
}

/** Аватары участников у карточек страниц (состав комнаты изменился). */
function refreshPageAvatars(): void {
  for (const page of state.project.pages) {
    const card = pageCards.get(page.id);
    if (card) fillPageAvatars(card.avatars, page.id);
  }
}

async function switchPageHandler(pageId: string): Promise<void> {
  if (pageId === state.pageId || state.view !== 'board') return;
  finishLocalPlanePlayback();
  finishLocalTrigPlayback();
  await saveNow();
  changePage(() => switchPage(pageId));
}

/** Переход во время переноса без задержки на сохранение и анимацию. */
export function switchPageForDrag(pageId: string): void {
  if (pageId !== state.pageId) changePage(() => switchPage(pageId));
}

/** Переход на страницу по номеру (Ctrl или Alt + 1…9); такой страницы нет — ничего. */
export function switchToPage(n: number): void {
  const page = state.project.pages[n - 1];
  if (page) void switchPageHandler(page.id);
}

/** Новая страница по горячей клавише (гость совместной работы страниц не добавляет). */
export function addPageFromKey(): void {
  if (state.view !== 'board' || !canEditPages()) return;
  void newPageHandler();
}

/** Новый черновик по горячей клавише. */
export function addDraftFromKey(): void {
  if (state.view !== 'board' || !canEditPages()) return;
  void newDraftHandler();
}

/** Подсказка «Создать черновик (Alt+Shift+N)». */
function newDraftTip(): string {
  return `Создать черновик (${comboLabel(DRAFT_KEY)})`;
}

async function newDraftHandler(): Promise<void> {
  await saveNow();
  changePage(() => addDraft());
}

/** Подсказка «Новая страница (Ctrl+N)» — с сочетанием из настроек, если оно есть. */
function newPageTip(): string {
  const k = state.settings.newPageKey;
  return k ? `Новая страница (${comboLabel(k)})` : 'Новая страница';
}

async function newPageHandler(): Promise<void> {
  if (!canAddPageTo(state.project)) { requestUpgrade('pages'); return; }
  await saveNow();
  changePage(() => addPage());
}

async function deletePageHandler(pageId: string): Promise<void> {
  if (!canEditPages()) return;
  const draft = state.drafts.find(d => d.id === pageId);
  if (draft) {
    // пустой черновик убираем сразу: терять в нём нечего
    if (draft.elements.length > 0 && !confirm(`Удалить черновик «${draft.name}»?`)) return;
    changePage(() => deleteDraft(pageId));
    draftCameras.delete(pageId);
    return;
  }
  const page = state.project.pages.find(p => p.id === pageId);
  if (!page) return;
  // проект сверх лимита free (остался с Pro): после удаления страницу заново не создать
  const overLimit = limitsEnforced() && isOverPageLimit(projectPlan(state.project), state.project.pages.length);
  const msg = overLimit
    ? `Удалить страницу «${page.name}»?\n\nВ проекте больше страниц, чем разрешено на бесплатном тарифе (${PLAN_LIMITS.free.maxPagesPerProject}). Заново создать удалённую страницу не получится, пока не оформлена подписка Pro. Оформите подписку, чтобы снять ограничение.`
    : `Удалить страницу «${page.name}»?`;
  if (!confirm(msg)) return;
  await saveNow();
  changePage(() => deletePage(pageId));
  try { localStorage.removeItem(cameraKey(state.project.id, pageId)); } catch { /* нет доступа к хранилищу */ }
}

async function renamePageHandler(pageId: string, name: string): Promise<void> {
  if (!canEditPages()) return;
  renamePage(pageId, name);
  await saveNow();
}

async function movePageHandler(from: number, to: number): Promise<void> {
  if (!canEditPages()) return;
  movePage(from, to);
  await saveNow();
}

const THUMB_W = 164;
const THUMB_H = 100;

/** Камера превью, вписывающая рамку frame; null — пустая страница: начало координат в центре. */
function thumbCamera(frame: AABB | null): Camera {
  const W = THUMB_W;
  const H = THUMB_H;
  if (!frame) return { x: -W / 2, y: -H / 2, zoom: 1 };
  const w = frame.x1 - frame.x0, h = frame.y1 - frame.y0;
  const zoom = Math.max(0.02, Math.min(1, Math.min(W / (w + 40), H / (h + 40))));
  return { zoom, x: frame.x0 + w / 2 - W / (2 * zoom), y: frame.y0 + h / 2 - H / (2 * zoom) };
}

/** Что вписать в превью: содержимое и, если задана, видимую область (у текущей страницы — как на мини-карте). */
function thumbFrame(content: AABB | null, view: AABB | null): AABB | null {
  return content && view ? aabbUnion(content, view) : content ?? view;
}

/** Мини-превью страницы: вписывает содержимое (и область view) в карточку; возвращает камеру превью и рамку содержимого. */
function renderPageThumb(page: Page, cv: HTMLCanvasElement, view: AABB | null = null, size = 1, cover = false): { cam: Camera; content: AABB | null } {
  cv.width = THUMB_W * 2 * size;
  cv.height = THUMB_H * 2 * size;
  const content = page.elements.length > 0 ? contentBBox(page.elements) : null;
  const frame = thumbFrame(content, view);
  const isolated = cover && page.elements.length === 1 && page.elements[0].type === 'math';
  const padding = isolated && frame ? Math.max(50, (frame.x1 - frame.x0) * 0.35) : 0;
  const cam = thumbCamera(frame && padding ? {
    x0: frame.x0 - padding, y0: frame.y0 - padding,
    x1: frame.x1 + padding, y1: frame.y1 + padding,
  } : frame);
  const c = cv.getContext('2d');
  if (c) renderScene(c, page.elements, { ...cam, zoom: cam.zoom * size }, THUMB_W * size, THUMB_H * size, 2, !cover && page.grid === 'coord' ? 'none' : page.grid, undefined, false, page.backgroundColor, page.coordLabels);
  return { cam, content };
}

function pagesKey(): string {
  return [
    state.project.id,
    state.project.name,
    state.pageId,
    state.projects.length,
    state.project.updatedAt,
    state.project.pages.map(p => `${p.id}:${p.name}:${p.grid}:${p.elements.length}`).join('|'),
    state.drafts.map(p => `${p.id}:${p.name}:${p.grid}:${p.elements.length}`).join('|'),
    state.draftRev,
  ].join('#');
}

// ----- Плавающая кнопка страниц и список под ней -----

/** Список страниц показан: кнопка приподнята над ним. */
let pagesOpen = false;
/** Последнее решение syncPagesLift: при закрытии списка сохраняется, чтобы угол опустился вместе с кнопкой. */
let pagesLift = false;

interface PageCard {
  el: HTMLElement;
  /** Аватары участников на этой странице (SPEC_NIGHT5 §8). */
  avatars: HTMLElement;
  thumb: HTMLCanvasElement;
  /** Рамка видимой области (только у текущей страницы). */
  view: HTMLElement;
  /** Камера превью: где на нём сцена (при каждой перерисовке превью — своя). */
  cam: Camera | null;
  /** Рамка содержимого на момент перерисовки превью. */
  content: AABB | null;
  num: HTMLElement;
  grid: HTMLElement;
  name: HTMLElement;
  gridMode: string | null;
  /** С чего снято превью: массивы элементов иммутабельны — сравниваем по ссылке. */
  shot: { elements: Element[]; grid: GridMode; epoch: number; recursion: boolean } | null;
}
const pageCards = new Map<string, PageCard>();
let revealedPageId = '';

/** Гость совместной работы страниц не добавляет и не удаляет. */
function canEditPages(): boolean {
  return state.linkMode === null && !(collabActive() && !isHost());
}

function makePageCard(pageId: string, draft = false): PageCard {
  const el = document.createElement('div');
  el.className = draft ? 'page-item draft' : 'page-item';
  el.dataset.pageId = pageId;
  const thumbBox = document.createElement('div');
  thumbBox.className = 'page-thumb';
  const thumb = document.createElement('canvas');
  // размер — сразу: превью рисуются при первом открытии списка
  thumb.style.width = `${THUMB_W}px`;
  thumb.style.height = `${THUMB_H}px`;
  const num = document.createElement('span');
  num.className = 'page-num';
  const view = document.createElement('div');
  view.className = 'page-view';
  view.hidden = true;
  const avatars = document.createElement('div');
  avatars.className = 'page-avatars';
  avatars.hidden = true;
  thumbBox.append(thumb, view, num, avatars);
  const row = document.createElement('div');
  row.className = 'page-row';
  const grid = document.createElement('span');
  grid.className = 'page-grid-icon';
  grid.title = 'Фон страницы';
  const name = document.createElement('span');
  name.className = 'page-name';
  if (canEditPages()) name.title = 'Двойной клик - переименовать';
  row.append(grid, name);
  const del = document.createElement('button');
  del.className = 'page-del';
  del.title = draft ? 'Удалить черновик' : 'Удалить страницу';
  del.innerHTML = ICONS.del;
  el.append(thumbBox, row, del);
  const card: PageCard = { el, avatars, thumb, view, cam: null, content: null, num, grid, name, gridMode: null, shot: null };
  el.addEventListener('click', e => {
    if ((e.target as HTMLElement).closest('.page-del, input')) return;
    void switchPageHandler(pageId);
    if (state.settings.closePagesOnPick) setPagesOpen(false);
  });
  name.addEventListener('dblclick', () => startPageRename(card, pageId));
  del.addEventListener('click', e => {
    e.stopPropagation();
    void deletePageHandler(pageId);
  });
  pageCards.set(pageId, card);
  return card;
}

/** Последний элемент списка — плитка с пунктиром: новая страница. */
function makeAddPageTile(): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'page-add';
  b.title = 'Новая страница';
  // два вида: «+» и, пока зажат Alt или палец, «Создать черновик»
  b.innerHTML = `<span class="add-new">${ICONS.plus}</span>`
    + `<span class="add-draft">${ICONS.draft}<span>Создать черновик</span></span>`;
  wireCreate(b, () => canEditPages(), () => { void newPageHandler(); });
  // четвёртая страница на бесплатном тарифе — бейдж Pro (src/pro-badge.ts)
  b.appendChild(proBadge('pages', { className: 'page-add-pro', needed: false }));
  return b;
}

/** Разделитель между страницами и черновиками. */
function makeDraftDivider(): HTMLElement {
  const d = document.createElement('div');
  d.className = 'page-divider';
  d.setAttribute('role', 'separator');
  d.title = 'Справа - черновики: их видите только вы';
  return d;
}

// ----- Черновик вместо страницы: Alt, долгое нажатие -----

/** Задержка долгого нажатия, после которой вместо страницы создаётся черновик (планшеты без Alt). */
const DRAFT_HOLD_MS = 550;
/** Раньше этого срока кнопка уже «переодевается» в «Создать черновик»: видно, что происходит. */
const DRAFT_HINT_MS = 220;
let altHeld = false;
/** Палец или кнопка мыши удерживаются на кнопке создания страницы. */
let pressDraft = false;
let addPageTile: HTMLButtonElement | null = null;
let addDraftDivider: HTMLElement | null = null;

/** Кнопка создаёт черновик, а не страницу: зажат Alt или идёт долгое нажатие. */
function draftMode(): boolean {
  return altHeld || pressDraft;
}

/** Кнопки «новая страница» показывают то, что нажатие сделает сейчас. */
function syncDraftMode(): void {
  const on = draftMode();
  if (addPageTile) {
    addPageTile.classList.toggle('draft-mode', on);
    const pro = addPageTile.querySelector<HTMLElement>('.pro-badge');
    // черновики лимитом не считаются: бейдж — только у «новой страницы», когда страниц уже столько, сколько даёт free
    if (pro) setProBadgeNeeded(pro, !on && state.project.pages.length >= PLAN_LIMITS.free.maxPagesPerProject);
    const tip = on ? newDraftTip() : newPageTip();
    if ((addPageTile.getAttribute('title') ?? addPageTile.dataset.tip) !== tip) addPageTile.title = tip;
  }
  syncPagesButton();
}

function setAltHeld(on: boolean): void {
  if (altHeld === on) return;
  altHeld = on;
  syncDraftMode();
}

/**
 * Кнопка создания страницы: клик — страница; клик с Alt или долгое нажатие — черновик.
 * enabled — можно ли сейчас (гость совместной работы страниц не добавляет).
 */
function wireCreate(el: HTMLElement, enabled: () => boolean, createPage: () => void): void {
  let hint = 0;
  let hold = 0;
  let fired = false;
  let start = { x: 0, y: 0 };
  const cancel = () => {
    clearTimeout(hint);
    clearTimeout(hold);
    hint = hold = 0;
    if (pressDraft) { pressDraft = false; syncDraftMode(); }
  };
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !enabled()) return;
    fired = false;
    start = { x: e.clientX, y: e.clientY };
    cancel();
    hint = window.setTimeout(() => { pressDraft = true; syncDraftMode(); }, DRAFT_HINT_MS);
    hold = window.setTimeout(() => {
      fired = true;
      cancel();
      void newDraftHandler();
    }, DRAFT_HOLD_MS);
  });
  el.addEventListener('pointermove', e => {
    if ((hint || hold) && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, cancel);
  // долгое нажатие на сенсорном экране не должно открывать контекстное меню
  el.addEventListener('contextmenu', e => { if (hint || hold || fired) e.preventDefault(); });
  // клик, которым закончилось долгое нажатие, — не «новая страница»
  el.addEventListener('click', e => {
    if (fired) { fired = false; e.stopImmediatePropagation(); e.preventDefault(); return; }
    if (!e.altKey || !enabled()) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    void newDraftHandler();
  }, true);
  el.addEventListener('click', () => { if (enabled()) createPage(); });
}

/** Видимая область, которую вписывает превью страницы: только у текущей и при включённой настройке. */
function thumbView(pageId: string): AABB | null {
  return pageId === state.pageId && state.settings.thumbViewport && state.view === 'board' ? viewRect() : null;
}

/** Превью уже вписано иначе, чем нужно сейчас: заметно другой масштаб или сдвиг. */
function thumbOffFrame(card: PageCard, view: AABB | null): boolean {
  const cam = card.cam;
  if (!cam) return true;
  const want = thumbCamera(thumbFrame(card.content, view));
  return Math.abs(want.zoom / cam.zoom - 1) > 0.1
    || Math.abs((want.x - cam.x) * want.zoom) > 4 || Math.abs((want.y - cam.y) * want.zoom) > 4;
}

/** Превью перерисовывается, только если изменились содержимое, фон или (у текущей страницы) видимая область вышла за него. */
function syncPageThumb(card: PageCard, page: Page): void {
  const epoch = imageEpoch();
  const shot = card.shot;
  const view = thumbView(page.id);
  if (shot && shot.elements === page.elements && shot.grid === page.grid && shot.epoch === epoch && shot.recursion === state.settings.recursionEnabled && !thumbOffFrame(card, view)) return;
  card.shot = { elements: page.elements, grid: page.grid, epoch, recursion: state.settings.recursionEnabled };
  ({ cam: card.cam, content: card.content } = renderPageThumb(page, card.thumb, view));
}

let reframeTimer = 0;

/**
 * Рамка видимой сейчас области — на превью текущей страницы, цветом курсора
 * (в совместной работе — своим цветом участника). Двигается вместе с камерой; когда камера
 * успокоится, превью перевписывается, чтобы рамка была видна целиком.
 */
function syncThumbViewport(): void {
  if (!pagesOpen) return;
  const card = pageCards.get(state.pageId);
  for (const c of pageCards.values()) if (c !== card) c.view.hidden = true;
  if (!card?.cam) return;
  const view = thumbView(state.pageId);
  card.view.hidden = !view;
  if (thumbOffFrame(card, view)) {
    clearTimeout(reframeTimer);
    reframeTimer = window.setTimeout(() => {
      if (!pagesOpen || card !== pageCards.get(state.pageId)) return;
      syncPageThumb(card, state.board);
      syncThumbViewport();
    }, 150);
  }
  if (!view) return;
  const t = card.cam;
  const v = card.view;
  v.style.left = `${(view.x0 - t.x) * t.zoom}px`;
  v.style.top = `${(view.y0 - t.y) * t.zoom}px`;
  v.style.width = `${(view.x1 - view.x0) * t.zoom}px`;
  v.style.height = `${(view.y1 - view.y0) * t.zoom}px`;
  v.style.setProperty('--view', collabActive() ? myColor() : '#3273f5');
}

/** Список страниц сверяется с проектом: карточки переиспользуются, а не пересоздаются. */
function renderPages(): void {
  syncDesktopTabs?.();
  // карточку тащат: список сверится с проектом, когда её отпустят
  if (reordering()) return;
  try {
    topProjectName?.set(state.project.name);
    topProjectIcon?.set(state.project.icon ?? null);
    const list = document.getElementById('pages-list')!;
    const pages = state.project.pages;
    const seen = new Set<string>();
    pages.forEach((page, i) => {
      seen.add(page.id);
      const card = pageCards.get(page.id) ?? makePageCard(page.id);
      card.el.classList.toggle('active', page.id === state.pageId);
      card.el.style.setProperty('--i', String(i));
      card.num.textContent = String(i + 1);
      fillPageAvatars(card.avatars, page.id);
      if (card.name.textContent !== page.name) card.name.textContent = page.name;
      const pageGridKey = `${page.grid}:${page.coordLabels !== false}`;
      if (card.gridMode !== pageGridKey) {
        card.gridMode = pageGridKey;
        card.grid.innerHTML = gridIcon(page.grid, page.coordLabels !== false);
      }
      // превью рисуются только у открытого списка
      if (pagesOpen) syncPageThumb(card, page);
      // переставляем, только если не на месте: перенос узла сбросил бы фокус переименования
      if (list.children[i] !== card.el) list.insertBefore(card.el, list.children[i] ?? null);
    });
    // черновики — правее всех страниц, за разделителем
    state.drafts.forEach((draft, i) => {
      seen.add(draft.id);
      const card = pageCards.get(draft.id) ?? makePageCard(draft.id, true);
      card.el.classList.toggle('active', draft.id === state.pageId);
      card.el.style.setProperty('--i', String(pages.length + 1 + i));
      card.num.textContent = 'Ч';
      card.num.title = 'Черновик';
      if (card.name.textContent !== draft.name) card.name.textContent = draft.name;
      const draftGridKey = `${draft.grid}:${draft.coordLabels !== false}`;
      if (card.gridMode !== draftGridKey) {
        card.gridMode = draftGridKey;
        card.grid.innerHTML = gridIcon(draft.grid, draft.coordLabels !== false);
      }
      if (pagesOpen) syncPageThumb(card, draft);
    });
    for (const [id, card] of pageCards) {
      if (seen.has(id)) continue;
      card.el.remove();
      pageCards.delete(id);
    }
    // за страницами: плитка «новая страница», разделитель и черновики
    const tail: HTMLElement[] = [];
    if (canEditPages()) {
      addPageTile ??= makeAddPageTile();
      addPageTile.style.setProperty('--i', String(pages.length));
      tail.push(addPageTile);
    } else {
      addPageTile?.remove();
    }
    if (state.drafts.length > 0) {
      addDraftDivider ??= makeDraftDivider();
      tail.push(addDraftDivider);
      for (const draft of state.drafts) tail.push(pageCards.get(draft.id)!.el);
    } else {
      addDraftDivider?.remove();
    }
    tail.forEach((node, k) => {
      const at = pages.length + k;
      if (list.children[at] !== node) list.insertBefore(node, list.children[at] ?? null);
    });
    // подсказка плитки уже могла переехать в data-tip (см. tooltip.ts): syncDraftMode обновляет её, только если она сменилась
    syncDraftMode();
    const tray = document.getElementById('pages-tray')!;
    document.getElementById('pages-dock')!.style.setProperty('--tray-h', `${tray.offsetHeight}px`);
    syncPagesLift();
    if (pagesOpen && revealedPageId !== state.pageId) {
      revealedPageId = state.pageId;
      revealActivePage(true);
    }
    morphPagesSync();
  } catch (err) { console.error('[doska] renderPages failed:', err); }
}

/** Кнопка: «Страница +», пока страница одна (добавляет вторую), иначе «Страницы» с числом. */
function syncPagesButton(): void {
  const btn = document.getElementById('btn-pages')!;
  const n = state.project.pages.length;
  const add = n === 1 && state.drafts.length === 0 && !pagesOpen && canEditPages();
  const draft = add && draftMode();
  const key = `${add}:${draft}:${n}:${pagesOpen}:${state.settings.newPageKey}`;
  if (btn.dataset.key === key) return;
  btn.dataset.key = key;
  btn.classList.toggle('add', add);
  btn.setAttribute('aria-expanded', String(pagesOpen));
  btn.innerHTML = add
    ? `${draft ? ICONS.draft : ICONS.pages}<span class="pages-label">${draft ? 'Черновик' : 'Страница'}</span> <span class="pages-plus">${ICONS.plus}</span>`
    : `${ICONS.pages}<span class="pages-label">Страницы</span> <span class="pages-count">${n}</span>`
      + `<span class="pages-chev">${ICONS.chevronUp}</span>`;
  btn.title = add ? (draft ? newDraftTip() : newPageTip()) : pagesOpen ? 'Скрыть страницы (B)' : 'Показать страницы (B)';
}

/** Прокручивает список так, чтобы активная страница была видна. */
function revealActivePage(smooth: boolean): void {
  const list = document.getElementById('pages-list')!;
  const el = pageCards.get(state.pageId)?.el;
  if (!el) return;
  const pad = 12;
  const vertical = pagesAtTop();
  const start = (vertical ? el.offsetTop : el.offsetLeft) - pad;
  const end = (vertical ? el.offsetTop + el.offsetHeight : el.offsetLeft + el.offsetWidth) + pad;
  const scroll = vertical ? list.scrollTop : list.scrollLeft;
  const size = vertical ? list.clientHeight : list.clientWidth;
  let to = scroll;
  if (start < to) to = start;
  else if (end > to + size) to = end - size;
  if (to !== scroll) list.scrollTo({ [vertical ? 'top' : 'left']: to, behavior: smooth ? 'smooth' : 'auto' });
}

/**
 * Список страниц внизу не помещается в ширину рядом с правым нижним углом: «Масштаб, вид и взаимодействия» и «Помощь»
 * поднимаются вместе с кнопкой «Страницы» (класс pages-lift у body), и список занимает всю ширину.
 * Решение не зависит от самого подъёма (ширина угла от него не меняется), поэтому не мигает.
 */
function syncPagesLift(): void {
  if (pagesOpen) {
    const dock = document.getElementById('pages-dock')!;
    const list = document.getElementById('pages-list')!;
    const last = list.lastElementChild as HTMLElement | null;
    if (pagesAtTop() || !last) {
      pagesLift = false;
    } else {
      // ширина содержимого списка (с полями 12px) минус его отрицательные поля; доступно — ширина холста без левого отступа и угла
      const content = last.offsetLeft + last.offsetWidth + 12 - 24;
      const wrapW = dock.parentElement!.clientWidth;
      const bottombarW = document.getElementById('bottombar')!.offsetWidth;
      pagesLift = content > wrapW - 36 - bottombarW;
    }
    document.documentElement.style.setProperty('--tray-h', `${document.getElementById('pages-tray')!.offsetHeight}px`);
  }
  document.body.classList.toggle('pages-lift', pagesOpen && pagesLift);
}

document.addEventListener(BAR_LAYOUT_EVENT, () => positionCtxPanels(true));

let pagesLayoutFrame = 0;

function updatePagesLayoutDuringAnimation(): void {
  cancelAnimationFrame(pagesLayoutFrame);
  const until = performance.now() + 1200;
  const update = (): void => {
    notifyBarsLayout();
    if (performance.now() < until) pagesLayoutFrame = requestAnimationFrame(update);
  };
  pagesLayoutFrame = requestAnimationFrame(update);
}

function setPagesOpen(open: boolean): void {
  if (pagesOpen === open) return;
  pagesOpen = open;
  renderPages();
  syncThumbViewport();
  document.getElementById('pages-dock')!.classList.toggle('open', open);
  syncPagesLift();
  if (open) {
    revealedPageId = state.pageId;
    revealActivePage(false);
  }
  morphPagesOpen(open);
  updatePagesLayoutDuringAnimation();
}

/** Показать или скрыть список страниц (кнопка «Страницы», клавиша B). */
export function togglePages(): void {
  setPagesOpen(!pagesOpen);
}

/** Кнопка страниц работает как «Страница +»: пока страница одна, нажатие добавляет вторую. */
function pagesButtonAdds(): boolean {
  return !pagesOpen && state.project.pages.length === 1 && state.drafts.length === 0 && canEditPages();
}

function wirePagesDock(): void {
  initMorphPages({
    dock: document.getElementById('pages-dock')!,
    tray: document.getElementById('pages-tray')!,
    list: document.getElementById('pages-list')!,
    button: document.getElementById('btn-pages')!,
    bottombar: document.getElementById('bottombar')!,
    lifted: () => pagesLift,
    atTop: pagesAtTop,
    active: () => pageCards.get(state.pageId)?.el ?? null,
  });
  // Alt и долгое нажатие на «Страница +» создают черновик
  const pagesBtn = document.getElementById('btn-pages')!;
  wireCreate(pagesBtn, pagesButtonAdds, () => {});
  pagesBtn.addEventListener('click', () => {
    if (pagesButtonAdds()) {
      // «Страница +»: добавляет вторую страницу и показывает обе
      void newPageHandler().then(() => setPagesOpen(true));
      return;
    }
    togglePages();
  });
  // пока зажат Alt, кнопки «новая страница» превращаются в «Создать черновик»
  window.addEventListener('keydown', e => setAltHeld(e.altKey));
  window.addEventListener('keyup', e => setAltHeld(e.altKey));
  window.addEventListener('blur', () => setAltHeld(false));
  const list = document.getElementById('pages-list')!;
  makeSortable(list, {
    // черновики не переставляются и не выносятся на холст: они не часть проекта
    items: () => [...list.querySelectorAll<HTMLElement>(':scope > .page-item:not(.draft)')],
    enabled: canEditPages,
    scroller: list,
    // «Страницы на холсте»: карточку можно вынести на холст
    dropOutside: { enabled: () => state.settings.pageLinks && canEditBoard(), ghost: pageCardGhost, drop: dropPageOnCanvas },
    onEnd: (from, to) => {
      if (from !== to) void movePageHandler(from, to);
      else renderPages();
    },
  });
  // своя тонкая полоса прокрутки и растворение краёв, за которыми есть ещё страницы (src/overlay-scroll.ts)
  attachOverlayScroll(list, { axis: () => (pagesAtTop() ? 'y' : 'x'), host: document.getElementById('pages-tray')!, edges: 'fade' });
  list.addEventListener('wheel', e => {
    // обычное колёсико листает горизонтальный список; вертикальный листается сам
    if (pagesAtTop() || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    list.scrollLeft += e.deltaY;
  }, { passive: false });
}

function startPageRename(card: PageCard, pageId: string): void {
  if (!canEditPages()) return;
  if (card.el.querySelector('input')) return;
  const oldName = (state.project.pages.find(p => p.id === pageId) ?? state.drafts.find(p => p.id === pageId))?.name;
  if (oldName === undefined) return;
  const input = document.createElement('input');
  input.value = oldName;
  input.maxLength = PAGE_NAME_MAX;
  input.spellcheck = false;
  card.name.hidden = true;
  card.name.after(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    input.remove();
    card.name.hidden = false;
    const v = input.value.trim();
    if (commit && v && v !== oldName) void renamePageHandler(pageId, v);
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
}

const boardProjects = createBoardProjects({
  profileButton,
  openTutor,
  fitContent,
  saveCamera,
  restoreCamera,
  renderPageThumb: (page, canvas, quality) => renderPageThumb(page, canvas, null, quality === 'detail' ? 4 : 2, true),
  renderPages,
  refresh,
});
const {
  saveNow,
  scheduleSave,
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
} = boardProjects;
boardProjects.wireProjectPersistence();

/** Поля названий страницы и проекта в шапке (создаются при запуске). */
let topPageName: TopName | null = null;
let topProjectName: TopName | null = null;

/** Кнопка иконки открытого проекта в шапке (из index.html; создаётся при запуске). */
let topProjectIcon: IconButton | null = null;

// ----- Перетаскивание инструмента с панели на холст -----

/** Указатель над холстом и можно менять доску — только туда бросают инструмент. */
function overCanvas(e: MouseEvent): boolean {
  if (state.view !== 'board' || !canEditBoard()) return false;
  return document.elementFromPoint(e.clientX, e.clientY) === canvas;
}

let toolDropActive = false;
/** После броска клик по кнопке инструмента уже не нужен: он выбрал бы инструмент вместо создания. */
let dropClickGuard = 0;

function blockDropClick(): void { dropClickGuard = performance.now() + 300; }
function dropClickBlocked(): boolean { return performance.now() < dropClickGuard; }

function toolGhost(tool: ToolId, stikyNoteColor: string): { el: HTMLElement; remove: () => void } {
  const ghost = document.createElement('div');
  let stopSizing: (() => void) | undefined;
  ghost.setAttribute('aria-hidden', 'true');
  if (tool === 'stikyNote') {
    ghost.className = 'stiky-note-ghost drag-ghost';
    ghost.style.setProperty('--stiky-note-color', stikyNoteColor);
    let prevZoom = 0;
    const sizePreview = ({ zoom }: Camera) => {
      if (zoom === prevZoom) return;
      prevZoom = zoom;
      ghost.style.width = `${STIKY_NOTE_W * zoom}px`;
      ghost.style.height = `${STIKY_NOTE_H * zoom}px`;
      ghost.style.setProperty('--stiky-note-fold', `${STIKY_NOTE_FOLD * zoom}px`);
      ghost.style.setProperty('--stiky-note-shadow-y', `${2 * zoom}px`);
      ghost.style.setProperty('--stiky-note-shadow-blur', `${3 * zoom}px`);
    };
    sizePreview(state.camera);
    stopSizing = onBoardFrame(sizePreview);
  } else {
    ghost.className = 'tool-ghost drag-ghost';
    ghost.innerHTML = toolDef(tool).icon;
  }
  document.body.appendChild(ghost);
  return { el: ghost, remove: () => { stopSizing?.(); ghost.remove(); } };
}

function moveToolGhost(ghost: HTMLElement, x: number, y: number): void {
  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
}

function peelStikyNote(stack: HTMLButtonElement): void {
  if (state.settings.animationMode !== 'enhanced') return;
  stack.classList.remove('peeling');
  void stack.offsetWidth;
  stack.classList.add('peeling');
}

let stikyNotePickup: { color: string; projectId: string; pageId: string; remove: () => void } | null = null;

/** Убирает лист, взятый из стопки до размещения на холсте. */
function cancelStikyNotePickup(): boolean {
  if (!stikyNotePickup) return false;
  stikyNotePickup.remove();
  stikyNotePickup = null;
  return true;
}

function pickUpStikyNote(stack: HTMLButtonElement, color: string, e: MouseEvent): void {
  if (!canEditBoard() || state.view !== 'board') return;
  closeEditor(true);
  cancelStikyNotePickup();
  setSelection([]);
  setTool('stikyNote');
  const ghost = toolGhost('stikyNote', color);
  if (e.detail) moveToolGhost(ghost.el, e.clientX, e.clientY);
  else {
    const rect = stack.getBoundingClientRect();
    moveToolGhost(ghost.el, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }
  const events = new AbortController();
  window.addEventListener('pointermove', ev => {
    if (ev.isPrimary) moveToolGhost(ghost.el, ev.clientX, ev.clientY);
  }, { signal: events.signal });
  stikyNotePickup = {
    color, projectId: state.project.id, pageId: state.pageId,
    remove: () => { events.abort(); ghost.remove(); },
  };
  peelStikyNote(stack);
}

/**
 * Перетаскивание со стопки начинается внутри панели. Остальные инструменты ждут,
 * пока указатель попадёт на холст, чтобы сохранить жест выбора из группы.
 */
function startToolDrop(tool: ToolId, e: PointerEvent, { onStart, activate, stack }: ToolDropOptions = {}): void {
  if (toolDropActive || !canDropTool(tool) || !canEditBoard() || state.view !== 'board') return;
  toolDropActive = true;
  const events = new AbortController();
  const { signal } = events;
  const color = stack?.dataset.color ?? state.stikyNoteColor;
  let ghost: ReturnType<typeof toolGhost> | null = null;
  const begin = (ev: PointerEvent) => {
    cancelStikyNotePickup();
    ghost = toolGhost(tool, color);
    document.body.classList.add('tool-dragging');
    moveToolGhost(ghost.el, ev.clientX, ev.clientY);
    if (stack) peelStikyNote(stack);
    onStart?.();
  };
  const cleanup = () => {
    events.abort();
    toolDropActive = false;
    ghost?.remove();
    document.body.classList.remove('tool-dragging');
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!ghost) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6 || (!stack && !overCanvas(ev))) return;
      begin(ev);
    } else moveToolGhost(ghost.el, ev.clientX, ev.clientY);
  };
  const finish = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    cleanup();
    if (!ghost || ev.type !== 'pointerup') return;
    const drop = overCanvas(ev);
    if (stack || drop) blockDropClick();
    if (drop) dropToolOnCanvas(tool, ev.clientX, ev.clientY, color);
  };
  if (stack) {
    try { stack.setPointerCapture(e.pointerId); } catch { /* синтетический pointer */ }
    stack.addEventListener('lostpointercapture', finish, { signal });
  }
  if (activate && overCanvas(e)) begin(e);
  window.addEventListener('pointermove', move, { signal });
  window.addEventListener('pointerup', finish, { signal });
  window.addEventListener('pointercancel', finish, { signal });
  window.addEventListener('blur', cleanup, { signal });
}

function dropScenePoint(x: number, y: number): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  const cam = state.camera;
  return { x: (x - r.left) / cam.zoom + cam.x, y: (y - r.top) / cam.zoom + cam.y };
}

/** Клик ставит взятый из стопки лист, а при работе с инструментом открывает черновик. */
export function placeStikyNote(e: PointerEvent): void {
  if (!overCanvas(e)) return;
  const color = stikyNotePickup?.color;
  if (color) {
    cancelStikyNotePickup();
    dropToolOnCanvas('stikyNote', e.clientX, e.clientY, color);
    if (color !== state.stikyNoteColor) {
      setStikyNoteColor(color);
      persistStyle();
    }
  } else beginTextEdit({ at: dropScenePoint(e.clientX, e.clientY), target: 'stikyNote' });
}

/** Создаёт объект в точке экрана. Липкий стикер сразу открыт для ввода. */
function dropToolOnCanvas(tool: ToolId, x: number, y: number, stikyNoteColor: string): void {
  if (state.view !== 'board' || !canEditBoard()) return;
  const at = dropScenePoint(x, y);
  const el = toolDropElement(
    tool, uid(), at, state.camera.zoom,
    { color: state.style.color, width: state.style.width, opacity: state.style.opacity, lineStyle: state.lineStyle },
    stikyNoteColor,
  );
  if (!el) return;
  if (el.type === 'stikyNote') {
    closeEditor(true);
    addElement(el);
    setSelection([]);
    setTool('select');
    beginTextEdit({ el });
    return;
  }
  if (el.type === 'trigonometricCircle' && !canManageTrigCircle()) return;
  addElement(intoPlane(el, planeAt(state.board.elements, at.x, at.y, item => (item.type === 'trigonometricCircle' ? true : canTouchElement(item)))));
  selectInserted(el.id);
}

// ----- Тулбар -----

let moreToolsButton: HTMLButtonElement | undefined;

function toolbarMoreButton(): HTMLButtonElement {
  if (moreToolsButton) return moreToolsButton;
  const button = document.createElement('button');
  button.id = 'btn-more-tools';
  button.type = 'button';
  button.className = 'topbar-logo tasks-button toolbar-more';
  button.setAttribute('aria-controls', 'side-panel');
  registerPanelMode({
    id: 'moreTools', label: 'Инструменты', icon: ICONS.plus, side: 'left', trigger: button,
    mount: host => mountProfessionalTools(host, closeSidePanel),
  });
  const sync = () => {
    const active = sidePanelOpen() && sidePanelMode() === 'moreTools';
    button.setAttribute('aria-expanded', String(active));
    const label = active ? 'Скрыть панель' : 'Инструменты';
    button.setAttribute('aria-label', label);
    button.dataset.tip = label;
    button.innerHTML = active ? PANEL_COLLAPSE_ICON : ICONS.plus;
  };
  button.addEventListener('click', () => toggleSidePanel('moreTools'));
  onSidePanel(sync);
  sync();
  moreToolsButton = button;
  return button;
}

function toolbarUndoIsland(): HTMLElement {
  const island = createToolbarIsland();
  island.classList.add('toolbar-undo');
  const content = island.firstElementChild!;
  for (const [action, title, icon, run] of [
    ['undo', 'Отменить (Ctrl+Z)', ICONS.undo, undo],
    ['redo', 'Повторить (Ctrl+Y)', ICONS.redo, redo],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tool';
    button.dataset.history = action;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.innerHTML = icon;
    button.addEventListener('click', run);
    content.append(button);
  }
  return island;
}

let stopToolbarScroll: (() => void)[] = [];

function buildToolbar(): void {
  const tb = document.getElementById('toolbar')!;
  for (const stop of stopToolbarScroll) stop();
  stopToolbarScroll = [];
  tb.textContent = '';
  const config = visibleToolbar();
  const islands = toolbarIslands(config);
  if (!islands.length) islands.push([]);
  const wrappers = islands.map(() => createToolbarIsland());
  const toolContainers = wrappers.map(wrapper => wrapper.firstElementChild as HTMLElement);
  for (const [index, items] of islands.entries()) {
    const tools = toolContainers[index];
    for (const item of items) {
      if (item === 'separator') {
        tools.append(makeVsep());
        continue;
      }
      const b = document.createElement('button');
      b.className = 'tool';
      if (item.type === 'group') {
        if (item.tools.length === 0) continue;
        // Клик выбирает показанный инструмент и открывает панель группы.
        const groupId = item.id;
        b.id = `btn-${groupId}`;
        b.dataset.ctx = groupId;
        b.dataset.tools = item.tools.join(' ');
        b.classList.add('tool-shapes');
        b.title = item.name;
        const selectShownTool = () => {
          const group = toolbarGroup(groupId);
          if (!group) return;
          const last = lastGroupTool[groupId];
          pickTool(group.tools.includes(last) ? last : group.tools[0], b);
        };
        let suppressClick = false;
        let held = false;
        bindSeriesHold(b, () => {
          const tool = b.dataset.shape as ToolId;
          if (!supportsSeries(tool)) return false;
          selectShownTool();
          setStickyTool(tool);
          held = true;
          update();
          return true;
        });
        b.addEventListener('pointerdown', e => {
          if (!e.isPrimary || e.button !== 0) return;
          suppressClick = false;
          held = false;
          const existing = panelOf(groupId);
          // Откреплённая палитра сохраняет обычное поведение кнопки.
          if (existing?.detached) {
            const shape = b.dataset.shape as ToolId | undefined;
            if (e.button === 0 && e.isPrimary && shape) startToolDrop(shape, e);
            return;
          }
          if (!existing) openCtxPanel(groupId, 'toolbar');
          const panel = panelOf(groupId);
          if (!panel) return;
          const startX = e.clientX, startY = e.clientY;
          let moved = false;
          let hovered: HTMLButtonElement | null = null;
          const hitTool = (event: PointerEvent): HTMLButtonElement | null => {
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('.ctx-shapes [data-shape]');
            return target && panel.el.contains(target) ? target : null;
          };
          const highlight = (next: HTMLButtonElement | null) => {
            if (next === hovered) return;
            hovered?.classList.remove('gesture-hover');
            hovered = next;
            hideHeldTooltip();
            if (!next) return;
            next.classList.add('gesture-hover');
            const pos = toolbarSide();
            showHeldTooltip(next, panel.el, pos === 'right' ? 'left' : pos === 'top' ? 'bottom' : pos === 'bottom' ? 'top' : 'right');
            navigator.vibrate?.(10);
          };
          try { b.setPointerCapture(e.pointerId); } catch { /* синтетический pointer */ }
          const move = (event: PointerEvent) => {
            if (event.pointerId !== e.pointerId || held) return;
            if (Math.hypot(event.clientX - startX, event.clientY - startY) > 5) moved = true;
            const tool = hitTool(event);
            highlight(tool);
            if (!moved || tool || !overCanvas(event)) return;
            // Щель между кнопкой и группой остаётся частью жеста выбора.
            const origin = b.getBoundingClientRect();
            const parent = panel.el.offsetParent?.getBoundingClientRect();
            if (parent) {
              const left = parent.left + panel.el.offsetLeft;
              const top = parent.top + panel.el.offsetTop;
              if (event.clientX >= Math.min(origin.left, left) && event.clientX <= Math.max(origin.right, left + panel.el.offsetWidth)
                && event.clientY >= Math.min(origin.top, top) && event.clientY <= Math.max(origin.bottom, top + panel.el.offsetHeight)) return;
            }
            const shape = b.dataset.shape as ToolId | undefined;
            if (shape) startToolDrop(shape, event, { onStart: () => closePanel(panel), activate: true });
          };
          const finish = (event: PointerEvent) => {
            if (event.pointerId !== e.pointerId) return;
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);
            // без движения отпускание — это клик по кнопке группы: вытягивающаяся из неё панель ещё может оказаться под курсором, и её кнопка не должна выбираться
            if (held) { highlight(null); return; }
            const id = (moved ? hitTool(event) : null)?.dataset.shape as ToolId | undefined;
            highlight(null);
            if (event.type === 'pointerup' && id) {
              suppressClick = true;
              pickTool(id, b);
            } else if (moved || event.type === 'pointercancel') {
              suppressClick = true;
              closePanel(panel);
            } else if (!existing) {
              // Первый короткий клик оставляет только что открытую группу открытой.
              suppressClick = true;
              selectShownTool();
            }
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', finish);
          window.addEventListener('pointercancel', finish);
        });
        b.addEventListener('click', () => {
          if (suppressClick) { suppressClick = false; return; }
          if (dropClickBlocked()) return;
          toggleCtxPanel(groupId, 'toolbar');
          selectShownTool();
        });
      } else {
        const id = item.id;
        b.dataset.tool = id;
        b.title = toolTip(id);
        if (id === 'handwrittenMath') {
          b.setAttribute('aria-label', toolDef(id).title);
          b.setAttribute('aria-haspopup', 'dialog');
          b.setAttribute('aria-controls', 'formula-picker');
          b.setAttribute('aria-expanded', 'false');
        }
        b.innerHTML = toolDef(id).icon;
        // панель липких стикеров открывается с этим инструментом и встаёт по центру его кнопки
        if (id === 'stikyNote') b.dataset.ctx = 'stikyNote';
        if (canDropTool(id)) {
          b.classList.add('tool-drop');
          b.addEventListener('pointerdown', e => {
            if (e.button === 0 && e.isPrimary) startToolDrop(id, e);
          });
        }
        b.addEventListener('click', () => {
          if (dropClickBlocked()) return;
          pickTool(id, b);
        });
      }
      tools.appendChild(b);
    }
  }
  const tools = toolContainers[0];
  if (new URLSearchParams(location.search).get('route') === 'board' && isTeacher()) {
    const task = document.createElement('button');
    task.type = 'button'; task.className = 'tool'; task.dataset.tool = 'task';
    task.title = 'Добавить задание'; task.innerHTML = ICONS.task;
    task.addEventListener('click', () => openTaskForm(null));
    tools.append(task);
  }
  const guestComment = document.createElement('button');
  guestComment.type = 'button';
  guestComment.className = 'tool readonly-comment';
  guestComment.dataset.readonlyComment = '';
  guestComment.title = toolTip('comment');
  guestComment.innerHTML = toolDef('comment').icon;
  guestComment.addEventListener('click', () => pickTool('comment'));
  tools.append(guestComment);
  if (config.presets) renderPresets(toolContainers[0], config.presets);
  for (const [index, wrapper] of wrappers.entries()) {
    tb.append(wrapper);
    const count = toolContainers[index].querySelectorAll('button:not(.readonly-comment)').length;
    if (count > 3) stopToolbarScroll.push(enableIslandScroll(wrapper));
  }
  tb.append(toolbarUndoIsland(), toolbarMoreButton(), toolbarGrip(tb));
  // набор кнопок изменился — откреплённая панель могла перестать помещаться
  if (state.settings.toolbarFloat) placeToolbar(tb);
}

function makeVsep(): HTMLElement {
  const s = document.createElement('div');
  s.className = 'vsep';
  return s;
}

type InteractionSetting = 'snapToGrid' | 'smoothPan' | 'alignGuides' | 'keepImageAspect';

/** Общий набор переключателей для меню и настроек. */
function interactionSwitches(menuClass: 'main-switch' | 'view-switch' | 'board-setting-switch'): HTMLLabelElement[] {
  const make = (key: InteractionSetting, label: string, icon: string, title: string) => {
    const row = createToggleSwitch({
      className: `grid-switch ${menuClass}${key === 'keepImageAspect' ? ' interaction-switch-multiline' : ''}`,
      label, icon, title, checked: state.settings[key],
      onChange: on => { setSettings({ [key]: on }); persistSettings(); },
    });
    row.dataset.tipSetting = key;
    return row;
  };
  const rows: HTMLLabelElement[] = [];
  if (state.linkMode === null) rows.push(make('snapToGrid', 'Привязка к сетке', SNAP_ICON, 'Точки, фигуры и рамки при перемещении встают на узлы сетки'));
  rows.push(make('smoothPan', 'Плавное движение', SMOOTH_PAN_ICON, 'Небольшая инерция при перемещении по доске: после отпускания камера плавно останавливается'));
  if (state.linkMode === null) {
    rows.push(make('alignGuides', 'Направляющие', GUIDES_ICON, 'При переносе и изменении размера - пунктир от соседних объектов, к их краям и центрам объект примагничивается'));
    rows.push(make('keepImageAspect', 'Пропорциональное\nредактирование', PROPORTIONAL_ICON, macKeys('Изображения и страницы PDF не искажаются при изменении размера - Ctrl или Shift зажимать не нужно')));
  }
  return rows;
}

let closeExportMenu = (): void => {};

function switchInput(row: HTMLLabelElement): HTMLInputElement {
  return row.querySelector('input')!;
}

function hideUndoToggle(label: string, className: string): HTMLLabelElement {
  return createToggleSwitch({
    className, label,
    icon: ICONS.undo,
    title: macKeys('Отмена и повтор по-прежнему работают на Ctrl+Z и Ctrl+Y'),
    checked: state.settings.hideUndoRedo,
    onChange: on => { setSettings({ hideUndoRedo: on }); persistSettings(); applyUndoRedoVisibility(true); },
  });
}

function hideSwitches(rowClass: 'main-switch' | 'board-setting-switch') {
  const className = 'grid-switch ' + rowClass;
  const hideUndoSwitch = hideUndoToggle('Кнопки отмены и повтора', className);
  const hideImportsSwitch = createToggleSwitch({
    className,
    label: 'Кнопки импорта',
    icon: ICONS.pdf,
    checked: localStorage.getItem('abax.hideImports') === 'true',
    onChange: on => {
      localStorage.setItem('abax.hideImports', String(on));
      setTopbarGroupHidden(document.querySelector<HTMLElement>('.import-group')!, on, hidden => document.body.classList.toggle('hide-import-buttons', hidden));
    },
  });
  const hideExportSwitch = createToggleSwitch({
    className,
    label: 'Кнопка экспорта',
    icon: ICONS.export,
    checked: localStorage.getItem('abax.hideExport') === 'true',
    onChange: on => {
      localStorage.setItem('abax.hideExport', String(on));
      if (on) closeExportMenu();
      setTopbarGroupHidden(document.querySelector<HTMLElement>('.export-group')!, on, hidden => document.body.classList.toggle('hide-export-button', hidden));
    },
  });
  const hideTierSwitch = createToggleSwitch({
    className,
    label: 'Текущий тариф',
    icon: ICONS.crown,
    checked: tierHidden(),
    onChange: on => setTierHidden(on),
  });
  const tasks = createToggleSwitch({
    className, label: 'Кнопка «Задания»', icon: ICONS.bookOpen,
    checked: tasksButtonHidden(), onChange: setTasksButtonHidden,
  });
  return { undo: hideUndoSwitch, imports: hideImportsSwitch, exportButton: hideExportSwitch, tier: hideTierSwitch, tasks };
}

function syncHideSwitchFit(imports: HTMLLabelElement, exportButton: HTMLLabelElement): void {
  // элемент, которому в шапке не хватает места, показать нельзя: пункт недоступен
  const { noRoom } = topbarFit();
  for (const [row, step] of [[imports, 'import'], [exportButton, 'export']] as const) {
    const disabled = noRoom.has(step);
    switchInput(row).disabled = disabled;
    row.title = disabled ? 'Не хватает места в шапке' : '';
  }
}

function openTutorOffer(): void {
  let dialog = document.getElementById('tutor-offer') as HTMLDialogElement | null;
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'tutor-offer';
    dialog.setAttribute('aria-labelledby', 'tutor-offer-title');
    dialog.setAttribute('aria-describedby', 'tutor-offer-description');
    const form = document.createElement('form');
    form.method = 'dialog';
    const close = document.createElement('button');
    close.type = 'submit';
    close.className = 'ob-close';
    close.setAttribute('aria-label', 'Закрыть');
    close.textContent = '×';
    const title = document.createElement('h2');
    title.id = 'tutor-offer-title';
    title.textContent = 'Abax Tutor';
    const description = document.createElement('p');
    description.id = 'tutor-offer-description';
    description.textContent = 'Планируйте занятия, ведите список учеников и используйте задания ОГЭ и ЕГЭ на доске.';
    const actions = document.createElement('div');
    actions.className = 'tasks-offer-actions';
    const subscribe = document.createElement('button');
    subscribe.type = 'button';
    subscribe.className = 'ob-btn';
    subscribe.dataset.action = 'subscribe';
    subscribe.textContent = 'Подписка Tutor';
    subscribe.addEventListener('click', () => {
      dialog!.close();
      openPlansDialog(null, 'tutor');
    });
    actions.append(subscribe);
    form.append(close, title, description, actions);
    dialog.append(form);
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog!.close(); });
    document.body.append(dialog);
  }
  dialog.showModal();
}

function openTutor(): void {
  if (userPlan() === 'tutor') location.assign(appHref('tutor'));
  else openTutorOffer();
}

function wireTopbar(): void {
  // подсказки шапки из index.html: на macOS — Cmd вместо Ctrl
  for (const b of document.querySelectorAll<HTMLElement>('#topbar [title], #bottombar [title]')) b.title = macKeys(b.title);
  document.getElementById('btn-undo')!.innerHTML = ICONS.undo;
  document.getElementById('btn-redo')!.innerHTML = ICONS.redo;
  document.getElementById('btn-fit')!.innerHTML = ICONS.fit;
  document.getElementById('btn-export')!.innerHTML = ICONS.export;
  document.getElementById('btn-present')!.innerHTML = ICONS.present;
  document.getElementById('btn-import')!.innerHTML = ICONS.pdf;
  document.getElementById('btn-image')!.innerHTML = ICONS.image;
  document.getElementById('btn-settings')!.innerHTML = ICONS.settings;
  // иконка «Поделиться» — когда шапке не хватает места (см. topbar-fit.ts)
  document.querySelector<HTMLElement>('#btn-share .share-icon')!.innerHTML = ICONS.share;
  document.getElementById('btn-share')!.addEventListener('click', () => { void openShareDialog(); });
  initNotifyButton();
  initNotifyStack();
  topProjectIcon = createIconButton({
    el: document.getElementById('project-icon') as HTMLButtonElement,
    value: state.project.icon ?? null,
    title: v => (v ? 'Сменить иконку проекта' : 'Добавить иконку проекта'),
    enabled: () => !state.linkMode,
    onPick: icon => { void setProjectIconHandler(state.project.id, icon); },
  });
  // guest-режим: скрываем недоступные функции
  if (collabActive() && !isHost()) {
    for (const id of ['btn-home', 'btn-share']) {
      document.getElementById(id)!.style.display = 'none';
    }
    // группа импорта скрывается целиком: иначе в шапке остаётся пустой контейнер с отступами
    document.querySelector<HTMLElement>('.import-group')!.style.display = 'none';
    // иконку проекта меняет только автор
    topProjectIcon.el.disabled = true;
  }
  // сервер совместной работы живёт в main-процессе Electron: в браузере и на Android раздавать нечем
  if (!doskaApi && isNativeApp()) document.getElementById('btn-share')!.style.display = 'none';
  document.body.classList.toggle('web-build', !doskaApi);
  // окно демонстрации — второе окно браузера, в приложении для Android его не открыть
  if (isNativeApp()) document.getElementById('btn-present')!.style.display = 'none';

  const menuButton = document.getElementById('btn-home') as HTMLButtonElement;
  menuButton.title = 'Меню';
  menuButton.setAttribute('aria-label', 'Меню');
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.innerHTML = `<span class="logo-mark"><img src="logo.svg" alt="Abax" /></span><span class="logo-menu-mark" aria-hidden="true">${ICONS.menu}</span>`;
  const menu = document.createElement('div');
  menu.id = 'main-menu';
  menu.className = 'popup-menu menu-list';
  menu.hidden = true;
  const menuIcon = (icon = '') => `<span class="main-menu-icon" aria-hidden="true">${icon}</span>`;
  const menuItem = (action: string, label: string, icon = '', extra = '') =>
    `<button data-action="${action}">${menuIcon(icon)}<span class="main-menu-text">${label}</span>${extra}</button>`;
  const section = (id: string, label: string, icon: string, content: string) =>
    `<button class="main-menu-section" data-section="${id}" aria-expanded="false" aria-controls="menu-${id}">${menuIcon(icon)}<span class="main-menu-text">${label}</span><span class="main-menu-chevron" aria-hidden="true">›</span></button><div class="main-submenu popup-menu menu-list" id="menu-${id}" hidden>${content}</div>`;
  menu.innerHTML = `${menuItem('home', 'Домой', ICONS.home)}
    ${menuItem('tutor', 'Abax Tutor', ICONS.bookOpen, '<span class="main-menu-chevron" aria-hidden="true">›</span>')}<hr>
    ${section('import', 'Импорт', ICONS.pdf,
      menuItem('import', 'Импорт документа', ICONS.pdf) + menuItem('image', 'Вставить изображение', ICONS.image, `<kbd>${macKeys('Ctrl+V')}</kbd>`))}
    ${section('export', 'Экспорт', ICONS.export,
      menuItem('project', 'Скачать проект как файл', ICONS.export) + '<hr>' + menuItem('pdf', 'Экспорт в PDF', ICONS.pdf) + menuItem('png', 'Экспорт в PNG', ICONS.image)
        + '<hr>' + menuItem('link-project', 'Ссылка на проект (просмотр)', ICONS.link) + menuItem('link-page', 'Ссылка на текущую страницу', ICONS.link))}<hr>
    ${section('hide', 'Скрыть', ICONS.hideSection,
      '')}
    ${section('interactions', 'Взаимодействия', INTERACTIONS_ICON, '')}
    ${new URLSearchParams(location.search).get('route') === 'board' && isTeacher() ? menuItem('task', 'Добавить задание', ICONS.task) : ''}
    ${menuItem('settings', 'Настройки', ICONS.settings)}<hr>
    ${!isNativeApp() ? menuItem('present', 'Демонстрация экрана', ICONS.present, '<span class="view-check" aria-hidden="true" hidden>✓</span>') : ''}
    ${!doskaApi && !isNativeApp() ? menuItem('app', 'Открыть в приложении', ICONS.openApp) : ''}`;
  document.body.append(menu);
  const presentMenuItem = menu.querySelector<HTMLElement>('[data-action="present"]');
  if (presentMenuItem) presentMenuItem.hidden = !state.settings.showPresentInMenu;
  const syncLastMenuDivider = () => {
    const divider = [...menu.querySelectorAll('hr')].at(-1);
    if (divider) divider.hidden = ![...divider.parentElement!.children]
      .slice([...divider.parentElement!.children].indexOf(divider) + 1)
      .some(child => child instanceof HTMLElement && !child.hidden);
  };
  syncLastMenuDivider();
  // «Скрыть»: переключатели на пружинах (src/toggle-switch.ts), меню при щелчке не закрывается
  const { undo: hideUndoSwitch, imports: hideImportsSwitch, exportButton: hideExportSwitch, tier: hideTierSwitch, tasks: hideTasksSwitch } = hideSwitches('main-switch');
  // data-action — на самом переключателе: по нему пункт находят тесты и проверяют доступность
  switchInput(hideUndoSwitch).dataset.action = 'undo';
  switchInput(hideImportsSwitch).dataset.action = 'imports';
  switchInput(hideExportSwitch).dataset.action = 'hide-export';
  switchInput(hideTierSwitch).dataset.action = 'hide-tier';
  menu.querySelector<HTMLElement>('#menu-hide')!.append(hideUndoSwitch, hideImportsSwitch, hideExportSwitch, hideTierSwitch, hideTasksSwitch);
  // крестик на самом тарифе тоже прячет его — переключатель меню показывает это
  onTierHiddenChange(on => setToggleChecked(switchInput(hideTierSwitch), on, false));
  const submenus = () => [...menu.querySelectorAll<HTMLButtonElement>('[data-section]')]
    .map(button => ({ button, panel: document.getElementById(button.getAttribute('aria-controls')!)! }));
  /** Отметки «Скрыть» и недоступные пункты — по текущему состоянию шапки. */
  const syncMenuChecks = () => {
    // настройку могли поменять и в другом месте (окно настроек)
    setToggleChecked(switchInput(hideUndoSwitch), state.settings.hideUndoRedo, false);
    setToggleChecked(switchInput(hideImportsSwitch), localStorage.getItem('abax.hideImports') === 'true', false);
    setToggleChecked(switchInput(hideExportSwitch), localStorage.getItem('abax.hideExport') === 'true', false);
    setToggleChecked(switchInput(hideTierSwitch), tierHidden(), false);
    setToggleChecked(switchInput(hideTasksSwitch), tasksButtonHidden(), false);
    syncHideSwitchFit(hideImportsSwitch, hideExportSwitch);
  };
  const setMenuOpen = (open: boolean) => {
    if (open) {
      syncMenuChecks();
      if (!menuShown(menu)) {
        claimMenu('main', () => setMenuOpen(false));
        openMenu(menu, { from: menuButton, items: () => [...menu.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('main-submenu')) });
      }
    } else if (menuShown(menu)) {
      // подменю прячутся сразу: меню втягивается в кнопку вместе с ними
      for (const { button, panel } of submenus()) { button.setAttribute('aria-expanded', 'false'); closeMenu(panel, true); }
      closeMenu(menu);
      releaseMenu('main');
    }
    menuButton.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('main-menu-open', open);
  };
  document.addEventListener('topbar-fit', () => {
    if (menuShown(menu)) syncMenuChecks();
    positionCtxPanels();
    notifyBarsLayout();
  });
  document.body.classList.toggle('hide-import-buttons', localStorage.getItem('abax.hideImports') === 'true');
  document.body.classList.toggle('hide-export-button', localStorage.getItem('abax.hideExport') === 'true');
  menuButton.addEventListener('click', () => setMenuOpen(!menuShown(menu)));
  menu.addEventListener('click', e => {
    const target = e.target as HTMLElement;
    const sectionButton = target.closest<HTMLButtonElement>('button[data-section]');
    if (sectionButton) {
      // подменю одно: открытое втягивается в свой пункт, новое выходит из нажатого
      const opening = sectionButton.getAttribute('aria-expanded') !== 'true';
      if (opening && sectionButton.dataset.section === 'interactions') {
        menu.querySelector<HTMLElement>('#menu-interactions')!.replaceChildren(...interactionSwitches('main-switch'));
      }
      for (const { button, panel } of submenus()) {
        const expanded = button === sectionButton && opening;
        if (expanded === (button.getAttribute('aria-expanded') === 'true')) continue;
        button.setAttribute('aria-expanded', String(expanded));
        if (expanded) openMenu(panel, { from: button });
        else closeMenu(panel);
      }
      return;
    }
    const action = target.closest<HTMLButtonElement>('button[data-action]')?.dataset.action;
    if (!action) return;
    setMenuOpen(false);
    if (action === 'home') void boardProjects.goHome().catch(() => showToast('Не удалось сохранить проект'));
    if (action === 'tutor') openTutor();
    if (action === 'import') void importDocument();
    if (action === 'image') void insertImage();
    if (action === 'png') void exportPng();
    if (action === 'link-project') void copyBoardLink('project');
    if (action === 'link-page') void copyBoardLink('page');
    if (action === 'task') openTaskForm(null);
    if (action === 'settings') openAllSettings();
    if (action === 'project') void downloadProjectFile();
    if (action === 'pdf') showToast('Экспорт в PDF пока недоступен');
    if (action === 'present') togglePresent();
    if (action === 'app') openInDesktopApp();
  });
  document.addEventListener('pointerdown', e => { if (menuShown(menu) && !menu.contains(e.target as Node) && !menuButton.contains(e.target as Node)) setMenuOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuShown(menu)) { setMenuOpen(false); menuButton.focus(); } });
  document.getElementById('btn-undo')!.addEventListener('click', () => undo());
  document.getElementById('btn-redo')!.addEventListener('click', () => redo());
  document.getElementById('btn-fit')!.addEventListener('click', () => { stopFollowByUser(); fitContent(true); });
  const exportButton = document.getElementById('btn-export')!;
  exportButton.title = 'Экспорт';
  exportButton.setAttribute('aria-expanded', 'false');
  const exportMenu = document.createElement('div');
  exportMenu.id = 'export-menu';
  exportMenu.className = 'popup-menu menu-list';
  exportMenu.hidden = true;
  exportMenu.innerHTML = menu.querySelector<HTMLElement>('#menu-export')!.innerHTML;
  document.body.append(exportMenu);
  closeExportMenu = () => {
    exportButton.setAttribute('aria-expanded', 'false');
    if (!menuShown(exportMenu)) return;
    closeMenu(exportMenu);
    releaseMenu('export');
  };
  exportButton.addEventListener('click', () => {
    if (menuShown(exportMenu)) { closeExportMenu(); return; }
    claimMenu('export', closeExportMenu);
    openMenu(exportMenu, {
      from: exportButton,
      // под плашкой экспорта, по её левому краю
      place: () => {
        const bounds = exportButton.closest('.topbar-group')!.getBoundingClientRect();
        exportMenu.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - exportMenu.offsetWidth - 8))}px`;
        exportMenu.style.top = `${bounds.bottom + 6}px`;
      },
    });
    exportButton.setAttribute('aria-expanded', 'true');
  });
  exportMenu.addEventListener('click', e => {
    const action = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]')?.dataset.action;
    if (!action) return;
    closeExportMenu();
    menu.querySelector<HTMLButtonElement>(`#menu-export [data-action="${action}"]`)?.click();
  });
  document.addEventListener('pointerdown', e => { if (menuShown(exportMenu) && !exportMenu.contains(e.target as Node) && !exportButton.contains(e.target as Node)) closeExportMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuShown(exportMenu)) { closeExportMenu(); exportButton.focus(); } });
  document.getElementById('btn-present')!.addEventListener('click', togglePresent);
  registerPanelActions();
  registerPanelModes();
  initTasksPanel(addBankTask, isTeacher);
  wireHelpButton();
  initTopbarFit();
  void initBoardCalls(openAllSettings);
  // список страниц внизу не должен заходить под правый нижний угол
  const bottombar = document.getElementById('bottombar')!;
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--bottombar-w', `${bottombar.offsetWidth}px`);
    document.documentElement.style.setProperty('--bottombar-height', `${bottombar.offsetHeight}px`);
    syncPagesLift();
  }).observe(bottombar);
  window.addEventListener('resize', syncPagesLift);
  document.getElementById('btn-import')!.addEventListener('click', () => { void importDocument(); });
  document.getElementById('btn-settings')!.addEventListener('click', () => {
    if (settingsPopover().hidden) openSettings();
    else closeSettings();
  });

  // названия в шапке: вне фокуса — сокращённые, в фокусе — полные (src/topbar-names.ts)
  topPageName = wireTopName(document.getElementById('page-name') as HTMLInputElement, {
    max: PAGE_NAME_MAX,
    canEdit: canEditPages,
    commit: v => { renamePage(state.pageId, v); void saveNow(); },
  });
  topProjectName = wireTopName(document.getElementById('project-name') as HTMLInputElement, {
    max: PROJECT_NAME_MAX,
    // проект переименовывает только автор у себя (не гость и не просмотр по ссылке)
    canEdit: () => state.linkMode === null && !(collabActive() && !isHost()),
    commit: v => { void renameProjectHandler(state.project.id, v); },
  });
  topProjectName.set(state.project.name);

  wireGridPicker();

  // закрытие панелей по клику мимо / Esc
  canvas.addEventListener('pointerdown', () => {
    closeSettings();
  }, { capture: true });
  document.getElementById('canvas-wrap')!.addEventListener('pointerdown', event => {
    selectionMenus.closeOnOutsideClick(event.target as HTMLElement);
  }, { capture: true });
  window.addEventListener('resize', () => {
    positionCtxPanels(true);
    notifyBarsLayout();
  });
  // холст сменил размер (окно, боковая панель) — откреплённая панель остаётся в его пределах
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (state.settings.toolbarFloat) applyToolbarPos(); }).observe(document.getElementById('canvas-wrap')!);
  }
  window.addEventListener('keydown', e => {
    // Esc у открытого окна настроек закрывает только его
    if (settingsDialogOpen() || eyedropperActive() || mathEditorTarget(e.target)) return;
    if (e.key === 'Escape') {
      // Esc закрывает только верхнее: выделение на доске (см. controller.ts) остаётся до следующего нажатия
      if (!gridMenu().hidden) { e.stopPropagation(); closeGridMenu(); gridButton().focus(); return; }
      if (!settingsPopover().hidden) { e.stopPropagation(); closeSettings(); return; }
      if (cancelStikyNotePickup()) {
        e.preventDefault();
        e.stopPropagation();
        setTool('select');
        return;
      }
      selectionMenus.closeOnEscape(e);
    }
  }, { capture: true });
}

/** «Открыть в приложении» (только в браузере). */
function openInDesktopApp(): void {
  // установленная Abax зарегистрировала схему abax:// — запускаем её. Ссылка на скачивание
  // остаётся в тосте: так пункт меню работает и там, где приложение ещё не установлено.
  showToast('Открываем Abax…', { label: 'Скачать, если не открылось', href: RELEASES_URL });
  openDesktopApp();
}

/** Действия доски для режимов боковой панели «История», «Импорт», «Экспорт» (src/panel-actions.ts). */
function registerPanelActions(): void {
  // вложения чата у получателя: вставка картинки и копий, переход к объектам (SPEC_CHAT §7)
  setChatAttachActions({
    canEdit: canEditBoard,
    insertImage: src => { if (canEditBoard()) insertImageFromDataUrl(src); },
    goToPage: async pageId => {
      if (state.view !== 'board' || !state.project.pages.some(p => p.id === pageId)) return false;
      await switchPageHandler(pageId);
      return state.pageId === pageId;
    },
  });
  setPanelActions({
    canEdit: canEditBoard,
    importDocument: () => { void importDocument(); },
    insertImage: () => { void insertImage(); },
    importFile: importDroppedFile,
    canOpenProject: canOpenProjectFile,
    openProjectFile,
    pasteFromClipboard: () => { void pasteImageFromClipboard(); },
    exportPng: scope => { void exportPng(scope); },
    copyImage: () => { void copySelectionAsImage(); },
    downloadProject: () => { void downloadProjectFile(); },
    openInApp: !doskaApi && !isNativeApp() ? openInDesktopApp : null,
  });
}

// ----- «Помощь и советы»: карточки, кнопка справки и F1 -----

function tipImage(): ImageEl | undefined {
  if (state.selection.size !== 1) return undefined;
  const id = state.selection.values().next().value;
  const el = state.board.elements.find(el => el.id === id);
  if (el?.type === 'image' && !el.page && canTouchElement(el)) return el;
}

function tipContext(input: TipInput): TipContext {
  const board = state.view === 'board' && !allPagesHidden();
  const edit = board && canEditBoard();
  const room = board && collabActive();
  return {
    ...input,
    edit,
    copy: canCopyCurrentBoard(),
    pointer: board && state.linkMode === null && (!room || myCollabCaps()?.pointer !== false),
    comment: board && canAnnotate(),
    anotherParticipant: room && collabUsers().some(u => u.userId !== myCollabId() && !u.away && !u.hiddenPage),
    openThreads: board && state.linkMode === null && state.project.pages.some(p => p.comments?.some(t => !t.resolved)),
    image: board && state.board.elements.some(el => el.type === 'image' && !el.page),
    selectedImage: edit && !!tipImage(),
    content: board && state.board.elements.length > 0,
    draft: board && canEditPages() && (input.touch || input.keyboard),
    severalPages: board && state.project.pages.length > 1,
    toolGroup: edit && visibleToolbar().items.some(item => item.type === 'group'),
    snapping: state.settings.snapToGrid || state.settings.alignGuides,
    coordinates: board && state.board.grid === 'coord',
    trigCircleTool: edit && hasVisibleTool('trigonometricCircle'),
    mainMenu: state.linkMode === null,
    present: board && state.linkMode === null && state.settings.showPresentInMenu && !isNativeApp() && (!!doskaApi || input.mouse),
  };
}

function openTipMainMenu(): HTMLElement {
  const menu = document.getElementById('main-menu')!;
  if (!menuShown(menu)) document.getElementById('btn-home')?.click();
  return menu;
}

function performTipAction(action: TipAction): void {
  if (typeof action === 'object' && 'setting' in action) {
    const key = action.setting;
    const select = `[data-tip-setting="${key}"] :is(input, button)`;
    if (key === 'snapToGrid' || key === 'alignGuides' || key === 'smoothPan') {
      closeSettingsDialog();
      if (state.linkMode === null) {
        const menu = openTipMainMenu();
        const button = menu.querySelector<HTMLButtonElement>('[data-section="interactions"]');
        if (button?.getAttribute('aria-expanded') !== 'true') button?.click();
        menu.querySelector<HTMLElement>(`#menu-interactions ${select}`)?.focus({ preventScroll: true });
      } else {
        const menu = document.getElementById('view-menu')!;
        if (!menuShown(menu)) document.getElementById('zoom-label')?.click();
        menu.querySelector<HTMLButtonElement>('[data-level="root"]:not(.mm-leaving) [data-view="interactions"]')?.click();
        menu.querySelector<HTMLElement>(`[data-level="interactions"]:not(.mm-leaving) ${select}`)?.focus({ preventScroll: true });
      }
    } else if (key === 'coordLabels') {
      closeSettingsDialog();
      const menu = document.getElementById('view-menu')!;
      if (!menuShown(menu) || !menu.querySelector(select)) document.getElementById('view-grid-icon')?.click();
      menu.querySelector<HTMLElement>(select)?.focus();
    } else {
      openAllSettings('general');
      const row = key === 'wheelMode' ? '.board-wheel-setting' : `[data-tip-setting="${key}"]`;
      const target = document.querySelector(`#settings-dialog ${row}`);
      (target?.querySelector<HTMLElement>('button[aria-pressed="true"], button[aria-selected="true"]')
        ?? target?.querySelector<HTMLElement>('input, button'))?.focus();
    }
    return;
  }
  closeSettingsDialog();
  if (typeof action === 'object') {
    pickTool(action.tool);
    canvas.focus({ preventScroll: true });
  }
  else if (action === 'crop') {
    const image = tipImage();
    if (image) startCrop(image);
  } else if (action === 'pages') setPagesOpen(true);
  else if (action === 'comments') {
    openSidePanel('notify');
    setNotifyTab('comments');
  } else if (action === 'present') {
    openTipMainMenu().querySelector<HTMLElement>('[data-action="present"]:not([hidden])')?.focus({ preventScroll: true });
  }
}

/** Кнопка открывает меню, F1 открывает и закрывает справку. */
function wireHelpButton(): void {
  const button = document.getElementById('btn-help') as HTMLButtonElement;
  const menu = document.getElementById('help-menu')!;
  button.innerHTML = ICONS.help;
  const close = (instant = false) => {
    if (menu.hidden || (!instant && !menuShown(menu))) return;
    button.setAttribute('aria-expanded', 'false');
    menu.inert = true;
    closeMenu(menu, instant);
    releaseMenu('help');
  };
  const finish = (instant = false) => {
    button.focus({ preventScroll: true });
    close(instant);
  };
  const action = (label: string, run: () => void) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    item.addEventListener('click', () => {
      finish(true);
      run();
    });
    return item;
  };
  const help = action('Справка', () => openSidePanel('help', { returnFocus: button }));
  help.setAttribute('aria-keyshortcuts', 'F1');
  const contact = document.createElement('a');
  contact.textContent = 'Контакты';
  contact.href = 'https://t.me/MotoIlyuha';
  contact.target = '_blank';
  contact.rel = 'noopener noreferrer';
  menu.append(
    help,
    action('Советы', () => openAllSettings('tips')),
    publicInfoLink('privacy', 'Конфиденциальность'),
    publicInfoLink('terms', 'Условия использования'),
    contact,
  );
  button.addEventListener('click', () => {
    if (menuShown(menu)) { close(); return; }
    claimMenu('help', close);
    menu.inert = false;
    openMenu(menu, { from: button, reverse: true });
    button.setAttribute('aria-expanded', 'true');
  });
  menu.addEventListener('click', e => {
    if ((e.target as HTMLElement).closest('a')) finish();
  });
  document.addEventListener('pointerdown', e => {
    if (!menu.contains(e.target as Node) && !button.contains(e.target as Node)) close();
  });
  document.addEventListener('focusin', e => {
    if (!menu.contains(e.target as Node) && e.target !== button) close();
  });
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !menuShown(menu)) return;
    e.preventDefault();
    e.stopPropagation();
    close();
    button.focus({ preventScroll: true });
  }, { capture: true });
  document.addEventListener('keydown', e => {
    // F1 — и на доске, и в полях ввода; браузер свою справку не открывает
    if (e.code === 'F1' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && state.view === 'board' && !settingsDialogOpen()) {
      e.preventDefault();
      if (!e.repeat) {
        close(true);
        toggleSidePanel('help', button);
      }
    }
  });
}

// ----- «Масштаб, вид и взаимодействия»: меню над группой в правом нижнем углу -----

/** Цвета фона страницы в подменю «Фон страницы». */
const PAGE_BACKGROUNDS: readonly [string, string][] = [
  ['Белый', '#ffffff'], ['Светло-серый', '#f1f1f1'], ['Серый', '#aaaaaa'], ['Тёмно-серый', '#444444'], ['Чёрный', '#000000'],
  ['Голубой', '#e7f7ff'], ['Сиреневый', '#eeeaff'], ['Розовый', '#fdebef'], ['Жёлтый', '#fff8db'], ['Зелёный', '#edf8e5'],
];
type ViewLevel = 'root' | 'grid' | 'background' | 'interactions';
type ViewSub = Exclude<ViewLevel, 'root'>;
const VIEW_SUB_TITLES: Record<ViewSub, string> = { grid: 'Тип сетки', background: 'Фон страницы', interactions: 'Взаимодействия' };

/**
 * Меню «Масштаб, вид и взаимодействия»: на узком экране открывается снизу, на широком выходит из группы масштаба.
 * «Тип сетки», «Фон страницы» и «Взаимодействия» открываются внутри того же меню: заголовок со стрелкой «назад» и пункты подменю.
 */
function wireZoomInput(): void {
  const label = document.getElementById('zoom-label')!;
  initZoomChevron(label, label.querySelector<HTMLElement>('.zoom-chevron')!);
  const group = document.querySelector<HTMLElement>('.view-group')!;
  const gridTrigger = document.getElementById('view-grid-icon')!;
  const menu = document.createElement('div');
  menu.id = 'view-menu';
  menu.className = 'popup-menu menu-list';
  menu.hidden = true;
  document.body.append(menu);
  let level: ViewLevel = 'root';
  let page: HTMLElement | null = null;
  let dismissZoomInput: (() => void) | undefined;
  const narrow = window.matchMedia('(max-width: 640px)');
  const drawerContent = document.createElement('div');
  drawerContent.className = 'view-drawer-content';
  let drawer: Drawer | null = null;
  let stack: ReturnType<typeof createStackPanel> | null = null;
  let drawerRoot: HTMLElement | null = null;
  const isOpen = () => drawer ? label.getAttribute('aria-expanded') === 'true' : menuShown(menu);

  const row = (attrs: string, icon: string, text: string, sub = false) =>
    `<button ${attrs}><span class="view-icon">${icon}</span><span class="view-text">${text}</span>${sub ? '<span class="view-arrow" aria-hidden="true">›</span>' : ''}</button>`;
  const makePage = (lvl: ViewLevel, html: string): HTMLElement => {
    const p = document.createElement('div');
    p.className = 'view-page';
    p.dataset.level = lvl;
    p.innerHTML = html;
    return p;
  };
  const subTitle = (lvl: ViewSub) => VIEW_SUB_TITLES[lvl];
  const subIcon = (lvl: ViewSub) => (lvl === 'grid' ? GRID_ICONS.square : lvl === 'background' ? BACKGROUND_ICON : INTERACTIONS_ICON);
  const rootPage = (): HTMLElement => {
    // в режиме просмотра по ссылке тип сетки и фон страницы не меняются: пунктов нет
    const viewOnly = state.linkMode !== null;
    const subs: ViewSub[] = viewOnly ? ['interactions'] : ['grid', 'background', 'interactions'];
    const subRows = subs.map(s => row(`data-view="${s}"`, subIcon(s), subTitle(s), true)).join('');
    const p = makePage('root', `${row('data-view="fullscreen"', (document.fullscreenElement ? ICONS.fullscreenExit : ICONS.fullscreenEnter), 'Полный экран')}
      ${row('data-view="fit"', ICONS.fit, 'Показать всё')}<hr>
      ${subRows}<hr>
      <div class="view-zoom-scroll"><div class="view-zoom-pills">${[50, 70, 100, 200, 400, 800].map(n => `<button data-zoom="${n}">${n}%</button>`).join('')}</div></div>`);
    // колесо мыши прокручивает ряд по горизонтали; полоса прокрутки — своя, поверх pills (src/overlay-scroll.ts)
    attachOverlayScroll(p.querySelector<HTMLElement>('.view-zoom-pills')!, { axis: 'x', wheel: true });
    return p;
  };
  const check = (on: boolean) => (on ? '<span class="view-check" aria-hidden="true">✓</span>' : '');
  const subPage = (lvl: ViewSub): HTMLElement => {
    // заголовок — тот же пункт, что в меню (иконка, название, стрелка), поверх — стрелка «назад»
    const p = makePage(lvl, narrow.matches ? '' : `<button class="view-back" data-view="back" aria-label="Назад"><span class="view-icon"><span class="vb-arrow">${BACK_ARROW_ICON}</span><span class="vb-ghost">${subIcon(lvl)}</span></span><span class="view-text">${subTitle(lvl)}</span><span class="view-arrow vb-ghost" aria-hidden="true">›</span></button><hr>`);
    if (lvl === 'grid') {
      const labels = state.board.coordLabels !== false;
      for (const g of Object.keys(GRID_LABELS) as GridMode[]) {
        const b = document.createElement('button');
        b.dataset.grid = g;
        b.innerHTML = `<span class="view-icon">${gridIcon(g, labels)}</span>`;
        const text = document.createElement('span');
        text.className = 'view-text';
        text.textContent = GRID_LABELS[g];
        b.append(text);
        b.insertAdjacentHTML('beforeend', check(g === state.board.grid));
        p.append(b);
      }
      const coordSwitch = coordLabelsSwitch();
      if (coordSwitch) p.append(coordSwitch);
    } else if (lvl === 'interactions') {
      // подсказки — слева: справа край окна, сверху и снизу они закрывали бы пункты меню и масштаб
      p.dataset.tipSide = 'left';
      for (const toggle of interactionSwitches('view-switch')) {
        if (!narrow.matches || !toggle.title) {
          p.append(toggle);
          continue;
        }
        const description = toggle.title;
        toggle.removeAttribute('title');
        const help = document.createElement('button');
        help.type = 'button';
        help.className = 'view-switch-help';
        help.setAttribute('aria-label', `Подсказка: ${toggle.querySelector('.switch-text')!.textContent!.replace(/\s+/g, ' ')}`);
        help.innerHTML = ICONS.help;
        help.querySelector('svg')?.setAttribute('aria-hidden', 'true');
        help.addEventListener('click', event => {
          event.stopPropagation();
          showToast(description);
        });
        const row = document.createElement('div');
        row.className = 'view-switch-row';
        row.append(toggle, help);
        p.append(row);
      }
    } else {
      const current = state.board.backgroundColor ?? '#ffffff';
      for (const [name, color] of PAGE_BACKGROUNDS) {
        const b = document.createElement('button');
        b.dataset.bg = color;
        const icon = document.createElement('span');
        icon.className = 'view-icon';
        const swatch = document.createElement('span');
        swatch.className = 'view-swatch';
        swatch.style.background = color;
        icon.append(swatch);
        const text = document.createElement('span');
        text.className = 'view-text';
        text.textContent = name;
        b.append(icon, text);
        b.insertAdjacentHTML('beforeend', check(color === current));
        p.append(b);
      }
    }
    return p;
  };
  const pageFor = (lvl: ViewLevel) => (lvl === 'root' ? rootPage() : subPage(lvl));

  const positionMenu = () => {
    // группа в правом нижнем углу: меню раскрывается вверх и всегда шириной с группу
    const r = group.getBoundingClientRect();
    menu.style.width = `${r.width}px`;
    menu.style.left = `${r.left}px`; menu.style.right = 'auto';
    menu.style.top = 'auto'; menu.style.bottom = `${window.innerHeight - r.top + 6}px`;
  };
  const close = (instant = false) => {
    label.setAttribute('aria-expanded', 'false');
    if (drawer) {
      drawer.close(instant);
      releaseMenu('view');
      return;
    }
    document.getElementById('zoom-input')?.blur();
    dismissZoomInput = undefined;
    if (!menuShown(menu)) return;
    closeMenu(menu, instant);
    releaseMenu('view');
  };
  const open = (lvl: ViewLevel) => {
    drawer?.close(true);
    level = lvl;
    page = pageFor(lvl);
    claimMenu('view', close);
    label.setAttribute('aria-expanded', 'true');
    if (narrow.matches) {
      closeMenu(menu, true);
      menu.removeAttribute('style');
      menu.classList.remove('popup-menu');
      const name = 'Масштаб, вид и взаимодействия';
      const header = document.createElement('header');
      header.className = 'view-stack-header';
      const back = document.createElement('button');
      back.type = 'button';
      back.setAttribute('aria-label', 'Назад');
      back.innerHTML = BACK_ARROW_ICON;
      const title = document.createElement('h2');
      title.textContent = name;
      header.append(back, title);
      drawerRoot = lvl === 'root' ? page : rootPage();
      const field = document.createElement('div');
      field.className = 'view-drawer-zoom';
      drawerRoot.prepend(field);
      dismissZoomInput = openZoomInput(label, close, field);
      menu.replaceChildren(header, drawerContent);
      stack = createStackPanel(drawerContent, drawerRoot, title, back, () => go('root'));
      menu.hidden = false;
      drawer = openDrawer(menu, {
        label: name,
        scrollArea: drawerContent,
        returnFocus: lvl === 'grid' && gridTrigger.getClientRects().length ? gridTrigger : label,
        onDismiss: close,
        onEscape: () => { if (level === 'root') close(); else go('root'); },
        onClosed: () => {
          stack?.destroy();
          stack = drawerRoot = null;
          dismissZoomInput?.();
          dismissZoomInput = undefined;
          drawer = null;
          menu.hidden = true;
          menu.classList.replace('drawer', 'popup-menu');
          menu.removeAttribute('role');
          menu.removeAttribute('aria-modal');
          menu.removeAttribute('aria-label');
          menu.removeAttribute('tabindex');
          delete menu.dataset.ownKeys;
          document.body.append(menu);
        },
      });
      if (lvl !== 'root') stack.push(page, subTitle(lvl), drawerRoot.querySelector(`[data-view="${lvl}"]`), false);
      return;
    }
    menu.replaceChildren(page);
    // Поле ввода меняет ширину группы, поэтому добавляем его до замера для анимации.
    if (lvl === 'root') dismissZoomInput = openZoomInput(label, close);
    openMenu(menu, {
      from: group,
      whole: true,
      reverse: true,
      place: positionMenu,
      items: () => (page ? [...page.children].filter((c): c is HTMLElement => c instanceof HTMLElement) : []),
      onSettled: () => { if (menuShown(menu)) positionMenu(); },
    });
  };
  /** Переход внутри открытого меню: в подменю, назад или из одного подменю в другое. */
  const go = (target: ViewLevel) => {
    if (!page || target === level) return;
    const from = page;
    const to = target === 'root' && drawerRoot ? drawerRoot : pageFor(target);
    const focused = menu.contains(document.activeElement);
    if (stack) {
      if (target === 'root') stack.pop();
      else stack.push(to, subTitle(target), drawerRoot?.querySelector(`[data-view="${target}"]`) ?? null);
      level = target;
      page = to;
      drawer?.syncScroll();
      return;
    } else if (level === 'root') {
      drillMenu(menu, from, to, { dir: 'in', row: from.querySelector<HTMLElement>(`[data-view="${target}"]`) ?? undefined, head: to.querySelector<HTMLElement>('.view-back') ?? undefined, bottom: true });
    } else if (target === 'root') {
      drillMenu(menu, from, to, { dir: 'out', row: to.querySelector<HTMLElement>(`[data-view="${level}"]`) ?? undefined, head: from.querySelector<HTMLElement>('.view-back') ?? undefined, bottom: true });
    } else {
      drillMenu(menu, from, to, { dir: 'swap', bottom: true });
    }
    const back = level;
    level = target;
    page = to;
    // с клавиатуры фокус переходит на заголовок подменю, а после «назад» — на пункт, из которого пришли
    if (focused) (target === 'root' ? to.querySelector<HTMLElement>(`[data-view="${back}"]`) : to.querySelector<HTMLElement>('.view-back'))?.focus();
  };

  for (const [id, factor, icon] of [
    ['zoom-out', 1 / 1.25, ICONS.zoomOut],
    ['zoom-in', 1.25, ICONS.zoomIn],
  ] as const) {
    const button = document.getElementById(id)!;
    button.innerHTML = icon;
    button.addEventListener('click', () => {
      zoomCenterSmooth(zoomGoal() * factor);
    });
  }
  gridTrigger.addEventListener('click', () => {
    if (state.linkMode !== null) return; // в режиме просмотра по ссылке сетку не меняют
    if (!isOpen()) open('grid');
    else if (level === 'grid') close();
    else go('grid');
  });
  label.addEventListener('click', () => {
    if (isOpen()) close();
    else open('root');
  });
  menu.addEventListener('click', e => {
    if (e.defaultPrevented) return;
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button'); if (!b || !isOpen()) return;
    if (b.closest('.view-stack-header')) return;
    const view = b.dataset.view;
    if (view === 'grid' || view === 'background' || view === 'interactions') { go(view); return; }
    if (view === 'back') { go('root'); return; }
    if (b.dataset.grid) { setGrid(b.dataset.grid as GridMode); void saveNow(); close(); return; }
    if (b.dataset.bg) {
      state.board.backgroundColor = b.dataset.bg; state.board.elements = [...state.board.elements]; update(true); void saveNow(); close(); return;
    }
    if (view === 'fullscreen') { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen(); }
    if (view === 'fit') { stopFollowByUser(); fitContent(true); }
    if (b.dataset.zoom) {
      if (!drawer) dismissZoomInput?.();
      close();
      zoomCenterSmooth(Number(b.dataset.zoom) / 100);
      return;
    }
    close();
  });
  // щелчок по пункту не отнимает фокус у поля масштаба: иначе поле закрылось бы и закрыло меню вместе с собой
  // (подменю и переключатели перестали бы работать); набирать масштаб можно и после щелчка
  menu.addEventListener('mousedown', e => { if (!drawer && document.activeElement?.id === 'zoom-input') e.preventDefault(); });
  // ширина группы меняется (число масштаба, узкое окно) — меню вместе с ней
  new ResizeObserver(() => { if (menuShown(menu)) positionMenu(); }).observe(group);
  window.addEventListener('resize', () => { if (menuShown(menu)) positionMenu(); });
  narrow.addEventListener('change', () => close(true));
  document.addEventListener('pointerdown', e => { if (menuShown(menu) && !menu.contains(e.target as Node) && !label.contains(e.target as Node) && !(e.target as HTMLElement).closest('.zoom-edit') && !gridTrigger.contains(e.target as Node)) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuShown(menu)) { close(); label.focus(); } });
}

/** Поле вместо подписи масштаба: Enter применяет (ошибку объясняет подсказка), Esc и уход из поля с ошибкой — отмена. */
function openZoomInput(label: HTMLElement, onDone: () => void, host?: HTMLElement): () => void {
  const box = document.createElement('span');
  box.className = 'zoom-edit';
  const input = document.createElement('input');
  input.id = 'zoom-input';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = 8;
  input.setAttribute('aria-label', 'Масштаб, %');
  input.value = String(Math.round(state.camera.zoom * 100));
  const unit = document.createElement('span');
  unit.className = 'zoom-unit';
  unit.textContent = '%';
  const hint = document.createElement('div');
  hint.className = 'zoom-hint';
  hint.setAttribute('role', 'alert');
  hint.hidden = true;
  box.append(input, unit, hint);
  if (host) {
    const fieldLabel = document.createElement('label');
    fieldLabel.htmlFor = input.id;
    fieldLabel.textContent = 'Масштаб';
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.textContent = 'Применить';
    apply.addEventListener('click', e => {
      e.preventDefault();
      const zoom = check(true);
      if (zoom !== null) close(zoom);
      else input.focus();
    });
    host.append(fieldLabel, box, apply);
  } else {
    label.hidden = true;
    label.after(box);
    input.focus();
    input.select();
  }
  /** Проверка введённого; пустое поле при наборе не ругаем — только при подтверждении. */
  const check = (strict: boolean): number | null => {
    const r = parseZoomPercent(input.value);
    const error = 'error' in r && (strict || input.value.trim() !== '') ? r.error : '';
    input.classList.toggle('invalid', !!error);
    input.setAttribute('aria-invalid', String(!!error));
    hint.textContent = error;
    hint.hidden = !error;
    return 'zoom' in r ? r.zoom : null;
  };
  let done = false;
  const dismiss = () => {
    if (done) return;
    done = true;
    box.remove();
    if (!host) label.hidden = false;
  };
  const close = (zoom: number | null) => {
    if (done) return;
    // Фокус остаётся внутри Drawer до его закрытия, чтобы вернуться на кнопку вызова.
    if (!host) dismiss();
    onDone();
    if (zoom === null) return;
    // относительно центра холста, как кнопки + и −
    zoomCenterSmooth(zoom);
  };
  input.addEventListener('input', () => check(false));
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const zoom = check(true);
      if (zoom !== null) close(zoom);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close(null);
    }
  });
  input.addEventListener('blur', e => {
    if (host) return;
    // фокус ушёл на пункт меню «Масштаб и вид»: поле просто закрывается, меню остаётся — пункт сам решит, что делать
    if ((e.relatedTarget as HTMLElement | null)?.closest('#view-menu')) {
      dismiss();
      return;
    }
    close(check(true));
  });
  return dismiss;
}

/** Окно демонстрации: открыть или закрыть. */
export function togglePresent(): void {
  if (presentOpen()) { closePresent(); return; }
  if (!openPresent()) alert('Не удалось открыть окно демонстрации: разрешите всплывающие окна для этой страницы');
}

// ----- Совместная работа: окно «Поделиться» (src/share-dialog.ts) -----

/** Совместная работа во вкладке браузера: комната и хаб живут в самой странице, гости приходят через ретранслятор. */
const browserShareApi: ShareApi = {
  async shareStart() {
    await startBrowserHost();
    return { ok: true, connected: true };
  },
  async shareStop() { stopBrowserHost(); return { ok: true }; },
  async shareStatus() { return browserShareStatus(); },
  async shareSetRights(uid, patch) { return browserSetRights(uid, patch as Parameters<typeof browserSetRights>[1]); },
  async shareOpenTestWindow() { return { ok: false }; },
  async shareCloudStart(opts) {
    const relayUrl = opts?.relayUrl || savedRelayUrl() || defaultRelayUrl();
    // как share:cloudStart в main.cjs: пустой адрес — не «неверный», а «не указан»
    if (!relayUrl) return { ok: false, error: 'Не указан адрес ретранслятора' };
    try {
      await startBrowserCloud(relayUrl);
      return { ok: true, cloud: browserShareStatus().cloud ?? null };
    } catch (e) {
      const text = e instanceof Error ? e.message : '';
      return { ok: false, error: text || 'Не удалось подключиться к ретранслятору' };
    }
  },
  async shareCloudStop() { stopBrowserCloud(); return { ok: true }; },
};

async function collabApi(): Promise<ShareApi> {
  const api = (window as unknown as { doskaAPI?: ShareApi }).doskaAPI;
  return api?.shareStart ? api : browserShareApi;
}

/** Свой адрес ретранслятора (сервер не по умолчанию); хранится только у автора. */
function savedRelayUrl(): string {
  try { return localStorage.getItem('doska.relayUrl') || ''; } catch { return ''; }
}
/** Ретранслятор по умолчанию из сборки (vite.config.ts); вне Vite (unit-тесты) — не задан. */
function defaultRelayUrl(): string {
  return typeof __DEFAULT_RELAY_URL__ === 'string' ? __DEFAULT_RELAY_URL__ : '';
}

async function openShareDialog(): Promise<void> {
  const api = await collabApi();
  await openShareDialogUi({
    api,
    saveNow,
    startHost: (port, code, hostKey) => startHostConnection(port, code, hostKey, profileName() || 'Автор'),
    stopCollab,
  });
}

/** Инструменты, которые читателю безвредны: ничего не рисуют и не меняют. */
const READER_TOOLS = new Set<ToolId>(['select', 'pan', 'laser', 'fadePen', 'flash', 'comment']);
/** Указка: лазер, исчезающий маркер, подсветка. */
const POINTER_KINDS = new Set<ToolId>(['laser', 'fadePen', 'flash']);
/** Инструмент гостя до того, как ему оставили только чтение. */
let toolBeforeReader: ToolId | null = null;
let syncDesktopTabs: (() => void) | undefined;

function refresh(): void {
  if (stikyNotePickup && (state.view !== 'board' || state.tool !== 'stikyNote' || !canEditBoard()
    || state.project.id !== stikyNotePickup.projectId || state.pageId !== stikyNotePickup.pageId)) cancelStikyNotePickup();
  // совместный режим: скрываем тулбар на страницах без права edit
  if (collabActive() && !isHost()) {
    document.body.classList.toggle('readonly-mode', readOnly());
    // читателю панели нет: инструмент — «Выделение» (реакции, копирование), а если копировать нельзя — «Панорама»;
    // без указки (роль «Читатель», SPEC_NIGHT6 §2.3) лазер, исчезающий маркер и подсветка недоступны
    const noPointer = myCollabCaps()?.pointer === false;
    const allowed = (t: ToolId) => READER_TOOLS.has(t) && !(noPointer && POINTER_KINDS.has(t)) && (t !== 'comment' || canAnnotate());
    if (noPointer && POINTER_KINDS.has(state.tool)) setTool(canCopyCurrentBoard() ? 'select' : 'pan');
    if (readOnly()) {
      if (!allowed(state.tool) || (state.tool === 'select' && !canCopyCurrentBoard())) {
        if (!READER_TOOLS.has(state.tool)) toolBeforeReader = state.tool;
        setTool(canCopyCurrentBoard() ? 'select' : 'pan');
      }
    } else if (toolBeforeReader) {
      // право правки выдали: инструмент возвращается тот, каким гость пользовался до этого
      const back = toolBeforeReader;
      toolBeforeReader = null;
      if (READER_TOOLS.has(state.tool) && state.tool !== 'pan') setTool(back);
    }
  }
  const tb = document.getElementById('toolbar')!;
  tb.classList.toggle('can-comment', canAnnotate());
  const guestComment = tb.querySelector<HTMLButtonElement>('.readonly-comment');
  guestComment?.classList.toggle('active', state.tool === 'comment');
  document.body.classList.toggle('comment-tool', state.tool === 'comment' && canAnnotate());
  for (const b of tb.querySelectorAll<HTMLButtonElement>('.tool[data-tool]')) {
    if (b.dataset.tool === 'comment') b.disabled = !canAnnotate();
    b.classList.toggle('active', b.dataset.tool === state.tool);
  }
  for (const group of visibleToolbar().items) {
    if (group.type !== 'group' || group.tools.length === 0) continue;
    const active = group.tools.includes(state.tool);
    if (active) lastGroupTool[group.id] = state.tool;
    const btn = tb.querySelector<HTMLButtonElement>(`[data-ctx="${group.id}"]`);
    if (!btn) continue;
    btn.classList.toggle('active', active);
    btn.classList.toggle('sticky', active && stickyTool() === state.tool);
    // инструмент могли перенести в другую группу — тогда кнопка показывает первый
    const cur = group.tools.includes(lastGroupTool[group.id]) ? lastGroupTool[group.id] : group.tools[0];
    if (btn.dataset.shape !== cur) {
      btn.dataset.shape = cur;
      btn.innerHTML = toolDef(cur).icon;
      btn.title = group.name + ': ' + toolDef(cur).title;
    }
  }
  selectionMenus.syncActiveGroup();
  syncPresetButtons();
  // панель липких стикеров открывается автоматически с инструментом (если липкий стикер не скрыт с панели)
  const stikyNoteOnToolbar = !!tb.querySelector('[data-ctx="stikyNote"], [data-tools~="stikyNote"]');
  if (state.tool === 'stikyNote' && stikyNoteOnToolbar && !dockedPanel() && !panelOf('stikyNote') && state.view === 'board') openCtxPanel('stikyNote', 'toolbar');
  const stikyNotePanel = panelOf('stikyNote');
  if (state.tool !== 'stikyNote' && stikyNotePanel && !stikyNotePanel.detached) closePanel(stikyNotePanel);
  // откреплённые палитры инструментов подсвечивают текущий инструмент
  for (const b of ctxLayerEl().querySelectorAll<HTMLElement>('[data-shape]')) {
    b.classList.toggle('active', b.dataset.shape === state.tool);
    b.classList.toggle('sticky', b.dataset.shape === stickyTool());
  }
  ctxLayerEl().hidden = state.view !== 'board';

  const presenting = presentOpen();
  document.getElementById('btn-present')!.classList.toggle('active', presenting);
  const presentItem = document.querySelector<HTMLElement>('#main-menu [data-action="present"]');
  if (presentItem) {
    presentItem.classList.toggle('active', presenting);
    presentItem.setAttribute('aria-pressed', String(presenting));
    presentItem.querySelector<HTMLElement>('.view-check')!.hidden = !presenting;
    if (presenting) presentItem.dataset.tip = 'Выйти из режима демонстрации экрана';
    else delete presentItem.dataset.tip;
  }
  // черновик не виден никому, кроме автора, — пометка на холсте, чтобы его не принять за обычную страницу
  const draftBadge = document.getElementById('draft-badge')!;
  draftBadge.hidden = !onDraft() || state.view !== 'board';
  document.body.classList.toggle('on-draft', onDraft());
  const dockedUndo = document.querySelector<HTMLButtonElement>('[data-history="undo"]');
  const dockedRedo = document.querySelector<HTMLButtonElement>('[data-history="redo"]');
  if (dockedUndo) dockedUndo.disabled = !canUndo();
  if (dockedRedo) dockedRedo.disabled = !canRedo();
  (document.getElementById('btn-undo') as HTMLButtonElement).disabled = !canUndo();
  (document.getElementById('btn-redo') as HTMLButtonElement).disabled = !canRedo();
  // режим просмотра (ссылка или гость без права правки): группа отмены скрывается целиком, а не остаётся пустой плашкой
  document.querySelector<HTMLElement>('.undo-group')!.style.display = canEditBoard() ? '' : 'none';
  setZoomCounter(document.getElementById('zoom-value')!, Math.round(state.camera.zoom * 100));
  renderGridButton();
  topPageName?.set(state.board.name);

  syncHome(() => closeSidePanel(true));
  syncDesktopTabs?.();

  const key = pagesKey();
  if (key !== lastPagesKey) {
    lastPagesKey = key;
    renderPages();
  }
  updateQuickMenu();
  syncStylePanelSelection();
  syncShapeCaret();
  syncFrameOff();
  syncThumbViewport();
}

/** Совместный режим: остальные участники видят рамку вокруг выделенного нами. */
function syncSelectionToCollab(): void {
  if (!collabActive()) return;
  const ids = [...state.selection];
  const key = `${state.pageId}:${ids.join(',')}`;
  if (key === lastSelectionKey) return;
  lastSelectionKey = key;
  noteSelection(ids);
}

/**
 * Подписка: окно тарифов по нажатию на недоступное, тариф в шапке, бейджи Pro. Сменился тариф — свой проект
 * живёт по тарифу владельца (то есть по моему), а бейджи «новая страница» и «новый проект» сверяются заново.
 */
function initSubscriptionUi(): void {
  setUpgradeHandler(f => openPlansDialog(f));
  setPlansDialogHooks({
    openLogin: () => openOnboarding({ subscriptionLogin: true, openRecentProject }),
    openPromo: () => { promoFocusNext = true; openAllSettings('subscription'); },
  });
  startProBadges();
  mountTierButton();
  onPlanChange(() => {
    if (state.collabRole === null && !state.linkMode && state.project.ownerPlan !== userPlan()) {
      state.project = { ...state.project, ownerPlan: userPlan() };
    }
    renderPages();
    if (state.view === 'home') renderHome();
    refreshProBadges();
  });
  void refreshBilling();
}

export function initApp(c: HTMLCanvasElement): void {
  const quotaPreview = document.body.classList.contains('quota-board-view');
  if (!quotaPreview) {
    syncDesktopTabs = mountProjectTabs({
      state: () => ({
        projects: state.projects,
        active: state.view === 'board' ? state.project.id : null,
        available: !state.linkMode && state.collabRole !== 'guest',
      }),
      home: boardProjects.goHome,
      open: boardProjects.openProjectTab,
      create: boardProjects.newProjectHandler,
      error: () => showToast('Не удалось переключить проект'),
    });
  }
  // страницу скрыли под гостем: открытый редактор текста закрывается без сохранения (SPEC_NIGHT5 §7)
  onCancelInteraction(() => {
    cancelStikyNotePickup();
    closeEditor(false);
  });
  // пришли приглашения по почте — домашний экран показывает их сразу
  onIncomingInvites(() => { if (state.view === 'home') renderHome(); });
  // облако нашло проекты, которых нет на устройстве: показываем их на главном экране
  document.addEventListener('doska:projects-changed', () => {
    syncDesktopTabs?.();
    if (state.view === 'home') renderHome();
  });
  // вернулись на вкладку: с другого устройства пришла более новая версия открытого проекта (SPEC_NIGHT5 §2.3)
  document.addEventListener('doska:cloud-fresh', ev => {
    const project = (ev as CustomEvent<{ project: Project }>).detail?.project;
    if (!project || project.id !== state.project.id || state.dirty || state.linkMode || state.collabRole !== null) return;
    void showCloudProject(project, { keepView: true });
  });
  // автор позвал всех на страницу (SPEC_NIGHT5 §8): гость переходит на неё и плавно наводит камеру на центр экрана автора
  document.addEventListener('doska:collab-summon', ev => {
    const d = (ev as CustomEvent<CollabSummonDetail>).detail;
    if (!d) return;
    void goToCollabPoint({ pageId: d.pageId, x: d.vx, y: d.vy, zoom: d.vz, reason: 'follow' });
  });
  // к участнику: краевой курсор, аватар, автопереход за автором
  document.addEventListener('doska:collab-goto', ev => {
    const d = (ev as CustomEvent<CollabGotoDetail>).detail;
    if (d) void goToCollabPoint(d);
  });
  initCollabPresence(refreshPageAvatars, { openProfile: () => openAllSettings('profile') });
  initSyncIndicator({ onDraft: () => conflictDraftNotice(state.project.id, 'Есть офлайн-правки с этого устройства', true) });
  initSubscriptionUi();
  selectionMenus.wireColorDrop(c);
  canvas = c;
  document.fonts?.addEventListener('loadingdone', () => {
    refreshBoardFonts();
    positionEditor();
  });
  registerLinkViewHooks({ fit: fitContent });
  addGestureProbe(() => selectionMenus.editorActive() || taskDialogOpen());
  if (!quotaPreview) initTaskOverlay(editTaskElement);
  initCommentsUi();
  initAnnotLayer();
  initAttention();
  initNoteNotices();
  restoreCamera();
  restoreStyle();
  restoreSettings();
  applyAnimationMode();
  applyUndoRedoVisibility();
  restoreToolbar();
  buildToolbar();
  applyToolbarPos();
  wireTopbar();
  wireZoomInput();
  wirePagesDock();
  tips = initTips({
    context: tipContext,
    canShowPanel: () => !quotaPreview && state.view === 'board' && !allPagesHidden() && !sidePanelOpen(),
    openCatalog: () => openAllSettings('tips'),
    perform: performTipAction,
  });
  onChange(tips.refresh);
  const showSeriesTip = tips.showSeriesTip;
  onToolPick(tool => {
    if (supportsSeries(tool) && visibleToolbar().items.some(item => item.type === 'group' && item.tools.includes(tool))) {
      showSeriesTip();
    }
  });
  onSidePanel(tips.refresh);
  onToolbarChange(tips.refresh);
  document.addEventListener(PRESENCE_EVENT, tips.refresh);
  wireImageInput();
  // курсор в выделенной фигуре прячется, пока набор идёт в поле ввода
  document.addEventListener('focusin', syncShapeCaret);
  selectionMenus.wireEditorFocus();
  document.addEventListener('focusout', () => queueMicrotask(syncShapeCaret));
  try { refresh(); } catch (err) { console.error('[doska] refresh failed:', err); }
  const refreshToolbar = () => {
    if (
      (state.tool === 'coordinatePlane' || state.tool === 'trigonometricCircle') &&
      !hasVisibleTool(state.tool)
    ) {
      setTool('select');
    }
    buildToolbar();
    syncGroupPanels();
    refresh();
    positionCtxPanels(true);
  };
  onToolbarChange(refreshToolbar);
  onProfessionalPreferencesChange(refreshToolbar);
  // кнопка «Выделение» показывает персональный курсор: сменился курсор (или право на него) — перестроить панель
  // кнопка профиля на домашнем экране показывает имя и курсор
  onProfileChange(() => { if (state.view === 'home') renderHome(); });
  onAccountChange(() => { if (state.view === 'home') renderHome(); });
  let shownCursor = myCursorId();
  onProfileChange(() => {
    if (myCursorId() === shownCursor) return;
    shownCursor = myCursorId();
    buildToolbar();
    syncGroupPanels();
    refresh();
    positionCtxPanels(true);
  });
  const cameraId = () => (onDraft() ? `draft:${state.pageId}` : cameraKey(state.project.id, state.pageId));
  let cameraIdentity = cameraId();
  let observedCamera = state.camera;
  let cameraTimer = 0;
  onChange(() => {
    if (interceptTaskTool()) return;
    const identity = cameraId();
    if (identity !== cameraIdentity) {
      clearTimeout(cameraTimer);
      cameraIdentity = identity;
      observedCamera = state.camera;
    } else if (linkTransit) {
      clearTimeout(cameraTimer);
      observedCamera = state.camera;
    } else if (observedCamera !== state.camera) {
      observedCamera = state.camera;
      clearTimeout(cameraTimer);
      const camera = JSON.stringify(state.camera);
      cameraTimer = window.setTimeout(() => {
        if (identity.startsWith('draft:') || state.linkMode) return;
        try { localStorage.setItem(identity, camera); } catch { /* хранилище недоступно */ }
      }, 200);
    }
    refresh();
    scheduleSave();
    syncSelectionToCollab();
    positionEditor();
    selectionMenus.positionOpenPanels();
  });
}

export {
  beginTextEdit, closeEditor, selectedTextShape, insideTextMenus, toggleTextFlag,
  closeCtxPanel, syncStylePanelSelection, updateQuickMenu,
};
export {
  saveNow, canOpenProjectFile, importProjectFile, openProjectFile, showCloudProject,
  replaceStarterWithCloud, canCopyOnConflict, applyCloudConflict, deleteProjectForQuota,
  firstProjectStep, openRecentProject, quotaProjectCard,
};
