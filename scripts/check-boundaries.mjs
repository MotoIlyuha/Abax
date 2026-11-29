import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

// Модули, которые сервер намеренно использует совместно с клиентом.
const allowed = new Set([
  'access',
  'asset-store',
  'avatar-value',
  'billing',
  'board-url',
  'collab-transport',
  'comments',
  'cursors',
  'delta',
  'element-guard',
  'file',
  'fipi-bank',
  'fipi-imported.json',
  'limits',
  'project-access',
  'room-host',
  'sync-conflict',
  'task-element',
  'task-illustration',
  'tutor-analytics',
  'tutor-board',
  'tutor-lessons',
  'tutor-model',
  'types',
]);

let errors = 0;
for (const entry of await readdir('server', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
  const file = path.join(entry.parentPath, entry.name);
  const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    )
      specifier = node.arguments[0];
    if (specifier && ts.isStringLiteralLike(specifier) && specifier.text.startsWith('.')) {
      const target = path.resolve(path.dirname(file), specifier.text);
      const relative = path.relative(path.resolve('src'), target).replaceAll('\\', '/');
      if (!relative.startsWith('../') && relative !== '..' && !allowed.has(relative.replace(/\.(?:[cm]?[jt]s)$/, ''))) {
        console.error(`${file}: серверу не разрешён импорт ${specifier.text}`);
        errors++;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
if (errors) process.exitCode = 1;
else console.log('Граница импортов сервера проверена.');
