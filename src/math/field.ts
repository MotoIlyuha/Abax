import type { MathfieldElement } from './mathlive';

export function configureMathfield(field: MathfieldElement, label: string): void {
  field.mathVirtualKeyboardPolicy = 'manual';
  field.setAttribute('aria-label', label);
}
