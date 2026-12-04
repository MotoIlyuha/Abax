import { SLIDER_TRACK_ICON } from './icons';

export function buildDropSlider(
  host: HTMLElement,
  initial: number,
  min: number,
  max: number,
  onChange: (value: number, first: boolean) => void,
): (value: number) => void {
  const step = 0.5;
  let value = initial;
  let first = true;
  let pointer: number | undefined;
  const track = document.createElement('div');
  track.className = 'qs-track';
  track.innerHTML = SLIDER_TRACK_ICON;
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-label', 'Толщина');
  track.setAttribute('aria-valuemin', String(min));
  track.setAttribute('aria-valuemax', String(max));
  const thumb = document.createElement('div');
  thumb.className = 'qs-thumb';
  host.replaceChildren(track, thumb);

  function setValue(next: number): void {
    value = Math.min(max, Math.max(min, next));
    const fraction = (value - min) / (max - min);
    const diameter = 10 + fraction * 14;
    thumb.style.width = thumb.style.height = diameter + 'px';
    // Центр ручки движется внутри дорожки с учётом радиуса на обоих краях.
    thumb.style.left = `calc(5px + (100% - 17px) * ${fraction.toFixed(4)} - ${diameter / 2}px)`;
    track.setAttribute('aria-valuenow', String(value));
  }

  function change(next: number): void {
    const previous = value;
    setValue(Math.round(next / step) * step);
    if (value === previous) return;
    onChange(value, first);
    first = false;
  }

  function move(event: PointerEvent): void {
    if (event.pointerId !== pointer) return;
    const rect = track.getBoundingClientRect();
    const fraction = (event.clientX - rect.left - 5) / Math.max(1, rect.width - 17);
    change(min + fraction * (max - min));
  }

  track.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointer !== undefined) return;
    pointer = event.pointerId;
    track.setPointerCapture(pointer);
    first = true;
    move(event);
  });
  track.addEventListener('pointermove', move);
  track.addEventListener('lostpointercapture', () => (pointer = undefined));
  track.addEventListener('keydown', (event) => {
    const next = {
      ArrowLeft: value - step,
      ArrowDown: value - step,
      ArrowRight: value + step,
      ArrowUp: value + step,
      Home: min,
      End: max,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    first = true;
    change(next);
  });
  setValue(initial);
  return setValue;
}
