import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { sanitizeElement } from '../../src/file';
import type { MathEl } from '../../src/types';
import { anon, call, closeApps, makeApp, proj, putProject } from './helpers';

const { validMathElement } = createRequire(import.meta.url)('../../electron/math-element.cjs');
const formula: MathEl = {
  id: 'formula',
  type: 'math',
  source: 'handwritten',
  x: 10,
  y: 20,
  w: 100,
  h: 40,
  color: '#334455',
  latex: 'x^2',
  math: 'x^(2)',
  strokes: [[{ x: 0.5, y: 0.5, p: 0.5 }]],
};

afterEach(closeApps);

it('хранит формулу и защищает её при сохранении проекта старым клиентом', async () => {
  const app = await makeApp();
  const { token } = await anon(app);
  const project = proj('math-board');
  project.pages[0].elements.push(formula);
  expect((await putProject(app, token, project)).status).toBe(200);
  const older = proj(project.id);
  const result = await putProject(app, token, older, 1);
  expect(result.status).toBe(409);
  expect(result.body.error).toBe('math-client-outdated');

  const saved = await call(app, 'GET', '/api/projects/' + project.id, undefined, { token });
  expect(saved.body.project.pages[0].elements).toContainEqual(formula);
  const updated = await call(
    app,
    'PUT',
    '/api/projects/' + project.id,
    {
      project: older,
      expectedRev: 1,
      mathElements: true,
    },
    { token },
  );
  expect(updated.status).toBe(200);
});

it('сервер и хаб Electron принимают одинаковые обязательные поля формулы', () => {
  for (const value of [
    formula,
    { ...formula, source: 'keyboard', strokes: undefined },
    { ...formula, strokes: undefined },
    { ...formula, strokes: [[{ x: 0, y: 0, p: 2 }]] },
    { ...formula, latex: '' },
    { ...formula, w: 0 },
    { ...formula, strokes: [] },
  ]) {
    expect(validMathElement(value)).toBe(!!sanitizeElement(value));
  }
});
