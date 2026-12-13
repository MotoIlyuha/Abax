import { expect, test } from '@playwright/test';

test.describe('Экспериментальный стенд /labs/audio', () => {
  test('сборка содержит записи для всех режимов A/B и сведения об источниках', async ({ request }) => {
    const base = '/labs/audio/samples/';
    for (const sample of ['adult_48k_snr0', 'bg_voices_pub_ru', 'keyboard_mouse_screws', 'real_child_fan_clicks']) {
      for (const mode of ['noisy', 'webrtc_ns', 'fast_int8', 'rnnoise', 'dfn3_int8']) {
        const response = await request.get(base + sample + '_' + mode + '.wav');
        expect(response.status(), response.url()).toBe(200);
        expect(response.headers()['content-type']).toMatch(/^audio\/(?:x-)?wav\b/);
        expect((await response.body()).toString('ascii', 8, 12)).toBe('WAVE');
      }
    }
    expect(await (await request.get(base + 'README.md')).text()).toContain('Аудиопримеры');
  });

  test('открывается без нарушений CSP, содержит 5 режимов, A/B-переключатель и не запускает микрофон автоматически', async ({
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

    // Доступны все 5 режимов (+ совместный диагностический) и размеры чанков 10/20/40/100 мс
    await expect(page.locator('#mode-select option')).toHaveCount(6);
    await expect(page.locator('#chunk-select option')).toHaveCount(4);

    // Доступны кнопки ленивой загрузки RNNoise WASM и DeepFilterNet3 WASM
    await expect(page.locator('#btn-load-rnnoise')).toBeEnabled();
    await expect(page.locator('#btn-load-dfn3-int8')).toBeEnabled();

    // Синхронный A/B-переключатель содержит все 5 режимов
    await expect(page.locator('#ab-switch-bar button')).toHaveCount(5);
    await page.locator('#ab-btn-rnnoise').click();
    await expect(page.locator('#ab-active-label')).toContainText('RNNoise WASM');
    await page.locator('#ab-btn-dfn3').click();
    await expect(page.locator('#ab-active-label')).toContainText('DeepFilterNet3 WASM');

    // Генерация локального тестового WAV работает без сети и подставляет blob-источник в A/B плеер
    await page.locator('#btn-gen-wav').click();
    const audioSrc = await page.locator('#ab-sync-player').getAttribute('src');
    expect(audioSrc).toMatch(/^blob:/);

    // Переключение режима обработки и размера чанка
    await page.locator('#mode-select').selectOption('rnnoise');
    await page.locator('#chunk-select').selectOption('40');
    await expect(page.locator('#lab-log')).toContainText('Размер чанка: 40 мс');

    expect(errors).toEqual([]);
  });
});
