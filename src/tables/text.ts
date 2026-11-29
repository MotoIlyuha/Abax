import { fontFamily, listMarker } from '../text-layout-style';
import type { TableCell } from './model';
import { styledSegments } from '../text-runs';

interface TextPart { text: string; font: string; width: number; color: string; background: string; underline: boolean; strike: boolean }
interface TextLine { width: number; parts: TextPart[] }
let measure: CanvasRenderingContext2D | null = null;

/** Позиции, размеры и оформление строк общие для экспорта и подбора высоты. */
export function tableTextLines(cell: TableCell, maxWidth: number): TextLine[] {
  measure ??= document.createElement('canvas').getContext('2d');
  const size = cell.size ?? 16;
  const lines: TextLine[] = [{ width: 0, parts: [] }];
  const newline = () => lines.push({ width: 0, parts: [] });
  const widthOf = (s: string) => measure?.measureText(s).width ?? s.length * size * .55;
  const segments = styledSegments({ ...cell, color: cell.color ?? '#20242a' }, 0, cell.text.length);
  let paragraph = 0, prefix = true;
  for (const seg of segments) {
    const style = seg.style;
    const font = (style.italic ? 'italic ' : '') + (style.bold ? 'bold ' : '') + size + 'px ' + fontFamily(cell.font);
    if (measure) measure.font = font;
    const append = (text: string, width: number) => {
      const line = lines[lines.length - 1];
      line.parts.push({ ...style, font, text, width, background: style.background || cell.background || '' });
      line.width += width;
    };
    for (const token of cell.text.slice(seg.from,seg.to).match(/\n|[^\S\n]+|[^\s]+/gu) ?? []) {
      if (prefix && cell.list) {
        const label = listMarker(cell.list, paragraph);
        append(label,widthOf(label));
      }
      prefix = false;
      if (token === '\n') { paragraph++; prefix = true; newline(); continue; }
      const width = widthOf(token);
      if (lines.at(-1)!.width && lines.at(-1)!.width + width > maxWidth) newline();
      if (width <= maxWidth) { append(token,width); continue; }
      let part = '', used = 0;
      for (const ch of token) {
        const w = widthOf(ch);
        if (part && used + w > maxWidth) { append(part,used); newline(); part = ''; used = 0; }
        part += ch; used += w;
      }
      if (part) append(part,used);
    }
  }
  return lines;
}
