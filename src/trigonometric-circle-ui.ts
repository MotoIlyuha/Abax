import { ICONS, svg } from './icons';
import { BAR_LAYOUT_EVENT, collectBarObstacles, placeRectAvoidingObstacles } from './floating-bounds';
import { claimMenu, closeMenu, menuShown, openMenu, releaseMenu } from './menu-motion';
import { attachOverlayScroll } from './overlay-scroll';
import { onBoardFrame } from './renderer';
import { createSegmented } from './segmented';
import { createSpringSelect } from './spring-select';
import { createTabPill } from './tab-pill';
import { createToggleSwitch, setToggleChecked } from './toggle-switch';
import { canManageTrigCircle, onChange, pushHistory, replaceElements, state } from './state';
import { defaultTrigCircleSettings } from './trigonometric-circle';
import { onTrigPlaybackChange } from './trigonometric-circle-playback';
import { createTrigControlPanel } from './trigonometric-circle-control-panel';
import { trigCircleColors } from './trigonometric-circle-render';
import { TRIG_BACKGROUND } from './trigonometric-circle-math';
import type {
  Camera,
  TrigonometricCircleAngleFormat,
  TrigonometricCircleEl,
  TrigonometricCircleSettings,
  TrigonometricCircleUnit,
  TrigonometricCircleValueFormat,
  TrigonometricCircleValuePlacement,
} from './types';

type FlagKey =
  | 'showAxes'
  | 'showAxisArrowsAndLabels'
  | 'showGrid'
  | 'showRadiusVector'
  | 'showPoint'
  | 'showAngleArc'
  | 'showAngleLabel'
  | 'showSignificantAngles'
  | 'showQuadrants'
  | 'showRightTriangle'
  | 'showPointCoords'
  | 'showFunctionProjections'
  | 'showFunctionValues'
  | 'snapToSignificant';

type ColorKey =
  | 'circleColor'
  | 'axisColor'
  | 'gridColor'
  | 'radiusColor'
  | 'sinColor'
  | 'cosColor'
  | 'tgColor'
  | 'ctgColor'
  | 'backgroundColor';

const CLOSED_LOCK = svg(
  '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
);
const OPEN_LOCK = svg('<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0M12 14v3"/>');

const STROKE_SWATCHES: readonly [string, string][] = [
  ['Графитовый', '#354256'],
  ['Чёрный', '#1f2329'],
  ['Синий', '#235ccc'],
  ['Голубой', '#659df2'],
  ['Бирюзовый', '#087681'],
  ['Зелёный', '#147959'],
  ['Фиолетовый', '#7047a8'],
  ['Малиновый', '#b33468'],
  ['Красный', '#bd0a0a'],
  ['Оранжевый', '#a65308'],
  ['Жёлтый', '#af7e04'],
  ['Серый', '#595959'],
];

const GRID_SWATCHES: readonly [string, string][] = [
  ['Серо-голубой', '#a9bbd1'],
  ['Серый', '#b9c1cb'],
  ['Голубой', '#b4c9e5'],
  ['Сиреневый', '#c5b9dd'],
  ['Розовый', '#d9b8cb'],
  ['Персиковый', '#dec1b2'],
  ['Песочный', '#d7c8a9'],
  ['Оливковый', '#c5cfae'],
  ['Зелёный', '#b4cdb9'],
  ['Мятный', '#add0ca'],
  ['Холодный серый', '#c9d2dc'],
  ['Тёмно-серый', '#64768d'],
];

const BG_SWATCHES: readonly [string, string][] = [
  ['Белый', TRIG_BACKGROUND],
  ['Светло-серый', '#f1f3f6'],
  ['Голубой', '#edf4ff'],
  ['Сиреневый', '#f4effb'],
  ['Розовый', '#fcf0f6'],
  ['Персиковый', '#fdf2ea'],
  ['Кремовый', '#fbf7ea'],
  ['Зелёный', '#edf7ee'],
  ['Мятный', '#eaf7f4'],
  ['Серо-голубой', '#eaf0f6'],
  ['Графитовый', '#2c333f'],
  ['Тёмный', '#1b2028'],
];

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function showControl(control: HTMLElement, shown: boolean): void {
  control.classList.toggle('plane-trigger-shown', shown);
  control.inert = !shown;
}

function setButtonTip(button: HTMLElement, label: string): void {
  if (button.getAttribute('aria-label') === label) return;
  if (button.dataset.tip !== undefined) button.dataset.tip = label;
  else button.title = label;
  button.setAttribute('aria-label', label);
}

export function initTrigonometricCircleUI(canvas: HTMLCanvasElement, canEdit: () => boolean): void {
  const wrap = canvas.parentElement!;
  const layer = node('div', 'plane-controls trig-controls');
  const menu = node('section', 'popup-menu coordinate-plane-menu trig-settings-menu');
  menu.id = 'trig-circle-settings';
  menu.hidden = true;
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Настройки тригонометрической окружности');
  wrap.append(layer, menu);

  const controls = new Map<string, ReturnType<typeof makeControls>>();
  const touch = matchMedia('(any-pointer: coarse)');
  let pointer: { x: number; y: number; trigId?: string } | undefined;
  let circles: TrigonometricCircleEl[] = [];
  let elements: typeof state.board.elements | undefined;
  let pageId = state.pageId;
  let projectId = state.project.id;
  let anchor: HTMLButtonElement | undefined;
  let openId: string | undefined;
  let shownCircle: TrigonometricCircleEl | undefined;

  const controlPanel = createTrigControlPanel(canvas, canEdit, () => layout(state.camera));
  const fields: ((circle: TrigonometricCircleEl, force: boolean, instant: boolean) => void)[] = [];

  function editableCircle(id: string): TrigonometricCircleEl | undefined {
    if (pageId !== state.pageId || projectId !== state.project.id || !canEdit() || !canManageTrigCircle()) return;
    return state.board.elements.find(
      (el): el is TrigonometricCircleEl => el.type === 'trigonometricCircle' && el.id === id,
    );
  }

  function current(): TrigonometricCircleEl | undefined {
    return openId ? editableCircle(openId) : undefined;
  }

  function replace(circle: TrigonometricCircleEl, next: TrigonometricCircleEl): void {
    pushHistory(state.board.elements);
    replaceElements(
      state.board.elements.map((el) => (el === circle ? next : el)),
      circle.id,
    );
  }

  function editSettings(patch: Partial<TrigonometricCircleSettings>, instant = false): void {
    const circle = current();
    if (!circle) return;
    const nextSettings = { ...circle.settings, ...patch };
    replace(circle, { ...circle, settings: nextSettings });
    syncControls(true, instant);
  }

  function flag(key: FlagKey, title: string): HTMLLabelElement {
    const row = createToggleSwitch({
      label: title,
      className: 'grid-switch plane-flag',
      checked: false,
      onChange: (checked) => editSettings({ [key]: checked }),
    });
    const input = row.querySelector('input')!;
    fields.push((circle, _force, instant) => {
      setToggleChecked(input, circle.settings[key], !instant && !menu.hidden);
    });
    return row;
  }

  function group(title: string, ...items: HTMLElement[]): HTMLElement {
    const el = node('div', 'plane-style-group');
    el.append(node('h3', '', title), ...items);
    return el;
  }

  function colorRow(
    key: ColorKey,
    title: string,
    swatchesList: readonly [string, string][],
    allowAuto: boolean,
  ): HTMLElement {
    const wrapRow = node('div', 'trig-color-block');
    const head = node('div', 'trig-color-head');
    head.append(node('span', 'trig-color-label', title));
    let autoBtn: HTMLButtonElement | undefined;
    if (allowAuto) {
      autoBtn = node('button', 'trig-auto-color', 'Авто');
      autoBtn.type = 'button';
      autoBtn.addEventListener('click', () => editSettings({ [key]: null }));
      head.append(autoBtn);
    }
    const palette = node('div', 'plane-palette');
    palette.setAttribute('role', 'group');
    palette.setAttribute('aria-label', title);

    const swatches = swatchesList.map(([name, value]) => {
      const swatch = node('button', 'ctx-swatch');
      swatch.type = 'button';
      swatch.title = name;
      swatch.setAttribute('aria-label', name);
      swatch.style.backgroundColor = value;
      const darkSwatch = value.toLowerCase() === '#2c333f' || value.toLowerCase() === '#1b2028';
      swatch.style.setProperty('--check', key !== 'backgroundColor' || darkSwatch ? '#fff' : '#242b36');
      swatch.addEventListener('click', () => editSettings({ [key]: value }));
      palette.append(swatch);
      return { swatch, value };
    });

    wrapRow.append(head, palette);
    fields.push((circle) => {
      const stored = circle.settings[key];
      const colors = trigCircleColors(circle);
      const effective =
        stored ??
        (key === 'circleColor'
          ? colors.circle
          : key === 'axisColor'
            ? colors.axis
            : key === 'gridColor'
              ? colors.grid
              : TRIG_BACKGROUND);
      if (autoBtn) {
        const isAuto = stored === null;
        autoBtn.classList.toggle('active', isAuto);
        autoBtn.setAttribute('aria-pressed', String(isAuto));
      }
      for (const { swatch, value } of swatches) {
        const selected = (!allowAuto || stored !== null) && value.toLowerCase() === effective.toLowerCase();
        swatch.classList.toggle('active', selected);
        swatch.setAttribute('aria-pressed', String(selected));
      }
    });
    return wrapRow;
  }

  // Вкладка 1: Отображение
  const displayTab = node('div', 'plane-settings-tab');

  const placementSelect = createSpringSelect({
    className: 'plane-menu-button plane-parameter-mode',
    label: 'Расположение значений',
    options: [
      { value: 'auto', label: 'Авто' },
      { value: 'card', label: 'Карточка' },
      { value: 'inline', label: 'На чертеже' },
      { value: 'both', label: 'Карточка и метки' },
    ],
    value: 'auto',
    onChange: (value) => editSettings({ valuePlacement: value as TrigonometricCircleValuePlacement }),
  });
  const placementRow = node('div', 'plane-number');
  placementRow.append(node('span', '', 'Подписи значений'), placementSelect.el);

  fields.push((circle) => {
    placementSelect.setValue(circle.settings.valuePlacement);
  });

  displayTab.append(
    group(
      'Основа',
      flag('showAxes', 'Координатные оси'),
      flag('showAxisArrowsAndLabels', 'Стрелки и подписи осей'),
      flag('showGrid', 'Координатная сетка'),
      flag('showRadiusVector', 'Радиус-вектор'),
      flag('showPoint', 'Точка P'),
      flag('showAngleArc', 'Дуга угла'),
      flag('showAngleLabel', 'Значение угла'),
    ),
    group(
      'Оформление на окружности',
      flag('showSignificantAngles', 'Значимые углы'),
      flag('showQuadrants', 'Номера четвертей'),
      flag('showRightTriangle', 'Прямоугольный треугольник'),
      flag('showPointCoords', 'Координаты точки P'),
    ),
    group(
      'Тригонометрические функции',
      flag('showFunctionProjections', 'Проекции функций'),
      flag('showFunctionValues', 'Значения функций'),
      placementRow,
    ),
  );

  // Вкладка 2: Угол
  const angleTab = node('div', 'plane-settings-tab');

  const unitSegmented = createSegmented({
    options: [
      { value: 'deg', label: 'Градусы' },
      { value: 'rad', label: 'Радианы' },
    ],
    value: 'deg',
    label: 'Единицы измерения угла',
    onChange: (value) => editSettings({ unit: value as TrigonometricCircleUnit }),
  });
  const sigFmtSegmented = createSegmented({
    options: [
      { value: 'deg', label: 'Градусы' },
      { value: 'rad', label: 'Радианы' },
      { value: 'both', label: 'Оба' },
    ],
    value: 'rad',
    label: 'Подписи значимых углов',
    onChange: (value) => editSettings({ significantAngleFormat: value as TrigonometricCircleAngleFormat }),
  });
  const valFmtSegmented = createSegmented({
    options: [
      { value: 'exact', label: 'Точные' },
      { value: 'decimal', label: 'Десятичные' },
      { value: 'hidden', label: 'Скрытые' },
    ],
    value: 'exact',
    label: 'Формат значений функций',
    onChange: (value) => editSettings({ valueFormat: value as TrigonometricCircleValueFormat }),
  });

  fields.push((circle) => {
    unitSegmented.setValue(circle.settings.unit);
    sigFmtSegmented.setValue(circle.settings.significantAngleFormat);
    valFmtSegmented.setValue(circle.settings.valueFormat);
  });

  angleTab.append(
    group(
      'Единицы и привязка',
      (() => {
        const box = node('div', 'trig-setting-row');
        box.append(node('span', 'trig-field-label', 'Единицы угла'), unitSegmented.el);
        return box;
      })(),
      flag('snapToSignificant', 'Привязка к значимым углам'),
    ),
    group(
      'Формат подписей',
      (() => {
        const box = node('div', 'trig-setting-row');
        box.append(node('span', 'trig-field-label', 'Значимые углы'), sigFmtSegmented.el);
        return box;
      })(),
      (() => {
        const box = node('div', 'trig-setting-row');
        box.append(node('span', 'trig-field-label', 'Значения функций'), valFmtSegmented.el);
        return box;
      })(),
    ),
  );

  // Вкладка 3: Оформление
  const appearanceTab = node('div', 'plane-settings-tab');
  appearanceTab.append(
    group(
      'Окружность и оси',
      colorRow('circleColor', 'Окружность', STROKE_SWATCHES, true),
      colorRow('axisColor', 'Оси', STROKE_SWATCHES, true),
      colorRow('gridColor', 'Сетка', GRID_SWATCHES, true),
      colorRow('radiusColor', 'Радиус-вектор', STROKE_SWATCHES, false),
    ),
    group(
      'Функции',
      colorRow('sinColor', 'Синус (sin α)', STROKE_SWATCHES, false),
      colorRow('cosColor', 'Косинус (cos α)', STROKE_SWATCHES, false),
      colorRow('tgColor', 'Тангенс (tg α)', STROKE_SWATCHES, false),
      colorRow('ctgColor', 'Котангенс (ctg α)', STROKE_SWATCHES, false),
    ),
    group('Фон', colorRow('backgroundColor', 'Цвет фона ТО', BG_SWATCHES, false)),
  );

  const tabNames = ['display', 'angle', 'appearance'] as const;
  const tabLabels = ['Отображение', 'Угол', 'Оформление'] as const;
  [displayTab, angleTab, appearanceTab].forEach((panel, i) => {
    panel.id = `trig-${tabNames[i]}-panel`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `trig-${tabNames[i]}-tab`);
  });

  const tabs = createTabPill({
    tabs: tabNames.map((value, i) => ({
      value,
      label: tabLabels[i],
      id: `trig-${value}-tab`,
      controls: `trig-${value}-panel`,
    })),
    value: 'display',
    label: 'Настройки тригонометрической окружности',
    onChange: showTab,
  });

  const tabsScroller = node('div', 'trig-settings-scroll');
  tabsScroller.append(displayTab, angleTab, appearanceTab);

  let settingsScroll: ReturnType<typeof attachOverlayScroll> | undefined;
  function showTab(value: string): void {
    displayTab.hidden = value !== 'display';
    angleTab.hidden = value !== 'angle';
    appearanceTab.hidden = value !== 'appearance';
    tabsScroller.scrollTop = 0;
    positionMenu();
    settingsScroll?.sync();
  }

  const resetBtn = node('button', 'plane-menu-button plane-icon-button');
  resetBtn.type = 'button';
  resetBtn.innerHTML = ICONS.resetView;
  resetBtn.title = 'Восстановить стандартные настройки';
  resetBtn.setAttribute('aria-label', 'Восстановить стандартные настройки');
  resetBtn.addEventListener('click', () => {
    const circle = current();
    if (!circle) return;
    replace(circle, { ...circle, settings: defaultTrigCircleSettings() });
    syncControls(true, false);
  });

  const header = node('header', 'plane-settings-header');
  header.append(node('h2', '', 'Тригонометрическая окружность'), resetBtn);
  menu.append(header, tabs.el, tabsScroller);
  settingsScroll = attachOverlayScroll(tabsScroller, { axis: 'y', host: menu });

  function syncControls(force = false, instant = false): void {
    const circle = current();
    if (!circle) {
      close(false, true);
      return;
    }
    if (circle === shownCircle && !force) return;
    shownCircle = circle;
    for (const apply of fields) apply(circle, force, instant);
  }

  function positionMenu(): void {
    if (!anchor || menu.hidden) return;
    const width = wrap.clientWidth;
    const height = wrap.clientHeight;
    const pane = wrap.getBoundingClientRect();
    const b = anchor.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    menu.style.maxHeight = '';
    const menuW = menu.offsetWidth;
    const menuH = Math.max(menu.offsetHeight, menu.scrollHeight);
    const placed = placeRectAvoidingObstacles({
      bounds: { left: margin, top: margin, right: width - margin, bottom: height - margin },
      obstacles: collectBarObstacles(pane, margin, undefined, menu),
      width: menuW,
      height: menuH,
      minHeight: 60,
      candidates: [
        { x: b.right - pane.left + gap, y: b.top - pane.top },
        { x: b.right - pane.left - menuW, y: b.bottom - pane.top + gap },
        { x: b.right - pane.left - menuW, y: b.top - pane.top - gap - menuH },
      ],
    });
    menu.style.left = `${placed.left}px`;
    menu.style.maxHeight = `${Math.max(60, placed.maxHeight)}px`;
    menu.style.top = `${placed.top}px`;
    settingsScroll?.sync();
  }
  document.addEventListener(BAR_LAYOUT_EVENT, positionMenu);

  function close(focus: boolean, immediate = !focus): void {
    if (!anchor) return;
    const trigger = anchor;
    anchor = openId = shownCircle = undefined;
    trigger.setAttribute('aria-expanded', 'false');
    menu.inert = true;
    releaseMenu('trigCircleSettings');
    closeMenu(menu, immediate);
    layout(state.camera);
    if (focus) (trigger.inert ? canvas : trigger).focus({ preventScroll: true });
  }

  function open(id: string, trigger: HTMLButtonElement): void {
    if (openId === id && menuShown(menu)) {
      close(true);
      return;
    }
    close(false);
    openId = id;
    anchor = trigger;
    if (!current()) {
      close(false, true);
      return;
    }
    claimMenu('trigCircleSettings', () => close(false));
    trigger.setAttribute('aria-expanded', 'true');
    menu.inert = false;
    tabs.setValue('display', { instant: true });
    showTab('display');
    syncControls(true);
    openMenu(menu, { from: trigger, place: positionMenu });
    settingsScroll?.sync();
    layout(state.camera);
    tabs.tab('display')?.focus({ preventScroll: true });
  }

  function makeControls(id: string) {
    const trigger = node('button', 'plane-trigger');
    trigger.type = 'button';
    trigger.dataset.trigId = id;
    trigger.setAttribute('aria-label', 'Настройки');
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', menu.id);
    trigger.setAttribute('aria-expanded', 'false');
    trigger.title = 'Настройки';
    trigger.innerHTML = ICONS.settings;
    trigger.addEventListener('click', () => open(id, trigger));

    const lock = node('button', 'plane-lock');
    lock.type = 'button';
    lock.dataset.trigId = id;
    lock.addEventListener('click', () => {
      const circle = editableCircle(id);
      if (!circle) return;
      const next = { ...circle };
      if (circle.locked) delete next.locked;
      else next.locked = true;
      replace(circle, next);
    });

    const angleBtn = node('button', 'plane-graph-trigger trig-angle-trigger');
    angleBtn.type = 'button';
    angleBtn.dataset.trigId = id;
    angleBtn.title = 'Управление углом';
    angleBtn.setAttribute('aria-label', 'Управление углом');
    angleBtn.setAttribute('aria-haspopup', 'dialog');
    angleBtn.setAttribute('aria-controls', 'trig-circle-control');
    angleBtn.setAttribute('aria-expanded', 'false');
    angleBtn.innerHTML = ICONS.trigAngle;
    angleBtn.addEventListener('click', () => controlPanel.open(id, angleBtn));

    layer.append(lock, trigger, angleBtn);
    return { trigger, lock, angleBtn };
  }

  function layout(cam: Camera): void {
    if (pageId !== state.pageId || projectId !== state.project.id) {
      close(false, true);
      pageId = state.pageId;
      projectId = state.project.id;
      elements = undefined;
    }
    if (elements !== state.board.elements) {
      elements = state.board.elements;
      circles = elements.filter((el): el is TrigonometricCircleEl => el.type === 'trigonometricCircle');
    }

    const visible = new Set<string>();
    const width = wrap.clientWidth;
    const height = wrap.clientHeight;
    if (state.view === 'board' && canEdit() && canManageTrigCircle()) {
      for (const circle of circles) {
        const left = (circle.x - cam.x) * cam.zoom;
        const top = (circle.y - cam.y) * cam.zoom;
        const right = left + circle.w * cam.zoom;
        const bottom = top + circle.h * cam.zoom;
        if (right < 0 || left >= width || bottom < 0 || top >= height) continue;

        const groupCtrls = controls.get(circle.id) ?? makeControls(circle.id);
        controls.set(circle.id, groupCtrls);
        const { trigger, lock, angleBtn } = groupCtrls;
        visible.add(circle.id);

        const size = touch.matches ? 40 : 32;
        const x = Math.max(size + 12, Math.min(width - size - 8, right - size - 8));
        const y = Math.max(8, Math.min(height - 2 * size - 12, top + 8));
        trigger.style.translate = `${x}px ${y}px`;
        lock.style.translate = `${x - size - 4}px ${y}px`;

        const lockLabel = circle.locked ? 'Разблокировать' : 'Заблокировать';
        if (lock.getAttribute('aria-label') !== lockLabel) {
          setButtonTip(lock, lockLabel);
          lock.innerHTML = circle.locked ? CLOSED_LOCK : OPEN_LOCK;
        }

        const bottomY = Math.min(height - size - 8, Math.max(y + size + 4, bottom - size - 8));
        const angleX = Math.max(8, Math.min(width - size - 8, right - size - 8));
        angleBtn.style.translate = `${angleX}px ${bottomY}px`;

        const hovered =
          !!pointer &&
          (pointer.trigId === circle.id ||
            (pointer.x >= left && pointer.x <= right && pointer.y >= top && pointer.y <= bottom));
        const selected = state.selection.has(circle.id);
        const panelOpen = (openId === circle.id && menuShown(menu)) || controlPanel.isOpenFor(circle.id);
        const shown = hovered || selected || panelOpen;
        const lockShown = shown || !!circle.locked;

        showControl(trigger, shown);
        showControl(lock, lockShown);
        showControl(angleBtn, shown);
      }
    }

    for (const [id, { trigger, lock, angleBtn }] of controls) {
      if (visible.has(id)) continue;
      if (anchor === trigger) close(false, true);
      trigger.remove();
      lock.remove();
      angleBtn.remove();
      controls.delete(id);
    }

    controlPanel.refresh(cam);
    if (openId) {
      syncControls();
      positionMenu();
    }
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!anchor || !(event.target instanceof Node)) return;
      if (menu.contains(event.target) || anchor.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest('.ss-menu')) return;
      close(false);
    },
    { capture: true },
  );
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') event.stopPropagation();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !anchor) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  onChange(() => {
    if (openId) syncControls();
    controlPanel.refresh(state.camera);
  });
  onTrigPlaybackChange(() => {
    controlPanel.refresh(state.camera);
  });
  onBoardFrame(layout);

  wrap.addEventListener('pointermove', (event) => {
    const bounds = wrap.getBoundingClientRect();
    const control =
      event.target instanceof Element ? event.target.closest<HTMLElement>('.trig-controls [data-trig-id]') : null;
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top, trigId: control?.dataset.trigId };
    layout(state.camera);
  });
  wrap.addEventListener('pointerleave', () => {
    pointer = undefined;
    layout(state.camera);
  });
}
