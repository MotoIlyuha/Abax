import { homeExampleBoards } from './home-example-boards';
import { ICONS } from './icons';
import { onPlanChange } from './plan';
import { proBadge, setProBadgeNeeded } from './pro-badge';
import { imagesLoaded } from './renderer';
import type { CoordinatePlaneEl, Page, Project } from './types';

type RenderThumbnail = (page: Page, canvas: HTMLCanvasElement, quality?: 'detail') => void;
type CopyProject = (project: Project) => Promise<Project | null>;

const examples = homeExampleBoards.map(({ build, description }) => ({ project: build(), description }));
const covers = new Map<string, HTMLCanvasElement>();

function button(name: string, run: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'home-action';
  element.textContent = name;
  element.addEventListener('click', run);
  return element;
}

function openExample(
  project: Project,
  copy: CopyProject,
  render: RenderThumbnail,
  canCopy: () => boolean,
  copyNeedsPro: () => boolean,
): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'home-example-dialog';
  dialog.setAttribute('aria-labelledby', 'home-example-title');
  const header = document.createElement('header');
  const title = document.createElement('h2');
  title.id = 'home-example-title';
  title.textContent = project.name;
  const close = button('Закрыть', () => dialog.close());
  close.autofocus = true;
  header.append(title, close);

  const viewport = document.createElement('div');
  viewport.className = 'home-example-viewport';
  viewport.tabIndex = 0;
  viewport.setAttribute('aria-label', 'Область просмотра доски');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', project.name);
  viewport.append(canvas);
  const controls = document.createElement('footer');
  let page = project.pages[0];
  let zoom = 100;
  const setZoom = (value: number) => {
    zoom = Math.min(250, Math.max(100, value));
    canvas.style.width = zoom + '%';
    zoomOut.disabled = zoom === 100;
    zoomIn.disabled = zoom === 250;
  };
  const zoomOut = button('Уменьшить', () => setZoom(zoom - 25));
  const zoomIn = button('Увеличить', () => setZoom(zoom + 25));
  const create = button('Создать копию', () => {
    if (!canCopy()) {
      dialog.close();
      return;
    }
    create.disabled = true;
    void copy(project)
      .then((created) => {
        if (created) dialog.close();
      })
      .finally(() => {
        create.disabled = false;
      });
  });
  create.classList.add('home-copy-example');
  const badge = proBadge('projects', { className: 'home-limit-pro', needed: copyNeedsPro() });
  create.append(badge);
  const updateBadge = () => setProBadgeNeeded(badge, copyNeedsPro());
  const unsubscribe = onPlanChange(updateBadge);
  document.addEventListener('doska:projects-changed', updateBadge);
  controls.append(zoomOut, zoomIn);
  if (project.pages.length > 1) {
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Страница примера');
    for (const [index, item] of project.pages.entries()) select.add(new Option(item.name, String(index)));
    select.addEventListener('change', () => {
      page = project.pages[select.selectedIndex];
      draw();
    });
    controls.append(select);
  }

  const mathPlane = page.elements.find((element): element is CoordinatePlaneEl => element.type === 'coordinatePlane');
  const parameterKey = 'parabola:a';
  const parameter = mathPlane?.parameters?.[parameterKey];
  if (mathPlane && parameter) {
    const label = document.createElement('label');
    const range = document.createElement('input');
    const output = document.createElement('output');
    range.type = 'range';
    range.min = String(parameter.min);
    range.max = String(parameter.max);
    range.step = String(parameter.step);
    range.value = String(parameter.value);
    const format = new Intl.NumberFormat('ru');
    output.textContent = format.format(parameter.value);
    label.append('Коэффициент a ', range, output);
    range.addEventListener('input', () => {
      const value = range.valueAsNumber;
      output.textContent = format.format(value);
      page = {
        ...project.pages[0],
        elements: project.pages[0].elements.map((element) =>
          element === mathPlane
            ? { ...mathPlane, parameters: { ...mathPlane.parameters, [parameterKey]: { ...parameter, value } } }
            : element,
        ),
      };
      draw();
    });
    controls.append(label);
  }
  controls.append(create);
  dialog.append(header, viewport);
  const discussion = document.createElement('div');
  discussion.className = 'home-example-discussion';
  for (const thread of page.comments ?? []) {
    for (const message of thread.messages) {
      const comment = document.createElement('p');
      const author = document.createElement('strong');
      author.textContent = message.authorName;
      comment.append(author, ' · ', message.text);
      discussion.append(comment);
    }
  }
  if (discussion.hasChildNodes()) dialog.append(discussion);
  dialog.append(controls);
  dialog.addEventListener(
    'close',
    () => {
      unsubscribe();
      document.removeEventListener('doska:projects-changed', updateBadge);
      dialog.remove();
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
  setZoom(100);
  draw();

  function draw(): void {
    const current = page;
    render(current, canvas, 'detail');
    void imagesLoaded(current.elements, true)
      ?.then(() => {
        if (dialog.open && page === current) render(current, canvas, 'detail');
      })
      .catch(() => undefined);
  }
}

export function renderHomeExamples(
  host: HTMLElement,
  copy: CopyProject,
  render: RenderThumbnail,
  canCopy: () => boolean,
  copyNeedsPro: () => boolean,
): void {
  host.className = 'home-examples';
  for (const { project, description } of examples) {
    const card = button('', () => openExample(project, copy, render, canCopy, copyNeedsPro));
    card.className = 'home-example';
    let cover = covers.get(project.id);
    if (!cover) {
      const canvas = document.createElement('canvas');
      render(project.pages[0], canvas);
      void imagesLoaded(project.pages[0].elements, true)
        ?.then(() => render(project.pages[0], canvas))
        .catch(() => undefined);
      covers.set(project.id, canvas);
      cover = canvas;
    }
    cover.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = project.name;
    const detail = document.createElement('span');
    detail.textContent = description;
    const icon = document.createElement('span');
    icon.className = 'home-example-open';
    icon.innerHTML = ICONS.chevron;
    icon.setAttribute('aria-hidden', 'true');
    card.append(cover, name, detail, icon);
    host.append(card);
  }
}
