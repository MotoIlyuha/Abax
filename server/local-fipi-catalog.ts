import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { catalogSearchText, catalogTaskSearchText, type CatalogExam, type CatalogKesTag, type CatalogSubject } from '../shared/task-catalog';
import { TASK_IMAGE_FILE, type TaskRichContent } from '../shared/task-content';
import type { Db } from './db';
import type { Reply } from './router';

const SUBJECT_IDS = new Map([
  ['Математика', 'math'], ['Физика', 'physics'], ['Информатика', 'informatics'], ['Русский язык', 'russian'],
]);
const IMAGE_TYPES = new Map([['png', 'image/png'], ['jpg', 'image/jpeg'], ['gif', 'image/gif'], ['webp', 'image/webp']]);

export interface LocalFipiCatalog {
  get(id: string): TaskRichContent | undefined;
  image(file: string): Promise<Reply>;
  close(): void;
}

interface ExportedTask extends TaskRichContent {
  source: { projectId: string; guid: string; code: string; url: string };
  kes: CatalogKesTag[];
}

function appendText(value: unknown, parts: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) appendText(item, parts);
  } else if (value && typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') parts.push(value.text);
    for (const child of Object.values(value)) appendText(child, parts);
  }
}

/** Индекс для локального Vite хранится во временных таблицах соединения Abax. */
export function openLocalFipiCatalog(db: Db, directory: string): LocalFipiCatalog | undefined {
  const databaseFile = join(directory, 'progress.sqlite');
  if (!existsSync(databaseFile)) return;
  const source = new Database(databaseFile, { readonly: true, fileMustExist: true });
  try {
    const banks = source.prepare(`SELECT b.bank, b.exam, b.subject FROM banks b
      WHERE EXISTS (SELECT 1 FROM tasks t WHERE t.bank = b.bank)`).all() as { bank: string; exam: string; subject: string }[];
    if (!banks.length) { source.close(); return; }
    const existing = new Map((db.prepare('SELECT id, name_key FROM catalog_subjects').all() as { id: string; name_key: string }[])
      .map(subject => [subject.name_key, subject.id]));
    db.transaction(() => {
      db.exec(`
        CREATE TEMP TABLE fipi_subjects (id TEXT PRIMARY KEY, name TEXT NOT NULL, board_subject TEXT NOT NULL, name_key TEXT NOT NULL);
        CREATE TEMP TABLE fipi_tasks (
          id TEXT PRIMARY KEY, subject_id TEXT NOT NULL, exam TEXT NOT NULL, code TEXT NOT NULL,
          source_url TEXT NOT NULL, search_text TEXT NOT NULL, kes TEXT NOT NULL, image_count INTEGER NOT NULL, sort_order INTEGER NOT NULL
        );
        CREATE INDEX fipi_tasks_filters ON fipi_tasks(subject_id, exam, sort_order);
        CREATE TEMP VIEW fipi_public_subjects AS
          SELECT id, name, board_subject, name_key FROM main.catalog_subjects
          UNION ALL SELECT id, name, board_subject, name_key FROM fipi_subjects;
        CREATE TEMP VIEW fipi_public_tasks AS
          SELECT t.id, t.subject_id, t.exam, t.number, t.topic, t.statement, t.answer, t.solution, t.code,
            t.source_url, t.published, t.illustrations, t.search_text, t.kes,
            0 AS sort_order, json_array_length(t.illustrations) AS image_count FROM main.catalog_tasks t
          UNION ALL
          SELECT f.id, f.subject_id, f.exam, NULL, '', '', '', '', f.code, f.source_url, 1, '[]', f.search_text, f.kes, f.sort_order, f.image_count
          FROM fipi_tasks f WHERE NOT EXISTS (
            SELECT 1 FROM main.catalog_tasks p WHERE p.exam = f.exam AND p.source_url = f.source_url AND p.code = f.code
              AND p.source_url <> '' AND p.code <> '' AND p.published = 1
          );
      `);
      const insertSubject = db.prepare('INSERT OR IGNORE INTO fipi_subjects VALUES (?, ?, ?, ?)');
      const insertTask = db.prepare('INSERT INTO fipi_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      const rows = source.prepare('SELECT guid, payload FROM tasks WHERE bank = ? ORDER BY rowid');
      for (const bank of banks) {
        const math = /^Математика(?:\.|$)/u.test(bank.subject);
        const name = math ? 'Математика' : bank.subject === 'Информатика и ИКТ' ? 'Информатика' : bank.subject;
        const nameKey = catalogSearchText(name);
        const subjectId = existing.get(nameKey) ?? SUBJECT_IDS.get(name) ?? 'fipi:' + nameKey;
        const boardSubject: CatalogSubject['boardSubject'] = math ? 'math' : name === 'Физика' ? 'physics'
          : name === 'Информатика' ? 'informatics' : 'other';
        if (!existing.has(nameKey)) insertSubject.run(subjectId, name, boardSubject, nameKey);
        const exam: CatalogExam = bank.exam === 'oge' ? 'oge' : math && bank.subject.includes('Базовый') ? 'ege_base' : 'ege_prof';
        let order = 0;
        for (const row of rows.iterate(bank.bank) as Iterable<{ guid: string; payload: string }>) {
          const data: ExportedTask = JSON.parse(row.payload);
          const parts: string[] = [];
          appendText(data.shared?.blocks, parts);
          appendText(data.content.blocks, parts);
          const search = catalogTaskSearchText({ code: data.source.code, topic: '', statementMd: parts.join(' '), kes: data.kes });
          insertTask.run(`fipi:${bank.bank}:${row.guid}`, subjectId, exam, data.source.code, data.source.url,
            search, JSON.stringify(data.kes), data.assets.filter(a => a.file?.startsWith('images/')).length, ++order);
        }
      }
    })();
    const payload = source.prepare('SELECT payload FROM tasks WHERE bank = ? AND guid = ?').pluck();
    return {
      get(id) {
        const match = /^fipi:([A-F0-9]{32}):([A-F0-9]{32})$/.exec(id);
        if (!match) return;
        const raw = payload.get(match[1], match[2]) as string | undefined;
        if (!raw) return;
        const { hint, content, shared, assets }: ExportedTask = JSON.parse(raw);
        return { hint, content, shared, assets };
      },
      async image(file) {
        if (!TASK_IMAGE_FILE.test(file)) return { status: 404 };
        try {
          const body = await readFile(join(directory, 'images', file));
          return { body, headers: {
            'Content-Type': IMAGE_TYPES.get(file.split('.').at(-1)!)!,
            'Cache-Control': 'public, max-age=86400',
            'X-Content-Type-Options': 'nosniff',
          } };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 404 };
          throw error;
        }
      },
      close: () => source.close(),
    };
  } catch (error) {
    source.close();
    throw error;
  }
}
