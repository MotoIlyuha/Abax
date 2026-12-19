import { describe, expect, it } from 'vitest';
import { freeRects, placeRectAvoidingObstacles, subtractObstacle, type Box } from '../../src/floating-bounds';

function intersects(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

describe('floating-bounds', () => {
  const viewport: Box = { left: 8, top: 8, right: 1272, bottom: 712 };
  const topbar: Box = { left: 4, top: 4, right: 1276, bottom: 62 };
  const leftToolbar: Box = { left: 4, top: 58, right: 68, bottom: 520 };
  const rightToolbar: Box = { left: 1212, top: 58, right: 1276, bottom: 520 };
  const bottomToolbar: Box = { left: 320, top: 644, right: 960, bottom: 716 };
  const floatingToolbar: Box = { left: 420, top: 240, right: 484, bottom: 540 };

  it('subtractObstacle leaves non-overlapping rect intact and splits overlapping rect', () => {
    const base: Box = { left: 0, top: 0, right: 100, bottom: 100 };
    expect(subtractObstacle(base, { left: 200, top: 200, right: 250, bottom: 250 })).toEqual([base]);

    const parts = subtractObstacle(base, { left: 20, top: 30, right: 60, bottom: 70 });
    expect(parts.length).toBe(4);
    for (const part of parts) {
      expect(intersects(part, { left: 20, top: 30, right: 60, bottom: 70 })).toBe(false);
    }
  });

  it('freeRects removes obstacles and deduplicates contained areas', () => {
    const areas = freeRects(viewport, [topbar, leftToolbar]);
    expect(areas.length).toBeGreaterThan(0);
    for (const area of areas) {
      expect(intersects(area, topbar)).toBe(false);
      expect(intersects(area, leftToolbar)).toBe(false);
    }
  });

  it('keeps preferred candidate when it does not overlap bars', () => {
    const result = placeRectAvoidingObstacles({
      bounds: viewport,
      obstacles: [topbar, leftToolbar],
      width: 220,
      height: 40,
      candidates: [
        { x: 400, y: 200 },
        { x: 400, y: 340 },
      ],
    });
    expect(result.left).toBe(400);
    expect(result.top).toBe(200);
    expect(result.candidateIndex).toBe(0);
  });

  it('falls back below element when above overlaps topbar', () => {
    const result = placeRectAvoidingObstacles({
      bounds: viewport,
      obstacles: [topbar, leftToolbar],
      width: 220,
      height: 40,
      candidates: [
        { x: 400, y: 20 },
        { x: 400, y: 150 },
      ],
    });
    const box: Box = { left: result.left, top: result.top, right: result.left + 220, bottom: result.top + 40 };
    expect(intersects(box, topbar)).toBe(false);
    expect(result.top).toBe(150);
    expect(result.candidateIndex).toBe(1);
  });

  it('shifts panel right of left toolbar when preferred position overlaps it', () => {
    const result = placeRectAvoidingObstacles({
      bounds: viewport,
      obstacles: [topbar, leftToolbar],
      width: 240,
      height: 300,
      minHeight: 40,
      candidates: [{ x: 10, y: 140 }],
    });
    const box: Box = { left: result.left, top: result.top, right: result.left + 240, bottom: result.top + 300 };
    expect(intersects(box, leftToolbar)).toBe(false);
    expect(intersects(box, topbar)).toBe(false);
    expect(result.left).toBeGreaterThanOrEqual(leftToolbar.right);
  });

  it('shifts panel left of right toolbar when preferred position overlaps it', () => {
    const result = placeRectAvoidingObstacles({
      bounds: viewport,
      obstacles: [topbar, rightToolbar],
      width: 240,
      height: 200,
      minHeight: 40,
      candidates: [{ x: 1050, y: 140 }],
    });
    const box: Box = { left: result.left, top: result.top, right: result.left + 240, bottom: result.top + 200 };
    expect(intersects(box, rightToolbar)).toBe(false);
    expect(result.left + 240).toBeLessThanOrEqual(rightToolbar.left);
  });

  it('avoids bottom toolbar and floating toolbar in the middle of canvas', () => {
    const bottomResult = placeRectAvoidingObstacles({
      bounds: viewport,
      obstacles: [topbar, bottomToolbar],
      width: 240,
      height: 80,
      candidates: [{ x: 500, y: 630 }],
    });
    const bottomBox: Box = {
      left: bottomResult.left,
      top: bottomResult.top,
      right: bottomResult.left + 240,
      bottom: bottomResult.top + 80,
    };
    expect(intersects(bottomBox, bottomToolbar)).toBe(false);

    const floatResult = placeRectAvoidingObstacles({
      bounds: viewport,
      obstacles: [topbar, floatingToolbar],
      width: 200,
      height: 40,
      candidates: [{ x: 400, y: 300 }],
    });
    const floatBox: Box = {
      left: floatResult.left,
      top: floatResult.top,
      right: floatResult.left + 200,
      bottom: floatResult.top + 40,
    };
    expect(intersects(floatBox, floatingToolbar)).toBe(false);
    expect(intersects(floatBox, topbar)).toBe(false);
  });

  it('avoids topbar, toolbar and quick menu simultaneously for nested floating panels', () => {
    const quickMenu: Box = { left: 70, top: 80, right: 310, bottom: 130 };
    const result = placeRectAvoidingObstacles({
      bounds: viewport,
      obstacles: [topbar, leftToolbar, quickMenu],
      width: 240,
      height: 320,
      minHeight: 40,
      candidates: [
        { x: 20, y: 132 },
        { x: 20, y: 80 - 320 },
      ],
    });
    const box: Box = { left: result.left, top: result.top, right: result.left + 240, bottom: result.top + 320 };
    expect(intersects(box, topbar)).toBe(false);
    expect(intersects(box, leftToolbar)).toBe(false);
    expect(intersects(box, quickMenu)).toBe(false);
    expect(result.left).toBeGreaterThanOrEqual(leftToolbar.right);
    expect(result.top).toBeGreaterThanOrEqual(quickMenu.bottom);
  });

  it('prefers taller free area when natural height cannot fit anywhere', () => {
    const smallViewport: Box = { left: 8, top: 8, right: 460, bottom: 380 };
    const quickMenu: Box = { left: 100, top: 270, right: 340, bottom: 310 };
    const result = placeRectAvoidingObstacles({
      bounds: smallViewport,
      obstacles: [topbar, quickMenu],
      width: 220,
      height: 350,
      minHeight: 40,
      candidates: [
        { x: 100, y: 312 }, // под меню осталось ~68px
        { x: 100, y: 270 - 350 }, // над меню (до topbar) ~208px
      ],
    });
    expect(result.top).toBeGreaterThanOrEqual(topbar.bottom);
    expect(result.top + Math.min(350, result.maxHeight)).toBeLessThanOrEqual(quickMenu.top);
    expect(result.maxHeight).toBeGreaterThan(150);
  });
});
