import type { Element } from './types';

export function isElementLocked(
  el: Element | undefined,
): el is Extract<Element, { type: 'table' | 'coordinatePlane' | 'trigonometricCircle' }> & { locked: true } {
  return (
    (el?.type === 'table' || el?.type === 'coordinatePlane' || el?.type === 'trigonometricCircle') && el.locked === true
  );
}
