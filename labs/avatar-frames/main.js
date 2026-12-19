const $ = (id) => document.getElementById(id);
const names = [
  'Анна',
  'Михаил',
  'София',
  'Иван',
  'Алиса',
  'Даниил',
  'Мария',
  'Артём',
  'Полина',
  'Максим',
  'Елена',
  'Лев',
  'Дарья',
  'Роман',
  'Юлия',
];
const initials = 'АК МС СП ИВ АМ ДБ МЛ АТ ПГ МК ЕД ЛА ДС РП ЮВ'.split(' ');
const colors = [
  '#dfe5ff:#364ea3',
  '#ffe4cd:#964917',
  '#ede1ff:#7241ab',
  '#d6f1f8:#146083',
  '#ffdfea:#a53669',
  '#ddf3e5:#207655',
];
const qualities = [
  'Вне звонка',
  'Отличная связь',
  'Хорошая связь',
  'Слабая связь',
  'Переподключение',
  'Потеряна связь',
  'Нет замера',
];
const rings = ['#c5cedc', '#19b67a', '#19b67a', '#e9ad19', '#f08428', '#e34752', '#8894ac'];
const voices = ['Молчит', 'Микрофон выключен', 'Говорит'];
const variants = ['Тип линии', 'Толщина', 'Насыщенность'];
const patterns = [
  [1, 2],
  [2, 1],
  [3, 0],
  [1, 1],
  [0, 0],
  [1, 0],
  [4, 1],
  [2, 0],
  [3, 1],
  [1, 2],
  [5, 0],
  [2, 1],
  [1, 0],
  [0, 0],
  [6, 0],
];
let mode = 1,
  selected = 0,
  people = [],
  animated = false,
  volume = 65,
  frame;
const voice = $('voice'),
  quality = $('quality'),
  level = $('level'),
  away = $('away'),
  hand = $('hand'),
  scene = $('scene');
const make = (tag, cls = '', text = '') => {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
};
const svgNS = 'http://www.w3.org/2000/svg';
function face(person, variant) {
  const el = make('span', 'face');
  const [bg, ink] = colors[person.id % colors.length].split(':');
  el.style.setProperty('--bg', bg);
  el.style.setProperty('--ink', ink);
  el.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  const ring = document.createElementNS(svgNS, 'circle');
  ring.setAttribute('cx', '24');
  ring.setAttribute('cy', '24');
  svg.append(ring);
  el.append(svg, make('em', '', initials[person.id]));
  if (person.hand) el.append(make('i', '', '✋'));
  el.classList.toggle('away', person.away || person.q === 5);
  el.classList.toggle('connecting', person.q === 4);
  const mute = person.v === 1 && person.q !== 5;
  const width = variant === 1 && mute ? 2 : 3;
  ring.setAttribute('r', 24 - width / 2);
  el.style.setProperty('--weight', width + 'px');
  el.style.setProperty('--ring', !person.q && !person.id ? '#345fea' : rings[person.q]);
  if (variant === 0 && mute) el.style.setProperty('--dash', '6 3.42');
  if (variant === 2 && mute) el.style.setProperty('--opacity', '.32');
  if (person.q === 4) {
    const arc = ring.cloneNode();
    arc.style.cssText = 'stroke:#ffe1bc;stroke-dasharray:29 150;opacity:.85';
    svg.append(arc);
  }
  if (person.v === 2) el.dataset.speaker = variant;
  return el;
}
function describe(p) {
  return [
    p.v === 2 && volume === 0 ? 'Пауза' : p.q && p.q !== 5 ? voices[p.v] : '',
    p.away && 'Отошёл',
    p.hand && 'Рука поднята',
    qualities[p.q],
  ]
    .filter(Boolean)
    .join(' · ');
}
function paint() {
  $('value').textContent = volume + '%';
  for (const el of document.querySelectorAll('[data-speaker]')) {
    const variant = Number(el.dataset.speaker);
    const v = volume / 100;
    if (variant === 1) {
      const width = 3 + 2 * v;
      el.style.setProperty('--weight', width + 'px');
      el.querySelector('circle').setAttribute('r', 24 - width / 2);
    } else {
      const color = el.style.getPropertyValue('--ring');
      const stop = 100 - volume;
      el.style.background =
        'linear-gradient(to bottom,' +
        color +
        ' ' +
        stop +
        '%,color-mix(in srgb,' +
        color +
        ',black 43%) ' +
        stop +
        '%)';
      el.querySelector('circle').style.opacity = 0;
    }
  }
}
function render() {
  for (const [i, btn] of [...$('variants').children].entries()) btn.setAttribute('aria-pressed', mode === i);
  people.forEach((p, i) => {
    const btn = $('group').children[i];
    btn.replaceChildren(face(p, mode), make('span', '', names[i]));
    btn.setAttribute('aria-pressed', i === selected);
    btn.title = describe(p);
    btn.setAttribute('aria-label', names[i] + '. ' + btn.title);
  });
  const p = people[selected];
  const summary = make('div');
  summary.append(make('strong', '', names[selected] + (selected === 0 ? ' (Вы)' : '')), make('p', '', describe(p)));
  $('selected').replaceChildren(face(p, mode), summary);
  quality.selectedIndex = p.q;
  voice.selectedIndex = p.q && p.q !== 5 ? p.v : -1;
  voice.disabled = !p.q || p.q === 5;
  voice.options[2].disabled = p.q === 4;
  away.checked = p.away;
  hand.checked = p.hand;
  hand.disabled = !p.q;
  paint();
}
function setup() {
  people = patterns.map(([q, v], id) => {
    const p = { id, q, v, away: id === 7 || id === 13, hand: id === 3 || id === 8 };
    if (scene.selectedIndex) {
      p.q = scene.selectedIndex === 3 ? 0 : 1;
      p.v = !p.q ? 0 : scene.selectedIndex === 1 && id === 0 ? 2 : 1;
      p.away = p.hand = false;
    }
    return p;
  });
  render();
}
function animate(on) {
  animated = on;
  cancelAnimationFrame(frame);
  $('auto').setAttribute('aria-pressed', on);
  $('auto').lastChild.textContent = on ? 'Остановить' : 'Имитировать речь';
  $('auto')
    .querySelector('path')
    .setAttribute('d', on ? 'M7 5v14M17 5v14' : 'M6 4v16l13-8z');
  if (!on) {
    volume = Number(level.value);
    paint();
    return;
  }
  function tick(t) {
    const s = t / 1000;
    volume = Math.round(
      Number(level.value) *
        Math.max(0, 0.52 + 0.29 * Math.sin(s * 9) + 0.17 * Math.sin(s * 23) + 0.12 * Math.cos(s * 4)),
    );
    volume = Math.min(100, volume);
    paint();
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
}
variants.forEach((name, i) => {
  const btn = make('button', 'variant'),
    title = make('strong'),
    examples = make('span', 'examples');
  title.append(make('span', 'letter', 'ABC'[i]), name);
  ['Молчит', 'Без звука', 'Говорит'].forEach((text, v) => {
    const sample = make('span', 'sample');
    sample.append(face({ id: 0, q: 1, v }, i), text);
    examples.append(sample);
  });
  btn.append(title, examples);
  btn.onclick = () => {
    mode = i;
    render();
  };
  $('variants').append(btn);
});
names.forEach((name, i) => {
  const btn = make('button');
  btn.onclick = () => {
    selected = i;
    render();
    if (innerWidth <= 760) document.querySelector('.editor').scrollIntoView({ block: 'nearest' });
  };
  $('group').append(btn);
});
qualities.forEach((name, i) => {
  quality.add(new Option(name));
  if (i === 2) return;
  const item = make('span'),
    dot = make('i');
  dot.style.background = rings[i];
  item.append(dot, i === 1 ? 'Отличная / хорошая' : name);
  $('legend').append(item);
});
scene.onchange = setup;
quality.onchange = () => {
  const p = people[selected];
  p.q = quality.selectedIndex;
  if (!p.q) p.hand = false;
  if (!p.q || p.q === 5 || (p.q === 4 && p.v === 2)) p.v = 0;
  render();
};
voice.onchange = () => {
  const p = people[selected];
  p.v = voice.selectedIndex;
  if (p.v === 2) p.away = false;
  render();
};
away.onchange = () => {
  const p = people[selected];
  p.away = away.checked;
  if (p.away && p.v === 2) p.v = 0;
  render();
};
hand.onchange = () => {
  people[selected].hand = hand.checked;
  render();
};
level.oninput = () => {
  animate(false);
  render();
};
$('auto').onclick = () => animate(!animated);
$('reset').onclick = () => {
  mode = 1;
  selected = 0;
  scene.selectedIndex = 0;
  level.value = 65;
  animate(false);
  setup();
};
setup();
