import { isLineCurve, isLineDash } from './line';
import { PAGE_TRANSITIONS } from './board-settings';
import { DEFAULT_NEW_PAGE_KEY, newPageKeyProblem } from './hotkeys';
import { resolveAnimationMode } from './motion';
import { clampOpacity, opacityField, presetKind, state, type PresetKind, type StyleValue } from './state';
import { sanitizeToolbarFloat } from './toolbar-float';
import type { BoardSettings, ToolbarPos } from './types';

// ----- Персистентность стиля и настроек -----

const CUSTOM_MAX = 8;
const CUSTOM_COLORS_KEY = 'doska.customColors';
const STYLE_KEY = 'doska.style';
const SETTINGS_KEY = 'doska.settings';

export function loadCustomColors(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CUSTOM_COLORS_KEY) || '[]');
    return Array.isArray(v) ? v.filter((c) => typeof c === 'string').slice(0, CUSTOM_MAX) : [];
  } catch {
    return [];
  }
}

export function saveCustomColors(list: string[]): void {
  localStorage.setItem(CUSTOM_COLORS_KEY, JSON.stringify(list.slice(0, CUSTOM_MAX)));
}

export function persistStyle(): void {
  localStorage.setItem(
    STYLE_KEY,
    JSON.stringify({
      ...state.style,
      stikyNoteColor: state.stikyNoteColor,
      lineStyle: state.lineStyle,
      presets: state.presets,
    }),
  );
}

export function restoreStyle(): void {
  try {
    const v = JSON.parse(localStorage.getItem(STYLE_KEY) || 'null');
    const styleOf = (x: unknown): StyleValue | null => {
      const o = x as { color?: unknown; width?: unknown; opacity?: unknown } | null;
      return o && typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color) && typeof o.width === 'number'
        ? { color: o.color, width: Math.min(14, Math.max(0.5, o.width)), ...opacityField(clampOpacity(o.opacity)) }
        : null;
    };
    for (const kind of Object.keys(state.presets) as PresetKind[]) {
      const saved = v?.presets?.[kind];
      const set = state.presets[kind];
      if (!saved || !Array.isArray(saved.list)) continue;
      set.list.forEach((_, i) => {
        set.list[i] = styleOf(saved.list[i]) ?? set.list[i];
      });
      if (Number.isInteger(saved.active) && saved.active >= 0 && saved.active < set.list.length)
        set.active = saved.active;
    }
    // старый формат: один стиль на всё — становится пресетом «остальных» инструментов
    const legacy = !v?.presets ? styleOf(v) : null;
    if (legacy) state.presets.other.list[0] = legacy;
    const set = state.presets[presetKind(state.tool)];
    state.style = { ...set.list[set.active] };
    const savedColor = v?.stikyNoteColor ?? v?.noteColor;
    if (typeof savedColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(savedColor)) {
      state.stikyNoteColor = savedColor;
    }
    if (v?.lineStyle && typeof v.lineStyle === 'object') {
      state.lineStyle = {
        curve: isLineCurve(v.lineStyle.curve) ? v.lineStyle.curve : 'straight',
        dash: isLineDash(v.lineStyle.dash) ? v.lineStyle.dash : 'solid',
      };
    }
  } catch {
    /* нет сохранённого стиля — дефолт */
  }
}

export function restoreSettings(): void {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    const pos = ['left', 'right', 'top', 'bottom'] as const;
    if (v && pos.includes(v.toolbarPos)) {
      state.settings = {
        toolbarPos: v.toolbarPos as ToolbarPos,
        toolbarDetachable: v.toolbarDetachable === true,
        toolbarFloat: v.toolbarDetachable === true ? sanitizeToolbarFloat(v.toolbarFloat) : null,
        snapToGrid: typeof v.snapToGrid === 'boolean' ? v.snapToGrid : false,
        wheelMode: v.wheelMode === 'scroll' ? 'scroll' : 'zoom',
        pageTransition: PAGE_TRANSITIONS.some((t) => t.mode === v.pageTransition) ? v.pageTransition : 'slide',
        pageKeyMod: v.pageKeyMod === 'ctrl' ? 'ctrl' : 'alt',
        mouseMode: v.mouseMode === 'history' || v.mouseMode === 'custom' ? v.mouseMode : 'pages',
        mouseBindings: Object.fromEntries(
          ['1', '3', '4'].map((key) => {
            const b = v.mouseBindings?.[key];
            return [
              key,
              b && typeof b.action === 'string' && typeof b.label === 'string'
                ? { action: b.action, label: b.label }
                : null,
            ];
          }),
        ) as BoardSettings['mouseBindings'],
        newPageKey: DEFAULT_NEW_PAGE_KEY,
        animationMode: resolveAnimationMode(v),
        hideUndoRedo: typeof v.hideUndoRedo === 'boolean' ? v.hideUndoRedo : false,
        showPresentInMenu: typeof v.showPresentInMenu === 'boolean' ? v.showPresentInMenu : true,
        keepImageAspect: typeof v.keepImageAspect === 'boolean' ? v.keepImageAspect : true,
        smoothPan: typeof v.smoothPan === 'boolean' ? v.smoothPan : true,
        alignGuides: typeof v.alignGuides === 'boolean' ? v.alignGuides : true,
        closePagesOnPick: typeof v.closePagesOnPick === 'boolean' ? v.closePagesOnPick : false,
        thumbViewport: typeof v.thumbViewport === 'boolean' ? v.thumbViewport : true,
        pageLinks: typeof v.pageLinks === 'boolean' ? v.pageLinks : false,
        recursionEnabled: typeof v.recursionEnabled === 'boolean' ? v.recursionEnabled : false,
      };
      // null — пользователь снял сочетание; занятое или битое значение — снова по умолчанию
      const k = v.newPageKey;
      if (k === null) state.settings.newPageKey = null;
      else if (typeof k === 'string' && !newPageKeyProblem(k, state.settings.pageKeyMod)) state.settings.newPageKey = k;
    }
  } catch {
    /* дефолт */
  }
}

export function persistSettings(): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}
