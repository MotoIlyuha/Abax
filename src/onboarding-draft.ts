import { cleanProfessionalPreferences } from '../shared/pro-tools';
import { cleanAvatar } from './avatar-value';
import { isCursorId } from './cursors';
import { professionalOwner } from './pro-tools-preferences';
import type { ProjectFormValues } from './project-dialog';

export type OnboardingStep = 1 | 2 | 3 | 4;

interface OnboardingDraft {
  step: OnboardingStep;
  name: string;
  placeholder: string;
  cursorId: string;
  avatar: string | null;
  subjects: string[];
  project?: ProjectFormValues;
}

export function onboardingDraftKey(): string {
  return 'doska.onboarding-draft.' + (professionalOwner() ?? '');
}

export function readOnboardingDraft(key: string): OnboardingDraft | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<OnboardingDraft> | null;
    if (!raw || (raw.step !== 1 && raw.step !== 2 && raw.step !== 3 && raw.step !== 4)) return null;
    const { name, placeholder, cursorId, project } = raw;
    if (typeof name !== 'string' || typeof placeholder !== 'string' || !isCursorId(cursorId)) return null;
    const checkedProject =
      typeof project?.name === 'string' && typeof project.page === 'string'
        ? { name: project.name, page: project.page, icon: typeof project.icon === 'string' ? project.icon : null }
        : undefined;
    return {
      step: raw.step,
      name,
      placeholder,
      cursorId,
      avatar: cleanAvatar(raw.avatar) ?? null,
      subjects: cleanProfessionalPreferences({ subjects: raw.subjects, tools: [] })?.subjects ?? [],
      project: checkedProject,
    };
  } catch {
    return null;
  }
}

export function writeOnboardingDraft(key: string, value: OnboardingDraft | null): void {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Введённые данные остаются доступны в открытом окне.
  }
}
