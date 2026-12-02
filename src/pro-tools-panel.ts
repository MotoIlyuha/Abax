import { changeSubject, PROFESSIONAL_TOOLS, SUBJECTS } from '../shared/pro-tools';
import type { PanelView } from './panel-types';
import {
  onProfessionalPreferencesChange,
  professionalPreferences,
  saveProfessionalPreferences,
} from './pro-tools-preferences';
import { createToggleSwitch, setToggleChecked } from './toggle-switch';
import { legacyProfessionalTools, toolDef } from './toolbar';

function currentPreferences() {
  return professionalPreferences() ?? { subjects: [], tools: legacyProfessionalTools() };
}

export function mountProfessionalTools(host: HTMLElement): PanelView {
  const root = document.createElement('div');
  root.className = 'professional-tools';
  const intro = document.createElement('p');
  intro.textContent = 'Выберите предметы и инструменты для отдельного островка на панели.';
  root.append(intro);

  const subjects = SUBJECTS.map((subject) => {
    const row = createToggleSwitch({
      className: 'grid-switch',
      label: subject.label,
      checked: false,
      onChange: (checked) => saveProfessionalPreferences(changeSubject(currentPreferences(), subject.id, checked)),
    });
    const details = document.createElement('p');
    details.textContent = subject.description;
    root.append(row, details);
    return { id: subject.id, row };
  });
  const tools = Object.entries(PROFESSIONAL_TOOLS).map(([id, tool]) => {
    const row = createToggleSwitch({
      className: 'grid-switch',
      label: tool.label,
      icon: toolDef(tool.tools[0]).icon,
      checked: false,
      onChange: (checked) => {
        const prefs = currentPreferences();
        const selected = new Set(prefs.tools);
        if (checked) selected.add(id);
        else selected.delete(id);
        saveProfessionalPreferences({ ...prefs, tools: [...selected] });
      },
    });
    root.append(row);
    return { id, row };
  });
  host.append(root);

  function sync(): void {
    const prefs = currentPreferences();
    for (const { id, row } of subjects) setToggleChecked(row.querySelector('input')!, prefs.subjects.includes(id));
    for (const { id, row } of tools) setToggleChecked(row.querySelector('input')!, prefs.tools.includes(id));
  }
  let unsubscribe: (() => void) | undefined;
  return {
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
