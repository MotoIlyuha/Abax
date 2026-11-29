import { materialize } from './tutor-calendar';
import { randomUUID } from 'node:crypto';
import { integer, key, studentForm } from '../src/tutor-model';
import { requireUser } from './auth';
import { type Ctx, HttpError, type Router } from './router';
import { getActiveProject } from './projects';
import { allStudents, mutation, saveStudent, studentOf } from './tutor-store';

export function registerStudents(router: Router): void {
  const path = '/api/tutor/students';
  router.get(path, (ctx) => ({ json: allStudents(ctx) }));
  router.get(path + '/:id', (ctx) => ({ json: studentOf(ctx, ctx.params.id) }));
  const edit = (create: boolean) => (ctx: Ctx) =>
    mutation(ctx, (body, now) => {
      const id = create ? key(body.id ?? randomUUID()) : ctx.params.id;
      const old = create ? undefined : studentOf(ctx, id);
      const s = studentForm(body, id, now, old);
      if (s.project_id && getActiveProject(ctx.app, s.project_id)?.owner_id !== requireUser(ctx).id)
        throw new HttpError(404, 'project-not-found');
      saveStudent(ctx, s, create);
      if (create || 'schedule' in body || 'archived' in body) materialize(ctx, s, now);
      return s;
    });
  router.post(path, edit(true));
  router.patch(path + '/:id', edit(false));
  router.delete(path + '/:id', (ctx) =>
    mutation(ctx, (_body, now) => {
      const s = { ...studentOf(ctx, ctx.params.id), archived: true, updated_at: now };
      saveStudent(ctx, s);
      materialize(ctx, s, now);
      return s;
    }),
  );
  router.post(path + '/:id/balance', (ctx) =>
    mutation(ctx, (body, now) => {
      const s = studentOf(ctx, ctx.params.id);
      const amount = integer(body.amount, 1, 10000000);
      s.balance = integer(s.balance + amount, 0, Number.MAX_SAFE_INTEGER);
      s.updated_at = now;
      saveStudent(ctx, s);
      ctx.app.db
        .prepare('INSERT INTO tutor_payments VALUES (?,?,?,?,?,?)')
        .run(randomUUID(), requireUser(ctx).id, s.id, null, amount, now);
      return s;
    }),
  );
  router.get(path + '/:id/payments', (ctx) => {
    const s = studentOf(ctx, ctx.params.id);
    return {
      json: ctx.app.db
        .prepare(
          'SELECT id,student_id,lesson_id,amount,created_at FROM tutor_payments WHERE student_id=? AND tutor_id=? ORDER BY created_at,id',
        )
        .all(s.id, requireUser(ctx).id),
    };
  });
}
