import { changeSubject, PROFESSIONAL_TOOLS, SUBJECTS, type ProfessionalTool } from '../shared/pro-tools';
import { CLOSE_ICON, ICON_CHECK, ICONS } from './icons';
import type { PanelView } from './panel-types';
import {
  onProfessionalPreferencesChange,
  professionalPreferences,
  saveProfessionalPreferences,
} from './pro-tools-preferences';
import { fitSolid, solidGeometry } from './solid';
import { createSpoiler } from './spoiler';
import { legacyProfessionalTools, toolDef } from './toolbar';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, run: () => void, text?: string): HTMLButtonElement {
  const control = el('button', className, text);
  control.type = 'button';
  control.addEventListener('click', () => {
    if (control.getAttribute('aria-disabled') !== 'true') run();
  });
  return control;
}

function currentPreferences() {
  return professionalPreferences() ?? { subjects: [], tools: legacyProfessionalTools() };
}

/** Рёбра пирамиды из геометрии доски, КП с графиками и тригонометрическая окружность. */
function mathIllustration(): HTMLElement {
  const art = el('div', 'pt-math-art');
  art.setAttribute('aria-hidden', 'true');
  const pyramid = fitSolid('pyramid', 14, 14, 102, 86, { id: '', color: '', width: 2 });
  const edges = solidGeometry(pyramid).prims.filter((edge) => edge.k === 'seg');
  const edgePath = (hidden: boolean) =>
    edges
      .filter((edge) => edge.hidden === hidden)
      .map((edge) => `M${edge.x0},${edge.y0} L${edge.x1},${edge.y1}`)
      .join(' ');
  art.innerHTML = `<svg viewBox="0 0 316 144" focusable="false">
    <path d="M114 14h104v116H114z" class="pt-math-plot"/>
    <path d="M118 28h96m-96 18h96m-96 18h96m-96 18h96m-96 18h96m-96 18h96
      M134 16v112m16-112v112m16-112v112m16-112v112m16-112v112"
      class="pt-math-grid"/>
    <path d="M118 82h96m-4-3 4 3-4 3M166 128V18m-3 4 3-4 3 4" class="pt-math-axes"/>
    <path d="M142 126l70-70" class="pt-math-line"/>
    <path d="M135 16Q166 168 197 16" class="pt-math-curve"/>
    <g class="pt-math-points">
      <circle cx="150" cy="82" r="2.8"/><circle cx="166" cy="96" r="3.2"/><circle cx="182" cy="82" r="3.2"/>
    </g>
    <g class="pt-math-labels">
      <text x="172" y="25">y</text><text x="206" y="93">x</text>
    </g>
    <path d="M226 14h80v116h-80z" class="pt-math-plot"/>
    <path d="M232 72h68m-4-2.5 4 2.5-4 2.5M266 116V28m-2.5 4 2.5-4 2.5 4" class="pt-math-axes"/>
    <circle cx="266" cy="72" r="24" fill="none" class="pt-math-axes"/>
    <path d="M266 72l17-17" class="pt-math-curve"/>
    <path d="M283 55v17" stroke="var(--accent)" stroke-width="1.4" stroke-dasharray="2.5 2"/>
    <path d="M266 72h17" stroke="#147959" stroke-width="2" stroke-linecap="round"/>
    <circle cx="283" cy="55" r="3" fill="var(--accent)"/>
    <g class="pt-math-solid">
      <path d="${edgePath(true)}" stroke-dasharray="3 4" opacity=".65"/><path d="${edgePath(false)}"/>
    </g>
    <text class="pt-math-formula" x="58" y="119" text-anchor="middle">
      <tspan font-style="italic">y</tspan> = <tspan font-style="italic">x</tspan>² − 1
    </text>
  </svg>`;
  return art;
}

const illustrations: Partial<Record<string, () => HTMLElement>> = { math: mathIllustration };

function toolRow(id: ProfessionalTool) {
  const tool = PROFESSIONAL_TOOLS[id];
  const row = el('li', 'pt-tool');
  const icon = el('span', 'pt-tool-icon');
  icon.innerHTML = toolDef(tool.tools[0]).icon;
  const copy = el('div', 'pt-tool-copy');
  copy.append(el('strong', 'pt-tool-name', tool.label), el('p', 'pt-tool-description', tool.description + '.'));
  const toggle = button('pt-tool-toggle', () => {
    const prefs = currentPreferences();
    const tools = new Set(prefs.tools);
    if (tools.has(id)) tools.delete(id);
    else tools.add(id);
    saveProfessionalPreferences({ ...prefs, tools: [...tools] });
  });
  toggle.dataset.tipSide = 'left';
  row.append(icon, copy, toggle);
  return {
    row,
    sync(selected: boolean) {
      const label = `${selected ? 'Убрать' : 'Добавить'} «${tool.label}»`;
      toggle.dataset.tip = label;
      toggle.setAttribute('aria-label', label);
      if (toggle.dataset.selected === String(selected)) return;
      toggle.dataset.selected = String(selected);
      toggle.innerHTML = selected ? ICON_CHECK : ICONS.plus;
    },
  };
}

function subjectSection(subject: (typeof SUBJECTS)[number]) {
  function setAll(enabled: boolean): void {
    const prefs = changeSubject(currentPreferences(), subject.id, enabled);
    const tools = new Set(prefs.tools);
    // Учитываем ручные изменения состава, даже если сам предмет уже был выбран или снят.
    for (const id of subject.tools) {
      if (enabled) tools.add(id);
      else tools.delete(id);
    }
    saveProfessionalPreferences({ ...prefs, tools: [...tools] });
  }

  const content = el('div', 'pt-subject-content');
  const art = illustrations[subject.id]?.();
  if (art) content.append(art);
  const list = el('ul', 'pt-tools');
  const rows = subject.tools.map((id) => toolRow(id));
  list.append(...rows.map(({ row }) => row));
  const actions = el('div', 'pt-subject-actions');
  const add = button('pt-add-all', () => setAll(true), 'Добавить все инструменты');
  const remove = button('pt-remove-all', () => setAll(false), 'Убрать все инструменты');
  actions.append(add, remove);
  content.append(list, actions);

  const details = createSpoiler({ className: 'pt-subject', summary: subject.label, content });
  const summary = details.querySelector('summary')!;
  const count = el('span', 'pt-subject-count');
  summary.insertBefore(count, summary.lastElementChild);
  details.open = true;
  return {
    details,
    sync(prefs: ReturnType<typeof currentPreferences>) {
      const selected = subject.tools.map((id) => prefs.tools.includes(id));
      const total = selected.filter(Boolean).length;
      const enabled = prefs.subjects.includes(subject.id);
      count.textContent = `${total} из ${rows.length}`;
      add.setAttribute('aria-disabled', String(enabled && total === rows.length));
      remove.setAttribute('aria-disabled', String(!enabled && total === 0));
      rows.forEach((row, i) => row.sync(selected[i]));
    },
  };
}

export function mountProfessionalTools(host: HTMLElement, closePanel: () => void): PanelView {
  const actions = el('div', 'pt-header-actions');
  const count = el('span', 'pt-total');
  count.setAttribute('role', 'status');
  const close = button('pt-close', closePanel);
  close.innerHTML = CLOSE_ICON;
  close.setAttribute('aria-label', 'Закрыть');
  close.dataset.tip = 'Закрыть';
  close.dataset.tipSide = 'bottom';
  actions.append(count, close);

  const root = el('div', 'professional-tools');
  const subjects = SUBJECTS.map(subjectSection);
  root.append(
    el('p', 'pt-intro', 'Дополните рабочее пространство инструментами для ваших задач.'),
    ...subjects.map(({ details }) => details),
  );
  host.append(root);

  function sync(): void {
    const prefs = currentPreferences();
    const added = Object.keys(PROFESSIONAL_TOOLS).filter((id) => prefs.tools.includes(id)).length;
    count.textContent = `Добавлено: ${added}`;
    for (const subject of subjects) subject.sync(prefs);
  }
  let unsubscribe: (() => void) | undefined;
  return {
    actions,
    show() {
      sync();
      unsubscribe ??= onProfessionalPreferencesChange(sync);
    },
    hide() {
      unsubscribe?.();
      unsubscribe = undefined;
    },
  };
}
