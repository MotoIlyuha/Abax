import { fromPlane } from './coordinate-plane-content';
import { graphFromFormula } from './coordinate-plane-formula';
import { loadCustomColors, saveCustomColors, persistStyle } from './board-preferences';
import { BOARD_FONTS, fontFamily } from './text-layout-style';
import { createSpringSelect, type SpringSelect } from './spring-select';
import { tableLayout } from './tables/geometry';
import { tableUI, type TableColorField } from './tables/ui';
import { startCrop } from './crop';
import type {
  Element,
  ImageEl,
  LineCap,
  LineCurve,
  LineDash,
  StikyNoteEl,
  ShapeEl,
  TaskEl,
  TextLayoutStyle,
  TextAlign,
  TextEl,
  TextVAlign,
  ToolId,
  ToolbarPos,
} from './types';
import { LINE_CAPS, LINE_CURVES, LINE_DASHES, isLineShape, lineCapOf, lineCurveOf, lineDashOf } from './line';
import { S, motionEnabled, reduceMotion, register, step, tune, uiAnimOff, wake, type Spring } from './motion';
import { createValueCounter } from './value-counter';
import { buildDropSlider } from './width-slider';
import { createTabPill, type TabPill } from './tab-pill';
import { closeMenu, menuShown, openMenu, settleMenu } from './menu-motion';
import {
  state,
  update,
  setTool,
  presetKind,
  setStyleColor,
  setStyleWidth,
  setStyleOpacity,
  setLineStyle,
  swapLineCaps,
  pickTool,
  colorElement,
  addElement,
  replaceElements,
  pushHistory,
  uid,
  applyStyleToSelection,
  setSelection,
  groupSelected,
  ungroupSelected,
  bringForward,
  sendBackward,
  moveSelectionLayer,
  selectionLayerOrder,
  pinSelectionLayer,
  deleteSelected,
  setSolidSides,
  removeImageFrames,
  removeShapeBorders,
  selectInserted,
  opacityField,
  OPACITY_MIN,
  canCopyCurrentBoard,
  canManagePlaneGraphs,
  canManageTrigCircle,
} from './state';
import { formatRange, remapRuns, styledSegments, TEXT_FLAGS, type TextFlag } from './text-runs';
import { RichTextEditor } from './rich-text-editor';
import type { StylePatch } from './state';
import { mathPicture, requestRender } from './renderer';
import { SIDES_MAX, SIDES_MIN, solidSides } from './solid';
import {
  filterPoolIds,
  formatSelectionCount,
  groupSelectionByType,
  selectionCapabilities,
  supportsBorderRemoval,
  supportsCornerRadius,
  supportsStyleOpacity,
  supportsStyleWidth,
  toggleFilterType,
  type SelectionFilterGroup,
  type SelectionFilterType,
} from './selection-filter';
import {
  elementAABB,
  hitTest,
  imageFrame,
  parseTextSize,
  shapeCaption,
  shapeHoldsText,
  stepTextSize,
  STIKY_NOTE_W,
  STIKY_NOTE_H,
  STIKY_NOTE_PAD,
  STIKY_NOTE_FONT,
  STIKY_NOTE_TEXT_COLOR,
  SHAPE_TEXT_LH,
  TEXT_SIZE,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  TEXT_SIZES,
} from './geom';
import type { MathEl } from './types';
import { editHandwrittenMath } from './math/input';
import { editKeyboardMath } from './math/keyboard';
import { canTouchElement } from './state';
import { collabActive } from './collab';
import { type ToolbarGroup, toolDef, toolTip } from './toolbar';
import { createToolbarGroupGrid } from './toolbar-group-grid';
import { createToolbarPresets, styleIndicator, WIDTH_MIN, WIDTH_MAX } from './toolbar-presets';
import { bindSeriesHold, setStickyTool, supportsSeries } from './sticky-tool';
import { createPanelGrip, placeFloatingPanel } from './panel-grip';
import {
  DEFAULT_BAR_SELECTORS,
  collectBarObstacles,
  placeRectAvoidingObstacles,
  viewportRect,
} from './floating-bounds';
import { canDropTool } from './tool-drop';
import { settingsDialogOpen } from './settings-dialog';
import { macKeys } from './hotkeys';
import { showToast } from './about';
import { buildCustomColorPicker } from './color-picker';
import { setShown } from './collapse';
import { stretchCancel, stretchClose, stretchOpen } from './stretch';
import { morphLeave } from './morph-tooltip';
import { copyBoardLink, currentBoardLink } from './link-view-ui';
import { attachSelection, selectionAttachBlock } from './chat-attach';
import { chatAvailable, chatCanWrite, openChat } from './collab-chat';
import { isTeacher } from './task-overlay';
import {
  ALIGN_ICONS,
  FONT_ICON,
  ICONS,
  LINE_CURVE_ICONS,
  LINE_DASH_ICONS,
  LINE_SWAP_ICON,
  OPACITY_ICON,
  VALIGN_ICONS,
  WIDTH_ICON,
  lineCapIcon,
  svg,
} from './icons';

export interface ToolDropOptions {
  activate?: boolean;
  onStart?: () => void;
  stack?: HTMLButtonElement;
}

interface SelectionMenuHooks {
  toolbarGroup: (id: string) => ToolbarGroup | undefined;
  toolbarSide: () => ToolbarPos;
  copySelectionAsImage: () => Promise<void>;
  canEditBoard: () => boolean;
  editTaskElement: (element: TaskEl) => void;
  duplicateSelection: () => void;
  dropClickBlocked: () => boolean;
  pickUpStikyNote: (stack: HTMLButtonElement, color: string, event: MouseEvent) => void;
  startToolDrop: (tool: ToolId, event: PointerEvent, options?: ToolDropOptions) => void;
  refresh: () => void;
}

export function createSelectionMenus(hooks: SelectionMenuHooks) {
  const {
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
  } = hooks;

  /** Палитра как в Miro: строки — семейства оттенков, столбцы — светлый / яркий / тёмный / нейтральный. */
  const PALETTE = [
    '#fff6b6',
    '#ffdc4a',
    '#af7e04',
    '#ffffff',
    '#f8d3af',
    '#fe9f4d',
    '#9b4a08',
    '#e7e7e7',
    '#ffc6c6',
    '#ff6464',
    '#bd0a0a',
    '#b0b0b0',
    '#adf0c7',
    '#2dc75c',
    '#067429',
    '#595959',
    '#c6dcff',
    '#659df2',
    '#305bab',
    '#1f2329',
    '#dedaff',
    '#8f7fee',
    '#6631d7',
    '#316f45',
    '#d3f0a2',
    '#5b4100',
    '#e4f9c1',
    '#fddaff',
  ];
  const STIKY_NOTE_PASTELS = [
    ['#ffe066', 'Жёлтый'],
    ['#ffd6a5', 'Оранжевый'],
    ['#ffd5d5', 'Розовый'],
    ['#d3f9d8', 'Салатовый'],
    ['#a9def9', 'Голубой'],
    ['#e4c1f9', 'Сиреневый'],
    ['#fde4cf', 'Персиковый'],
    ['#d8f3dc', 'Мятный'],
  ] as const;

  let styleColorTab: 'border' | 'fill' | 'text' = 'border';
  let textColorMode: 'text' | 'background' = 'text';

  function tableStyleSelection(source = panelOf('style')?.source) {
    return source === 'quick' ? tableUI?.table : null;
  }

  function tableColorField(): TableColorField {
    if (styleColorTab !== 'text') return styleColorTab;
    return textColorMode === 'background' ? 'background' : 'color';
  }

  function selectedTextStyles() {
    return selectedForStyle()
      .filter((e) => e.type === 'text' || e.type === 'stikyNote')
      .flatMap((e) => {
        if (e.type !== 'text' && e.type !== 'stikyNote') return [];
        return styledSegments(
          e.type === 'stikyNote' ? { ...e, color: STIKY_NOTE_TEXT_COLOR } : e,
          0,
          e.text.length,
        ).map((x) => x.style);
      });
  }

  function backgroundColor(): string {
    if (tableStyleSelection()) return tableUI.rangeColor('background');
    const styles = textColorEditor()?.styles() ?? selectedTextStyles();
    return styles.length && styles.every((x) => x.background === styles[0].background) ? styles[0].background : '';
  }

  function backgroundOpacity(color: string): number {
    return /^#[\da-f]{8}$/i.test(color) ? parseInt(color.slice(7), 16) / 255 : 1;
  }

  function backgroundWithOpacity(color: string, opacity: number): string {
    const base = color.slice(0, 7);
    if (!/^#[\da-f]{6}$/i.test(base)) return color;
    return opacity >= 1
      ? base
      : base +
          Math.round(opacity * 255)
            .toString(16)
            .padStart(2, '0');
  }

  function textColorEditor(): RichTextEditor | null {
    if (
      editing?.target === 'text' ||
      (editing?.target === 'stikyNote' && styleColorTab === 'text') ||
      (styleColorTab === 'text' && editing?.target === 'shape')
    )
      return editing.rich;
    return null;
  }

  function editedTextColor(): string | undefined {
    const styles = textColorEditor()?.styles();
    if (!styles) return undefined;
    const key = textColorMode === 'background' ? 'background' : 'color';
    const first = styles[0]?.[key];
    return styles.every((s) => s[key] === first) ? first : '';
  }

  function currentPanelColor(): string {
    if (tableStyleSelection()) return tableUI.rangeColor(tableColorField()).slice(0, 7);
    if (
      textColorMode === 'background' &&
      (textColorEditor() ||
        selectedForStyle().some((e) => e.type === 'text' || (e.type === 'stikyNote' && styleColorTab === 'text')))
    ) {
      return backgroundColor().slice(0, 7);
    }
    if (styleColorTab === 'fill') {
      const shape = selectedForStyle().find((e): e is ShapeEl => e.type === 'shape' && e.shape !== 'line');
      return shape?.fill ?? '';
    }
    const selected = selectedForStyle();
    const sticky =
      selected.length && selected.every((e) => e.type === 'stikyNote') ? (selected[0] as StikyNoteEl) : undefined;
    if (sticky && styleColorTab === 'border') return sticky.color;
    if (sticky && styleColorTab === 'text' && !editing) {
      const styles = selectedTextStyles();
      return styles.length && styles.every((s) => s.color === styles[0].color) ? styles[0].color : '';
    }
    return editedTextColor() ?? state.style.color;
  }

  /** Выбор цвета: применяется к выделению (если есть) и становится текущим. */
  function chooseColor(c: string): void {
    if (textColorMode === 'background' && c) c = backgroundWithOpacity(c, backgroundOpacity(backgroundColor()));
    if (tableStyleSelection()) {
      tableUI.setRangeColor(tableColorField(), c);
      syncStylePanelSelection();
      return;
    }
    if (styleColorTab === 'fill') {
      applyStyleToSelection({ fill: c });
      const sp = panelOf('style');
      if (sp) {
        updateSwatchActive(sp.el, c);
      }
      refresh();
      return;
    }
    const rich = textColorEditor();
    if (rich) {
      if (editedTextColor() !== c)
        rich.format(
          textColorMode === 'background' ? 'background' : 'color',
          c,
          textColorMode === 'background' || styleColorTab === 'text' || editing?.target === 'stikyNote',
        );
      return;
    }
    const stickyTargets = selectedForStyle().filter((e): e is StikyNoteEl => e.type === 'stikyNote');
    if (stickyTargets.length && stickyTargets.length === state.selection.size && styleColorTab === 'border') {
      pushHistory(state.board.elements);
      replaceElements(
        state.board.elements.map((el) =>
          el.type === 'stikyNote' && state.selection.has(el.id) ? { ...el, color: c } : el,
        ),
      );
      const panel = panelOf('style');
      if (panel) updateSwatchActive(panel.el, c);
      refresh();
      return;
    }
    if (stickyTargets.length && stickyTargets.length === state.selection.size && styleColorTab === 'text') {
      pushHistory(state.board.elements);
      replaceElements(
        state.board.elements.map((el) =>
          el.type === 'stikyNote' && state.selection.has(el.id)
            ? {
                ...el,
                runs: formatRange(el, el.text.length, 0, el.text.length, {
                  [textColorMode === 'background' ? 'background' : 'color']: c,
                }),
              }
            : el,
        ),
      );
      const panel = panelOf('style');
      if (panel) updateSwatchActive(panel.el, c.slice(0, 7));
      refresh();
      return;
    }
    if (textColorMode === 'background') {
      const targets = textTargets();
      if (targets.length) {
        pushHistory(state.board.elements);
        replaceElements(
          state.board.elements.map((el) =>
            targets.some((t) => t.id === el.id) && (el.type === 'text' || el.type === 'shape')
              ? { ...el, runs: formatRange(el, el.text?.length ?? 0, 0, el.text?.length ?? 0, { background: c }) }
              : el,
          ),
        );
        refresh();
      }
      return;
    }
    if (state.selection.size > 0 && state.tool !== 'laser') applyStyleToSelection({ color: c });
    if (editing) syncLiveText();
    setStyleColor(c);
    persistStyle();
    // панель не пересобираем: живой HSV-пикер должен остаться на месте;
    // обновляем только активность свотчей
    const sp = panelOf('style');
    if (sp) {
      updateSwatchActive(sp.el, c);
      sp.el.style.setProperty('--ink', c); // дорожка прозрачности — к новому цвету
    }
    refresh();
  }

  /** Цвет, который текущая сессия пикера держит первым в «Моих цветах». */
  let pickerHead: string | null = null;

  /** Цвет из пикера: правит один и тот же свотч, а не плодит новый на каждое движение. */
  function choosePickedColor(c: string): void {
    const rest = loadCustomColors().filter((x) => x !== c && x !== pickerHead);
    pickerHead = PALETTE.includes(c) ? null : c;
    saveCustomColors(pickerHead ? [c, ...rest] : rest);
    renderCustomSwatches();
    chooseColor(c);
  }

  /** Подсвечивает текущий цвет в панели без её пересборки. */
  function updateSwatchActive(panel: HTMLElement, current: string): void {
    for (const btn of panel.querySelectorAll<HTMLButtonElement>('.ctx-swatch[data-c]')) {
      btn.classList.toggle('active', btn.dataset.c === current);
    }
  }

  /**
   * Выбор толщины: применяется к выделению (если есть) и становится текущей.
   * first — первое изменение за жест ползунка: в историю пишется один шаг на всё протягивание.
   */
  function chooseWidth(w: number, first = true): void {
    const clamped = Math.min(14, Math.max(0.5, Math.round(w * 2) / 2));
    if (state.selection.size > 0) applyStyleToSelection({ width: clamped }, first);
    setStyleWidth(clamped);
    persistStyle();
    refresh();
  }

  /** Выбор непрозрачности: к выделению (у картинок — к рамке) и как текущая. */
  function chooseOpacity(v: number, first: boolean): void {
    if (textColorMode === 'background') {
      const color = backgroundColor();
      if (!color) return;
      const next = backgroundWithOpacity(color, v);
      if (tableStyleSelection()) {
        tableUI.setRangeColor('background', next, first);
        return;
      }
      const rich = textColorEditor();
      if (rich) rich.format('background', next, true, first);
      else {
        const targets = textTargets();
        if (!targets.length) return;
        if (first) pushHistory(state.board.elements);
        replaceElements(
          state.board.elements.map((el) =>
            targets.some((t) => t.id === el.id) &&
            (el.type === 'text' || el.type === 'shape' || el.type === 'stikyNote')
              ? { ...el, runs: formatRange(el, el.text?.length ?? 0, 0, el.text?.length ?? 0, { background: next }) }
              : el,
          ),
        );
        refresh();
      }
      return;
    }
    if (styleColorTab === 'fill') {
      applyStyleToSelection({ fillOpacity: v }, first);
      return;
    }
    if (state.selection.size > 0) applyStyleToSelection({ opacity: v }, first);
    setStyleOpacity(v);
    persistStyle();
    refresh();
  }

  /** Скругление углов выделенных прямоугольников и картинок. */
  function chooseRadius(v: number, first: boolean): void {
    const table = tableStyleSelection();
    if (table) {
      if (tableUI.wholeTableSelected(table)) tableUI.write({ ...table, radius: v }, first);
      return;
    }
    applyStyleToSelection({ radius: v }, first);
  }

  // ----- Редактор текста и липких стикеров (in-place) -----

  interface Editing extends TextLayoutStyle {
    el: TextEl | StikyNoteEl | ShapeEl | null;
    at: { x: number; y: number } | null;
    /** shape — надпись внутри прямоугольника, эллипса или треугольника. */
    target: 'text' | 'stikyNote' | 'shape';
    field: HTMLElement;
    rich: RichTextEditor | null;
    size: number;
    align?: TextAlign;
    valign?: TextVAlign;
  }
  let editing: Editing | null = null;

  /** Набирают новый текст: элемента ещё нет, меню выделения правит черновик. */
  function editingNewText(): boolean {
    return !!editing && editing.target === 'text' && !editing.el;
  }

  /** Фокус ушёл в меню выделения или его панели (поле размера, цвет): ввод текста продолжается. */
  function insideTextMenus(t: EventTarget | null): boolean {
    return (
      t instanceof Node &&
      (quickMenuEl().contains(t) ||
        ctxLayerEl().contains(t) ||
        (t.nodeType === Node.ELEMENT_NODE && !!(t as HTMLElement).closest('.board-font-menu')))
    );
  }

  /**
   * append — набранный символ, с которого начали ввод надписи выделенной фигуры;
   * backspace — ввод начали с Backspace: последний символ надписи стирается.
   */
  function beginTextEdit(opts: {
    el?: TextEl | StikyNoteEl | ShapeEl;
    at?: { x: number; y: number };
    target?: 'text' | 'stikyNote';
    append?: string;
    backspace?: boolean;
  }): void {
    closeEditor(true);
    const el = opts.el ?? null;
    const target: Editing['target'] = el
      ? el.type === 'stikyNote'
        ? 'stikyNote'
        : el.type === 'shape'
          ? 'shape'
          : 'text'
      : (opts.target ?? 'text');
    const before = el?.text ?? '';
    const text = opts.backspace ? Array.from(before).slice(0, -1).join('') : before + (opts.append ?? '');
    const source = el ?? null;
    const changed = () => {
      syncLiveText();
      update();
    };
    const rich = new RichTextEditor(
      text,
      remapRuns(source?.runs, before, text),
      () => {
        const current = source && state.board.elements.find((item) => item.id === source.id);
        if (current?.type === 'text' || current?.type === 'shape') return current;
        if (source?.type === 'text' || source?.type === 'shape') return source;
        return { color: target === 'stikyNote' ? STIKY_NOTE_TEXT_COLOR : state.style.color };
      },
      changed,
    );
    const field: HTMLElement = rich.el;
    if (target === 'stikyNote') field.setAttribute('aria-label', 'Текст липкого стикера');
    if (target === 'shape') field.setAttribute('aria-label', 'Надпись фигуры');
    field.spellcheck = false;
    field.className = target === 'text' ? 'inplace-edit' : 'inplace-edit ' + target;
    if (target === 'shape' && el) state.hideTextId = el.id;
    else if (el) state.hideElId = el.id;
    if (el?.type === 'stikyNote') {
      state.liveStikyNote = { x: el.x, y: el.y, w: el.w, h: el.h, color: el.color };
    } else if (target === 'stikyNote' && opts.at) {
      state.liveStikyNote = {
        x: opts.at.x - STIKY_NOTE_W / 2,
        y: opts.at.y - STIKY_NOTE_H / 2,
        w: STIKY_NOTE_W,
        h: STIKY_NOTE_H,
        color: state.stikyNoteColor,
      };
      // сразу возвращаем выделение, чтобы случайные клики не плодили липкие стикеры
      if (state.tool === 'stikyNote') setTool('select');
    }
    if (target === 'text' && !el) {
      // новый текст сразу настраивают в меню выделения: оно — для него; инструмент — снова выделение
      if (state.selection.size > 0) setSelection([]);
      if (state.tool === 'text') setTool('select');
    } else if (el && !(state.selection.size === 1 && state.selection.has(el.id))) {
      // меню выделения при вводе — у правящегося элемента
      setSelection([el.id]);
    }
    document.getElementById('overlay')!.appendChild(field);
    editing = { el, at: opts.at ?? null, target, field, rich, size: TEXT_SIZE };
    positionEditor();
    changed();
    if (rich) rich.focus();
    field.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (rich && (e.ctrlKey || e.metaKey) && !e.altKey) {
        const flag = TEXT_SHORTCUTS[e.code];
        if (flag && !e.shiftKey) {
          e.preventDefault();
          toggleTextFlag(flag);
          return;
        }
        if (e.code === 'KeyZ' || e.code === 'KeyY') {
          e.preventDefault();
          rich.history(e.shiftKey || e.code === 'KeyY');
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeEditor(target === 'shape');
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        closeEditor(true);
      } else if (rich && e.key === 'Enter') {
        e.preventDefault();
        rich.insert('\n');
      }
    });
    field.addEventListener('blur', (e) => {
      if (!insideTextMenus(e.relatedTarget)) closeEditor(true);
    });
  }

  /** Правящийся элемент — актуальная версия с доски (её могли передвинуть, перекрасить, сменить кегль). */
  function editedEl<T extends TextEl | StikyNoteEl | ShapeEl>(e: Editing): T {
    const cur = state.board.elements.find((x) => x.id === e.el!.id);
    return (cur?.type === e.el!.type ? cur : e.el) as T;
  }

  /** Текст и начертание черновика поверх актуальных параметров элемента. */
  function draftText<T extends TextEl | ShapeEl>(el: T, rich: RichTextEditor, trim = false): T {
    const style = rich.style;
    let text = rich.text;
    let runs = style.runs;
    if (trim) {
      const clean = (pattern: RegExp) => {
        for (const match of [...text.matchAll(pattern)].reverse()) {
          const from = match.index,
            to = from + match[0].length;
          const next = text.slice(0, from) + text.slice(to);
          runs = remapRuns(runs, text, next, { from, to });
          text = next;
        }
      };
      clean(/[ \t]+$/gm);
      clean(/\s+$/g);
    }
    const next = { ...el, text, color: style.color };
    for (const key of TEXT_FLAGS) {
      if (style[key] || (style[key] === false && el.type === 'text' && el.id)) next[key] = style[key];
      else delete next[key];
    }
    if (runs) next.runs = runs;
    else delete next.runs;
    if (el.type === 'shape' && !text) delete (next as ShapeEl).text;
    return next;
  }

  function draftTextBlock(e: Editing, trim = false): TextEl {
    const base: TextEl = e.el
      ? editedEl<TextEl>(e)
      : {
          id: '',
          type: 'text',
          x: e.at!.x,
          y: e.at!.y - (e.size * 1.25) / 2,
          size: e.size,
          ...draftLayout(e),
          color: state.style.color,
          text: '',
          align: e.align,
          ...opacityField(state.style.opacity),
        };
    return draftText(base, e.rich!, trim);
  }

  /** Вводимый текст — в state.liveText: окно демонстрации рисует его вместо редактора. */
  function syncLiveText(): void {
    const e = editing;
    if (!e) {
      state.liveText = null;
      return;
    }
    if (e.target === 'shape') {
      state.liveText = { ...draftText(editedEl<ShapeEl>(e), e.rich!), id: '' };
    } else if (e.target === 'text') {
      state.liveText = draftTextBlock(e);
    } else if (e.el) {
      state.liveText = { ...editedEl<StikyNoteEl>(e), text: e.rich!.text, runs: e.rich!.style.runs };
    } else {
      const n = state.liveStikyNote;
      state.liveText = n
        ? {
            id: '',
            type: 'stikyNote',
            ...n,
            text: e.rich!.text,
            runs: e.rich!.style.runs,
            align: e.align,
            valign: e.valign,
            ...draftLayout(e),
          }
        : null;
    }
  }

  function draftLayout(e: Editing): TextLayoutStyle {
    return {
      ...(e.font && { font: e.font }),
      ...(e.vertical && { vertical: true }),
      ...(e.list && { list: e.list }),
    };
  }

  function positionEditor(): void {
    const e = editing;
    if (!e) return;
    const cam = state.camera;
    const z = cam.zoom;
    const ta = e.field;
    const layout = e.el ? editedEl(e) : e;
    e.rich?.setList(layout.list);
    ta.style.fontFamily = fontFamily(layout.font);
    ta.style.writingMode = layout.vertical ? 'vertical-rl' : 'horizontal-tb';
    ta.style.textOrientation = 'sideways';
    ta.style.minWidth = layout.vertical ? '0' : '';
    if (e.target === 'shape') {
      positionShapeEditor(ta, draftText(editedEl<ShapeEl>(e), e.rich!));
      return;
    }
    if (e.target === 'stikyNote') {
      const n = e.el ? editedEl<StikyNoteEl>(e) : state.liveStikyNote;
      if (!n) return;
      ta.style.left = `${(n.x + STIKY_NOTE_PAD - cam.x) * z}px`;
      ta.style.top = `${(n.y + STIKY_NOTE_PAD - cam.y) * z}px`;
      ta.style.width = `${(n.w - STIKY_NOTE_PAD * 2) * z}px`;
      ta.style.fontSize = `${STIKY_NOTE_FONT * z}px`;
      ta.style.lineHeight = '1.35';
      ta.style.color = STIKY_NOTE_TEXT_COLOR;
      ta.style.maxHeight = `${(n.h - STIKY_NOTE_PAD * 2) * z}px`;
      ta.style.textAlign = (e.el ? (n as StikyNoteEl).align : e.align) ?? 'left';
      if (layout.vertical) {
        ta.style.height = ta.style.maxHeight;
        const valign = e.el ? (n as StikyNoteEl).valign : e.valign;
        ta.style.alignContent = valign === 'middle' ? 'center' : valign === 'bottom' ? 'end' : 'start';
        return;
      }
    } else {
      const t = draftTextBlock(e);
      ta.style.left = `${(t.x - cam.x) * z}px`;
      ta.style.top = `${(t.y - cam.y) * z}px`;
      ta.style.fontSize = `${t.size * z}px`;
      ta.style.fontWeight = t.bold ? '700' : '';
      ta.style.fontStyle = t.italic ? 'italic' : '';
      ta.style.lineHeight = '1.25';
      ta.style.color = t.color;
      ta.style.textAlign = t.align ?? 'left';
      ta.style.opacity = String(t.opacity ?? 1);
      ta.style.whiteSpace = t.w !== undefined ? 'pre-wrap' : 'pre';
      ta.style.overflowWrap = t.w !== undefined ? 'anywhere' : 'normal';
      ta.style.height = t.vertical && t.w !== undefined ? `${t.w * z}px` : t.vertical ? 'max-content' : '';
      if (t.vertical) ta.style.width = 'max-content';
      else if (t.w !== undefined) ta.style.width = `${t.w * z}px`;
      else ta.style.width = 'max-content';
      return;
    }
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + 2}px`;
    if (e.target === 'stikyNote') {
      const n = e.el ? editedEl<StikyNoteEl>(e) : state.liveStikyNote!;
      const valign = (e.el ? (n as StikyNoteEl).valign : e.valign) ?? 'top';
      const free = Math.max(0, (n.h - STIKY_NOTE_PAD * 2) * z - ta.offsetHeight);
      ta.style.top = `${(n.y + STIKY_NOTE_PAD - cam.y) * z + (valign === 'bottom' ? free : valign === 'middle' ? free / 2 : 0)}px`;
    }
  }

  /** Редактор надписи — в области текста фигуры, тем же кеглем, начертанием, выравниванием и поворотом. */
  function positionShapeEditor(ta: HTMLElement, s: ShapeEl): void {
    const cam = state.camera;
    const z = cam.zoom;
    const c = shapeCaption(s);
    const box = c.box;
    ta.style.width = `${box.w * z}px`;
    ta.style.fontSize = `${c.size * z}px`;
    ta.style.fontWeight = s.bold ? '700' : '';
    ta.style.fontStyle = s.italic ? 'italic' : '';
    ta.style.textAlign = c.align;
    ta.style.lineHeight = String(SHAPE_TEXT_LH);
    ta.style.color = s.color;
    ta.style.opacity = '1';
    ta.style.height = s.vertical ? `${box.h * z}px` : 'auto';
    ta.style.alignContent = c.valign === 'middle' ? 'center' : c.valign === 'bottom' ? 'end' : 'start';
    const h = ta.offsetHeight;
    const left = (box.x - cam.x) * z;
    // по вертикали — как на холсте: у верхнего края, по центру или у нижнего
    const top =
      c.valign === 'top'
        ? (box.y - cam.y) * z
        : c.valign === 'bottom'
          ? (box.y + box.h - cam.y) * z - h
          : (box.y + box.h / 2 - cam.y) * z - h / 2;
    ta.style.left = `${left}px`;
    ta.style.top = `${top}px`;
    const rot = s.rot ?? 0;
    ta.style.transformOrigin = `${(s.x + s.w / 2 - cam.x) * z - left}px ${(s.y + s.h / 2 - cam.y) * z - top}px`;
    ta.style.transform = rot ? `rotate(${rot}rad)` : '';
  }

  function closeEditor(commit: boolean): void {
    const e = editing;
    if (!e) return;
    editing = null;
    e.field.remove();
    state.hideElId = null;
    state.hideTextId = null;
    state.liveText = null;
    const liveStikyNote = state.liveStikyNote;
    state.liveStikyNote = null;
    const cur = e.el && state.board.elements.find((x) => x.id === e.el!.id);
    if (!commit || (e.el && cur?.type !== e.el.type)) {
      update();
      return;
    }
    if (cur?.type === 'shape') {
      commitEditorChange(cur, draftText(cur, e.rich!, true));
      return;
    }
    if (e.target === 'text') {
      const next = draftTextBlock(e, true);
      if (cur?.type === 'text') commitEditorChange(cur, next.text ? next : null);
      else if (next.text) {
        const id = uid();
        addElement({ ...next, id });
        selectInserted(id);
      } else update();
      return;
    }
    const text = e.rich!.text.replace(/[ \t]+$/gm, '').replace(/\s+$/, '');
    const runs = remapRuns(e.rich!.style.runs, e.rich!.text, text);
    if (cur?.type === 'stikyNote') commitEditorChange(cur, text || cur.text === '' ? { ...cur, text, runs } : null);
    else if (liveStikyNote && text)
      addElement({
        id: uid(),
        type: 'stikyNote',
        ...liveStikyNote,
        text,
        runs,
        align: e.align,
        valign: e.valign,
        ...draftLayout(e),
      });
    else update();
  }

  function commitEditorChange(cur: TextEl | ShapeEl | StikyNoteEl, next: TextEl | ShapeEl | StikyNoteEl | null): void {
    if (
      next &&
      cur.text === next.text &&
      ((cur.type === 'stikyNote' &&
        next.type === 'stikyNote' &&
        JSON.stringify(cur.runs) === JSON.stringify(next.runs)) ||
        (cur.type !== 'stikyNote' &&
          next.type !== 'stikyNote' &&
          cur.color === next.color &&
          TEXT_FLAGS.every((key) => !!cur[key] === !!next[key]) &&
          JSON.stringify(cur.runs) === JSON.stringify(next.runs)))
    ) {
      update();
      return;
    }
    pushHistory(state.board.elements);
    replaceElements(
      next
        ? state.board.elements.map((el) => (el.id === cur.id ? next : el))
        : state.board.elements.filter((el) => el.id !== cur.id),
    );
  }

  /**
   * Фигура, в которую пойдёт набранный текст (как в Miro: у выделенной фигуры сразу стоит курсор):
   * единственная выделенная — прямоугольник, эллипс или треугольник; редактор ещё не открыт.
   */
  function selectedTextShape(): ShapeEl | null {
    if (editing || state.view !== 'board' || state.tool !== 'select' || state.selection.size !== 1) return null;
    if (!canEditBoard() || settingsDialogOpen()) return null;
    const el = state.board.elements.find((e) => state.selection.has(e.id));
    return shapeHoldsText(el) && !el.planeId ? el : null;
  }

  /** Фокус в поле ввода: набранное уходит туда, а не на доску. */
  function isTypingField(t: EventTarget | null): boolean {
    return (
      t instanceof HTMLElement &&
      (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    );
  }

  let shapeCaret: HTMLElement | null = null;

  /**
   * Мигающий курсор в выделенной фигуре — за последним символом надписи (в пустой — у точки выравнивания).
   * Это только метка: настоящий редактор открывается с первым набранным символом (см. controller.ts).
   */
  function syncShapeCaret(): void {
    const el = selectedTextShape();
    if (!el || state.liveEdit || isTypingField(document.activeElement)) {
      shapeCaret?.remove();
      shapeCaret = null;
      return;
    }
    if (!shapeCaret) {
      shapeCaret = document.createElement('div');
      shapeCaret.className = 'shape-caret';
      document.getElementById('overlay')!.appendChild(shapeCaret);
    }
    const c = shapeCaption(el);
    const n = c.lines.length;
    const last = c.widths[n - 1] ?? 0;
    // верхний конец курсора в системе фигуры, затем — поворот вокруг её центра
    const flowX = (c.align === 'left' ? c.x + last : c.align === 'right' ? c.x : c.x + last / 2) + 1;
    const flowY = c.top + (n - 1) * c.lh;
    const lx = el.vertical ? c.box.x + c.box.w - (flowY - c.box.y) : flowX;
    const ly = el.vertical ? c.box.y + (flowX - c.box.x) : flowY;
    const cx = el.x + el.w / 2,
      cy = el.y + el.h / 2;
    const rot = el.rot ?? 0;
    const cos = Math.cos(rot),
      sin = Math.sin(rot);
    const cam = state.camera;
    shapeCaret.style.left = `${(cx + (lx - cx) * cos - (ly - cy) * sin - cam.x) * cam.zoom}px`;
    shapeCaret.style.top = `${(cy + (lx - cx) * sin + (ly - cy) * cos - cam.y) * cam.zoom}px`;
    shapeCaret.style.height = `${c.lh * cam.zoom}px`;
    shapeCaret.style.background = el.color;
    const angle = rot + (el.vertical ? Math.PI / 2 : 0);
    shapeCaret.style.transform = angle ? `rotate(${angle}rad)` : '';
  }

  // ----- Оформление текста: начертание, кегль, выравнивание -----

  /** Текстовые элементы выделения: текст и надписи фигур (у фигуры — если надпись есть или её сейчас набирают). */
  function textTargets(): (TextEl | ShapeEl | StikyNoteEl)[] {
    return state.board.elements.filter(
      (e): e is TextEl | ShapeEl | StikyNoteEl =>
        state.selection.has(e.id) &&
        (e.type === 'text' || e.type === 'stikyNote' || (shapeHoldsText(e) && (!!e.text || editing?.el?.id === e.id))),
    );
  }

  interface TextProps {
    size: number;
    /** Кегль надписи подбирается под фигуру. */
    auto: boolean;
    /** Среди оформляемого есть надписи фигур: у них — «Авто» и выравнивание. */
    shapes: boolean;
    vertical: boolean;
    align: TextAlign;
    valign: TextVAlign;
  }

  /** Оформление того, что сейчас правят (новый текст — по черновику) или выделено. null — текста нет. */
  function textProps(): TextProps | null {
    if (tableUI?.table) return { ...tableUI.textProps(), auto: false, shapes: false, vertical: true };
    const e = editing;
    if (e && !e.el && (e.target === 'text' || e.target === 'stikyNote'))
      return {
        size: e.size,
        auto: false,
        shapes: false,
        vertical: e.target === 'stikyNote',
        align: e.align ?? 'left',
        valign: e.valign ?? 'top',
      };
    const els = textTargets();
    if (els.length === 0) {
      const formula = state.board.elements.find((el): el is MathEl => el.type === 'math' && state.selection.has(el.id));
      return formula
        ? { size: formula.h, auto: false, shapes: false, vertical: false, align: 'left', valign: 'top' }
        : null;
    }
    const first = els[0];
    // у надписи с подобранным кеглем показываем тот, что получился (с учётом набираемого текста)
    const size =
      first.type === 'text'
        ? first.size
        : first.type === 'stikyNote'
          ? STIKY_NOTE_FONT
          : shapeCaption(e?.el?.id === first.id && e.rich ? draftText(first, e.rich) : first).size;
    return {
      size,
      auto: first.type === 'shape' && !first.textSize,
      shapes: els.every((x) => x.type === 'shape'),
      vertical: els.every((x) => x.type !== 'text'),
      align: first.align ?? (first.type === 'shape' ? 'center' : 'left'),
      valign: first.type === 'text' ? 'top' : (first.valign ?? (first.type === 'shape' ? 'middle' : 'top')),
    };
  }

  /** Оформление: у нового текста — в черновик, иначе — выделенным (среди них и правящийся элемент). */
  function setTextProps(patch: StylePatch, history = true): void {
    if (tableUI?.table) {
      const { size, align, valign } = patch;
      tableUI.setTextProps(
        {
          ...(size !== undefined && { size }),
          ...(align !== undefined && { align }),
          ...(valign !== undefined && { valign }),
        },
        history,
      );
      return;
    }
    const e = editing;
    if (e && !e.el && (e.target === 'text' || e.target === 'stikyNote')) {
      if (patch.size) e.size = patch.size;
      if (patch.align) e.align = patch.align;
      if (patch.valign) e.valign = patch.valign;
      positionEditor();
      syncLiveText();
      update();
      return;
    }
    applyStyleToSelection(patch, history);
    if (e) syncLiveText();
  }

  function activeTextFlags(els = textTargets()): Record<TextFlag, boolean> {
    if (tableUI?.table)
      return {
        bold: tableUI.textFlag('bold'),
        italic: tableUI.textFlag('italic'),
        underline: tableUI.textFlag('underline'),
        strike: tableUI.textFlag('strike'),
      };
    const rich = editing?.rich;
    const styles = rich
      ? rich.styles()
      : els.flatMap((el) => styledSegments(el, 0, el.text?.length || 1).map((seg) => seg.style));
    const all = (key: TextFlag) => styles.length > 0 && styles.every((style) => style[key]);
    return { bold: all('bold'), italic: all('italic'), underline: all('underline'), strike: all('strike') };
  }

  const TEXT_SHORTCUTS: Partial<Record<string, TextFlag>> = { KeyB: 'bold', KeyI: 'italic', KeyU: 'underline' };

  function toggleTextFlag(key: TextFlag): void {
    if (tableUI?.table) {
      tableUI.toggleTextFlag(key);
      const panel = panelOf('format');
      if (panel) syncFormatPanel(panel);
      return;
    }
    const rich = editing?.rich;
    if (rich) rich.format(key, !activeTextFlags()[key]);
    else if (textTargets().length) setTextProps({ [key]: !activeTextFlags()[key] });
  }

  // ----- Контекстная панель (палитра / липкие стикеры) -----

  /** 'style', 'stikyNote' или id группы инструментов (у групп свои id, с этими двумя не совпадают). */
  type CtxKind = string;
  /** Откуда вызвана панель: с тулбара — встаёт сбоку по центру кнопки, из плавающего меню — под ним. */
  type CtxSource = 'toolbar' | 'quick';
  interface CtxPanel {
    el: HTMLElement;
    kind: CtxKind;
    source: CtxSource;
    /** Высота панели при открытии: центрируемся по ней, чтобы раскрытие пикера росло вниз, а не прыгало. */
    baseHeight: number;
    /** Панель перетащена за ручку: стоит, где оставили, и не закрывается кликом мимо. */
    detached: boolean;
    parentGroup?: string;
    usedActiveTool?: boolean;
    presetKey?: string;
    colorTabs?: { component: TabPill; key: string };
    textTabs?: TabPill;
  }
  /**
   * Открытые панели: не больше одной каждого вида. Пристыкованная к кнопке-вызову — максимум одна,
   * откреплённых может быть сколько угодно.
   */
  const ctxPanels: CtxPanel[] = [];
  /** Активная сторона единого подменю наконечников линии. */
  let lineCapSide: 'start' | 'end' = 'start';
  /** Сессия открытого фильтра типов множественного выделения (сбрасывается при закрытии и внешнем изменении). */
  interface FilterSession {
    pool: SelectionFilterGroup[];
    active: Set<SelectionFilterType>;
    appliedKey: string;
  }
  let filterSession: FilterSession | null = null;
  const filterSelectionKey = (els: readonly Element[]): string =>
    `${state.pageId}:${els
      .map((e) => e.id)
      .sort()
      .join(',')}`;
  /** Счётчик z-index: панель, которую трогали последней, — поверх остальных. */
  let ctxZ = 0;

  function ctxLayerEl(): HTMLElement {
    return document.getElementById('ctx-layer')!;
  }

  function dockedPanel(): CtxPanel | undefined {
    return ctxPanels.find((cp) => !cp.detached && cp.parentGroup) ?? ctxPanels.find((cp) => !cp.detached);
  }

  function panelOf(kind: CtxKind): CtxPanel | undefined {
    return ctxPanels.find((cp) => cp.kind === kind);
  }

  const isGroupPanel = (cp: CtxPanel): boolean => cp.el.dataset.kind === 'shapes' && cp.source === 'toolbar';

  function lineCapTrigger(side: 'start' | 'end'): HTMLElement | null {
    const kind = side === 'start' ? 'lineStartCap' : 'lineEndCap';
    return quickMenuEl().querySelector<HTMLElement>(`[data-ctx="${kind}"]`);
  }

  function closePanel(cp: CtxPanel): void {
    const i = ctxPanels.indexOf(cp);
    if (i < 0) return;
    ctxPanels.splice(i, 1);
    for (const child of [...ctxPanels]) {
      if (child.parentGroup === cp.kind && !child.detached) closePanel(child);
    }
    cp.colorTabs?.component.dispose();
    cp.textTabs?.dispose();
    if (cp.kind === 'font') qmFrozen = null;
    const hadFilterSession = cp.kind === 'filter' && !!filterSession;
    if (cp.kind === 'filter') filterSession = null;
    const isCompactMenu = cp.kind === 'format' || cp.kind === 'list' || cp.kind === 'lineCap' || cp.kind === 'filter';
    if (isCompactMenu) {
      const anchor = ctxAnchor(cp);
      if (cp.el.querySelector('.mt-hl')) morphLeave(true);
      // Меню выделения пересобирается при обновлениях доски: втягиваемся в актуальную кнопку.
      if (menuShown(cp.el)) {
        if (anchor) animateFormatPanel(cp, anchor, cp.kind === 'lineCap' ? null : undefined);
        cp.el.inert = true;
        closeMenu(cp.el, !anchor);
      } else cp.el.remove();
    } else {
      if (isGroupPanel(cp) && !cp.detached) stretchClose(cp.el, ctxAnchor(cp));
      cp.el.remove();
    }
    syncCtxButtons();
    if (hadFilterSession && selectedForStyle().length < 2) updateQuickMenu();
  }

  /** Закрывает пристыкованную панель; откреплённые остаются на доске. */
  function closeCtxPanel(): void {
    const d = dockedPanel();
    if (d) closePanel(d);
  }

  function openCtxPanel(kind: CtxKind, source: CtxSource, parentGroup?: string): void {
    if (kind === 'style') {
      styleColorTab = tableStyleSelection(source)
        ? 'fill'
        : source === 'quick' && (editing?.target === 'shape' || editing?.target === 'stikyNote')
          ? 'text'
          : 'border';
      textColorMode = 'text';
    }
    // пристыкованное место одно, а вид панели не дублируется
    for (const existing of [...ctxPanels]) {
      if (!existing.detached && existing.kind !== parentGroup) closePanel(existing);
    }
    const same = panelOf(kind);
    if (same) closePanel(same);
    const isCompactMenu = kind === 'format' || kind === 'list' || kind === 'lineCap' || kind === 'filter';
    if (isCompactMenu) {
      const closing = ctxLayerEl().querySelector<HTMLElement>(`[data-kind=${kind}].mm-closing`);
      if (closing) settleMenu(closing);
    }
    // пока открыта панель кегля, меню выделения стоит на месте: текст меняет размер, а меню под ним — не должно «дрожать»
    if (kind === 'font' && source === 'quick') freezeQuickMenu();
    const el = document.createElement('div');
    el.className = 'ctx-panel';
    el.style.zIndex = String(++ctxZ);
    // откуда выплывает при появлении: от панели инструментов или из-под меню выделения
    el.dataset.from = source === 'quick' ? 'quick' : toolbarSide();
    const cp: CtxPanel = {
      el,
      kind,
      source,
      baseHeight: 0,
      detached: false,
      parentGroup,
      presetKey: kind === 'style' ? currentPresetKey() : undefined,
    };
    ctxPanels.push(cp);
    el.addEventListener(
      'pointerdown',
      () => {
        el.style.zIndex = String(++ctxZ);
      },
      { capture: true },
    );
    ctxLayerEl().appendChild(el);
    buildPanelBody(cp);
    // Меню фильтра, наконечников, форматирования, списка и выравнивания не перетаскиваются.
    if (kind !== 'filter' && kind !== 'lineCap' && kind !== 'format' && kind !== 'list' && kind !== 'align')
      el.prepend(buildCtxBar(cp));
    if (isCompactMenu) {
      const anchor = ctxAnchor(cp);
      const pop = kind === 'lineCap' ? lineCapTrigger(lineCapSide) : undefined;
      if (anchor) animateFormatPanel(cp, anchor, pop);
      else closePanel(cp);
    } else {
      positionCtxPanel(cp);
    }
    syncCtxButtons();
    if (isGroupPanel(cp)) stretchOpen(el, ctxAnchor(cp));
  }

  function animateFormatPanel(cp: CtxPanel, anchor: HTMLElement, pop?: HTMLElement | null): void {
    openMenu(cp.el, {
      from: anchor,
      ...(pop !== undefined ? { pop } : {}),
      items: () => [...cp.el.querySelectorAll<HTMLButtonElement>('.qm-btn, .qm-filter-item')],
      place: () => positionCtxPanel(cp),
      remove: true,
      onSettled: () => {
        if (menuShown(cp.el)) positionCtxPanel(cp);
      },
    });
  }

  /** Клик по кнопке-вызову: открытую ею (или откреплённую) панель закрывает, иначе открывает. */
  function toggleCtxPanel(kind: CtxKind, source: CtxSource): void {
    const cur = panelOf(kind);
    if (cur && (cur.detached || cur.source === source)) closePanel(cur);
    else openCtxPanel(kind, source);
  }

  /** Переключает сторону в уже открытом меню наконечников без закрытия и сдвига панели. */
  function toggleLineCapPanel(side: 'start' | 'end'): void {
    const cur = panelOf('lineCap');
    if (cur && cur.source === 'quick') {
      if (lineCapSide === side) {
        closePanel(cur);
      } else {
        lineCapSide = side;
        syncLineCapPanel(cur);
        syncCtxButtons();
      }
      return;
    }
    lineCapSide = side;
    openCtxPanel('lineCap', 'quick');
  }

  function setCtxDetached(cp: CtxPanel, v: boolean): void {
    cp.detached = v;
    if (v) stretchCancel(cp.el);
    cp.el.classList.toggle('detached', v);
    syncCtxButtons();
  }

  /** Возвращает откреплённую панель к её кнопке-вызову, вытесняя пристыкованную там сейчас. */
  function dockCtxPanel(cp: CtxPanel): void {
    if (cp.parentGroup && !panelOf(cp.parentGroup)) {
      closePanel(cp);
      return;
    }
    for (const existing of [...ctxPanels]) {
      if (!existing.detached && existing !== cp && existing.kind !== cp.parentGroup) closePanel(existing);
    }
    setCtxDetached(cp, false);
    cp.baseHeight = 0;
    positionCtxPanel(cp);
  }

  function buildCtxBar(cp: CtxPanel): HTMLElement {
    const titles: Record<string, string> = {
      style: 'Палитра',
      stikyNote: 'Липкие стикеры',
      font: 'Размер текста',
      align: 'Выравнивание текста',
      format: 'Оформление текста',
      list: 'Список',
    };
    return createPanelGrip({
      panel: cp.el,
      title: (isGroupPanel(cp) ? toolbarGroup(cp.kind)?.name : titles[cp.kind]) ?? '',
      detached: () => cp.detached,
      move: (left, top) => {
        if (!cp.detached) setCtxDetached(cp, true);
        placeDetached(cp, left, top);
        for (const child of ctxPanels) if (child.parentGroup === cp.kind && !child.detached) positionCtxPanel(child);
      },
      dock: () => dockCtxPanel(cp),
    });
  }

  function placeDetached(cp: CtxPanel, left: number, top: number): void {
    placeFloatingPanel(cp.el, document.getElementById('canvas-wrap')!, left, top);
  }

  function toggleStylePanel(source: CtxSource): void {
    toggleCtxPanel('style', source);
  }

  /** Панель «открыта этой кнопкой»: пристыкована к ней или откреплена (тогда кнопка её закроет). */
  function ctxOpenFrom(kind: CtxKind, source: CtxSource): boolean {
    const cp = panelOf(kind);
    return !!cp && (cp.detached || cp.source === source);
  }

  /** Кнопка-вызов подсвечена, пока её панель открыта. */
  function currentPresetKey(): string {
    const kind = presetKind(state.tool);
    return kind + ':' + state.presets[kind].active;
  }

  const { renderPresets, presetTool, syncPresetGroup } = createToolbarPresets(toolbarGroup, (groupId) => {
    const current = panelOf('style');
    if (current && current.source === 'toolbar' && current.parentGroup === groupId) closePanel(current);
    else openCtxPanel('style', 'toolbar', groupId);
  });

  function syncPresetButtons(): void {
    for (const container of document.querySelectorAll<HTMLElement>('#toolbar .style-group, #ctx-layer .style-group')) {
      syncPresetGroup(container);
    }
    const style = panelOf('style');
    if (style?.source === 'toolbar') {
      const key = currentPresetKey();
      const tool = presetTool(style.parentGroup);
      if (!style.detached && (!tool || tool !== state.tool || !ctxAnchor(style))) closePanel(style);
      else if (tool === state.tool && style.presetKey !== key) {
        style.presetKey = key;
        rebuildPanel(style);
      }
    }
    syncCtxButtons();
  }

  function syncCtxButtons(): void {
    const style = panelOf('style');
    const styleAnchor = style?.source === 'toolbar' ? ctxAnchor(style) : null;
    for (const b of document.querySelectorAll('#toolbar .style-btn, #ctx-layer .style-btn')) {
      b.classList.toggle('active', b === styleAnchor);
    }
    quickMenuEl().querySelector('[data-ctx="style"]')?.classList.toggle('active', ctxOpenFrom('style', 'quick'));
    const list = quickMenuEl().querySelector('[data-ctx="list"]');
    list?.setAttribute('aria-expanded', String(ctxOpenFrom('list', 'quick')));
    const format = quickMenuEl().querySelector('[data-ctx="format"]');
    const expanded = ctxOpenFrom('format', 'quick');
    format?.classList.toggle('active', expanded);
    format?.setAttribute('aria-expanded', String(expanded));
    const lineCapOpen = ctxOpenFrom('lineCap', 'quick');
    for (const [side, kind] of [
      ['start', 'lineStartCap'],
      ['end', 'lineEndCap'],
    ] as const) {
      const btn = quickMenuEl().querySelector(`[data-ctx="${kind}"]`);
      const open = lineCapOpen && lineCapSide === side;
      btn?.classList.toggle('active', open);
      btn?.setAttribute('aria-expanded', String(open));
    }
    const filterBtn = quickMenuEl().querySelector('[data-ctx="filter"]');
    const filterOpen = ctxOpenFrom('filter', 'quick');
    filterBtn?.classList.toggle('active', filterOpen);
    filterBtn?.setAttribute('aria-expanded', String(filterOpen));
  }

  /** Элемент, вызвавший панель (кнопка тулбара или плавающего меню). */
  function ctxAnchor(cp: CtxPanel): HTMLElement | null {
    const host = cp.parentGroup
      ? panelOf(cp.parentGroup)?.el
      : cp.source === 'quick'
        ? quickMenuEl()
        : document.getElementById('toolbar');
    if (!host || host.hidden) return null;
    // Единое меню наконечников всегда центрируется по кнопке «Поменять местами».
    if (cp.kind === 'lineCap' && cp.source === 'quick') return host.querySelector<HTMLElement>('.qm-line-swap');
    const own = host.querySelector<HTMLElement>(`[data-ctx="${cp.kind}"]`);
    // липкий стикер, убранный в группу, показывает цвета у кнопки этой группы
    if (!own && cp.kind === 'stikyNote' && cp.source === 'toolbar')
      return host.querySelector<HTMLElement>('[data-tools~="stikyNote"]');
    return own;
  }

  /** Пристыкованную панель держим у её кнопки (без кнопки — закрываем), откреплённые — в пределах холста. */
  function positionCtxPanels(includeDetached = false): void {
    if (!quickMenuEl().hidden) positionQuickMenu();
    const ordered = [...ctxPanels].sort((a, b) => Number(!!a.parentGroup) - Number(!!b.parentGroup));
    for (const cp of ordered) {
      if (!cp.detached || includeDetached) positionCtxPanel(cp);
    }
  }

  function positionCtxPanel(cp: CtxPanel): void {
    const p = cp.el;
    // откреплённая панель живёт сама по себе: только держим её в пределах холста
    if (cp.detached) {
      placeDetached(cp, p.offsetLeft, p.offsetTop);
      return;
    }
    p.style.maxWidth = '';
    const ar = ctxAnchor(cp)?.getBoundingClientRect();
    if (!ar || ar.width === 0) {
      closePanel(cp);
      return;
    }
    const isLineCapMenu = cp.kind === 'lineCap';
    const isFilterMenu = cp.kind === 'filter';
    if (
      (cp.kind === 'format' || cp.kind === 'list' || isLineCapMenu || isFilterMenu) &&
      p.classList.contains('mm-morph')
    )
      return;
    const wr = document.getElementById('canvas-wrap')!.getBoundingClientRect();
    const gap = 10;
    const margin = 8;
    // естественная высота без max-height: прокручиваемая часть целиком
    const scroller = p.querySelector<HTMLElement>('.ctx-scroll');
    const natural = scroller ? p.offsetHeight - scroller.clientHeight + scroller.scrollHeight : p.offsetHeight;
    if (!cp.baseHeight) cp.baseHeight = natural;
    const w = p.offsetWidth;
    const ax = ar.left + ar.width / 2 - wr.left;
    const ay = ar.top + ar.height / 2 - wr.top;
    const topbar = document.getElementById('topbar')?.getBoundingClientRect();
    const bottomBar = document.getElementById('bottombar')?.getBoundingClientRect();
    let leftEdge = margin;
    let rightEdge = wr.width - margin;
    let topEdge = Math.max(margin, (topbar?.bottom ?? wr.top) - wr.top + margin);
    let bottomEdge = bottomBar?.height
      ? Math.min(wr.height - margin, bottomBar.top - wr.top - margin)
      : wr.height - margin;
    const avoidsToolbar = cp.source === 'quick' && (isLineCapMenu || isFilterMenu);
    const toolbarRect = avoidsToolbar ? document.getElementById('toolbar')?.getBoundingClientRect() : undefined;
    if (toolbarRect && toolbarRect.width > 0 && toolbarRect.height > 0 && !state.settings.toolbarFloat) {
      const pos = toolbarSide();
      if (pos === 'left') leftEdge = Math.max(leftEdge, toolbarRect.right - wr.left + gap);
      else if (pos === 'right') rightEdge = Math.min(rightEdge, toolbarRect.left - wr.left - gap);
      else if (pos === 'top') topEdge = Math.max(topEdge, toolbarRect.bottom - wr.top + gap);
      else if (pos === 'bottom') bottomEdge = Math.min(bottomEdge, toolbarRect.top - wr.top - gap);
    }
    let left = isFilterMenu ? ar.left - wr.left : ax - w / 2;
    let top: number;
    let maxH: number;
    if (cp.source === 'quick') {
      // как в Miro: сразу под плавающим меню, по центру кнопки; не влезает или мешает панель инструментов/шапка — обходим
      const qr = quickMenuEl().getBoundingClientRect();
      const obstacles = collectBarObstacles(wr, margin, DEFAULT_BAR_SELECTORS, p);
      // Ручки выделения должны оставаться доступными, пока панель открыта.
      const target = quickMenuTarget(wr);
      if (target) {
        obstacles.push({
          left: target.sx - 24,
          top: target.sy - target.topGap,
          right: target.sx + target.sw + 24,
          bottom: target.ey + 24,
        });
      }
      if (qr.width > 0 && qr.height > 0) {
        obstacles.push({
          left: qr.left - wr.left - gap,
          top: qr.top - wr.top - gap,
          right: qr.right - wr.left + gap,
          bottom: qr.bottom - wr.top + gap,
        });
      }
      const belowCandidate = { x: left, y: qr.bottom - wr.top + gap };
      const aboveCandidate = { x: left, y: qr.top - wr.top - gap - natural };
      const rightCandidate = { x: qr.right - wr.left + gap, y: qr.top - wr.top };
      const leftCandidate = { x: qr.left - wr.left - w - gap, y: qr.top - wr.top };
      // небольшие панели оформления текста — над меню, если влезают: не закрывают набираемый текст
      const preferAbove =
        cp.kind === 'font' || cp.kind === 'align' || cp.kind === 'format' || cp.kind === 'list' || isLineCapMenu;
      const candidates = preferAbove
        ? [aboveCandidate, belowCandidate, rightCandidate, leftCandidate]
        : [belowCandidate, aboveCandidate, rightCandidate, leftCandidate];
      const placed = placeRectAvoidingObstacles({
        bounds: { left: margin, top: margin, right: wr.width - margin, bottom: wr.height - margin },
        obstacles,
        width: w,
        height: natural,
        minHeight: 40,
        candidates,
      });
      p.style.maxHeight = `${Math.max(40, placed.maxHeight)}px`;
      p.style.left = `${placed.left}px`;
      p.style.top = `${placed.top}px`;
      return;
    } else {
      // центр панели — на уровне кнопки инструмента
      const tr =
        (cp.parentGroup ? panelOf(cp.parentGroup)?.el : null)?.getBoundingClientRect() ??
        document.getElementById('toolbar')!.getBoundingClientRect();
      const pos = toolbarSide();
      if (pos === 'left' || pos === 'right') {
        maxH = bottomEdge - topEdge;
        left = pos === 'left' ? tr.right - wr.left + gap : tr.left - wr.left - w - gap;
        top = ay - Math.min(cp.baseHeight, maxH) / 2;
        if (cp.parentGroup && (left < margin || left + w > wr.width - margin)) {
          const alternate = pos === 'left' ? tr.left - wr.left - w - gap : tr.right - wr.left + gap;
          if (alternate >= margin && alternate + w <= wr.width - margin) left = alternate;
          else {
            left = ax - w / 2;
            const above = tr.top - wr.top - gap - topEdge;
            const below = wr.top + bottomEdge - tr.bottom - gap;
            maxH = Math.max(above, below);
            top = below >= above ? tr.bottom - wr.top + gap : tr.top - wr.top - gap - Math.min(natural, maxH);
          }
        }
      } else if (pos === 'top') {
        maxH = wr.top + bottomEdge - tr.bottom - gap;
        top = tr.bottom - wr.top + gap;
      } else {
        maxH = tr.top - wr.top - gap - topEdge;
        top = tr.top - wr.top - gap - Math.min(natural, maxH);
      }
    }
    maxH = Math.max(40, maxH);
    p.style.maxHeight = `${maxH}px`;
    const h = Math.min(natural, maxH);
    if (rightEdge - w >= leftEdge) left = Math.max(leftEdge, Math.min(left, rightEdge - w));
    else left = Math.max(margin, Math.min(left, wr.width - w - margin));
    top = Math.max(topEdge, Math.min(top, bottomEdge - h));
    // Для откреплённой ПИ сдвигаем меню в сторону, если они пересекаются.
    if (
      avoidsToolbar &&
      toolbarRect &&
      toolbarRect.width > 0 &&
      toolbarRect.height > 0 &&
      state.settings.toolbarFloat
    ) {
      const pLeft = wr.left + left;
      const pTop = wr.top + top;
      const overlaps =
        pLeft < toolbarRect.right &&
        pLeft + w > toolbarRect.left &&
        pTop < toolbarRect.bottom &&
        pTop + h > toolbarRect.top;
      if (overlaps) {
        const rightCandidate = toolbarRect.right - wr.left + gap;
        const leftCandidate = toolbarRect.left - wr.left - w - gap;
        if (rightCandidate + w <= wr.width - margin) left = rightCandidate;
        else if (leftCandidate >= margin) left = leftCandidate;
      }
    }
    placeFloatingPanel(p, document.getElementById('canvas-wrap')!, left, top);
  }

  function buildToolGroupPanel(cp: CtxPanel, groupId: string): void {
    const group = toolbarGroup(groupId);
    if (!group) return;
    cp.el.dataset.kind = 'shapes';
    const scroll = document.createElement('div');
    scroll.className = 'ctx-scroll ctx-group-scroll';
    const grid = createToolbarGroupGrid(
      group,
      (id) => {
        const b = document.createElement('button');
        b.className = 'tool' + (state.tool === id ? ' active' : '');
        b.title = toolTip(id);
        b.innerHTML = toolDef(id).icon;
        b.dataset.shape = id;
        const select = () => pickTool(id, cp.detached ? b : (document.getElementById('btn-' + groupId) ?? undefined));
        if (supportsSeries(id))
          bindSeriesHold(b, () => {
            select();
            setStickyTool(id);
            update();
            return true;
          });
        if (canDropTool(id)) {
          b.classList.add('tool-drop');
          b.addEventListener('pointerdown', (e) => {
            if (e.button === 0 && e.isPrimary) {
              startToolDrop(id, e, {
                onStart: () => {
                  if (!cp.detached) closePanel(cp);
                },
              });
            }
          });
        }
        b.addEventListener('click', () => {
          if (dropClickBlocked()) return;
          // откреплённая панель работает как палитра — остаётся открытой, подсветку обновит refresh()
          select();
        });
        return b;
      },
      (host, slots) => renderPresets(host, slots, groupId),
    );
    grid.classList.add('ctx-shapes');
    scroll.append(grid);
    cp.el.append(scroll);
  }

  function syncActiveGroup(): void {
    for (const cp of [...ctxPanels]) {
      if (!isGroupPanel(cp) || cp.detached) continue;
      if (toolbarGroup(cp.kind)?.tools.includes(state.tool)) cp.usedActiveTool = true;
      else if (cp.usedActiveTool) closePanel(cp);
    }
  }

  /** Панель инструментов перенастроили: панели групп пересобираем, у исчезнувших групп — закрываем. */
  function syncGroupPanels(): void {
    for (const cp of [...ctxPanels]) {
      if (PANEL_KINDS.has(cp.kind)) continue;
      if (!toolbarGroup(cp.kind)) {
        closePanel(cp);
        continue;
      }
      cp.el.textContent = '';
      buildToolGroupPanel(cp, cp.kind);
      cp.el.prepend(buildCtxBar(cp));
    }
  }

  function sectionHead(text: string): HTMLElement {
    const d = document.createElement('div');
    d.className = 'ctx-section';
    d.textContent = text;
    return d;
  }

  function isLightColor(hex: string): boolean {
    const n = parseInt(hex.slice(1), 16);
    return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 165;
  }

  /** Круглый свотч в стиле Miro; у активного — галочка контрастного цвета. */
  let colorMenuController: AbortController | null = null;
  let allColorsCollapsed = false;
  /** «Все цвета» свернула открытая панель «Добавить цвет»: при её закрытии разворачиваем обратно. */
  let allAutoCollapsed = false;
  let draggedColor: { color: string; custom: boolean } | null = null;
  function changeFavorite(c: string, add: boolean): void {
    const rest = loadCustomColors().filter((x) => x !== c);
    saveCustomColors(add ? [c, ...rest] : rest);
    renderCustomSwatches();
  }
  function makeSwatch(c: string, active: boolean, onPick: (c: string) => void, custom = false): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = 'ctx-swatch' + (active ? ' active' : '');
    b.dataset.c = c;
    b.title = c;
    b.style.background = c;
    b.style.setProperty('--check', isLightColor(c) ? '#1f2329' : '#ffffff');
    b.addEventListener('click', () => onPick(c));
    if (onPick === chooseColor) {
      b.draggable = true;
      b.addEventListener('dragstart', (e) => {
        draggedColor = { color: c, custom };
        e.dataTransfer?.setData('text/plain', c);
        document.querySelector('.ctx-swatches.custom')?.classList.add('dragging-color');
      });
      b.addEventListener('dragend', () => {
        draggedColor = null;
        document.querySelector('.ctx-my-colors.drop-over')?.classList.remove('drop-over');
        document.querySelector('.ctx-swatches.custom')?.classList.remove('dragging-color');
      });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        colorMenuController?.abort();
        document.querySelector('.color-context-menu')?.remove();
        const controller = new AbortController();
        colorMenuController = controller;
        const menu = document.createElement('div');
        menu.className = 'color-context-menu';
        const action = document.createElement('button');
        action.textContent = custom ? 'Убрать из моих цветов' : 'Добавить в мои цвета';
        const close = () => {
          controller.abort();
          menu.remove();
        };
        action.addEventListener('click', () => {
          changeFavorite(c, !custom);
          close();
        });
        menu.appendChild(action);
        document.body.appendChild(menu);
        const vp = viewportRect();
        const placed = placeRectAvoidingObstacles({
          bounds: { left: 4, top: 4, right: vp.width - 4, bottom: vp.height - 4 },
          obstacles: collectBarObstacles(vp, 4, undefined, menu),
          width: menu.offsetWidth,
          height: menu.offsetHeight,
          candidates: [
            { x: e.clientX, y: e.clientY },
            { x: e.clientX - menu.offsetWidth, y: e.clientY },
            { x: e.clientX, y: e.clientY - menu.offsetHeight },
          ],
        });
        menu.style.left = `${placed.left}px`;
        menu.style.top = `${placed.top}px`;
        document.addEventListener(
          'pointerdown',
          (event) => {
            if (!menu.contains(event.target as Node)) close();
          },
          { signal: controller.signal },
        );
      });
    }
    return b;
  }

  function renderCustomSwatches(): void {
    const grid = panelOf('style')?.el.querySelector<HTMLElement>('.ctx-swatches.custom');
    if (!grid) return;
    grid.textContent = '';
    const list = loadCustomColors();
    for (const c of list) grid.appendChild(makeSwatch(c, c === currentPanelColor(), chooseColor, true));
    // Пустые ячейки последнего ряда обозначают место для новых цветов.
    const count = 4 - (list.length % 4);
    const fullRow = list.length > 0 && list.length % 4 === 0;
    const row = fullRow ? document.createElement('div') : grid;
    if (fullRow) {
      row.className = 'ctx-drop-row';
      grid.appendChild(row);
    }
    grid.classList.toggle('dragging-color', !!draggedColor);
    for (let i = 0; i < count; i++) {
      const hint = document.createElement('div');
      hint.className = 'ctx-drop-hint';
      hint.title = 'Перетащите цвет сюда, чтобы добавить его в «Мои цвета»';
      row.appendChild(hint);
    }
  }

  /** Выделенные элементы, к которым относится панель из меню выделения. */
  function selectedForStyle(): Element[] {
    return state.board.elements.filter((e) => state.selection.has(e.id) && e.type !== 'reactionStamp');
  }

  /** Толщина нужна с тулбара и если каждый выделенный элемент поддерживает толщину. */
  function styleNeedsWidth(source: CtxSource): boolean {
    if (source === 'toolbar') return state.tool !== 'laser'; // у указки только цвет
    const selected = selectedForStyle();
    return selected.length > 0 && selected.every((e) => supportsStyleWidth(e, canManageTrigCircle()));
  }

  /** Прозрачность — с тулбара, у нового текста и если каждый выделенный элемент поддерживает прозрачность. */
  function styleNeedsOpacity(source: CtxSource): boolean {
    if (source === 'toolbar') return state.tool !== 'laser';
    if (editingNewText()) return true;
    const selected = selectedForStyle();
    return selected.length > 0 && selected.every(supportsStyleOpacity);
  }

  const RADIUS_MAX = 50;

  /** Уголок с тем же скруглением, что выбрано на ползунке. */
  function cornerIcon(v: number): string {
    const r = (Math.min(v, RADIUS_MAX) / RADIUS_MAX) * 13;
    const arc = r > 0.2 ? `A${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${(5 + r).toFixed(2)} 5` : '';
    return svg(`<path d="M5 19V${(5 + r).toFixed(2)}${arc}H19"/>`);
  }

  function hasVisibleBorder(): boolean {
    return selectedForStyle().some(
      (e) =>
        ((e.type === 'image' || e.type === 'coordinatePlane' || e.type === 'trigonometricCircle') && !!imageFrame(e)) ||
        (e.type === 'shape' && e.color !== 'transparent'),
    );
  }

  /** Состояние отсутствия рамки обновляется после изменения цвета, толщины и отмены. */
  function syncFrameOff(): void {
    const off = panelOf('style')?.el.querySelector<HTMLElement>('.ctx-frame-off');
    if (off) off.classList.toggle('active', !hasVisibleBorder());
  }

  /** Толщина подписью: до десятых, с запятой. */
  function formatWidth(v: number): string {
    return String(Math.round(v * 10) / 10).replace('.', ',');
  }

  /** Единая панель в духе Miro: толщина, прозрачность и скругление сверху, ниже свои и все цвета. */
  function buildStylePanel(cp: CtxPanel): void {
    const p = cp.el;
    p.dataset.kind = 'style';
    p.dataset.selection = `${state.pageId}:${[...state.selection].sort().join(',')}`;
    const selected = selectedForStyle();
    const caps = selectionCapabilities(selected, {
      canManageTrig: canManageTrigCircle(),
      editingId: editing?.el?.id,
    });
    const table = tableStyleSelection(cp.source);
    p.dataset.table = table?.id ?? '';
    const hasFill = caps.fill;
    const showLineOpts =
      (cp.source === 'toolbar' && (state.tool === 'line' || state.tool === 'arrow')) || caps.lineStyle;
    p.dataset.linePanel = String(showLineOpts);
    const hasCaption = cp.source === 'quick' && editing?.target === 'shape';
    p.dataset.caption = String(hasCaption);
    const hasSticky = cp.source === 'quick' && (editing?.target === 'stikyNote' || caps.allSticky);
    if (!table && ((!hasFill && !hasSticky) || (!hasCaption && !hasSticky && styleColorTab === 'text')))
      styleColorTab = 'border';
    p.style.setProperty('--ink', currentPanelColor() || 'transparent');
    if (styleNeedsWidth(cp.source)) {
      // как у прозрачности и скругления: иконка — «капля» — значение
      const row = document.createElement('div');
      row.className = 'ctx-range ctx-width';
      row.dataset.tipSide = 'right';
      row.title = 'Толщина';
      const icon = document.createElement('span');
      icon.className = 'ctx-range-icon';
      icon.innerHTML = WIDTH_ICON;
      const sliderHost = document.createElement('div');
      sliderHost.className = 'ctx-drop-slider';
      const val = document.createElement('span');
      val.className = 'ctx-range-val';
      const counter = createValueCounter(val, formatWidth, 0.05, state.style.width);
      const show = (v: number) => counter.set(v);
      buildDropSlider(sliderHost, state.style.width, WIDTH_MIN, WIDTH_MAX, (v, first) => {
        show(v);
        chooseWidth(v, first);
      });
      row.append(icon, sliderHost, val);
      p.appendChild(row);
    }
    if (showLineOpts) p.appendChild(buildLineStyleSection(cp.source));
    const sel = cp.source === 'quick' || cp.detached ? selected : [];
    const round = table
      ? tableUI.wholeTableSelected(table)
        ? table
        : undefined
      : sel.length > 0 && sel.every(supportsCornerRadius)
        ? (sel[0] as ShapeEl | ImageEl)
        : undefined;
    if (round) {
      p.appendChild(
        buildRange({
          kind: 'radius',
          title: 'Скругление углов',
          min: 0,
          max: RADIUS_MAX,
          step: 1,
          value: round.radius ?? 0,
          format: (v) => String(v),
          icon: cornerIcon,
          onChange: chooseRadius,
        }),
      );
    }
    if (table || hasFill || hasSticky) {
      const tabsKey = table ? 'table' : hasSticky ? 'sticky' : hasCaption ? 'caption' : 'shape';
      if (cp.colorTabs && cp.colorTabs.key !== tabsKey) {
        cp.colorTabs.component.dispose();
        cp.colorTabs = undefined;
      }
      if (!cp.colorTabs) {
        const tabs = table
          ? [
              { value: 'fill', label: 'Ячейка' },
              { value: 'border', label: 'Рамка' },
              { value: 'text', label: 'Текст' },
            ]
          : hasSticky
            ? [
                { value: 'border', label: 'Стикер' },
                { value: 'text', label: 'Текст' },
              ]
            : [
                { value: 'border', label: 'Рамка' },
                { value: 'fill', label: 'Заливка' },
              ];
        if (hasCaption && !hasSticky) tabs.push({ value: 'text', label: 'Текст' });
        cp.colorTabs = {
          key: tabsKey,
          component: createTabPill({
            tabs,
            value: styleColorTab,
            label: 'Цвет элемента',
            className: 'ctx-color-tabs',
            onChange: (value) => {
              styleColorTab = value as typeof styleColorTab;
              textColorMode = 'text';
              rebuildPanel(cp);
            },
          }),
        };
      }
      cp.colorTabs.component.setValue(styleColorTab, { instant: true });
      p.appendChild(cp.colorTabs.component.el);
    } else if (cp.colorTabs) {
      cp.colorTabs.component.dispose();
      cp.colorTabs = undefined;
    }
    const textColors =
      cp.source === 'quick' &&
      ((table && styleColorTab === 'text') ||
        editing?.target === 'text' ||
        (hasSticky && styleColorTab === 'text') ||
        (editing?.target === 'shape' && styleColorTab === 'text') ||
        (!editing && selected.length > 0 && selected.every((e) => e.type === 'text')));
    if (textColors) {
      if (!cp.textTabs)
        cp.textTabs = createTabPill({
          tabs: [
            { value: 'text', label: 'Цвет текста' },
            { value: 'background', label: 'Выделение' },
          ],
          value: textColorMode,
          label: 'Цвет текста и выделения',
          className: 'ctx-color-tabs',
          onChange: (value) => {
            textColorMode = value as typeof textColorMode;
            rebuildPanel(cp);
          },
        });
      cp.textTabs.setValue(textColorMode, { instant: true });
      p.appendChild(cp.textTabs.el);
    } else if (cp.textTabs) {
      cp.textTabs.dispose();
      cp.textTabs = undefined;
    }
    const scroll = document.createElement('div');
    scroll.className = 'ctx-scroll';
    const add = document.createElement('button');
    add.className = 'ctx-add-color';
    add.textContent = '+ Добавить';
    // пикер стоит над свотчами: новый свотч не сдвигает его под курсором
    const pickerHost = document.createElement('div');
    pickerHost.className = 'ctx-picker';
    pickerHost.hidden = true;
    let pickerOpen = false;
    const reposition = () => positionCtxPanel(cp);
    add.addEventListener('click', () => {
      pickerOpen = !pickerOpen;
      if (pickerOpen) {
        pickerHead = null;
        buildCustomColorPicker(pickerHost, currentPanelColor() || '#ffffff', choosePickedColor, { eyedropper: true });
        // пикер вместо «Всех цветов»: панель не растягивается на два больших блока
        if (!allColorsCollapsed) {
          allAutoCollapsed = true;
          allColorsCollapsed = true;
          updateCollapsed(true);
        }
      } else if (allAutoCollapsed) {
        allAutoCollapsed = false;
        allColorsCollapsed = false;
        updateCollapsed(true);
      }
      setShown(pickerHost, pickerOpen, reposition);
      add.textContent = pickerOpen ? 'Готово' : '+ Добавить';
    });
    const custom = document.createElement('div');
    custom.className = 'ctx-swatches custom';
    const all = document.createElement('div');
    all.className = 'ctx-swatches';
    const clearLabel =
      textColors && textColorMode === 'background'
        ? 'Без выделения'
        : (table || hasFill) && styleColorTab === 'fill'
          ? 'Без заливки'
          : table && styleColorTab === 'border'
            ? 'Сбросить цвет рамки'
            : table && styleColorTab === 'text'
              ? 'Сбросить цвет текста'
              : sel.length > 0 &&
                  sel.every((e) => supportsBorderRemoval(e, canManageTrigCircle())) &&
                  styleColorTab === 'border' &&
                  !textColors
                ? 'Убрать рамку'
                : null;
    if (clearLabel) {
      const clear = document.createElement('button');
      const frame = clearLabel === 'Убрать рамку';
      clear.className = 'ctx-swatch ctx-swatch-clear' + (frame ? ' ctx-frame-off' : '');
      clear.title = clearLabel;
      clear.setAttribute('aria-label', clearLabel);
      if (!frame) clear.dataset.c = '';
      clear.classList.toggle('active', frame ? !hasVisibleBorder() : !currentPanelColor());
      clear.addEventListener('click', () => {
        if (frame) {
          removeImageFrames();
          removeShapeBorders();
        } else if (!table && clearLabel === 'Без заливки') applyStyleToSelection({ fill: null });
        else chooseColor('');
        rebuildPanel(cp);
      });
      all.appendChild(clear);
    }
    for (const c of clearLabel ? PALETTE.slice(0, -1) : PALETTE)
      all.appendChild(makeSwatch(c, c === currentPanelColor(), chooseColor));
    // сворачивается обёртка без отступов: у сетки есть padding, высота сетки до нуля не доедет
    const allWrap = document.createElement('div');
    allWrap.className = 'ctx-all-colors';
    allWrap.appendChild(all);
    const myHeader = sectionHead('Мои цвета');
    myHeader.classList.add('ctx-section-row');
    myHeader.appendChild(add);
    const allHeader = sectionHead('Все цвета');
    allHeader.classList.add('ctx-section-row');
    const toggle = document.createElement('button');
    toggle.className = 'ctx-section-action';
    function updateCollapsed(animate: boolean): void {
      toggle.textContent = allColorsCollapsed ? 'Развернуть' : 'Свернуть';
      if (animate) setShown(allWrap, !allColorsCollapsed, reposition);
      else allWrap.hidden = allColorsCollapsed;
    }
    toggle.addEventListener('click', () => {
      allAutoCollapsed = false;
      allColorsCollapsed = !allColorsCollapsed;
      updateCollapsed(true);
    });
    // панель пересобрали с открытым пикером (пикер после пересборки закрыт) — «Все цвета» возвращаются
    if (allAutoCollapsed) {
      allAutoCollapsed = false;
      allColorsCollapsed = false;
    }
    allHeader.appendChild(toggle);
    updateCollapsed(false);
    const dropZone = (zone: HTMLElement, addFavorite: boolean) => {
      // «Мои цвета» подсвечивают приёмник синим, пока цвет над зоной
      const over = (on: boolean) => {
        if (addFavorite) zone.classList.toggle('drop-over', on);
      };
      zone.addEventListener('dragover', (e) => {
        if (draggedColor) {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
          over(true);
        }
      });
      zone.addEventListener('dragleave', (e) => {
        if (!(e.relatedTarget instanceof Node && zone.contains(e.relatedTarget))) over(false);
      });
      zone.addEventListener('drop', (e) => {
        over(false);
        if (!draggedColor) return;
        e.preventDefault();
        e.stopPropagation();
        changeFavorite(draggedColor.color, addFavorite);
      });
    };
    const mine = document.createElement('div');
    mine.className = 'ctx-my-colors';
    mine.append(myHeader, pickerHost, custom);
    dropZone(mine, true);
    const allSection = document.createElement('div');
    allSection.append(allHeader, allWrap);
    dropZone(allSection, false);
    // прозрачность — в самом низу «Всех цветов»; не в сворачиваемой обёртке, чтобы не пропадала при сворачивании
    if (
      (textColors && textColorMode === 'background') ||
      (!table && styleColorTab !== 'text' && styleNeedsOpacity(cp.source))
    ) {
      allSection.appendChild(
        buildRange({
          kind: 'opacity',
          title: 'Прозрачность',
          min: OPACITY_MIN,
          max: 1,
          step: 0.01,
          value:
            textColors && textColorMode === 'background'
              ? backgroundOpacity(backgroundColor())
              : styleColorTab === 'fill'
                ? (selected.find((e): e is ShapeEl => e.type === 'shape' && e.shape !== 'line')?.fillOpacity ??
                  selected.find((e): e is ShapeEl => e.type === 'shape' && e.shape !== 'line')?.opacity ??
                  1)
                : (state.style.opacity ?? 1),
          format: (v) => `${Math.round(v * 100)}%`,
          icon: () => OPACITY_ICON,
          onChange: chooseOpacity,
        }),
      );
    }
    scroll.append(mine, allSection);
    p.appendChild(scroll);
    renderCustomSwatches();
  }

  // ----- Ползунки прозрачности и скругления -----

  interface RangeOpts {
    kind: string;
    title: string;
    min: number;
    max: number;
    step: number;
    value: number;
    format: (v: number) => string;
    /** Иконка слева: перерисовывается вместе со значением. */
    icon: (v: number) => string;
    /** first — первое изменение за жест (протягивание или нажатие клавиши): шаг истории. */
    onChange: (v: number, first: boolean) => void;
  }

  /** Строка «иконка — дорожка — значение»; тянется мышью и пальцем, стрелки меняют по шагу. */
  function buildRange(o: RangeOpts): HTMLElement {
    const row = document.createElement('div');
    row.className = `ctx-range ctx-${o.kind}`;
    if (o.kind === 'radius') row.dataset.tipSide = 'right';
    row.title = o.title;
    const icon = document.createElement('span');
    icon.className = 'ctx-range-icon';
    const track = document.createElement('div');
    track.className = 'ctx-range-track';
    track.tabIndex = 0;
    track.setAttribute('role', 'slider');
    track.setAttribute('aria-label', o.title);
    track.setAttribute('aria-valuemin', String(o.min));
    track.setAttribute('aria-valuemax', String(o.max));
    const thumb = document.createElement('div');
    thumb.className = 'ctx-range-thumb';
    track.appendChild(thumb);
    const val = document.createElement('span');
    val.className = 'ctx-range-val';
    row.append(icon, track, val);
    // числа меняются так же, как процент масштаба в МВВ: по режиму анимаций (src/value-counter.ts)
    const counter = createValueCounter(val, o.format, (o.max - o.min) / 200, o.value);
    const snap = (v: number) => Number(Math.min(o.max, Math.max(o.min, Math.round(v / o.step) * o.step)).toFixed(4));
    let value = snap(o.value);
    let fresh = true;
    let painted = false;
    const paint = () => {
      const frac = (value - o.min) / (o.max - o.min);
      thumb.style.left = `${(frac * 100).toFixed(2)}%`;
      track.setAttribute('aria-valuenow', String(value));
      track.setAttribute('aria-valuetext', o.format(value));
      counter.set(value, !painted);
      painted = true;
      icon.innerHTML = o.icon(value);
    };
    const emit = (v: number) => {
      const next = snap(v);
      if (next === value) return;
      value = next;
      paint();
      o.onChange(value, fresh);
      fresh = false;
    };
    const pointTo = (e: PointerEvent) => {
      const r = track.getBoundingClientRect();
      emit(o.min + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (o.max - o.min));
    };
    track.addEventListener('pointerdown', (e) => {
      try {
        track.setPointerCapture(e.pointerId);
      } catch {
        /* синтетический pointer */
      }
      fresh = true;
      pointTo(e);
    });
    track.addEventListener('pointermove', (e) => {
      if (e.buttons > 0) pointTo(e);
    });
    track.addEventListener('keydown', (e) => {
      const page = (o.max - o.min) / 10;
      const to: Record<string, number> = {
        ArrowRight: value + o.step,
        ArrowUp: value + o.step,
        ArrowLeft: value - o.step,
        ArrowDown: value - o.step,
        PageUp: value + page,
        PageDown: value - page,
        Home: o.min,
        End: o.max,
      };
      if (!(e.key in to)) return;
      e.preventDefault();
      e.stopPropagation();
      fresh = true;
      emit(to[e.key]);
    });
    paint();
    return row;
  }

  function buildStikyNotePanel(cp: CtxPanel): void {
    const p = cp.el;
    p.dataset.kind = 'stikyNote';
    const grid = document.createElement('div');
    grid.className = 'stiky-note-stacks';
    for (const [color, label] of STIKY_NOTE_PASTELS) {
      const stack = document.createElement('button');
      stack.type = 'button';
      stack.className = 'stiky-note-stack';
      stack.dataset.color = color;
      stack.title = label;
      stack.style.setProperty('--stiky-note-color', color);
      stack.setAttribute('aria-label', label);
      for (const layer of ['bottom', 'next', 'top']) {
        const sheet = document.createElement('span');
        sheet.className = `stiky-note-sheet stiky-note-sheet--${layer}`;
        sheet.setAttribute('aria-hidden', 'true');
        stack.append(sheet);
      }
      stack.addEventListener('pointerdown', (e) => {
        if (e.isPrimary && e.button === 0) startToolDrop('stikyNote', e, { stack });
      });
      stack.addEventListener('click', (e) => {
        if (e.detail && dropClickBlocked()) return;
        pickUpStikyNote(stack, color, e);
      });
      stack.addEventListener('animationend', (e) => {
        if (e.animationName === 'stiky-note-peel') stack.classList.remove('peeling');
      });
      grid.append(stack);
    }
    p.appendChild(grid);
  }

  // ----- Панели кегля и выравнивания текста (из меню выделения) -----

  /** Панели, которые не группы инструментов (у групп свои id, с этими не совпадают — см. toolbar.ts). */
  const PANEL_KINDS = new Set(['style', 'stikyNote', 'font', 'align', 'format', 'list', 'lineCap', 'filter']);

  function buildPanelBody(cp: CtxPanel): void {
    if (cp.kind === 'style') buildStylePanel(cp);
    else if (cp.kind === 'stikyNote') buildStikyNotePanel(cp);
    else if (cp.kind === 'font') buildFontPanel(cp);
    else if (cp.kind === 'align') buildAlignPanel(cp);
    else if (cp.kind === 'format') buildFormatPanel(cp);
    else if (cp.kind === 'list') buildListPanel(cp);
    else if (cp.kind === 'lineCap') buildLineCapPanel(cp);
    else if (cp.kind === 'filter') buildFilterPanel(cp);
    else buildToolGroupPanel(cp, cp.kind);
  }

  const LINE_CURVE_TITLES: Record<LineCurve, string> = {
    straight: 'Прямая / ломаная',
    ortho: 'Ступенчатая (ортогональная)',
    curve: 'Плавная кривая',
  };
  const LINE_DASH_TITLES: Record<LineDash, string> = {
    solid: 'Сплошная',
    dashed: 'Штриховая',
    dotted: 'Точечная',
  };
  const LINE_CAP_TITLES: Record<LineCap, string> = {
    none: 'Без наконечника',
    arrow: 'Открытая стрелка',
    stealth: 'Стрелка с вогнутым основанием',
    sharp: 'Узкая закрашенная стрелка',
    triangle: 'Закрашенный треугольник',
  };

  interface LinePillInst {
    root: HTMLElement;
    pill: HTMLElement;
    pos: Spring;
  }
  const linePills = new Set<LinePillInst>();
  let linePillLoop = false;

  function ensureLinePillLoop(): void {
    if (linePillLoop) return;
    linePillLoop = true;
    register({
      frame(dt) {
        for (const it of linePills) step(it.pos, dt);
      },
      render() {
        for (const it of [...linePills]) {
          const done = !it.root.isConnected || (Math.abs(it.pos.x - it.pos.t) < 0.002 && Math.abs(it.pos.v) < 0.02);
          if (done) {
            it.pos.x = it.pos.t;
            it.pos.v = 0;
            linePills.delete(it);
          }
          it.pill.style.transform = `translateX(${(it.pos.x * 100).toFixed(2)}%)`;
        }
      },
      settled: () => linePills.size === 0,
    });
  }

  function currentLineOption<T extends string>(source: CtxSource, read: (el: ShapeEl) => T, fallback: T): T | null {
    const lines = source === 'toolbar' ? [] : selectedForStyle().filter(isLineShape);
    if (lines.length === 0) return fallback;
    const first = read(lines[0]);
    return lines.every((l) => read(l) === first) ? first : null;
  }

  function createLineSegGroup<T extends string>(
    kind: 'curve' | 'dash',
    label: string,
    values: readonly T[],
    icons: Record<T, string>,
    titles: Record<T, string>,
    initial: T | null,
    onPick: (value: T) => void,
  ): HTMLElement {
    const group = document.createElement('div');
    group.className = 'ctx-line-seg';
    group.dataset.tipSide = 'right';
    group.dataset.lineGroup = kind;
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', label);
    const pill = document.createElement('span');
    pill.className = 'ctx-line-pill';
    pill.setAttribute('aria-hidden', 'true');
    const idx0 = initial ? values.indexOf(initial) : -1;
    const inst: LinePillInst = { root: group, pill, pos: S(Math.max(0, idx0), 420, 38) };
    pill.style.width = `calc((100% - 4px) / ${values.length})`;
    pill.style.transform = `translateX(${Math.max(0, idx0) * 100}%)`;
    pill.hidden = idx0 < 0;
    (group as HTMLElement & { __linePill?: LinePillInst }).__linePill = inst;
    group.appendChild(pill);
    for (const v of values) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ctx-line-btn' + (v === initial ? ' active' : '');
      btn.dataset.lineValue = v;
      btn.title = titles[v];
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-label', titles[v]);
      btn.setAttribute('aria-checked', String(v === initial));
      btn.innerHTML = icons[v];
      btn.addEventListener('click', () => onPick(v));
      group.appendChild(btn);
    }
    return group;
  }

  function syncLineSegGroup<T extends string>(group: HTMLElement, values: readonly T[], current: T | null): void {
    const btns = [...group.querySelectorAll<HTMLButtonElement>('.ctx-line-btn')];
    btns.forEach((btn) => {
      const active = btn.dataset.lineValue === current;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });
    const inst = (group as HTMLElement & { __linePill?: LinePillInst }).__linePill;
    if (!inst) return;
    const idx = current ? values.indexOf(current) : -1;
    if (idx < 0) {
      inst.pill.hidden = true;
      linePills.delete(inst);
      return;
    }
    const wasHidden = inst.pill.hidden;
    inst.pill.hidden = false;
    const useSpring = !wasHidden && motionEnabled() && !reduceMotion();
    const useCss = !wasHidden && !useSpring && !uiAnimOff() && !reduceMotion();
    group.classList.toggle('line-pill-css', useCss);
    if (useSpring) {
      ensureLinePillLoop();
      tune(inst.pos, 420, 38);
      inst.pos.t = idx;
      linePills.add(inst);
      wake();
    } else {
      linePills.delete(inst);
      inst.pos.x = idx;
      inst.pos.t = idx;
      inst.pos.v = 0;
      inst.pill.style.transform = `translateX(${idx * 100}%)`;
    }
  }

  function syncLineControls(panel: HTMLElement, source: CtxSource): void {
    const curveGroup = panel.querySelector<HTMLElement>('[data-line-group="curve"]');
    if (curveGroup) {
      syncLineSegGroup(curveGroup, LINE_CURVES, currentLineOption(source, lineCurveOf, state.lineStyle.curve));
    }
    const dashGroup = panel.querySelector<HTMLElement>('[data-line-group="dash"]');
    if (dashGroup) {
      syncLineSegGroup(dashGroup, LINE_DASHES, currentLineOption(source, lineDashOf, state.lineStyle.dash));
    }
  }

  function buildLineStyleSection(source: CtxSource): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'ctx-line-opts';
    const curve = currentLineOption(source, lineCurveOf, state.lineStyle.curve);
    const dash = currentLineOption(source, lineDashOf, state.lineStyle.dash);
    const curveRow = createLineSegGroup(
      'curve',
      'Тип изгиба линии',
      LINE_CURVES,
      LINE_CURVE_ICONS,
      LINE_CURVE_TITLES,
      curve,
      (value) => {
        setLineStyle({ curve: value });
        persistStyle();
        if (source !== 'toolbar' && state.selection.size > 0) applyStyleToSelection({ lineCurve: value });
        const sp = panelOf('style');
        if (sp) syncLineControls(sp.el, sp.source);
        refresh();
      },
    );
    const dashRow = createLineSegGroup(
      'dash',
      'Тип линии',
      LINE_DASHES,
      LINE_DASH_ICONS,
      LINE_DASH_TITLES,
      dash,
      (value) => {
        setLineStyle({ dash: value });
        persistStyle();
        if (source !== 'toolbar' && state.selection.size > 0) applyStyleToSelection({ lineDash: value });
        const sp = panelOf('style');
        if (sp) syncLineControls(sp.el, sp.source);
        refresh();
      },
    );
    wrap.append(curveRow, dashRow);
    return wrap;
  }

  function syncLineCapPanel(cp: CtxPanel): void {
    const p = cp.el;
    const side = lineCapSide;
    p.dataset.capSide = side;
    p.setAttribute('aria-label', side === 'start' ? 'Наконечник начала' : 'Наконечник конца');
    const lines = selectedForStyle().filter(isLineShape);
    const current: LineCap | null =
      lines.length > 0 && lines.every((l) => lineCapOf(l, side) === lineCapOf(lines[0], side))
        ? lineCapOf(lines[0], side)
        : null;
    for (const btn of p.querySelectorAll<HTMLButtonElement>('.ctx-line-cap-btn')) {
      const cap = btn.dataset.cap as LineCap;
      const active = cap === current;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.innerHTML = lineCapIcon(cap, side);
    }
  }

  function buildLineCapPanel(cp: CtxPanel): void {
    const p = cp.el;
    p.classList.add('popup-menu');
    p.id = 'line-cap-panel';
    p.dataset.kind = 'lineCap';
    p.dataset.tipSide = 'top';
    p.setAttribute('role', 'menu');
    for (const cap of LINE_CAPS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qm-btn ctx-line-cap-btn';
      btn.dataset.cap = cap;
      btn.title = LINE_CAP_TITLES[cap];
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-label', LINE_CAP_TITLES[cap]);
      btn.addEventListener('click', () => {
        applyStyleToSelection(lineCapSide === 'start' ? { startCap: cap } : { endCap: cap });
        closePanel(cp);
        refresh();
      });
      p.appendChild(btn);
    }
    syncLineCapPanel(cp);
  }

  const FILTER_CHECK_ICON = svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>');

  function toggleFilterPanel(): void {
    const cur = panelOf('filter');
    if (cur) {
      closePanel(cur);
      return;
    }
    const selEls = selectedForStyle();
    const pool = groupSelectionByType(selEls);
    if (selEls.length < 2 || pool.length === 0) return;
    filterSession = {
      pool,
      active: new Set(pool.map((g) => g.type)),
      appliedKey: filterSelectionKey(selEls),
    };
    openCtxPanel('filter', 'quick');
  }

  function buildFilterButton(count: number): HTMLButtonElement {
    const open = ctxOpenFrom('filter', 'quick');
    const countLabel = formatSelectionCount(count);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'qm-btn qm-filter' + (open ? ' active' : '');
    btn.dataset.ctx = 'filter';
    btn.title = 'Фильтр по типам объектов';
    btn.setAttribute('aria-label', `Фильтр: ${countLabel}`);
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-controls', 'selection-filter-panel');
    btn.setAttribute('aria-expanded', String(open));
    const titleSpan = document.createElement('span');
    titleSpan.className = 'qm-filter-label';
    titleSpan.textContent = 'Фильтр';
    const countSpan = document.createElement('span');
    countSpan.className = 'qm-filter-count';
    countSpan.textContent = countLabel;
    const chev = document.createElement('span');
    chev.className = 'qm-filter-chevron';
    chev.setAttribute('aria-hidden', 'true');
    chev.innerHTML = ICONS.chevronDown;
    btn.append(titleSpan, countSpan, chev);
    btn.addEventListener('click', (event) => {
      toggleFilterPanel();
      if (event.detail === 0) panelOf('filter')?.el.querySelector<HTMLButtonElement>('.qm-filter-item')?.focus();
    });
    return btn;
  }

  function syncFilterPanel(cp: CtxPanel): void {
    for (const btn of cp.el.querySelectorAll<HTMLButtonElement>('.qm-filter-item')) {
      const type = btn.dataset.filterType as SelectionFilterType | undefined;
      const active = !!type && !!filterSession?.active.has(type);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    }
  }

  function buildFilterPanel(cp: CtxPanel): void {
    const p = cp.el;
    p.classList.add('popup-menu');
    p.id = 'selection-filter-panel';
    p.dataset.kind = 'filter';
    p.setAttribute('role', 'menu');
    p.setAttribute('aria-label', 'Фильтр по типам');
    const session = filterSession;
    if (!session) return;
    const list = document.createElement('div');
    list.className = 'ctx-scroll qm-filter-list';
    for (const group of session.pool) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qm-filter-item';
      btn.dataset.filterType = group.type;
      btn.setAttribute('role', 'menuitemcheckbox');
      btn.title = 'Клик - оставить этот тип; Ctrl или Shift + клик - выбрать несколько';
      const check = document.createElement('span');
      check.className = 'qm-filter-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = FILTER_CHECK_ICON;
      const icon = document.createElement('span');
      icon.className = 'qm-filter-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = group.icon;
      const name = document.createElement('span');
      name.className = 'qm-filter-name';
      name.textContent = group.label;
      const qty = document.createElement('span');
      qty.className = 'qm-filter-qty';
      qty.textContent = String(group.count);
      btn.append(check, icon, name, qty);
      btn.addEventListener('click', (event) => {
        if (!filterSession) return;
        const multi = event.ctrlKey || event.metaKey || event.shiftKey;
        const existingIds = new Set(state.board.elements.map((e) => e.id));
        if (multi) {
          const nextActive = toggleFilterType(filterSession.active, group.type);
          if (
            nextActive.size === filterSession.active.size &&
            [...nextActive].every((t) => filterSession!.active.has(t))
          ) {
            return;
          }
          const nextIds = filterPoolIds(filterSession.pool, nextActive, existingIds);
          if (nextIds.length === 0) return;
          filterSession.active = nextActive;
          filterSession.appliedKey = `${state.pageId}:${[...nextIds].sort().join(',')}`;
          setSelection(nextIds);
          syncFilterPanel(cp);
          positionCtxPanel(cp);
        } else {
          const nextIds = filterPoolIds(filterSession.pool, new Set([group.type]), existingIds);
          if (nextIds.length === 0) return;
          filterSession = null;
          closePanel(cp);
          setSelection(nextIds);
        }
      });
      list.appendChild(btn);
    }
    p.appendChild(list);
    syncFilterPanel(cp);
  }

  /** Пересобирает содержимое панели на месте (подсветка выбранного после клика). */
  function rebuildPanel(cp: CtxPanel): void {
    cp.el.textContent = '';
    buildPanelBody(cp);
    if (
      cp.kind !== 'filter' &&
      cp.kind !== 'lineCap' &&
      cp.kind !== 'format' &&
      cp.kind !== 'list' &&
      cp.kind !== 'align'
    )
      cp.el.prepend(buildCtxBar(cp));
    cp.baseHeight = 0;
    positionCtxPanel(cp);
  }

  const ALIGN_TITLES: Record<TextAlign, string> = {
    left: 'По левому краю',
    center: 'По центру',
    right: 'По правому краю',
  };
  const VALIGN_TITLES: Record<TextVAlign, string> = { top: 'Сверху', middle: 'Посередине', bottom: 'Снизу' };

  /** Кегль ↔ положение ползунка: шкала логарифмическая, мелкие кегли не теснятся у края. */
  const sizeToPos = (size: number) => Math.log(size / TEXT_SIZE_MIN) / Math.log(TEXT_SIZE_MAX / TEXT_SIZE_MIN);
  const posToSize = (pos: number) => Math.round(TEXT_SIZE_MIN * (TEXT_SIZE_MAX / TEXT_SIZE_MIN) ** pos);

  /** Поле кегля, пока в нём набирают (или тянут ползунок его панели); start — кегль до начала. */
  let fontEdit: { input: HTMLInputElement; start: number } | null = null;

  /**
   * Кегль в меню выделения: стрелки — соседние значения из TEXT_SIZES, клик по числу — ввод вручную
   * и панель с ползунком и готовыми кеглями под ним.
   */
  function fontSizeControl(p: TextProps): HTMLElement {
    const box = document.createElement('div');
    box.className = 'qm-font';
    box.dataset.ctx = 'font';
    box.title = 'Размер текста';
    const input = document.createElement('input');
    input.className = 'qm-font-val';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 5;
    input.setAttribute('aria-label', 'Размер текста');
    input.value = String(Math.round(p.size));
    const steps = document.createElement('div');
    steps.className = 'qm-font-steps';
    const step = (dir: 1 | -1, icon: string, title: string): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = 'qm-font-step';
      b.title = title;
      b.innerHTML = icon;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        const cur = textProps();
        if (cur) setTextProps({ size: stepTextSize(Math.round(cur.size), dir) });
      });
      return b;
    };
    steps.append(step(1, ICONS.chevronUp, 'Крупнее'), step(-1, ICONS.chevronDown, 'Мельче'));
    box.append(input, steps);
    input.addEventListener('focus', () => {
      fontEdit = { input, start: Math.round(p.size) };
      input.select();
      openCtxPanel('font', 'quick');
    });
    input.addEventListener('input', () => checkFontInput(false));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const size = checkFontInput(true);
        if (size !== null) finishFontEdit(size);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finishFontEdit(null);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // как у числового поля: стрелки — соседний кегль из списка
        e.preventDefault();
        const cur = checkFontInput(false) ?? fontEdit?.start ?? TEXT_SIZE;
        pickFontSize(stepTextSize(cur, e.key === 'ArrowUp' ? 1 : -1), false);
      }
    });
    // ушли из поля (не в его панель — та фокус не берёт): верное значение применяется, ошибочное — нет
    input.addEventListener('blur', () => {
      if (fontEdit?.input === input) finishFontEdit(checkFontInput(false));
    });
    return box;
  }

  /** Проверка набранного кегля: ошибка — красная рамка и подсказка; strict — пустое поле тоже ошибка. */
  function checkFontInput(strict: boolean): number | null {
    const f = fontEdit;
    if (!f) return null;
    const r = parseTextSize(f.input.value);
    const error = 'error' in r && (strict || f.input.value.trim() !== '') ? r.error : '';
    f.input.classList.toggle('invalid', !!error);
    f.input.setAttribute('aria-invalid', String(!!error));
    f.input.title = error;
    return 'size' in r ? r.size : null;
  }

  /** Кегль из панели или стрелками поля: применяется сразу; close — ввод на этом закончен. */
  function pickFontSize(size: number, close: boolean): void {
    if (close) {
      finishFontEdit(size);
      return;
    }
    if (fontEdit) {
      fontEdit.input.value = String(size);
      checkFontInput(false);
    }
    setTextProps({ size });
    const cp = panelOf('font');
    if (cp) rebuildPanel(cp);
  }

  /** Конец ввода кегля: применить (null — ничего), закрыть панель, вернуть фокус редактору текста. */
  function finishFontEdit(size: number | null): void {
    const f = fontEdit;
    if (!f) return;
    fontEdit = null;
    const cp = panelOf('font');
    if (cp) closePanel(cp);
    const cur = textProps();
    if (size !== null && cur && (size !== Math.round(cur.size) || (size === 0) !== cur.auto)) setTextProps({ size });
    // ввод текста продолжается с того же места
    if (editing) {
      if (editing.rich) editing.rich.focus();
      else editing.field.focus();
    } else if (tableUI?.textEditor) tableUI.textEditor.focus();
    else f.input.blur();
    refresh();
  }

  /** Ползунок кегля и готовые значения под ним в ряд (у надписей фигур — ещё «Авто»). */
  function buildFontPanel(cp: CtxPanel): void {
    const p = cp.el;
    p.dataset.kind = 'font';
    const props = textProps();
    const size = checkFontInput(false) ?? props?.size ?? TEXT_SIZE;
    p.appendChild(
      buildRange({
        kind: 'font-size',
        title: 'Размер текста',
        min: 0,
        max: 1,
        step: 0.001,
        value: sizeToPos(size),
        format: (v) => String(posToSize(v)),
        icon: () => FONT_ICON,
        onChange: (v, first) => {
          const s = posToSize(v);
          if (fontEdit) {
            fontEdit.input.value = String(s);
            checkFontInput(false);
          }
          setTextProps({ size: s }, first);
          for (const c of p.querySelectorAll<HTMLElement>('.ctx-font-chip'))
            c.classList.toggle('active', Number(c.dataset.size) === s);
        },
      }),
    );
    const chips = document.createElement('div');
    chips.className = 'ctx-font-chips';
    const chip = (label: string, value: number, active: boolean, title: string): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = 'ctx-font-chip' + (active ? ' active' : '');
      b.dataset.size = String(value);
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', () => pickFontSize(value, true));
      return b;
    };
    if (props?.shapes) chips.appendChild(chip('Авто', 0, props.auto, 'Подбирать размер под фигуру'));
    for (const s of TEXT_SIZES) chips.appendChild(chip(String(s), s, !props?.auto && Math.round(size) === s, `${s}`));
    p.appendChild(chips);
  }

  /** Выравнивание надписи: по горизонтали и по вертикали, по три кнопки в ряд. */
  function buildAlignPanel(cp: CtxPanel): void {
    const p = cp.el;
    p.dataset.kind = 'align';
    const props = textProps();
    const row = <K extends string>(
      icons: Record<K, string>,
      titles: Record<K, string>,
      cur: K | undefined,
      apply: (v: K) => StylePatch,
    ) => {
      const r = document.createElement('div');
      r.className = 'ctx-align-row';
      for (const v of Object.keys(icons) as K[]) {
        const b = document.createElement('button');
        b.className = 'tool' + (v === cur ? ' active' : '');
        b.dataset.align = v;
        b.title = titles[v];
        b.innerHTML = icons[v];
        b.addEventListener('click', () => {
          setTextProps(apply(v));
          rebuildPanel(cp);
        });
        r.appendChild(b);
      }
      return r;
    };
    p.append(row(ALIGN_ICONS, ALIGN_TITLES, props?.align, (align) => ({ align })));
    if (props?.vertical) p.append(row(VALIGN_ICONS, VALIGN_TITLES, props.valign, (valign) => ({ valign })));
  }

  // ----- Плавающее меню быстрых настроек выделения -----

  function quickMenuEl(): HTMLElement {
    return document.getElementById('quick-menu')!;
  }

  /** Есть ли смысл в «выше/ниже»: выделенное пересекается (по bbox) с невыделенным над ним / под ним. */
  function layerMoves(): { up: boolean; down: boolean } {
    type Box = { x0: number; y0: number; x1: number; y1: number };
    const hit = (a: Box, b: Box) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
    const boxes = state.board.elements.map(elementAABB);
    // общая рамка выделения — дешёвый отсев невыделенных, которые точно ни с чем не пересекаются
    const all: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    state.board.elements.forEach((el, i) => {
      if (!state.selection.has(el.id)) return;
      const a = boxes[i];
      all.x0 = Math.min(all.x0, a.x0);
      all.y0 = Math.min(all.y0, a.y0);
      all.x1 = Math.max(all.x1, a.x1);
      all.y1 = Math.max(all.y1, a.y1);
    });
    const selBelow: Box[] = []; // выделенные, пройденные ранее (ниже текущего)
    const otherBelow: Box[] = []; // невыделенные, пройденные ранее
    let up = false,
      down = false;
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      if (state.selection.has(state.board.elements[i].id)) {
        if (!down && otherBelow.some((b) => hit(a, b))) down = true;
        selBelow.push(a);
      } else {
        if (!hit(a, all)) continue;
        if (!up && selBelow.some((b) => hit(a, b))) up = true;
        otherBelow.push(a);
      }
      if (up && down) break;
    }
    return { up, down };
  }

  let layerPanelOpen = false;
  let layerPanelSelection = '';
  let layerClickTimer = 0;

  function buildLayerControl(sel: Element[], moves: { up: boolean; down: boolean }): HTMLElement {
    const root = document.createElement('div');
    root.className = 'qm-layers';
    const pinned = sel.length > 0 && sel.every((e) => e.layerPin === sel[0].layerPin) ? sel[0].layerPin : undefined;
    const button = document.createElement('button');
    button.className = 'qm-btn qm-layer-icon' + (layerPanelOpen ? ' active' : '');
    button.title = 'Слои: открыть ползунок для перемещения и закрепления';
    button.setAttribute('aria-label', button.title);
    button.innerHTML = ICONS.layers + (pinned ? '<span class="qm-layer-pin">📌</span>' : '');
    button.addEventListener('click', () => {
      layerPanelOpen = !layerPanelOpen;
      updateQuickMenu();
    });
    root.appendChild(button);
    const arrows = document.createElement('div');
    arrows.className = 'qm-layer-arrows';
    const arrow = (direction: 'top' | 'bottom', visible: boolean) => {
      if (!visible) return;
      const b = document.createElement('button');
      b.className = 'qm-layer-arrow';
      b.title =
        direction === 'top'
          ? 'Выше на слой; двойной клик - наверх; удержание - закрепить наверху'
          : 'Ниже на слой; двойной клик - вниз; удержание - закрепить внизу';
      b.setAttribute('aria-label', b.title);
      b.innerHTML = direction === 'top' ? ICONS.layerTop : ICONS.layerBottom;
      let hold = 0,
        held = false;
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        held = false;
        hold = window.setTimeout(() => {
          held = true;
          clearTimeout(layerClickTimer);
          pinSelectionLayer(direction);
        }, 600);
      });
      for (const event of ['pointerup', 'pointercancel', 'pointerleave'] as const)
        b.addEventListener(event, () => clearTimeout(hold));
      b.addEventListener('click', (e) => {
        if (held) {
          held = false;
          return;
        }
        if (e.detail >= 2) {
          clearTimeout(layerClickTimer);
          moveSelectionLayer(direction === 'top' ? state.board.elements.length : 0);
        } else {
          clearTimeout(layerClickTimer);
          layerClickTimer = window.setTimeout(() => (direction === 'top' ? bringForward() : sendBackward()), 250);
        }
      });
      arrows.appendChild(b);
    };
    arrow('top', moves.up);
    arrow('bottom', moves.down);
    if (arrows.childElementCount) root.appendChild(arrows);
    if (layerPanelOpen) {
      const panel = document.createElement('div');
      panel.className = 'qm-layer-panel';
      const rest = state.board.elements.filter((e) => !state.selection.has(e.id));
      const first = state.board.elements.findIndex((e) => state.selection.has(e.id));
      let value = state.board.elements.slice(0, first).filter((e) => !state.selection.has(e.id)).length;
      const track = document.createElement('div');
      track.className = 'qm-layer-track';
      const count = rest.length + 1;
      for (let i = 0; i < count; i++) {
        const tick = document.createElement('span');
        tick.className = 'qm-layer-tick';
        tick.style.bottom = `${count === 1 ? 50 : (i * 100) / (count - 1)}%`;
        track.appendChild(tick);
      }
      const thumb = document.createElement('button');
      thumb.className = 'qm-layer-thumb' + (pinned ? ' pinned' : '');
      thumb.title = pinned ? 'Нажмите, чтобы открепить слой' : 'Нажмите, чтобы закрепить слой';
      thumb.setAttribute('aria-label', thumb.title);
      const place = () => {
        thumb.style.bottom = `${count === 1 ? 50 : (value * 100) / (count - 1)}%`;
      };
      place();
      track.appendChild(thumb);
      panel.appendChild(track);
      root.appendChild(panel);
      let startY = 0,
        dragging = false,
        startedOnThumb = false;
      let original: Element[] | null = null;
      const fromPointer = (y: number) => {
        const r = track.getBoundingClientRect();
        const nextValue = Math.max(0, Math.min(count - 1, Math.round(((r.bottom - y) / r.height) * (count - 1))));
        if (state.layerPreview && nextValue === value) return;
        value = nextValue;
        place();
        if (original) {
          state.layerPreview = selectionLayerOrder(original, value);
          requestRender();
        }
      };
      const cancelPreview = () => {
        original = null;
        if (state.layerPreview) {
          state.layerPreview = null;
          requestRender();
        }
      };
      track.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        startY = e.clientY;
        dragging = false;
        startedOnThumb = e.target === thumb;
        original = state.board.elements;
        track.setPointerCapture(e.pointerId);
        if (!startedOnThumb) {
          dragging = true;
          fromPointer(e.clientY);
        }
      });
      track.addEventListener('pointermove', (e) => {
        if (!track.hasPointerCapture(e.pointerId)) return;
        if (Math.abs(e.clientY - startY) > 4) dragging = true;
        if (dragging) fromPointer(e.clientY);
      });
      track.addEventListener('pointerup', (e) => {
        if (!track.hasPointerCapture(e.pointerId)) return;
        const unchanged = original === state.board.elements;
        cancelPreview();
        track.releasePointerCapture(e.pointerId);
        if (!unchanged) return;
        if (dragging) moveSelectionLayer(value);
        else if (startedOnThumb) pinSelectionLayer(pinned ? null : value >= (count - 1) / 2 ? 'top' : 'bottom');
      });
      track.addEventListener('pointercancel', cancelPreview);
      track.addEventListener('lostpointercapture', cancelPreview);
      thumb.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          moveSelectionLayer(value + (e.key === 'ArrowUp' ? 1 : -1));
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pinSelectionLayer(pinned ? null : value >= (count - 1) / 2 ? 'top' : 'bottom');
        }
      });
    }
    return root;
  }

  document.addEventListener('pointerdown', (e) => {
    if (layerPanelOpen && e.target instanceof window.Element && !e.target.closest('.qm-layers')) {
      layerPanelOpen = false;
      document.querySelector('.qm-layer-panel')?.remove();
    }
  });

  function copyImageButton(): HTMLButtonElement {
    const copyImage = document.createElement('button');
    copyImage.className = 'qm-btn';
    copyImage.title = macKeys('Копировать как изображение (Ctrl+Shift+C)');
    copyImage.setAttribute('aria-label', copyImage.title);
    copyImage.innerHTML = ICONS.copyImage;
    copyImage.addEventListener('click', () => {
      void copySelectionAsImage();
    });
    return copyImage;
  }

  /** «Отправить в чат»: выделенное — вложением в поле ввода чата (панель ЧУ, вкладка «Чат»). */
  function sendToChatButton(): HTMLButtonElement | null {
    if (!collabActive() || !chatAvailable() || !chatCanWrite() || selectionAttachBlock()) return null;
    const b = document.createElement('button');
    b.className = 'qm-btn qm-send-chat';
    b.title = 'Отправить в чат';
    b.setAttribute('aria-label', b.title);
    b.innerHTML = ICONS.sendChat;
    b.addEventListener('click', () => {
      void attachSelection().then((err) => {
        if (err) showToast(err);
        else openChat();
      });
    });
    return b;
  }

  const FORMAT_BUTTONS = [
    ['bold', 'b', 'B', 'Полужирный (Ctrl+B)'],
    ['italic', 'i', 'I', 'Курсив (Ctrl+I)'],
    ['underline', 'u', 'U', 'Подчёркнутый (Ctrl+U)'],
    ['strike', 's', 'S', 'Зачёркнутый'],
  ] as const;

  function buildFormatButton(): HTMLButtonElement {
    const toggle = document.createElement('button');
    const expanded = ctxOpenFrom('format', 'quick');
    toggle.className = 'qm-btn qm-format-toggle' + (expanded ? ' active' : '');
    toggle.dataset.ctx = 'format';
    toggle.title = 'Форматирование';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-controls', 'text-format-panel');
    toggle.innerHTML = ICONS.textFormat;
    toggle.addEventListener('click', (event) => {
      toggleCtxPanel('format', 'quick');
      if (event.detail === 0) panelOf('format')?.el.querySelector('button')?.focus();
    });
    return toggle;
  }

  function buildFormatPanel(cp: CtxPanel): void {
    const p = cp.el;
    p.classList.add('popup-menu');
    p.id = 'text-format-panel';
    p.dataset.kind = 'format';
    p.setAttribute('role', 'group');
    p.setAttribute('aria-label', 'Форматирование текста');
    for (const [flag, suffix, glyph, label] of FORMAT_BUTTONS) {
      const button = document.createElement('button');
      button.className = 'qm-btn qm-text-' + suffix;
      button.dataset.textFlag = flag;
      button.textContent = glyph;
      button.title = macKeys(label);
      button.setAttribute('aria-label', label.split(' (')[0]);
      button.addEventListener('click', () => toggleTextFlag(flag));
      p.appendChild(button);
    }
    syncFormatPanel(cp);
  }

  function syncFormatPanel(cp: CtxPanel): void {
    const flags = activeTextFlags();
    for (const button of cp.el.querySelectorAll<HTMLButtonElement>('[data-text-flag]')) {
      const active = flags[button.dataset.textFlag as TextFlag];
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  document.addEventListener('selectionchange', () => {
    const editor = editing?.rich ?? tableUI?.textEditor;
    if (!editor) return;
    editor.rememberSelection();
    const format = panelOf('format');
    if (format) syncFormatPanel(format);
    const panel = panelOf('style');
    if (panel) updateSwatchActive(panel.el, currentPanelColor());
    if (!editing) return;
    const indicator = quickMenuEl().querySelector<HTMLElement>('.qm-style .style-ind');
    const color = editedTextColor();
    if (indicator && color !== undefined)
      (indicator.firstElementChild as HTMLElement).style.background = color || 'transparent';
  });

  function syncStylePanelSelection(): void {
    const stylePanel = panelOf('style');
    if (stylePanel && stylePanel.source === 'quick' && !stylePanel.detached && !ctxAnchor(stylePanel)) {
      closePanel(stylePanel);
      return;
    }
    const selectionKey = `${state.pageId}:${[...state.selection].sort().join(',')}`;
    const captionColor = stylePanel?.source === 'quick' && editing?.target === 'shape';
    const table = tableStyleSelection(stylePanel?.source);
    const caps = selectionCapabilities(selectedForStyle(), {
      canManageTrig: canManageTrigCircle(),
      editingId: editing?.el?.id,
    });
    const showLineOpts =
      !!stylePanel &&
      ((stylePanel.source === 'toolbar' && (state.tool === 'line' || state.tool === 'arrow')) || caps.lineStyle);
    if (
      stylePanel &&
      (stylePanel.el.dataset.selection !== selectionKey ||
        stylePanel.el.dataset.caption !== String(captionColor) ||
        stylePanel.el.dataset.table !== (table?.id ?? '') ||
        stylePanel.el.dataset.linePanel !== String(showLineOpts))
    ) {
      styleColorTab = table ? 'fill' : captionColor ? 'text' : 'border';
      if (table || stylePanel.el.dataset.table) textColorMode = 'text';
      rebuildPanel(stylePanel);
    } else if (stylePanel) {
      if (table) {
        const slider = stylePanel.el.querySelector('.ctx-radius [role="slider"]');
        const radius = tableUI.wholeTableSelected(table)
          ? String(Math.min(RADIUS_MAX, Math.round(table.radius ?? 0)))
          : null;
        if ((slider?.getAttribute('aria-valuenow') ?? null) !== radius) {
          rebuildPanel(stylePanel);
          return;
        }
      }
      if (showLineOpts) syncLineControls(stylePanel.el, stylePanel.source);
      updateSwatchActive(stylePanel.el, currentPanelColor());
      stylePanel.el.style.setProperty('--ink', currentPanelColor() || 'transparent');
    }
  }

  function quickColorButton(title: string, hasInk: boolean, color: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'qm-btn qm-style' + (ctxOpenFrom('style', 'quick') ? ' active' : '');
    button.dataset.ctx = 'style';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.appendChild(styleIndicator(hasInk, { ...state.style, color }));
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => toggleStylePanel('quick'));
    return button;
  }

  let boardFontSelect: SpringSelect | undefined;
  let boardFontOptions = '';
  const textDirectionIcon = svg('<path d="M3 5h11M8.5 5v12m7-4h6m-3-3 3 3-3 3"/>');

  function selectedTextLayouts(): TextLayoutStyle[] {
    if (tableUI?.table) return tableUI.textLayouts();
    if (editing && !editing.el) return [editing];
    const selEls = selectedForStyle();
    if (!selEls.length) return [];
    const caps = selectionCapabilities(selEls, { canManageTrig: canManageTrigCircle(), editingId: editing?.el?.id });
    if (!caps.textLayout) return [];
    return selEls as (TextEl | ShapeEl | StikyNoteEl)[];
  }

  function changeTextLayout(patch: TextLayoutStyle): void {
    if (tableUI?.table) tableUI.setTextLayout(patch);
    else if (editing && !editing.el) Object.assign(editing, patch);
    else applyStyleToSelection(patch);
    if (patch.font && document.fonts)
      void document.fonts.load('16px ' + fontFamily(patch.font), 'Aa Яя').catch(() => {});
    if (editing) {
      syncLiveText();
      positionEditor();
    }
    refresh();
  }

  function syncListPanel(cp: CtxPanel): void {
    const layouts = selectedTextLayouts();
    for (const option of cp.el.querySelectorAll<HTMLButtonElement>('[data-list-style]')) {
      const active = layouts.length > 0 && layouts.every((layout) => layout.list === option.dataset.listStyle);
      option.classList.toggle('active', active);
      option.setAttribute('aria-pressed', String(active));
    }
  }

  function buildListPanel(cp: CtxPanel): void {
    cp.el.classList.add('popup-menu');
    cp.el.dataset.kind = 'list';
    cp.el.id = 'text-list-panel';
    cp.el.setAttribute('role', 'group');
    cp.el.setAttribute('aria-label', 'Список');
    for (const [list, title, icon] of [
      ['bullet', 'Маркированный список', ICONS.list],
      ['number', 'Нумерованный список', ICONS.numberedList],
    ] as const) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'qm-btn';
      option.dataset.listStyle = list;
      option.title = title;
      option.setAttribute('aria-label', title);
      option.innerHTML = icon;
      option.addEventListener('click', () => {
        changeTextLayout({ list: option.getAttribute('aria-pressed') === 'true' ? undefined : list });
        syncListPanel(cp);
      });
      cp.el.append(option);
    }
    syncListPanel(cp);
  }

  function textLayoutControls(): HTMLElement[] {
    const layouts = selectedTextLayouts();
    if (!layouts.length) return [];
    const fonts = layouts.map((layout) => layout.font ?? 'Inter');
    const mixed = fonts.some((font) => font !== fonts[0]);
    const font = mixed ? '' : fonts[0];
    const values = [...new Set<string>([...BOARD_FONTS, ...fonts])];
    const options = [
      ...(mixed ? [{ value: '', label: 'Разные', disabled: true }] : []),
      ...values.map((name) => ({ value: name, label: name, fontFamily: fontFamily(name) })),
    ];
    const key = options.map((option) => option.value).join('|');
    if (!boardFontSelect) {
      boardFontSelect = createSpringSelect({
        className: 'qm-typeface',
        label: 'Шрифт',
        value: font,
        options,
        align: 'start',
        scrollable: true,
        menuClassName: 'board-font-menu',
        onChange: (value) => changeTextLayout({ font: value }),
      });
    } else if (key !== boardFontOptions) boardFontSelect.setOptions(options, font);
    else boardFontSelect.setValue(font);
    boardFontOptions = key;
    boardFontSelect.el.style.fontFamily = font ? fontFamily(font) : '';

    const list = document.createElement('button');
    list.type = 'button';
    list.className = 'qm-btn';
    list.dataset.ctx = 'list';
    list.title = 'Список';
    list.setAttribute('aria-label', list.title);
    list.setAttribute('aria-controls', 'text-list-panel');
    list.setAttribute('aria-expanded', String(ctxOpenFrom('list', 'quick')));
    list.innerHTML = ICONS.list;
    list.addEventListener('click', (event) => {
      toggleCtxPanel('list', 'quick');
      if (event.detail === 0) panelOf('list')?.el.querySelector('button')?.focus();
    });
    const listPanel = panelOf('list');
    if (listPanel) syncListPanel(listPanel);

    const vertical = layouts.every((layout) => layout.vertical);
    const direction = document.createElement('button');
    direction.type = 'button';
    direction.className = 'qm-btn qm-text-direction';
    direction.title = 'Направление текста';
    direction.setAttribute('aria-label', direction.title);
    direction.setAttribute('aria-pressed', String(vertical));
    direction.innerHTML = textDirectionIcon;
    direction.addEventListener('click', () => changeTextLayout({ vertical: !vertical }));
    return [boardFontSelect.el, list, direction];
  }

  function buildAlignButton(align: TextAlign): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'qm-btn qm-align' + (ctxOpenFrom('align', 'quick') ? ' active' : '');
    button.dataset.ctx = 'align';
    button.title = 'Выравнивание текста';
    button.setAttribute('aria-label', button.title);
    button.innerHTML = ALIGN_ICONS[align];
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => toggleCtxPanel('align', 'quick'));
    return button;
  }

  function mathEditMenu(el: MathEl): HTMLElement {
    if (el.source === 'keyboard') {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'qm-btn';
      edit.title = 'Редактировать';
      edit.setAttribute('aria-label', edit.title);
      edit.innerHTML = ICONS.pen;
      edit.addEventListener('click', () => editKeyboardMath(el));
      return edit;
    }
    const menu = document.createElement('details');
    menu.className = 'qm-math-copy';
    const label = document.createElement('summary');
    label.className = 'qm-btn';
    label.title = 'Редактировать';
    label.setAttribute('role', 'button');
    label.setAttribute('aria-label', label.title);
    label.innerHTML = ICONS.pen;
    const list = document.createElement('div');
    list.className = 'qm-math-formats';
    const ink = document.createElement('button');
    ink.type = 'button';
    ink.textContent = 'Редактировать от руки';
    ink.disabled = !el.strokes?.length;
    if (ink.disabled) ink.title = 'Нет штрихов, соответствующих текущей формуле';
    ink.addEventListener('click', () => {
      menu.open = false;
      editHandwrittenMath(el);
    });
    const keyboard = document.createElement('button');
    keyboard.type = 'button';
    keyboard.textContent = 'Редактировать с клавиатуры';
    keyboard.addEventListener('click', () => {
      menu.open = false;
      editKeyboardMath(el);
    });
    list.append(ink, keyboard);
    menu.append(label, list);
    return menu;
  }

  function mathGraphControl(el: MathEl, open: boolean): HTMLElement {
    const control = document.createElement('div');
    control.className = 'qm-math-graph';
    const menu = document.createElement('details');
    menu.className = 'qm-math-copy';
    menu.dataset.graphFor = el.id;
    menu.open = open;
    const label = document.createElement('summary');
    label.className = 'qm-btn';
    label.title = 'Действия с графиком';
    label.setAttribute('role', 'button');
    label.setAttribute('aria-label', label.title);
    label.innerHTML = ICONS.graph;
    const list = document.createElement('div');
    list.className = 'qm-math-formats qm-math-graph-options';
    const build = document.createElement('button');
    build.type = 'button';
    build.textContent = 'Построить график';
    const existing = document.createElement('button');
    existing.type = 'button';
    existing.textContent = 'Добавить на существующую координатную плоскость';
    existing.addEventListener('click', () => {
      menu.open = false;
      graphFromFormula(el, 'existing');
    });
    build.addEventListener('click', () => {
      menu.open = false;
      graphFromFormula(el, 'new');
    });
    list.append(build);
    if (state.board.elements.some((element) => element.type === 'coordinatePlane')) list.append(existing);
    menu.addEventListener('toggle', () => {
      if (!menu.open) return;
      const bounds = document.getElementById('canvas-wrap')!.getBoundingClientRect();
      const anchor = menu.getBoundingClientRect();
      const left = Math.max(bounds.left + 8, Math.min(anchor.left, bounds.right - list.offsetWidth - 8));
      list.style.left = `${left - anchor.left}px`;
      list.classList.toggle('below', anchor.top - list.offsetHeight - 6 < bounds.top + 8);
    });
    menu.append(label, list);
    control.append(menu);
    return control;
  }

  function mathCopyMenu(el: MathEl): HTMLDetailsElement {
    const menu = document.createElement('details');
    menu.className = 'qm-math-copy';
    menu.dataset.elementId = el.id;
    const label = document.createElement('summary');
    label.className = 'qm-btn';
    label.title = 'Копировать формулу как';
    label.setAttribute('role', 'button');
    label.setAttribute('aria-label', label.title);
    label.innerHTML = ICONS.copyFormula;
    menu.append(label);
    const list = document.createElement('div');
    list.className = 'qm-math-formats qm-math-copy-formats';
    menu.addEventListener('toggle', () => {
      if (!menu.open) return;
      const bounds = document.getElementById('canvas-wrap')!.getBoundingClientRect();
      const anchor = menu.getBoundingClientRect();
      const left = Math.max(bounds.left + 8, Math.min(anchor.left, bounds.right - list.offsetWidth - 8));
      list.style.left = `${left - anchor.left}px`;
      const below = anchor.top - list.offsetHeight - 6 < bounds.top + 8;
      list.classList.toggle('below', below);
    });
    for (const [format, value] of [
      ['Math', el.math],
      ['LaTeX', el.latex],
      ['MathML', el.mathml],
    ]) {
      const option = document.createElement('button');
      option.type = 'button';
      option.textContent = format!;
      option.addEventListener('click', async () => {
        if (!canCopyCurrentBoard()) return;
        menu.open = false;
        try {
          const text = value ?? (await mathPicture(el.latex, el.color).promise).mathml;
          if (!canCopyCurrentBoard()) return;
          const native = (window as unknown as { doskaAPI?: { copyText?: (text: string) => Promise<void> } }).doskaAPI;
          if (native?.copyText) await native.copyText(text);
          else await navigator.clipboard.writeText(text);
          showToast('Формула скопирована');
        } catch {
          showToast('Не удалось скопировать формулу');
        }
      });
      list.append(option);
    }
    menu.append(list);
    return menu;
  }

  function closeOrphanQuickPanels(): void {
    for (const cp of [...ctxPanels]) {
      if (!cp.detached && cp.source === 'quick' && !ctxAnchor(cp)) closePanel(cp);
    }
  }

  function updateQuickMenu(): void {
    const qm = quickMenuEl();
    // кегль набирают в поле меню — меню не пересобираем, иначе поле пропадёт из-под курсора
    if (fontEdit && !qm.hidden) {
      positionQuickMenu();
      return;
    }
    const selEls = selectedForStyle();
    const curFilterKey = filterSelectionKey(selEls);
    if (filterSession && curFilterKey !== filterSession.appliedKey) {
      filterSession = null;
      const fp = panelOf('filter');
      if (fp) closePanel(fp);
    }
    // при вводе текста меню остаётся (у нового текста — над редактором); у липкого стикера — нет: оформлять нечего
    if (state.view !== 'board' || (selEls.length === 0 && !editingNewText() && editing?.target !== 'stikyNote')) {
      boardFontSelect?.close(true);
      filterSession = null;
      qm.hidden = true;
      closeOrphanQuickPanels();
      return;
    }
    const selectionKey = selEls
      .map((e) => e.id)
      .sort()
      .join(',');
    if (selectionKey !== layerPanelSelection) {
      layerPanelOpen = false;
      layerPanelSelection = selectionKey;
    }
    qm.hidden = false;
    const previousCopyMenu = qm.querySelector<HTMLDetailsElement>('.qm-math-copy[data-element-id][open]');
    const previousGraphMenu = qm.querySelector<HTMLDetailsElement>('[data-graph-for][open]');
    qm.textContent = '';
    const formula = selEls.length === 1 && selEls[0].type === 'math' ? selEls[0] : null;
    const table = tableUI?.table;
    const showFilter = !editing && !table && (selEls.length >= 2 || (!!filterSession && selEls.length >= 1));
    const appendMathCopy = () => {
      if (!formula || !canCopyCurrentBoard()) return;
      const menu = mathCopyMenu(formula);
      menu.open = previousCopyMenu?.dataset.elementId === formula.id;
      qm.append(menu);
    };
    // читатель (править доску не может): если автор разрешил — копия картинкой и в чат; реакции и комментарии —
    // кнопками под объектом (src/annot-layer.ts)
    if (!canEditBoard()) {
      appendMathCopy();
      const copyBtn = canCopyCurrentBoard() ? copyImageButton() : null;
      const toChat = sendToChatButton();
      if (showFilter && (copyBtn || toChat)) qm.appendChild(buildFilterButton(selEls.length));
      if (copyBtn) qm.appendChild(copyBtn);
      if (toChat) qm.appendChild(toChat);
      if (!qm.hasChildNodes()) {
        qm.hidden = true;
        closeOrphanQuickPanels();
        return;
      }
      positionQuickMenu();
      closeOrphanQuickPanels();
      const fp = panelOf('filter');
      if (fp) {
        syncFilterPanel(fp);
        positionCtxPanel(fp);
      }
      return;
    }
    qm.classList.toggle('qm-table', !!table);
    if (table) {
      const color = tableUI.rangeColor('fill');
      const props = textProps()!;
      qm.hidden = !tableUI.mountQuickMenu(qm, table, [
        quickColorButton('Цвет ячеек, рамки и текста', false, color),
        buildFormatButton(),
        fontSizeControl(props),
        buildAlignButton(props.align),
        ...textLayoutControls(),
      ]);
      const format = panelOf('format');
      if (format) syncFormatPanel(format);
      if (!qm.hidden) positionQuickMenu();
      closeOrphanQuickPanels();
      return;
    }
    if (showFilter) qm.appendChild(buildFilterButton(selEls.length));
    const caps = selectionCapabilities(selEls, {
      canManageTrig: canManageTrigCircle(),
      editingId: editing?.el?.id,
    });
    // цвет и толщина — одна кнопка и одна панель; показывается только если каждый выделенный элемент поддерживает настройку цвета
    const hasInk = caps.width;
    if (editingNewText() || editing?.target === 'stikyNote' || caps.color) {
      const title = 'Палитра';
      qm.appendChild(quickColorButton(title, hasInk, editedTextColor() ?? state.style.color));
    }
    if (selEls.length === 1 && selEls[0].type === 'task' && isTeacher() && canEditBoard()) {
      const task = selEls[0];
      const editBtn = document.createElement('button');
      editBtn.className = 'qm-btn qm-task-edit';
      editBtn.title = 'Редактировать задание';
      editBtn.setAttribute('aria-label', editBtn.title);
      editBtn.innerHTML = ICONS.pen;
      editBtn.addEventListener('click', () => editTaskElement(task));
      qm.appendChild(editBtn);
    }
    if (selEls.length === 1 && selEls[0].type === 'image' && !selEls[0].page && canEditBoard()) {
      const image = selEls[0];
      const crop = document.createElement('button');
      crop.className = 'qm-btn qm-crop';
      crop.title = 'Кадрировать';
      crop.setAttribute('aria-label', 'Кадрировать');
      crop.innerHTML = ICONS.crop;
      crop.addEventListener('click', () => startCrop(image));
      qm.appendChild(crop);
    }
    // жирность, курсив, кегль и выравнивание — только если каждый выделенный элемент поддерживает эти свойства
    const tp = textProps();
    if (formula && tp) {
      if (canTouchElement(formula)) {
        qm.append(fontSizeControl(tp));
        qm.append(mathEditMenu(formula));
      }
      if (canManagePlaneGraphs() && canTouchElement(formula)) {
        qm.append(mathGraphControl(formula, previousGraphMenu?.dataset.graphFor === formula.id));
      }
    } else if (tp && (editingNewText() || editing?.target === 'stikyNote' || caps.textAlign)) {
      if (editingNewText() || (editing?.target !== 'stikyNote' && caps.textFormat))
        qm.append(buildFormatButton(), fontSizeControl(tp));
      const format = panelOf('format');
      if (format) syncFormatPanel(format);
      qm.appendChild(buildAlignButton(tp.align));
    }
    appendMathCopy();
    if (selectedTextLayouts().length) qm.append(...textLayoutControls());
    else boardFontSelect?.close(true);
    // при вводе — только оформление: слои, группы и удаление — когда ввод закончат
    if (editing) {
      positionQuickMenu();
      closeOrphanQuickPanels();
      return;
    }
    // наконечники и обмен концов — только если каждый выделенный элемент — линия или стрелка
    const selectedLines = caps.lineStyle ? (selEls as ShapeEl[]) : [];
    if (selectedLines.length > 0) {
      const lineCapOpen = ctxOpenFrom('lineCap', 'quick');
      const capButton = (side: 'start' | 'end'): HTMLButtonElement => {
        const kind = side === 'start' ? 'lineStartCap' : 'lineEndCap';
        const first = lineCapOf(selectedLines[0], side);
        const cap: LineCap = selectedLines.every((l) => lineCapOf(l, side) === first) ? first : 'none';
        const title = side === 'start' ? 'Наконечник начала' : 'Наконечник конца';
        const active = lineCapOpen && lineCapSide === side;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'qm-btn qm-line-cap' + (active ? ' active' : '');
        btn.dataset.ctx = kind;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.setAttribute('aria-haspopup', 'menu');
        btn.setAttribute('aria-controls', 'line-cap-panel');
        btn.setAttribute('aria-expanded', String(active));
        btn.innerHTML = lineCapIcon(cap, side);
        btn.addEventListener('click', (event) => {
          toggleLineCapPanel(side);
          if (event.detail === 0) panelOf('lineCap')?.el.querySelector('button')?.focus();
        });
        return btn;
      };
      const swap = document.createElement('button');
      swap.type = 'button';
      swap.className = 'qm-btn qm-line-swap';
      swap.title = 'Поменять местами';
      swap.setAttribute('aria-label', 'Поменять местами');
      swap.innerHTML = LINE_SWAP_ICON;
      swap.addEventListener('click', () => {
        swapLineCaps();
        refresh();
      });
      qm.append(capButton('start'), swap, capButton('end'));
      const lineCapPanel = panelOf('lineCap');
      if (lineCapPanel) syncLineCapPanel(lineCapPanel);
    }
    // число сторон основания призмы/пирамиды — только если каждый выделенный элемент поддерживает настройку основания
    if (caps.solidSides) {
      const sides = new Set<number>();
      for (const e of selEls) if (e.type === 'solid') sides.add(solidSides(e));
      const cur = sides.size === 1 ? [...sides][0] : null;
      const box = document.createElement('div');
      box.className = 'qm-sides';
      box.title = 'Число сторон основания';
      const minus = document.createElement('button');
      minus.className = 'qm-btn qm-step';
      minus.textContent = '−';
      minus.disabled = cur !== null && cur <= SIDES_MIN;
      minus.addEventListener('click', () => setSolidSides((cur ?? SIDES_MIN + 1) - 1));
      const val = document.createElement('span');
      val.className = 'qm-sides-val';
      val.textContent = cur === null ? 'n' : `n = ${cur}`;
      const plus = document.createElement('button');
      plus.className = 'qm-btn qm-step';
      plus.textContent = '+';
      plus.disabled = cur !== null && cur >= SIDES_MAX;
      plus.addEventListener('click', () => setSolidSides((cur ?? SIDES_MAX - 1) + 1));
      box.append(minus, val, plus);
      qm.appendChild(box);
    }
    // Слои и закрепление доступны и без пересечений с другими объектами.
    const trigBlockedForGuest = !canManageTrigCircle() && selEls.some((e) => e.type === 'trigonometricCircle');
    if (selEls.length && !trigBlockedForGuest) qm.appendChild(buildLayerControl(selEls, layerMoves()));
    // группы
    const sel = state.board.elements.filter((e) => state.selection.has(e.id));
    const allGrouped = sel.length > 0 && sel.every((e) => e.groupId === sel[0].groupId && e.groupId);
    if (state.selection.size >= 2 && !allGrouped) {
      const g = document.createElement('button');
      g.className = 'qm-btn';
      g.title = macKeys('Сгруппировать (Ctrl+G)');
      g.innerHTML = ICONS.group;
      g.addEventListener('click', () => {
        groupSelected();
      });
      qm.appendChild(g);
    }
    if (allGrouped) {
      const ug = document.createElement('button');
      ug.className = 'qm-btn';
      ug.title = macKeys('Разгруппировать (Ctrl+Shift+G)');
      ug.innerHTML = ICONS.ungroup;
      ug.addEventListener('click', () => {
        ungroupSelected();
      });
      qm.appendChild(ug);
    }
    qm.appendChild(copyImageButton());
    const toChat = sendToChatButton();
    if (toChat) qm.appendChild(toChat);
    // ссылка на выделенные объекты: открывается с наведением на них
    if (currentBoardLink('focus')) {
      const linkBtn = document.createElement('button');
      linkBtn.className = 'qm-btn qm-link';
      linkBtn.title = 'Ссылка на выделенные объекты';
      linkBtn.setAttribute('aria-label', linkBtn.title);
      linkBtn.innerHTML = ICONS.link;
      linkBtn.addEventListener('click', () => {
        void copyBoardLink('focus');
      });
      qm.appendChild(linkBtn);
    }
    // дублирование
    if (!trigBlockedForGuest) {
      const dup = document.createElement('button');
      dup.className = 'qm-btn';
      dup.title = macKeys('Дублировать (Ctrl+D)');
      dup.innerHTML = ICONS.duplicate;
      dup.addEventListener('click', () => {
        duplicateSelection();
      });
      qm.appendChild(dup);
    }
    // удаление
    if (!trigBlockedForGuest) {
      const del = document.createElement('button');
      del.className = 'qm-btn';
      if (selEls.length === 1 && selEls[0].type === 'table') {
        del.title = 'Удалить таблицу';
        del.setAttribute('aria-label', del.title);
      } else del.title = 'Удалить (Del)';
      del.innerHTML = ICONS.trash;
      del.addEventListener('click', () => {
        deleteSelected();
      });
      qm.appendChild(del);
    }
    positionQuickMenu();
    closeOrphanQuickPanels();
    const fp = panelOf('filter');
    if (fp) {
      syncFilterPanel(fp);
      positionCtxPanel(fp);
    }
  }

  /** Где на экране то, над чем стоит меню: выделенное или (у нового текста) редактор. */
  function quickMenuTarget(wr: DOMRect): { sx: number; sy: number; sw: number; ey: number; topGap: number } | null {
    if (editing && (editingNewText() || editing.target === 'stikyNote')) {
      const r = editing.field.getBoundingClientRect();
      return { sx: r.left - wr.left, sy: r.top - wr.top, sw: r.width, ey: r.bottom - wr.top, topGap: 10 };
    }
    const cam = state.camera;
    const table = tableUI?.table;
    if (table) {
      const layout = tableLayout(table);
      const range = layout.rect(tableUI.range);
      const full = layout.rect({
        top: 0,
        left: 0,
        bottom: Math.max(0, table.rows.length - 1),
        right: Math.max(0, table.columns.length - 1),
      });
      return {
        sx: (range.x - cam.x) * cam.zoom,
        sy: (table.y - cam.y) * cam.zoom,
        sw: range.w * cam.zoom,
        ey: (full.y + full.h - cam.y) * cam.zoom,
        topGap: 32,
      };
    }
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const el of state.board.elements) {
      if (!state.selection.has(el.id)) continue;
      const a = elementAABB(fromPlane(el, state.board.elements));
      x0 = Math.min(x0, a.x0);
      y0 = Math.min(y0, a.y0);
      x1 = Math.max(x1, a.x1);
      y1 = Math.max(y1, a.y1);
    }
    if (x0 === Infinity) return null;
    // ручка поворота у левого верхнего угла чуть выступает над bbox — оставляем ей немного места
    const hasRotateHandle =
      state.selection.size >= 2 ||
      (state.selection.size === 1 &&
        state.board.elements.some(
          (e) =>
            state.selection.has(e.id) &&
            ((e.type === 'shape' && e.shape !== 'line' && !e.planeId) ||
              (e.type === 'image' && !e.page) ||
              e.type === 'math' ||
              e.type === 'reactionStamp'),
        ));
    return {
      sx: (x0 - cam.x) * cam.zoom,
      sy: (y0 - cam.y) * cam.zoom,
      sw: (x1 - x0) * cam.zoom,
      ey: (y1 - cam.y) * cam.zoom,
      topGap: 10 + (hasRotateHandle ? 22 : 0),
    };
  }

  /** Положение меню выделения (координаты сцены), зафиксированное на время работы панели кегля. */
  let qmFrozen: { x: number; y: number } | null = null;

  function freezeQuickMenu(): void {
    const qm = quickMenuEl();
    const left = parseFloat(qm.style.left),
      top = parseFloat(qm.style.top);
    if (qm.hidden || Number.isNaN(left) || Number.isNaN(top)) {
      qmFrozen = null;
      return;
    }
    const cam = state.camera;
    qmFrozen = { x: cam.x + left / cam.zoom, y: cam.y + top / cam.zoom };
  }

  function positionQuickMenu(): void {
    const qm = quickMenuEl();
    const wrap = document.getElementById('canvas-wrap')!;
    const wr = wrap.getBoundingClientRect();
    const margin = 8;
    const qr = qm.getBoundingClientRect();
    const bounds = { left: margin, top: margin, right: wr.width - margin, bottom: wr.height - margin };
    const obstacles = collectBarObstacles(wr, margin, undefined, qm);
    if (qmFrozen) {
      // двигается только вместе с камерой (прокрутка, масштаб), но не вслед за размером текста
      const cam = state.camera;
      const placed = placeRectAvoidingObstacles({
        bounds,
        obstacles,
        width: qr.width,
        height: qr.height,
        candidates: [{ x: (qmFrozen.x - cam.x) * cam.zoom, y: (qmFrozen.y - cam.y) * cam.zoom }],
      });
      qm.style.left = `${placed.left}px`;
      qm.style.top = `${placed.top}px`;
      return;
    }
    const target = quickMenuTarget(wr);
    if (!target) {
      qm.hidden = true;
      return;
    }
    const { sx, sy, sw, ey, topGap } = target;
    const cx = sx + sw / 2 - qr.width / 2;
    const placed = placeRectAvoidingObstacles({
      bounds,
      obstacles,
      width: qr.width,
      height: qr.height,
      candidates: [
        { x: cx, y: sy - qr.height - topGap },
        { x: cx, y: ey + 12 },
        { x: cx, y: sy + 12 },
      ],
    });
    qm.style.left = `${placed.left}px`;
    qm.style.top = `${placed.top}px`;
  }

  function wireColorDrop(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('dragover', (event) => {
      if (draggedColor && canEditBoard()) event.preventDefault();
    });
    canvas.addEventListener('drop', (event) => {
      if (!draggedColor || !canEditBoard()) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const { x, y, zoom } = state.camera;
      const worldX = (event.clientX - rect.left) / zoom + x;
      const worldY = (event.clientY - rect.top) / zoom + y;
      const target = [...state.board.elements].reverse().find((el) => hitTest(el, worldX, worldY, 5 / zoom));
      if (target) colorElement(target.id, draggedColor.color, styleColorTab === 'fill');
    });
  }

  function wireEditorFocus(): void {
    // При работе с панелью активный редактор сохраняет фокус.
    for (const host of [quickMenuEl(), ctxLayerEl()]) {
      host.addEventListener(
        'mousedown',
        (event) => {
          if ((editing || tableUI?.textEditor || fontEdit) && !isTypingField(event.target)) event.preventDefault();
        },
        { capture: true },
      );
    }
    document.addEventListener('focusin', (event) => {
      if (editing && event.target !== editing.field && !insideTextMenus(event.target)) closeEditor(true);
    });
  }

  function closeOnOutsideClick(target: HTMLElement): void {
    if (target.closest('[data-ctx]')) return;
    for (const panel of [...ctxPanels].reverse()) {
      if (panel.detached || panel.el.contains(target)) continue;
      if (panel.kind === 'style' && panel.source === 'toolbar' && target.closest('.style-group')) continue;
      if (isGroupPanel(panel) && toolbarGroup(panel.kind)?.tools.includes(state.tool)) continue;
      if ((panel.kind === 'format' || panel.kind === 'list') && editing?.field.contains(target)) continue;
      closePanel(panel);
    }
  }

  function closeOnEscape(event: KeyboardEvent): void {
    // Поле кегля само обрабатывает Esc.
    const panel = dockedPanel();
    if (!panel || fontEdit) return;
    event.stopPropagation();
    const anchor =
      (panel.kind === 'format' || panel.kind === 'list' || panel.kind === 'lineCap' || panel.kind === 'filter') &&
      panel.el.contains(document.activeElement)
        ? panel.kind === 'lineCap'
          ? lineCapTrigger(lineCapSide)
          : ctxAnchor(panel)
        : null;
    closePanel(panel);
    anchor?.focus();
  }

  return {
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
    toggleStylePanel,
    syncCtxButtons,
    positionCtxPanels,
    syncGroupPanels,
    syncActiveGroup,
    syncFrameOff,
    renderPresets,
    syncPresetButtons,
    rebuildPanel,
    syncStylePanelSelection,
    updateQuickMenu,
    wireColorDrop,
    wireEditorFocus,
    closeOnOutsideClick,
    closeOnEscape,
    editorActive: () => editing !== null || fontEdit !== null,
    selectedCaption: () => shapeCaret && selectedTextShape(),
    pasteText: (text: string) => editing?.rich?.insert(text.replace(/\r\n?/g, '\n')),
    positionOpenPanels: () => {
      if (ctxPanels.length) positionCtxPanels();
      else if (!quickMenuEl().hidden) positionQuickMenu();
    },
  };
}
