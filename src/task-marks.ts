import { svg } from './icons';
import { account, onAccountChange } from './profile-sync';

const storageKey = () => 'abax.taskMarks.' + (account()?.user.id ?? 'local');
const listeners = new Set<() => void>();
let key = '';
let marks = new Map<string, boolean>();

function currentMarks(): Map<string, boolean> {
  const nextKey = storageKey();
  if (key !== nextKey) {
    key = nextKey;
    marks = new Map();
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
      if (saved && typeof saved === 'object') {
        for (const [id, value] of Object.entries(saved)) {
          if (typeof value === 'boolean') marks.set(id, value);
        }
      }
    } catch { /* Хранилище недоступно. */ }
  }
  return marks;
}

export function isCatalogTaskMarked(id: string, fallback = false): boolean {
  return currentMarks().get(id) ?? fallback;
}

export function markedCatalogTaskIds(): string[] {
  return Array.from(currentMarks()).filter(([, marked]) => marked).map(([id]) => id);
}

export function markCatalogTask(id: string, marked: boolean): void {
  const saved = currentMarks();
  saved.set(id, marked);
  try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(saved))); }
  catch { /* Отметка остаётся доступной в открытой вкладке. */ }
  listeners.forEach(fn => fn());
}

export function onCatalogMarksChange(fn: () => void): void {
  listeners.add(fn);
}

onAccountChange(() => {
  if (storageKey() !== key) {
    currentMarks();
    listeners.forEach(fn => fn());
  }
});

export function taskFlagButton(): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'task-flag';
  button.setAttribute('aria-label', 'Отметить задание');
  button.innerHTML = svg('<path d="M5 21V4m0 1c5-4 9 3 14-1v10c-5 4-9-3-14 1"/>');
  return button;
}

export function updateTaskFlag(button: HTMLButtonElement, marked: boolean): void {
  button.setAttribute('aria-pressed', String(marked));
  button.title = marked ? 'Снять отметку' : 'Отметить задание';
}
