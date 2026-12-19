type Idea = {
  title: string;
  description: string;
  author: string;
  status: string;
  up: number;
  down: number;
  vote: 'up' | 'down' | null;
  link?: string;
};
const ideas: Idea[] = [
  {
    title: 'Быстрый доступ к недавним доскам',
    description: 'Было бы удобно возвращаться к последним занятиям прямо с главной страницы.',
    author: 'Мария · пример',
    status: 'Взято в работу',
    up: 24,
    down: 2,
    vote: null,
    link: 'https://github.com/MotoIlyuha/Abax/issues',
  },
  {
    title: 'Больше шаблонов для занятий',
    description: 'Хочется начинать урок с заготовок для разных предметов.',
    author: 'Алексей · пример',
    status: 'На обсуждении',
    up: 18,
    down: 1,
    vote: null,
  },
];
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = get<HTMLDivElement>('idea-list');
const search = get<HTMLInputElement>('idea-search');
const filter = get<HTMLSelectElement>('idea-filter');
const sort = get<HTMLSelectElement>('idea-sort');
let selected: Idea | null = null;
function part(name: 'feed' | 'detail' | 'create') {
  get('ideas-feed').hidden = name !== 'feed';
  get('idea-detail').hidden = name !== 'detail';
  get('idea-create').hidden = name !== 'create';
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, cls = '') {
  const el = document.createElement(tag);
  el.textContent = value;
  el.className = cls;
  return el;
}
function card(idea: Idea, detailed = false) {
  const article = node('article', '', 'item');
  const body = node('div', '');
  body.append(node('span', idea.status, 'tag ' + (idea.status === 'Взято в работу' ? 'green' : '')));
  const title = node('h3', '');
  const open = node('button', idea.title, 'idea-title');
  open.type = 'button';
  open.addEventListener('click', () => {
    selected = idea;
    detail();
    part('detail');
  });
  title.append(open);
  body.append(title, node('p', idea.description), node('small', idea.author));
  if (detailed && idea.link) {
    const note = node('p', 'Ссылка для примера: ');
    const link = node('a', 'задачи Abax на GitHub');
    link.href = idea.link;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    note.append(link);
    body.append(note);
  }
  const votes = node('div', '', 'votes');
  votes.setAttribute('aria-label', 'Оценка идеи');
  for (const direction of ['up', 'down'] as const) {
    const button = node('button', `${direction === 'up' ? '👍' : '👎'} ${idea[direction]}`);
    button.type = 'button';
    button.setAttribute('aria-label', `${direction === 'up' ? 'Поддержать' : 'Не поддержать'}: ${idea[direction]}`);
    button.setAttribute('aria-pressed', String(idea.vote === direction));
    button.addEventListener('click', () => {
      if (idea.vote) idea[idea.vote]--;
      if (idea.vote === direction) idea.vote = null;
      else {
        idea.vote = direction;
        idea[direction]++;
      }
      render();
      if (selected === idea) detail();
    });
    votes.append(button);
  }
  article.append(body, votes);
  return article;
}
function render() {
  const query = search.value.trim().toLocaleLowerCase('ru');
  const shown = ideas.filter(
    (i) =>
      (filter.value === 'all' || i.status === filter.value) &&
      (i.title + ' ' + i.description).toLocaleLowerCase('ru').includes(query),
  );
  if (sort.value === 'popular') shown.sort((a, b) => b.up - a.up);
  list.replaceChildren(...shown.map((i) => card(i)));
  if (!shown.length) list.append(node('p', 'Идей по этому запросу не найдено.', 'hint'));
  get('idea-count').textContent = String(shown.length);
}
function detail() {
  if (selected) get('idea-content').replaceChildren(...Array.from(card(selected, true).children));
}
get('new-idea').addEventListener('click', () => {
  part('create');
  get<HTMLInputElement>('idea-title').focus();
});
get('idea-back').addEventListener('click', () => {
  part('feed');
  get('new-idea').focus();
});
get('idea-cancel').addEventListener('click', () => {
  part('feed');
  get('new-idea').focus();
});
for (const el of [search, filter, sort]) el.addEventListener('input', render);
get<HTMLFormElement>('idea-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const title = get<HTMLInputElement>('idea-title');
  const description = get<HTMLTextAreaElement>('idea-description');
  if (!title.value.trim() || !description.value.trim()) return;
  const idea: Idea = {
    title: title.value.trim(),
    description: description.value.trim(),
    author: 'Вы · пример',
    status: 'На обсуждении',
    up: 0,
    down: 0,
    vote: null,
  };
  ideas.unshift(idea);
  title.value = '';
  description.value = '';
  search.value = '';
  filter.value = 'all';
  selected = idea;
  render();
  detail();
  part('detail');
});
render();
