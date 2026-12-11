import { expect, test } from '@playwright/test';

test.describe('Экспериментальный стенд /labs/audio', () => {
  test('открывается без нарушений CSP, не запускает микрофон автоматически и генерирует тестовый WAV', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/labs/audio/index.html', { waitUntil: 'networkidle' });

    await expect(page.getByRole('heading', { level: 1 })).toContainText('Abax Audio Lab');

    // Микрофон не запущен до явного действия пользователя
    await expect(page.locator('#btn-start-mic')).toBeEnabled();
    await expect(page.locator('#btn-stop-mic')).toBeDisabled();

    // Прослушивание микрофона выключено по умолчанию (защита от акустической обратной связи)
    await expect(page.locator('#monitor-toggle')).not.toBeChecked();

    // Доступны режимы: raw, webrtc, neural, double-test и размеры чанков 10/20/40/100 мс
    await expect(page.locator('#mode-select option')).toHaveCount(4);
    await expect(page.locator('#chunk-select option')).toHaveCount(4);

    // Генерация локального тестового WAV работает без сети и подставляет blob-источник
    await page.locator('#btn-gen-wav').click();
    const audioSrc = await page.locator('audio').nth(1).getAttribute('src');
    expect(audioSrc).toMatch(/^blob:/);

    // Переключение режима обработки и размера чанка
    await page.locator('#mode-select').selectOption('webrtc');
    await page.locator('#chunk-select').selectOption('40');
    await expect(page.locator('#lab-log')).toContainText('Размер чанка: 40 мс');

    expect(errors).toEqual([]);
  });
});
