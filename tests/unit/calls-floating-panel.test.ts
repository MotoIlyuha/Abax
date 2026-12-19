// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  animateTilesFlip,
  clampPanelSize,
  nextStackTopId,
  orderStackParticipants,
  proportionalPanelWidth,
} from '../../src/calls/board-panel-layout';

describe('Раскладка плавающей панели звонка', () => {
  it('ставит в стопке выше закреплённого участника, затем участников с видео, затем остальных', () => {
    const list = [
      { identity: 'u:1', hasVideo: false },
      { identity: 'u:2', hasVideo: true },
      { identity: 'u:3', hasVideo: false },
      { identity: 'u:4', hasVideo: true },
    ];

    expect(orderStackParticipants(list, '', '')).toEqual(['u:2', 'u:4', 'u:1', 'u:3']);
    expect(orderStackParticipants(list, 'u:3', '')).toEqual(['u:3', 'u:2', 'u:4', 'u:1']);
  });

  it('циклически сдвигает стопку к выбранному верхнему участнику и выбирает следующего по клику', () => {
    const list = [
      { identity: 'u:1', hasVideo: true },
      { identity: 'u:2', hasVideo: false },
      { identity: 'u:3', hasVideo: false },
    ];

    const first = orderStackParticipants(list, '', '');
    expect(first).toEqual(['u:1', 'u:2', 'u:3']);

    const next1 = nextStackTopId(first);
    expect(next1).toBe('u:2');
    const second = orderStackParticipants(list, '', next1);
    expect(second).toEqual(['u:2', 'u:3', 'u:1']);

    const next2 = nextStackTopId(second);
    expect(next2).toBe('u:3');
    const third = orderStackParticipants(list, '', next2);
    expect(third).toEqual(['u:3', 'u:1', 'u:2']);

    expect(nextStackTopId(['u:1'])).toBe('u:1');
    expect(nextStackTopId([])).toBe('');
  });

  it('ограничивает пользовательский размер панели допустимыми пределами', () => {
    expect(clampPanelSize(150, 120, 800, 600)).toEqual({ width: 280, height: 200 });
    expect(clampPanelSize(950, 700, 800, 600)).toEqual({ width: 800, height: 600 });
    expect(clampPanelSize(420, 310, 800, 600)).toEqual({ width: 420, height: 310 });
    expect(clampPanelSize(300, 300, 240, 180)).toEqual({ width: 240, height: 180 });
  });

  it('масштабирует панель пропорционально по ведущей оси и не превышает доступную высоту', () => {
    const base = {
      startWidth: 400,
      startHeight: 300,
      maxWidth: 900,
      maxHeight: 700,
      chromeWidth: 20,
      chromeHeight: 80,
      gridRatio: 1.5,
    };

    // Расширение по горизонтали (|dx/W| > |dy/H|)
    expect(proportionalPanelWidth({ ...base, dx: 100, dy: 10 })).toBe(500);
    // Расширение по вертикали (|dy/H| > |dx/W|) -> scale = 1 + 60/300 = 1.2 -> 480
    expect(proportionalPanelWidth({ ...base, dx: 10, dy: 60 })).toBe(480);
    // Ограничение по доступной высоте: maxGridH = 400 - 80 = 320, maxWByHeight = 320 * 1.5 + 20 = 500
    expect(proportionalPanelWidth({ ...base, dx: 300, dy: 0, maxHeight: 400 })).toBe(500);
    // Минимальный предел ширины
    expect(proportionalPanelWidth({ ...base, dx: -250, dy: 0 })).toBe(280);
  });

  it('анимирует перемещение карточек через FLIP при включённых анимациях и пропускает при no-ui-anim', () => {
    const tile = document.createElement('div');
    let rect = { left: 10, top: 20, width: 120, height: 80 };
    tile.getBoundingClientRect = () =>
      ({
        ...rect,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
      }) as DOMRect;
    const animateSpy = vi.fn();
    tile.animate = animateSpy;

    document.body.classList.remove('no-ui-anim');
    animateTilesFlip([tile], () => {
      rect = { left: 40, top: 50, width: 240, height: 160 };
    });
    expect(animateSpy).toHaveBeenCalledTimes(1);

    animateSpy.mockClear();
    document.body.classList.add('no-ui-anim');
    animateTilesFlip([tile], () => {
      rect = { left: 10, top: 20, width: 120, height: 80 };
    });
    expect(animateSpy).not.toHaveBeenCalled();
    document.body.classList.remove('no-ui-anim');
  });
});
