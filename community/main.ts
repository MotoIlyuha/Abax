const tabs = document.querySelectorAll<HTMLButtonElement>('[data-tab]');
const views = document.querySelectorAll<HTMLElement>('.view');

function showView(name: string) {
  views.forEach((view) => {
    view.hidden = view.id !== name;
  });
  tabs.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

tabs.forEach((tab) => tab.addEventListener('click', () => showView(tab.dataset.tab || 'overview')));
document.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((button) => {
  button.addEventListener('click', () => showView(button.dataset.open || 'overview'));
});

document.querySelectorAll<HTMLButtonElement>('.demo-action').forEach((button) => {
  button.addEventListener('click', () => window.alert('Это прототип. Создание публикаций и вход пока не подключены.'));
});

const replyForm = document.querySelector<HTMLFormElement>('#reply-form');
const replyText = document.querySelector<HTMLTextAreaElement>('#reply-text');
const replyLabel = document.querySelector<HTMLElement>('#reply-label');
const comments = document.querySelector<HTMLElement>('#new-comments');
let replyTarget = '';
document.querySelectorAll<HTMLButtonElement>('[data-reply]').forEach((button) => {
  button.addEventListener('click', () => {
    replyTarget = button.dataset.reply || '';
    if (replyLabel) replyLabel.textContent = `Ответ для ${replyTarget}`;
    replyText?.focus();
  });
});
document.querySelector<HTMLButtonElement>('[data-custom-poll]')?.addEventListener('click', () => {
  replyTarget = '';
  if (replyLabel) replyLabel.textContent = 'Предложите свой вариант';
  replyText?.focus();
});
document.querySelectorAll<HTMLButtonElement>('.poll button:not([data-custom-poll])').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.poll button').forEach((item) => item.classList.remove('chosen'));
    button.classList.add('chosen');
  });
});
replyForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = replyText?.value.trim();
  if (!value || !comments || !replyText) return;
  const comment = document.createElement('div');
  comment.className = 'comment';
  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.textContent = 'В';
  const body = document.createElement('div');
  const author = document.createElement('b');
  author.textContent = replyTarget ? `Вы · ответ для ${replyTarget}` : 'Вы · пример';
  const text = document.createElement('p');
  text.textContent = value;
  body.append(author, text);
  comment.append(avatar, body);
  comments.append(comment);
  replyText.value = '';
  replyTarget = '';
  if (replyLabel) replyLabel.textContent = 'Ваш ответ';
});

document.querySelector<HTMLFormElement>('#feedback-form')?.addEventListener('submit', (event) => {
  event.preventDefault();
  const result = document.querySelector<HTMLElement>('.result');
  if (result) result.textContent = 'Форма заполнена. Это прототип: сообщение не отправлено и не сохранено.';
});

import './ideas';
