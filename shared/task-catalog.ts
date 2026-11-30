import type { TaskIllustration } from '../src/task-illustration';
import type { TaskSubject } from '../src/types';
import type { TaskRichContent } from './task-content';

export interface CatalogSubject {
  id: string;
  name: string;
  boardSubject: TaskSubject;
  exams?: CatalogExam[];
}

export const BANK_EXAMS = { vpr: 'ВПР', oge: 'ОГЭ', ege_base: 'ЕГЭ | База', ege_prof: 'ЕГЭ | Профиль' } as const;
export type CatalogExam = keyof typeof BANK_EXAMS;

export interface CatalogKesTag { code: string; title: string }

export interface CatalogTaskFields {
  subjectId: string;
  exam: CatalogExam;
  number: number | null;
  topic: string;
  statementMd: string;
  answer: string;
  solutionMd: string;
  code: string;
  sourceUrl: string;
  published: boolean;
  kes?: CatalogKesTag[];
}

export interface CatalogTask extends CatalogTaskFields {
  id: string;
  subjectName: string;
  boardSubject: TaskSubject;
  imageCount: number;
  illustrations?: TaskIllustration[];
  rich?: TaskRichContent;
}

export interface CatalogPage {
  items: CatalogTask[];
  page: number;
  hasMore: boolean;
  numbers: number[];
  localFipi?: boolean;
}

export function catalogSourceLabel(task: Pick<CatalogTask, 'code' | 'sourceUrl'>): string {
  if (!task.code) return task.sourceUrl ? 'Источник' : 'Тренировка';
  const fipi = !task.sourceUrl || /^https?:\/\/(?:[\w-]+\.)*fipi\.ru(?:[/:]|$)/i.test(task.sourceUrl);
  return (fipi ? 'ФИПИ #' : '#') + task.code;
}

export const catalogSearchText = (text: string): string => text.toLocaleLowerCase('ru').replace(/ё/g, 'е').trim();

export function catalogTaskSearchText(task: { code?: string; topic: string; statementMd: string; kes?: CatalogKesTag[] }): string {
  return catalogSearchText([
    task.code, task.topic, task.statementMd, task.code ? 'ФИПИ' : 'Тренировка',
    ...(task.kes?.length ? ['КЭС', ...task.kes.map(tag => tag.code + ' ' + tag.title)] : []),
  ].join(' '));
}

export function catalogKesQuery(query: string): string | undefined {
  return /^кэс\s+(\d+(?:\.\d+)*)$/u.exec(catalogSearchText(query))?.[1];
}
