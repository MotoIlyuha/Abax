import { describe, expect, it } from 'vitest';
import { parseAngleExpression } from '../../src/math/angle-expression';
import {
  QUICK_ANGLES,
  STANDARD_ANGLES,
  clipLineToBox,
  clipSegmentToBox,
  evaluateTrigValues,
  exactTwelfths,
  formatAngleDisplay,
  formatExactRadian,
  snapAngleToSignificant,
  trigBoardToMath,
  trigCircleRadius,
  trigLocalToMath,
  trigMathToBoard,
  trigMathToLocal,
  updateContinuousAngle,
} from '../../src/trigonometric-circle-math';

describe('математика тригонометрической окружности', () => {
  it('численно перепроверяет все 16 стандартных углов единичной окружности по четырём четвертям', () => {
    expect(STANDARD_ANGLES).toHaveLength(16);
    expect(QUICK_ANGLES).toHaveLength(17);

    for (const entry of STANDARD_ANGLES) {
      const rad = (entry.deg * Math.PI) / 180;
      expect(entry.rad).toBeCloseTo(rad, 12);
      expect(entry.sin.numeric).toBeCloseTo(Math.sin(rad), 12);
      expect(entry.cos.numeric).toBeCloseTo(Math.cos(rad), 12);
      if (Math.abs(Math.cos(rad)) < 1e-12) {
        expect(entry.tg).toBeNull();
      } else {
        expect(entry.tg).not.toBeNull();
        expect(entry.tg!.numeric).toBeCloseTo(Math.sin(rad) / Math.cos(rad), 12);
      }
      if (Math.abs(Math.sin(rad)) < 1e-12) {
        expect(entry.ctg).toBeNull();
      } else {
        expect(entry.ctg).not.toBeNull();
        expect(entry.ctg!.numeric).toBeCloseTo(Math.cos(rad) / Math.sin(rad), 12);
      }

      const evaluated = evaluateTrigValues(entry.rad, 'exact');
      expect(evaluated.isStandard).toBe(true);
      expect(evaluated.sin.kind).toBe('exact');
      expect(evaluated.cos.kind).toBe('exact');
      if (entry.tg === null) expect(evaluated.tg).toEqual({ kind: 'undefined', plain: 'Не определён' });
      if (entry.ctg === null) expect(evaluated.ctg).toEqual({ kind: 'undefined', plain: 'Не определён' });
    }
  });

  it('различает точные и приближённые значения и не выводит −0', () => {
    // Почти 60° (59.99°): не должно считаться точным табличным углом
    const almostSixty = (59.99 * Math.PI) / 180;
    expect(exactTwelfths(almostSixty)).toBeNull();
    const approx = evaluateTrigValues(almostSixty, 'exact');
    expect(approx.isStandard).toBe(false);
    expect(approx.sin.kind).toBe('approx');
    expect(approx.sin.plain).toContain('≈');

    // Для отрицательного нуля sin(-2π) не должно появляться -0
    const twoPiNeg = evaluateTrigValues(-2 * Math.PI, 'decimal');
    expect(twoPiNeg.sin).toEqual({ kind: 'exact', numeric: 0, latex: '0', plain: '0' });
    expect(Object.is(twoPiNeg.sinNum, -0)).toBe(false);
    expect(twoPiNeg.ctg).toEqual({ kind: 'undefined', plain: 'Не определён' });

    const ninety = evaluateTrigValues(Math.PI / 2, 'exact');
    expect(ninety.tg).toEqual({ kind: 'undefined', plain: 'Не определён' });
    expect(ninety.ctg).toMatchObject({ kind: 'exact', latex: '0', plain: '0' });

    const decimal = evaluateTrigValues(Math.PI / 4, 'decimal');
    expect(decimal.sin.kind).toBe('approx');
    expect(decimal.sin.plain).toBe('≈ 0,707');
  });

  it('сохраняет полные обороты и знаки для отрицательных и многооборотных углов', () => {
    const plusTurn = (450 * Math.PI) / 180; // 5π/2
    const disp = formatAngleDisplay(plusTurn, 'rad');
    expect(disp.turns).toBe(1);
    expect(disp.isExact).toBe(true);
    expect(disp.degText).toBe('450°');
    expect(disp.radText).toBe('5π/2');
    expect(disp.radLatex).toBe('\\tfrac{5\\pi}{2}');
    expect(evaluateTrigValues(plusTurn, 'exact').tg).toEqual({ kind: 'undefined', plain: 'Не определён' });

    const negMulti = (-420 * Math.PI) / 180; // -7π/3
    const negDisp = formatAngleDisplay(negMulti, 'deg');
    expect(negDisp.turns).toBe(-1);
    expect(negDisp.degText).toBe('−420°');
    expect(negDisp.radText).toBe('−7π/3');
    const negVals = evaluateTrigValues(negMulti, 'exact');
    expect(negVals.sin).toMatchObject({ kind: 'exact', latex: '-\\tfrac{\\sqrt{3}}{2}' });
    expect(negVals.cos).toMatchObject({ kind: 'exact', latex: '\\tfrac{1}{2}' });

    expect(formatExactRadian(24)).toEqual({ latex: '2\\pi', plain: '2π' });
    expect(formatExactRadian(-12)).toEqual({ latex: '-\\pi', plain: '−π' });
  });

  it('обновляет угол непрерывно без скачков при переходе через положительную полуось X', () => {
    const startCCW = (350 * Math.PI) / 180;
    const pointerCCW = (10 * Math.PI) / 180;
    const nextCCW = updateContinuousAngle(startCCW, pointerCCW);
    expect((nextCCW * 180) / Math.PI).toBeCloseTo(370, 9);

    const startCW = (10 * Math.PI) / 180;
    const pointerCW = (350 * Math.PI) / 180;
    const nextCW = updateContinuousAngle(startCW, pointerCW);
    expect((nextCW * 180) / Math.PI).toBeCloseTo(-10, 9);
  });

  it('привязывает угол к значимым на любом обороте и отпускает вне порога', () => {
    const near405 = (406.5 * Math.PI) / 180;
    const snapped = snapAngleToSignificant(near405);
    expect(snapped.snapped).toBe(true);
    expect((snapped.angle * 180) / Math.PI).toBeCloseTo(405, 9);
    expect(snapped.entry?.deg).toBe(45);

    const nearNeg30 = (-28 * Math.PI) / 180;
    const snappedNeg = snapAngleToSignificant(nearNeg30);
    expect(snappedNeg.snapped).toBe(true);
    expect((snappedNeg.angle * 180) / Math.PI).toBeCloseTo(-30, 9);

    const mid = (38 * Math.PI) / 180;
    const free = snapAngleToSignificant(mid);
    expect(free.snapped).toBe(false);
    expect(free.angle).toBeCloseTo(mid, 12);
  });

  it('безопасно разбирает углы в градусах, радианах и с числом π без eval', () => {
    const cases: [string, 'deg' | 'rad', number][] = [
      ['45', 'deg', Math.PI / 4],
      ['−60', 'deg', -Math.PI / 3],
      ['30,5°', 'rad', (30.5 * Math.PI) / 180],
      ['π/6', 'rad', Math.PI / 6],
      ['3π/4', 'deg', (3 * Math.PI) / 4],
      ['−π/2', 'rad', -Math.PI / 2],
      ['5π/2', 'rad', (5 * Math.PI) / 2],
      ['2*pi/3', 'deg', (2 * Math.PI) / 3],
      ['\\frac{3\\pi}{4}', 'rad', (3 * Math.PI) / 4],
      ['1.5', 'rad', 1.5],
      ['0', 'rad', 0],
    ];
    for (const [input, unit, expectedRad] of cases) {
      const parsed = parseAngleExpression(input, unit);
      expect(parsed.ok, input).toBe(true);
      if (parsed.ok) expect(parsed.radians).toBeCloseTo(expectedRad, 10);
    }

    for (const bad of ['', '   ', '1/0', 'alert(1)', 'sin(1)', 'π/*2', 'π+', '200000']) {
      const res = parseAngleExpression(bad, 'rad');
      expect(res.ok, bad).toBe(false);
    }
  });

  it('сохраняет единичный радиус независимо от пропорций рамки и корректно отсекает лучи', () => {
    const wide = { x: 100, y: 200, w: 600, h: 300 };
    expect(trigCircleRadius(wide)).toBe(90);
    const localOneX = trigMathToLocal(wide, { x: 1, y: 0 });
    expect(localOneX).toEqual({ x: 390, y: 150 });
    expect(trigLocalToMath(wide, localOneX)).toEqual({ x: 1, y: 0 });
    expect(trigMathToBoard(wide, { x: 1, y: 0 })).toEqual({ x: 490, y: 350 });
    const boardPt = trigMathToBoard(wide, { x: 0, y: 1 });
    expect(boardPt).toEqual({ x: 400, y: 260 });
    expect(trigBoardToMath(wide, boardPt)).toEqual({ x: 0, y: 1 });

    const lineClip = clipLineToBox(50, 50, 1, 0, 100, 100);
    expect(lineClip).toEqual({ x0: 0, y0: 50, x1: 100, y1: 50 });
    const segClip = clipSegmentToBox(50, 50, 250, 50, 100, 100);
    expect(segClip).toEqual({ x0: 50, y0: 50, x1: 100, y1: 50, endClipped: true });
  });
});
