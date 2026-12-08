import { ICONS } from './icons';
import { parseAngleExpression } from './math/angle-expression';
import { claimMenu, closeMenu, menuShown, openMenu, releaseMenu } from './menu-motion';
import { createNumberInput } from './number-input';
import { attachOverlayScroll } from './overlay-scroll';
import { mathPicture } from './renderer';
import { createSegmented } from './segmented';
import { createSpoiler } from './spoiler';
import { createSpringSelect } from './spring-select';
import { canManageTrigCircle, pushHistory, replaceElements, state } from './state';
import { createToggleSwitch, setToggleChecked } from './toggle-switch';
import { TRIG_LIMITS, trigCircleAnimationOf } from './trigonometric-circle';
import {
  QUICK_ANGLES,
  clampTrigAngle,
  evaluateTrigValues,
  exactTwelfths,
  formatAngleDisplay,
  formatExactRadian,
  snapAngleToSignificant,
  type TrigFuncName,
  type TrigValueResult,
} from './trigonometric-circle-math';
import {
  finishTrigAngleDrag,
  setTrigAngleLive,
  stopTrigPlayback,
  toggleTrigPlayback,
  trigPlaybackMotion,
  trigPlaybackSnapshot,
  updateTrigAnimationOptions,
} from './trigonometric-circle-playback';
import type {
  Camera,
  TrigonometricCircleAnimation,
  TrigonometricCircleEl,
  TrigonometricCircleSettings,
  TrigonometricCircleUnit,
} from './types';

const MENU = 'trigCircleControl';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function setTip(el: HTMLElement, label: string): void {
  if (el.dataset.tip !== undefined) el.dataset.tip = label;
  else el.title = label;
  el.setAttribute('aria-label', label);
}

function formatInputAngle(rad: number, unit: TrigonometricCircleUnit): string {
  const k = exactTwelfths(rad);
  if (unit === 'deg') {
    if (k !== null) return String(k * 15).replace(/^-/, '−');
    const deg = Math.round(((rad * 180) / Math.PI) * 10) / 10;
    return String(Math.abs(deg) < 1e-9 ? 0 : deg)
      .replace('.', ',')
      .replace(/^-/, '−');
  }
  if (k !== null) return formatExactRadian(k).plain;
  const rounded = Math.round(rad * 1000) / 1000;
  return String(Math.abs(rounded) < 1e-9 ? 0 : rounded)
    .replace('.', ',')
    .replace(/^-/, '−');
}

function renderValueNode(
  host: HTMLElement,
  res: TrigValueResult | null,
  fallbackText: string,
  color = '#1f2329',
): void {
  if (!res) {
    host.dataset.mathKey = '';
    host.textContent = fallbackText;
    return;
  }
  if (res.kind === 'undefined') {
    host.dataset.mathKey = '';
    host.textContent = res.plain;
    return;
  }
  if (res.kind !== 'exact') {
    host.dataset.mathKey = '';
    host.textContent = res.plain;
    return;
  }
  if (host.dataset.mathKey === res.latex && host.firstElementChild) return;
  host.dataset.mathKey = res.latex;
  const pic = mathPicture(res.latex, color);
  if (pic.ready) {
    const img = pic.ready.image.cloneNode() as HTMLImageElement;
    img.className = 'trig-math-img';
    img.alt = res.plain;
    img.draggable = false;
    host.replaceChildren(img);
    return;
  }
  host.textContent = res.plain;
  const expected = res.latex;
  void pic.promise.then((ready) => {
    if (!host.isConnected || host.dataset.mathKey !== expected) return;
    const img = ready.image.cloneNode() as HTMLImageElement;
    img.className = 'trig-math-img';
    img.alt = res.plain;
    img.draggable = false;
    host.replaceChildren(img);
  });
}

export function createTrigControlPanel(
  canvas: HTMLCanvasElement,
  canEdit: () => boolean,
  onVisibilityChange: () => void,
) {
  const wrap = canvas.parentElement!;
  const panel = node('section', 'popup-menu coordinate-plane-menu trig-control-panel');
  panel.id = 'trig-circle-control';
  panel.hidden = panel.inert = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'trig-control-title');
  wrap.append(panel);

  const scroller = node('div', 'trig-panel-scroll');
  const body = node('div', 'trig-control-body');
  scroller.append(body);

  let anchor: HTMLButtonElement | undefined;
  let openId: string | undefined;
  let pageId = state.pageId;
  let projectId = state.project.id;
  let sliderDragging = false;
  let sliderBounds = { minDeg: 0, maxDeg: 360 };
  let angleDirty = false;
  let startDirty = false;
  let endDirty = false;

  function editableCircle(id: string): TrigonometricCircleEl | undefined {
    if (pageId !== state.pageId || projectId !== state.project.id || !canEdit() || !canManageTrigCircle()) return;
    return state.board.elements.find(
      (el): el is TrigonometricCircleEl => el.type === 'trigonometricCircle' && el.id === id,
    );
  }

  function current(): TrigonometricCircleEl | undefined {
    return openId ? editableCircle(openId) : undefined;
  }

  function currentLive(): TrigonometricCircleEl | undefined {
    const base = current();
    return base ? trigPlaybackSnapshot(base, state.pageId) : undefined;
  }

  function updateSettings(patch: Partial<TrigonometricCircleSettings>): void {
    const base = current();
    if (!base) return;
    const nextSettings = { ...base.settings, ...patch };
    pushHistory(state.board.elements);
    replaceElements(
      state.board.elements.map((el) => (el === base ? { ...base, settings: nextSettings } : el)),
      base.id,
    );
    sync();
  }

  // Заголовок и переключатель единиц
  const header = node('header', 'trig-control-header');
  const title = node('h2', '', 'Управление углом');
  title.id = 'trig-control-title';
  const unitSwitch = createSegmented({
    options: [
      { value: 'deg', label: '°' },
      { value: 'rad', label: 'рад' },
    ],
    value: 'deg',
    label: 'Единицы измерения угла',
    onChange: (value) => updateSettings({ unit: value as TrigonometricCircleUnit }),
  });
  header.append(title, unitSwitch.el);

  // Текущий угол и ручной ввод выражения
  const angleRow = node('div', 'trig-angle-input-row');
  const angleSymbol = node('span', 'trig-alpha-label', 'α =');
  const angleInput = node('input', 'trig-expr-input') as HTMLInputElement;
  angleInput.type = 'text';
  angleInput.spellcheck = false;
  angleInput.autocomplete = 'off';
  angleInput.setAttribute('aria-label', 'Значение угла (поддерживаются числа и выражения с π)');
  const angleReadout = node('span', 'trig-angle-secondary');
  angleRow.append(angleSymbol, angleInput, angleReadout);

  const angleError = node('p', 'trig-control-error');
  angleError.setAttribute('aria-live', 'polite');
  angleError.hidden = true;

  function commitAngleInput(): void {
    const live = currentLive();
    const base = current();
    if (!live || !base) return;
    const parsed = parseAngleExpression(angleInput.value, live.settings.unit);
    if (!parsed.ok) {
      angleError.textContent = parsed.message;
      angleError.hidden = false;
      return;
    }
    angleError.hidden = true;
    angleDirty = false;
    setTrigAngleLive(base, parsed.radians, false);
    sync(true);
  }

  angleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitAngleInput();
      angleInput.blur();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      angleDirty = false;
      angleError.hidden = true;
      sync(true);
      angleInput.blur();
    }
  });
  angleInput.addEventListener('blur', () => {
    if (!openId || !angleDirty) return;
    commitAngleInput();
  });
  angleInput.addEventListener('input', () => {
    angleDirty = true;
    angleError.hidden = true;
  });

  // Ползунок угла
  const sliderRow = node('div', 'trig-slider-row');
  const sliderMinLabel = node('span', 'trig-slider-bound', '0°');
  const sliderMaxLabel = node('span', 'trig-slider-bound', '360°');
  const slider = node('input', 'trig-angle-slider') as HTMLInputElement;
  slider.type = 'range';
  slider.min = '0';
  slider.max = '360';
  slider.step = '0.5';
  slider.value = '30';
  slider.setAttribute('aria-label', 'Ползунок угла');
  sliderRow.append(sliderMinLabel, slider, sliderMaxLabel);

  slider.addEventListener('pointerdown', () => {
    sliderDragging = true;
  });
  slider.addEventListener('input', () => {
    const base = current();
    if (!base) return;
    const deg = Number(slider.value);
    if (!Number.isFinite(deg)) return;
    let rad = (deg * Math.PI) / 180;
    if (base.settings.snapToSignificant) {
      rad = snapAngleToSignificant(rad, (3 * Math.PI) / 180).angle;
    }
    sliderDragging = true;
    setTrigAngleLive(base, clampTrigAngle(rad), true);
  });
  const endSliderDrag = () => {
    if (!sliderDragging) return;
    sliderDragging = false;
    const id = openId;
    if (id) finishTrigAngleDrag(state.pageId, id);
  };
  slider.addEventListener('change', endSliderDrag);
  slider.addEventListener('pointerup', endSliderDrag);
  slider.addEventListener('pointercancel', endSliderDrag);

  // Быстрый выбор стандартных углов
  const quickSection = node('div', 'trig-quick-section');
  const quickHeader = node('div', 'trig-section-head');
  quickHeader.append(node('span', 'trig-section-title', 'Стандартные углы'));
  const quickGrid = node('div', 'trig-quick-grid');
  quickGrid.setAttribute('role', 'group');
  quickGrid.setAttribute('aria-label', 'Быстрый выбор стандартных углов');

  const quickButtons = QUICK_ANGLES.map((entry) => {
    const btn = node('button', 'trig-quick-btn');
    btn.type = 'button';
    btn.textContent = `${entry.deg}°`;
    btn.addEventListener('click', () => {
      const base = current();
      if (!base) return;
      angleError.hidden = true;
      setTrigAngleLive(base, entry.rad, false);
      sync(true);
    });
    quickGrid.append(btn);
    return { entry, btn };
  });
  quickSection.append(quickHeader, quickGrid);

  // Функции sin, cos, tg, ctg
  const funcsSection = node('div', 'trig-funcs-section');
  funcsSection.append(node('span', 'trig-section-title', 'Тригонометрические функции'));
  const funcsList = node('div', 'trig-funcs-list');
  const funcDefs: readonly {
    key: 'showSin' | 'showCos' | 'showTg' | 'showCtg';
    name: TrigFuncName;
    label: string;
    colorKey: 'sinColor' | 'cosColor' | 'tgColor' | 'ctgColor';
    fallbackColor: string;
  }[] = [
    { key: 'showSin', name: 'sin', label: 'sin α', colorKey: 'sinColor', fallbackColor: '#b33468' },
    { key: 'showCos', name: 'cos', label: 'cos α', colorKey: 'cosColor', fallbackColor: '#147959' },
    { key: 'showTg', name: 'tg', label: 'tg α', colorKey: 'tgColor', fallbackColor: '#a65308' },
    { key: 'showCtg', name: 'ctg', label: 'ctg α', colorKey: 'ctgColor', fallbackColor: '#7047a8' },
  ];

  const funcRows = funcDefs.map((def) => {
    const row = node('div', 'trig-func-row');
    const toggle = createToggleSwitch({
      label: def.label,
      checked: false,
      className: 'grid-switch trig-func-switch',
      onChange: (checked) => updateSettings({ [def.key]: checked }),
    });
    const input = toggle.querySelector('input')!;
    const dot = node('span', 'trig-func-dot');
    dot.style.backgroundColor = def.fallbackColor;
    toggle.prepend(dot);
    const val = node('span', 'trig-func-value');
    row.append(toggle, val);
    funcsList.append(row);
    return { def, row, input, dot, val };
  });
  funcsSection.append(funcsList);

  // Блок анимации
  const animSection = node('div', 'trig-anim-section');
  const animControlsRow = node('div', 'trig-anim-controls');
  const playBtn = node('button', 'trig-anim-btn trig-anim-play');
  playBtn.type = 'button';
  const playIcon = node('span', 'trig-anim-icon');
  const playLabel = node('span', '', 'Анимация');
  playIcon.innerHTML = ICONS.play;
  playBtn.append(playIcon, playLabel);
  playBtn.addEventListener('click', () => {
    const base = current();
    if (base) toggleTrigPlayback(base);
  });

  const stopBtn = node('button', 'plane-graph-icon trig-anim-stop');
  stopBtn.type = 'button';
  stopBtn.innerHTML = ICONS.stop;
  stopBtn.title = 'Остановить анимацию';
  stopBtn.setAttribute('aria-label', 'Остановить анимацию');
  stopBtn.disabled = true;
  stopBtn.addEventListener('click', () => {
    const base = current();
    if (base) stopTrigPlayback(base);
  });
  animControlsRow.append(playBtn, stopBtn);

  // Настройки анимации в спойлере
  const animFields = node('div', 'trig-anim-fields');
  const animErr = node('p', 'trig-control-error');
  animErr.setAttribute('aria-live', 'polite');
  animErr.hidden = true;

  const startInput = node('input', 'trig-expr-input trig-expr-compact') as HTMLInputElement;
  startInput.type = 'text';
  startInput.setAttribute('aria-label', 'Начальный угол анимации');
  const endInput = node('input', 'trig-expr-input trig-expr-compact') as HTMLInputElement;
  endInput.type = 'text';
  endInput.setAttribute('aria-label', 'Конечный угол анимации');

  const commitAnimBound = (which: 'start' | 'end', input: HTMLInputElement) => {
    const live = currentLive();
    const base = current();
    if (!live || !base) return;
    const parsed = parseAngleExpression(input.value, live.settings.unit);
    if (!parsed.ok) {
      animErr.textContent = parsed.message;
      animErr.hidden = false;
      return;
    }
    if (which === 'start') startDirty = false;
    else endDirty = false;
    animErr.hidden = true;
    updateTrigAnimationOptions(base, { [which]: parsed.radians });
  };
  for (const [which, inp] of [
    ['start', startInput],
    ['end', endInput],
  ] as const) {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitAnimBound(which, inp);
        inp.blur();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        if (which === 'start') startDirty = false;
        else endDirty = false;
        animErr.hidden = true;
        sync(true);
        inp.blur();
      }
    });
    inp.addEventListener('blur', () => {
      const dirty = which === 'start' ? startDirty : endDirty;
      if (openId && dirty) commitAnimBound(which, inp);
    });
    inp.addEventListener('input', () => {
      if (which === 'start') startDirty = true;
      else endDirty = true;
      animErr.hidden = true;
    });
  }

  const startField = node('div', 'plane-number');
  startField.append(node('span', '', 'Начало'), startInput);
  const endField = node('div', 'plane-number');
  endField.append(node('span', '', 'Конец'), endInput);
  const boundsPair = node('div', 'plane-settings-pair');
  boundsPair.append(startField, endField);

  const durationInput = createNumberInput({
    value: 8,
    min: TRIG_LIMITS.animation.duration[0],
    max: TRIG_LIMITS.animation.duration[1],
    step: 0.5,
    precision: 1,
    label: 'Время прохода, с',
    onChange: (value) => {
      const base = current();
      if (base) updateTrigAnimationOptions(base, { duration: value });
    },
  });
  const durationRow = node('div', 'plane-number');
  durationRow.append(node('span', '', 'Время, с'), durationInput.el);

  const speedSelect = createSpringSelect({
    className: 'plane-menu-button plane-parameter-mode',
    label: 'Скорость',
    options: TRIG_LIMITS.animation.speeds.map((s) => ({ value: String(s), label: `${s}x` })),
    value: '1',
    onChange: (value) => {
      const base = current();
      if (base) updateTrigAnimationOptions(base, { speed: Number(value) });
    },
  });
  const speedRow = node('div', 'plane-number');
  speedRow.append(node('span', '', 'Скорость'), speedSelect.el);

  const animPair1 = node('div', 'plane-settings-pair');
  animPair1.append(durationRow, speedRow);

  const directionSwitch = createSegmented({
    options: [
      { value: 'ccw', label: 'Против часовой' },
      { value: 'cw', label: 'По часовой' },
    ],
    value: 'ccw',
    label: 'Направление движения',
    onChange: (value) => {
      const base = current();
      if (base) updateTrigAnimationOptions(base, { direction: value as TrigonometricCircleAnimation['direction'] });
    },
  });
  const dirRow = node('div', 'trig-anim-row');
  dirRow.append(node('span', 'trig-field-label', 'Направление'), directionSwitch.el);

  const modeSelect = createSpringSelect({
    className: 'plane-menu-button plane-parameter-mode',
    label: 'Режим повторения',
    options: [
      { value: 'once', label: 'Однократно' },
      { value: 'loop', label: 'По кругу' },
      { value: 'alternate', label: 'Туда и обратно' },
    ],
    value: 'loop',
    onChange: (value) => {
      const base = current();
      if (base) updateTrigAnimationOptions(base, { mode: value as TrigonometricCircleAnimation['mode'] });
    },
  });
  const modeRow = node('div', 'plane-number');
  modeRow.append(node('span', '', 'Повтор'), modeSelect.el);

  const stepSelect = createSpringSelect({
    className: 'plane-menu-button plane-parameter-mode',
    label: 'Шаг воспроизведения',
    options: [
      { value: '0', label: 'Плавно' },
      { value: String(Math.PI / 12), label: '15° (π/12)' },
      { value: String(Math.PI / 6), label: '30° (π/6)' },
      { value: String(Math.PI / 4), label: '45° (π/4)' },
      { value: String(Math.PI / 2), label: '90° (π/2)' },
    ],
    value: '0',
    onChange: (value) => {
      const base = current();
      if (base) updateTrigAnimationOptions(base, { step: Number(value) });
    },
  });
  const stepRow = node('div', 'plane-number');
  stepRow.append(node('span', '', 'Шаг'), stepSelect.el);

  const animPair2 = node('div', 'plane-settings-pair');
  animPair2.append(modeRow, stepRow);

  animFields.append(boundsPair, animPair1, dirRow, animPair2, animErr);
  let panelScroll: ReturnType<typeof attachOverlayScroll> | undefined;
  const animSpoiler = createSpoiler({
    className: 'trig-anim-spoiler',
    summary: 'Настройки анимации',
    content: animFields,
    onToggle: () => {
      positionPanel();
      panelScroll?.sync();
    },
  });
  animSection.append(animControlsRow, animSpoiler);

  body.append(header, angleRow, angleError, sliderRow, quickSection, funcsSection, animSection);
  panel.append(scroller);
  panelScroll = attachOverlayScroll(scroller, { axis: 'y', host: panel });

  function updateSliderWindow(deg: number, unit: TrigonometricCircleUnit): void {
    if (!sliderDragging) {
      const turn = Math.floor(deg / 360);
      const minDeg = turn === 0 ? 0 : turn * 360;
      const maxDeg = minDeg + 360;
      if (sliderBounds.minDeg !== minDeg || sliderBounds.maxDeg !== maxDeg) {
        sliderBounds = { minDeg, maxDeg };
        slider.min = String(minDeg);
        slider.max = String(maxDeg);
        if (unit === 'deg') {
          sliderMinLabel.textContent = `${minDeg}°`;
          sliderMaxLabel.textContent = `${maxDeg}°`;
        } else {
          sliderMinLabel.textContent = formatExactRadian(Math.round((minDeg / 180) * 12)).plain;
          sliderMaxLabel.textContent = formatExactRadian(Math.round((maxDeg / 180) * 12)).plain;
        }
      } else {
        sliderMinLabel.textContent =
          unit === 'deg' ? `${minDeg}°` : formatExactRadian(Math.round((minDeg / 180) * 12)).plain;
        sliderMaxLabel.textContent =
          unit === 'deg' ? `${maxDeg}°` : formatExactRadian(Math.round((maxDeg / 180) * 12)).plain;
      }
    }
    const clampedDeg = Math.max(Number(slider.min), Math.min(Number(slider.max), deg));
    slider.value = String(Math.round(clampedDeg * 2) / 2);
  }

  function sync(force = false): void {
    const base = current();
    const live = currentLive();
    if (!base || !live) {
      close(false, true);
      return;
    }
    const s = live.settings;
    const anim = trigCircleAnimationOf(live);
    unitSwitch.setValue(s.unit);

    const deg = (live.angle * 180) / Math.PI;
    updateSliderWindow(deg, s.unit);

    if (force || document.activeElement !== angleInput) {
      angleInput.value = formatInputAngle(live.angle, s.unit);
      angleDirty = false;
    }
    const angleDisp = formatAngleDisplay(live.angle, s.unit);
    angleReadout.textContent = s.unit === 'deg' ? angleDisp.radText : angleDisp.degText;

    for (const { entry, btn } of quickButtons) {
      btn.textContent = s.unit === 'deg' ? `${entry.deg}°` : entry.radPlain;
      const diff = Math.abs((live.angle % (2 * Math.PI)) - entry.rad);
      const isActive =
        (entry.deg === 360 && Math.abs(live.angle - 2 * Math.PI) < 1e-6) ||
        (entry.deg < 360 && Math.abs(live.angle - entry.rad) < 1e-6) ||
        (entry.deg > 0 && entry.deg < 360 && Math.abs(diff) < 1e-6);
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }

    const evals = evaluateTrigValues(live.angle, s.valueFormat);
    for (const { def, input, dot, val } of funcRows) {
      const checked = s[def.key];
      setToggleChecked(input, checked, !panel.hidden);
      dot.style.backgroundColor = s[def.colorKey] ?? def.fallbackColor;
      if (s.valueFormat === 'hidden') {
        val.classList.add('muted');
        renderValueNode(val, null, 'Скрыто');
      } else {
        val.classList.remove('muted');
        renderValueNode(val, evals[def.name], '');
      }
    }

    const motion = trigPlaybackMotion(base);
    const isPlaying = motion === 'playing';
    const isPaused = motion === 'paused';
    playIcon.innerHTML = isPlaying ? ICONS.pause : ICONS.play;
    playLabel.textContent = isPlaying ? 'Пауза' : isPaused ? 'Продолжить' : 'Запустить';
    setTip(playBtn, isPlaying ? 'Приостановить анимацию' : isPaused ? 'Продолжить анимацию' : 'Запустить анимацию');
    stopBtn.disabled = !isPlaying && !isPaused;

    if (force || document.activeElement !== startInput) {
      startInput.value = formatInputAngle(anim.start, s.unit);
      startDirty = false;
    }
    if (force || document.activeElement !== endInput) {
      endInput.value = formatInputAngle(anim.end, s.unit);
      endDirty = false;
    }
    if (document.activeElement !== durationInput.input) {
      durationInput.setValue(anim.duration, true);
    }
    speedSelect.setValue(String(anim.speed ?? 1));
    directionSwitch.setValue(anim.direction);
    modeSelect.setValue(anim.mode);
    const stepMatch = TRIG_LIMITS.animation.step
      ? [0, Math.PI / 12, Math.PI / 6, Math.PI / 4, Math.PI / 2].find((v) => Math.abs(v - anim.step) < 1e-4)
      : undefined;
    if (stepMatch !== undefined) stepSelect.setValue(String(stepMatch));
  }

  function positionPanel(): void {
    if (!anchor || panel.hidden) return;
    const width = wrap.clientWidth;
    const height = wrap.clientHeight;
    const pane = wrap.getBoundingClientRect();
    const circle = current();
    const b = anchor.getBoundingClientRect();
    const margin = 8;
    const gap = 8;
    const circleRight = circle ? (circle.x + circle.w - state.camera.x) * state.camera.zoom : b.right - pane.left;
    const circleTop = circle ? (circle.y - state.camera.y) * state.camera.zoom : b.top - pane.top;

    // Преимущественно справа от объекта ТО, если позволяет место
    if (circleRight + gap + panel.offsetWidth <= width - margin) {
      panel.style.left = `${Math.max(margin, circleRight + gap)}px`;
      panel.style.maxHeight = `${height - margin * 2}px`;
      panel.style.top = `${Math.max(margin, Math.min(circleTop, height - panel.offsetHeight - margin))}px`;
    } else {
      const circleLeft = circle ? (circle.x - state.camera.x) * state.camera.zoom : b.left - pane.left;
      if (circleLeft - gap - panel.offsetWidth >= margin) {
        panel.style.left = `${circleLeft - gap - panel.offsetWidth}px`;
        panel.style.maxHeight = `${height - margin * 2}px`;
        panel.style.top = `${Math.max(margin, Math.min(circleTop, height - panel.offsetHeight - margin))}px`;
      } else {
        const left = Math.max(
          margin,
          Math.min(b.right - pane.left - panel.offsetWidth, width - panel.offsetWidth - margin),
        );
        const above = b.top - pane.top - gap;
        const below = b.bottom - pane.top + gap;
        const belowSpace = height - below - margin;
        const useAbove = above >= 220 || above > belowSpace;
        panel.style.left = `${left}px`;
        panel.style.maxHeight = `${Math.max(80, useAbove ? above - margin : belowSpace)}px`;
        if (useAbove) {
          panel.style.top = `${Math.max(margin, above - panel.offsetHeight)}px`;
        } else {
          panel.style.top = `${below}px`;
        }
      }
    }
    panelScroll?.sync();
  }

  function close(focus: boolean, immediate = !focus): void {
    if (!anchor) return;
    const trigger = anchor;
    anchor = openId = undefined;
    trigger.setAttribute('aria-expanded', 'false');
    panel.inert = true;
    releaseMenu(MENU);
    closeMenu(panel, immediate);
    onVisibilityChange();
    if (focus) (trigger.inert ? canvas : trigger).focus({ preventScroll: true });
  }

  function open(id: string, trigger: HTMLButtonElement): void {
    if (openId === id && menuShown(panel)) {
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
    claimMenu(MENU, () => close(false));
    trigger.setAttribute('aria-expanded', 'true');
    panel.inert = false;
    angleError.hidden = true;
    animErr.hidden = true;
    sync(true);
    openMenu(panel, { from: trigger, place: positionPanel });
    panelScroll?.sync();
    onVisibilityChange();
    angleInput.focus({ preventScroll: true });
  }

  function refresh(cam: Camera): void {
    void cam;
    if (pageId !== state.pageId || projectId !== state.project.id) {
      close(false, true);
      pageId = state.pageId;
      projectId = state.project.id;
    }
    if (openId) {
      sync();
      positionPanel();
    }
  }

  function isOpenFor(id: string): boolean {
    return openId === id && menuShown(panel);
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!anchor || !(event.target instanceof Node)) return;
      if (panel.contains(event.target) || anchor.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest('.ss-menu')) return;
      close(false);
    },
    { capture: true },
  );
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') event.stopPropagation();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !anchor) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });

  return { open, close, refresh, isOpenFor, sync };
}
