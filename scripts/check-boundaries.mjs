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

async function typeScriptFiles(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts'))
    .map((entry) => path.resolve(entry.parentPath, entry.name));
}

function typeOnly(node) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (clause?.isTypeOnly) return true;
    const bindings = clause?.namedBindings;
    return (
      !clause?.name &&
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length > 0 &&
      bindings.elements.every((item) => item.isTypeOnly)
    );
  }
  if (ts.isExportDeclaration(node)) {
    const clause = node.exportClause;
    return (
      node.isTypeOnly ||
      (clause &&
        ts.isNamedExports(clause) &&
        clause.elements.length > 0 &&
        clause.elements.every((item) => item.isTypeOnly))
    );
  }
  return false;
}

async function localImports(file, includeTypes) {
  const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const imports = [];
  function visit(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    )
      specifier = node.arguments[0];
    if (
      specifier &&
      ts.isStringLiteralLike(specifier) &&
      specifier.text.startsWith('.') &&
      (includeTypes || !typeOnly(node))
    )
      imports.push(specifier.text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

let errors = 0;
for (const file of await typeScriptFiles('server')) {
  for (const specifier of await localImports(file, true)) {
    const target = path.resolve(path.dirname(file), specifier);
    const relative = path.relative(path.resolve('src'), target).replaceAll('\\', '/');
    if (!relative.startsWith('../') && relative !== '..' && !allowed.has(relative.replace(/\.(?:[cm]?[jt]s)$/, ''))) {
      console.error(path.relative(process.cwd(), file) + ': серверу не разрешён импорт ' + specifier);
      errors++;
    }
  }
}

// Импорты типов исчезают при сборке и не влияют на порядок инициализации модулей.
const files = new Set(await typeScriptFiles('src'));
const graph = new Map();
for (const file of files) {
  const targets = new Set();
  for (const specifier of await localImports(file, false)) {
    const base = path.resolve(path.dirname(file), specifier);
    const target = [base, base + '.ts', base.replace(/\.js$/, '.ts'), path.join(base, 'index.ts')].find((name) =>
      files.has(name),
    );
    if (target) targets.add(target);
  }
  graph.set(file, targets);
}

const visited = new Set();
const chain = new Set();
function checkCycles(file) {
  if (chain.has(file)) {
    const route = [...chain];
    const cycle = [...route.slice(route.indexOf(file)), file].map((name) => path.relative(process.cwd(), name));
    console.error('Цикл импортов: ' + cycle.join(' / '));
    errors++;
    return;
  }
  if (visited.has(file)) return;
  visited.add(file);
  chain.add(file);
  for (const target of graph.get(file)) checkCycles(target);
  chain.delete(file);
}
for (const file of files) checkCycles(file);

if (errors) process.exitCode = 1;
else console.log('Граница импортов сервера соблюдена. Циклов локальных импортов в src нет.');
