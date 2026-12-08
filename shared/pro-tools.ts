/** Идентификаторы и состав профессиональных инструментов редактора. */
export const PROFESSIONAL_TOOLS = {
  solids: {
    label: 'Стереометрия',
    description: 'Создавайте объёмные геометрические фигуры',
    tools: ['cube', 'box', 'prism', 'pyramid', 'truncPyramid', 'cylinder', 'cone', 'truncCone', 'sphere'],
  },
  formulas: {
    label: 'Формулы',
    description: 'Пишите от руки или используйте математическую клавиатуру',
    tools: ['handwrittenMath'],
  },
  'coordinate-plane': {
    label: 'Координатная плоскость',
    description: 'Стройте графики, исследуйте функции и анимируйте переменные',
    tools: ['coordinatePlane'],
  },
  'trigonometric-circle': {
    label: 'Тригонометрическая окружность',
    description: 'Исследуйте углы и тригонометрические функции с помощью интерактивной единичной окружности',
    tools: ['trigonometricCircle'],
  },
} as const;

export type ProfessionalTool = keyof typeof PROFESSIONAL_TOOLS;

export const SUBJECTS: readonly {
  id: string;
  label: string;
  description: string;
  tools: readonly ProfessionalTool[];
}[] = [
  {
    id: 'math',
    label: 'Математика',
    description:
      'Объёмные фигуры, формулы с клавиатуры и от руки, координатная плоскость и тригонометрическая окружность',
    tools: ['solids', 'formulas', 'coordinate-plane', 'trigonometric-circle'],
  },
];

export interface ProfessionalPreferences {
  subjects: string[];
  tools: string[];
}

function readIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 64) return null;
  if (!value.every((id) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(id))) return null;
  return [...new Set<string>(value)];
}

/** Сохраняет идентификаторы будущих версий при работе старого клиента. */
export function cleanProfessionalPreferences(value: unknown): ProfessionalPreferences | null {
  if (!value || typeof value !== 'object') return null;
  const { subjects, tools } = value as Partial<ProfessionalPreferences>;
  const cleanSubjects = readIds(subjects);
  const cleanTools = readIds(tools);
  return cleanSubjects && cleanTools ? { subjects: cleanSubjects, tools: cleanTools } : null;
}

function toolsForSubjects(subjects: readonly string[]): Set<ProfessionalTool> {
  return new Set(SUBJECTS.filter((subject) => subjects.includes(subject.id)).flatMap((subject) => subject.tools));
}

export function preferencesForSubjects(subjects: readonly string[]): ProfessionalPreferences {
  return { subjects: [...new Set(subjects)], tools: [...toolsForSubjects(subjects)] };
}

export function changeSubject(prefs: ProfessionalPreferences, id: string, enabled: boolean): ProfessionalPreferences {
  const subjects = new Set(prefs.subjects);
  if (subjects.has(id) === enabled) return prefs;
  const before = toolsForSubjects(prefs.subjects);
  if (enabled) subjects.add(id);
  else subjects.delete(id);
  const after = toolsForSubjects([...subjects]);
  const tools = new Set(prefs.tools);
  for (const tool of after) if (!before.has(tool)) tools.add(tool);
  for (const tool of before) if (!after.has(tool)) tools.delete(tool);
  return { subjects: [...subjects], tools: [...tools] };
}
