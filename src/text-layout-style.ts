import type { TextLayoutStyle } from './types';

export const BOARD_FONTS = [
  'Inter', 'Shantell Sans', 'Abril Fatface', 'Arimo', 'Bangers', 'Bitter', 'Caveat',
  'Comic Sans MS', 'EB Garamond', 'Fredoka One', 'Georgia', 'Graduate', 'Lemon Tuesday',
  'Merriweather', 'Montserrat', 'Montserrat Alternates', 'Noto Sans', 'Noto Serif',
  'Open Sans', 'Oswald', 'Pacifico', 'Roboto', 'Roboto Condensed', 'Source Code Pro', 'Times New Roman',
] as const;

export function fontFamily(font?: string): string {
  const fallback = '"Segoe UI", Inter, system-ui, sans-serif';
  // Импортированные гарнитуры также допустимы. Кавычки не должны менять CSS-выражение.
  return font ? '"' + font.replace(/["\\\u0000-\u001f]/g, '') + '", ' + fallback : fallback;
}

export function listMarker(list: TextLayoutStyle['list'], index: number): string {
  return list === 'number' ? (index + 1) + '. ' : list === 'bullet' ? '• ' : '';
}
