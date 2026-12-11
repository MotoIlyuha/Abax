// Скопируй сценарий и замени действия конкретным проверяемым результатом задачи.
export default async function demo({ page, context, url, caption }) {
  await context.addInitScript(() => {
    localStorage.setItem('abax.analytics-consent', 'rejected');
    localStorage.setItem(
      'doska.profile',
      JSON.stringify({ name: '', cursorId: 'default', onboarded: true, updatedAt: 1 }),
    );
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.locator('#toolbar').waitFor({ state: 'visible' });
  await caption('Панель инструментов Abax');
  await page.waitForTimeout(1500);
}
