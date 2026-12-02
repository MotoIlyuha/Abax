import type { Element } from './types';

export function isElementLocked(
  el: Element | undefined,
): el is Extract<Element, { type: 'table' | 'coordinatePlane' }> & { locked: true } {
  return (el?.type === 'table' || el?.type === 'coordinatePlane') && el.locked === true;
}
