import { expect, test } from '@playwright/test';
import { proj, putProject } from '../tests/server/helpers';
import { Board } from './fixtures';
import { device, login, openAt, serverProjects, stateOf, useNight5Server, userIdOf } from './night5-helpers';

const env = useNight5Server({ enforceLimits: true });

for (const upgrade of [false, true]) {
  test(upgrade ? 'повышение тарифа сохраняет и локальный проект' : 'после объединения облачных проектов превышение требует выбора', async ({ browser }) => {
    const { srv, base } = env.get();
    const suffix = upgrade ? 'upgrade' : 'merge';
    const account = await login(base, `quota-${suffix}@abax.example`);
    for (let i = 1; i <= 3; i++) {
      const result = await putProject({ base }, account.token, proj(`${suffix}-${i}`, { name: `Облачный проект ${i}` }));
      expect(result.status).toBe(200);
    }

    const context = await device(browser, base);
    try {
      const page = await openAt(context, base, env.errors);
      const guest = await userIdOf(page);
      const board = new Board(page);
      const projectId = await stateOf(page, s => s.project.id as string);
      const projectName = await stateOf(page, s => s.project.name as string);
      const projectUrl = `**/api/projects/${projectId}`;
      if (upgrade) {
        await page.route(projectUrl, r => r.request().method() === 'PUT' ? r.abort('internetdisconnected') : r.continue());
      }
      await board.rect(400, 300, 520, 380);
      await board.saved();
      const status = upgrade ? 'offline' : 'synced';
      await expect(page.locator('#sync-indicator')).toHaveAttribute('data-status', status, { timeout: 15000 });
      expect(serverProjects(srv, guest)).toHaveLength(upgrade ? 0 : 1);

      await page.keyboard.press('Control+Comma');
      await page.locator('.sd-nav-item', { hasText: 'Профиль' }).click();
      await page.locator('.ps-providers [data-provider="email"]').click();
      const profile = page.locator('.ps-account');
      await profile.getByRole('textbox', { name: 'Адрес почты' }).fill(account.email, { timeout: 5000 });
      await profile.getByRole('button', { name: 'Получить код' }).click();
      const hint = profile.locator('.ob-dev-hint');
      await expect(hint).toContainText('Режим разработки: код');
      await profile.getByRole('textbox', { name: 'Код из письма' }).fill(/\d{6}/.exec((await hint.textContent())!)![0]);
      await profile.getByRole('button', { name: 'Войти', exact: true }).click();

      const quota = page.locator('#project-quota');
      const done = quota.getByRole('button', { name: 'Готово' });
      const tariffs = quota.getByRole('button', { name: 'Тарифы' });
      const keep = quota.getByRole('region', { name: 'Сохранить', exact: true });
      const remove = quota.getByRole('region', { name: 'Удалить', exact: true });
      await expect(quota).toContainText('При синхронизации исчерпан лимит бесплатного тарифа');
      await expect(quota).toContainText('На платном тарифе можно сохранить неограниченное количество проектов.');
      await expect(keep.getByRole('listitem')).toHaveCount(4);
      await expect(remove.getByRole('listitem')).toHaveCount(0);
      for (const [group, columns] of [[keep, 2], [remove, 1]] as const) {
        const tracks = await group.locator('.home-grid').evaluate(node => getComputedStyle(node).gridTemplateColumns);
        expect(tracks.split(' ')).toHaveLength(columns);
      }
      await expect(keep.getByRole('button', { name: 'К удалению', exact: true })).toHaveCount(0);
      await expect(keep.getByRole('button', { name: 'Удалить', exact: true })).toHaveCount(0);
      await expect(quota.getByText(upgrade ? 'Только на устройстве' : 'В облаке и на устройстве')).toBeVisible();
      const bounds = (await quota.boundingBox())!;
      const viewport = page.viewportSize()!;
      expect(bounds.x + bounds.width / 2).toBeCloseTo(viewport.width / 2, 0);
      expect(bounds.y + bounds.height / 2).toBeCloseTo(viewport.height / 2, 0);
      expect((await tariffs.boundingBox())!.x).toBeLessThan((await done.boundingBox())!.x);
      await expect(done).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(quota).toBeVisible();
      const card = quota.locator('.home-grid .project-card').filter({ has: page.getByText('Облачный проект 1', { exact: true }) });
      await expect(card.locator('.project-preview canvas').first()).toBeVisible();
      await expect(card.locator('input, .project-pin, button.project-icon, .carousel-tools')).toHaveCount(0);
      await card.getByText('Облачный проект 1', { exact: true }).dblclick();
      await card.locator('.carousel-page').dblclick();
      await expect(card.locator('input')).toHaveCount(0);
      await card.hover();
      await card.locator('.carousel-next').click();
      await expect(card.locator('.carousel-name')).toHaveText('Вторая');
      const last = await page.evaluate(() => localStorage.getItem('doska.last'));
      const remoteId = `${suffix}-1`;
      const beforeView = serverProjects(srv, account.id).find(p => p.id === remoteId);
      const open = card.getByRole('button', { name: 'Просмотр проекта «Облачный проект 1»' });
      await quota.getByRole('heading', { level: 2 }).hover();
      await expect(open).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await open.hover();
      await expect(open).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await open.click();

      const viewer = quota.frameLocator('iframe');
      await expect(viewer.getByText('Режим просмотра')).toBeVisible();
      await expect(viewer.locator('#board')).toBeVisible();
      await expect(viewer.getByRole('textbox', { name: 'Название страницы' })).toHaveValue('Вторая');
      await expect(viewer.locator('#toolbar')).toBeHidden();
      await expect(viewer.getByRole('button', { name: 'Клонировать проект' })).toHaveCount(0);
      await viewer.locator('#btn-pages').click();
      const firstPage = viewer.locator('#pages-list .page-item').first();
      await expect(firstPage.locator('.page-del')).toBeHidden();
      await expect(viewer.locator('#pages-list .page-add')).toHaveCount(0);
      await firstPage.click();
      await expect(viewer.getByRole('textbox', { name: 'Название страницы' })).toHaveValue('Первая');
      await expect(viewer.getByRole('textbox', { name: 'Ответ' })).toHaveCount(0);
      const back = viewer.getByRole('button', { name: 'Вернуться' });
      await expect(back.locator('svg')).toBeVisible();
      await back.press('Delete');
      await back.click();
      await expect(quota.locator('iframe')).toHaveCount(0);
      await expect(open).toBeFocused();
      expect(await page.evaluate(() => localStorage.getItem('doska.last'))).toBe(last);
      expect(await stateOf(page, s => s.project.id)).toBe(projectId);
      expect(serverProjects(srv, account.id).find(p => p.id === remoteId)).toEqual(beforeView);

      if (upgrade) {
        await tariffs.click();
        await quota.locator('.pl-card-tutor .pl-cta').getByText('14 дней бесплатно').click();
        await expect(quota.getByText('Теперь вы можете сохранить все проекты и создать новые!')).toBeVisible();
        await expect(done).toBeEnabled();
        await done.click();
        await expect(quota.getByRole('alert')).toContainText('Не удалось сохранить все проекты');
        await expect(quota).toBeVisible();
        await page.unroute(projectUrl);
        await done.click();
        await expect(quota).toBeHidden();
        expect(serverProjects(srv, account.id).map(p => p.id)).toContain(projectId);
        expect(serverProjects(srv, account.id)).toHaveLength(4);
      } else {
        const row = keep.getByRole('listitem').filter({ hasText: 'Облачный проект 3' });
        const trash = row.getByRole('button', { name: 'Удалить проект «Облачный проект 3»' });
        const marked = remove.getByRole('listitem').filter({ hasText: 'Облачный проект 3' });
        const deleteSelected = quota.getByRole('button', { name: 'Удалить выбранные' });
        await expect(trash.locator('svg')).toHaveCount(1);
        await row.hover();
        await trash.click();
        await expect(marked).toBeVisible();
        expect(serverProjects(srv, account.id)).toHaveLength(4);
        await marked.getByRole('button', { name: 'Вернуть проект «Облачный проект 3»' }).press('Enter');
        await expect(row).toBeVisible();
        await expect(deleteSelected).toBeHidden();
        await row.dragTo(remove, { sourcePosition: { x: 35, y: 70 } });
        await expect(marked).toBeVisible();
        await expect(done).toBeDisabled();
        page.once('dialog', async confirm => {
          expect(confirm.message()).toContain('Удалить проект «Облачный проект 3»');
          await confirm.dismiss();
        });
        await deleteSelected.click();
        await expect(done).toBeDisabled();
        expect(serverProjects(srv, account.id)).toHaveLength(4);
        page.once('dialog', confirm => confirm.accept());
        await deleteSelected.click();
        await expect(done).toBeEnabled();
        await done.click();
        await expect(quota).toBeHidden();
        expect(serverProjects(srv, account.id).map(p => p.title)).toEqual(expect.arrayContaining([projectName, 'Облачный проект 1', 'Облачный проект 2']));
        expect(serverProjects(srv, account.id)).toHaveLength(3);
      }
    } finally {
      await context.close();
    }
  });
}
