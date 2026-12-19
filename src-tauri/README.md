# Abax на WebView2 (Tauri v2): экспериментальная сборка

Экспериментальная Windows-сборка Abax на системном WebView2 вместо Chromium из Electron. Выходит в
GitHub Release рядом с Electron-сборкой и ничего у неё не меняет. Сборка Electron остаётся основной.

## Что выпускается

| Файл | Что это | WebView2 Runtime |
|---|---|---|
| `Abax-WebView2.Setup.<версия>.exe` | установщик NSIS, текущий пользователь, без прав администратора | ставится bootstrapper'ом, если его нет |
| `Abax-WebView2.<версия>.exe` | переносимый файл без установки | нужен; на Windows 11 обычно уже есть |

Файлы `Abax.Setup.<версия>.exe` и `Abax.<версия>.exe` (Electron) и `Abax-<версия>.apk` не меняются.
Проверка обновлений в приложении предлагает `Abax-WebView2.Setup.*.exe` только сборке WebView2
(определяется по `appInfo().edition === 'webview2'`, см. `src/updates.ts`).

**Где публикуется.** Файлы WebView2 попадают только в GitHub Release (таблица файлов и SHA-256).
Сайт загрузок (`deploy/downloads/`, `latest.json`, `downloads.tar`) по-прежнему раздаёт только
Electron и APK: скрипт и приёмник на VPS не менялись, чтобы не сломать публикацию. Выкладка
WebView2 на сайт загрузок отдельной задачей.

**Выпуск не блокируется.** Job `windows-webview2` в `release.yml` имеет `continue-on-error: true`,
а `release` не требует её успеха. Если сборка упала, релиз выходит без её файлов, и Electron-сборка
выходит как обычно. Артефакт `release-windows-webview2` при успехе попадает в таблицу и в SHA-256.

Размер по результатам CI (`windows-latest`, зафиксированный `Cargo.lock`): установщик около 11,2 МБ
(11 765 350 байт), переносимый exe около 14,2 МБ (14 870 528 байт). Установщик укладывается в целевой
диапазон 10 до 18 МБ. Основной вес дают файлы фронтенда, в том числе `ort-wasm-simd-threaded`
(около 14,8 МБ до сжатия).

## Сборка

Нужны: Windows 10 или 11 x64, Node.js 22, Rust (стабильный, набор MSVC), Microsoft C++ Build Tools,
WebView2 Runtime для запуска. Новых npm-пакетов нет: Tauri CLI ставится через Cargo.

```powershell
npm ci --ignore-scripts
npm run build:desktop            # dist-desktop/: только приложение доски
cargo install tauri-cli --version "^2" --locked
cd src-tauri
cargo test                       # тесты паритета с Electron
cargo tauri build --bundles nsis # установщик в target\release\bundle\nsis\
```

Разработка: в одном терминале `npm run dev` (dev-сервер на порту 5173), в другом
`cd src-tauri` и `cargo tauri dev`.

`beforeBuildCommand` в `tauri.conf.json` сам запускает `npm run build:desktop`. Версия окна и
установщика берётся из `package.json` (`"version": "../package.json"`).

В desktop-сборку не входят страницы сайта (landing, plans, offer, terms, privacy, contacts),
labs, promo, тексты лицензий и счётчик Метрики. Это задаёт `vite.desktop.config.ts`.
Обычная сборка `npm run build` не меняется.

## Структура

- `src/desktop/tauri-bridge.ts`: точка входа, ставит `window.doskaAPI`, только если страница открыта
  в главном окне Tauri (`window.__TAURI__`).
- `src/desktop/tauri-api.ts`: объект `doskaAPI` для Tauri, проверки аргументов, титульная панель,
  журнал ошибок страницы, внешние ссылки.
- `src-tauri/src/main.rs`: окно, single-instance, `abax://`, флаги WebView2, журнал запуска.
- `src-tauri/src/commands.rs`: команды, которые вызывает мост.
- `src-tauri/src/boards.rs`: проекты `boards\*.json`.
- `src-tauri/src/math_model.rs`: модель распознавания формул.
- `src-tauri/src/diagnostics.rs`: журнал и отключение GPU.

Фронтенд на Node.js не запускается, sidecar нет, UI-фреймворков нет.

## Методы window.doskaAPI

| Метод | Как реализовано | Команда Rust |
|---|---|---|
| `list()` | список проектов, сортировка по `updatedAt` | `boards_list` |
| `load(id)` | проект или `null` | `boards_load` |
| `save(board)` | запись целиком через `saveJson` | `boards_save_json` |
| `saveJson(id, json)` | атомарная запись: `.tmp` и замена с повтором | `boards_save_json` |
| `remove(id)` | удаление файла проекта | `boards_delete` |
| `exportPng(dataUrl, name)` | диалог сохранения, запись PNG | `export_png` |
| `pickPdf()` | диалог выбора PDF, data URL | `pick_pdf` |
| `pickImage()` | диалог выбора изображения, data URL | `pick_image` |
| `appInfo()` | `platform`, `portable: false`, `edition: "webview2"` | `app_info` |
| `setAppIcon(png)` | значок окна (PNG до 2 МБ) | `app_set_icon` |
| `copyText(value)` | буфер обмена браузера WebView2 | нет (`navigator.clipboard`) |
| `copyImage(dataUrl)` | PNG в буфер обмена браузера | нет (`navigator.clipboard`) |
| `mathModelStatus()` | все файлы модели на месте по размеру | `math_model_status` |
| `mathModelStoredBytes()` | размер сохранённых файлов | `math_model_stored_bytes` |
| `mathModelCancel()` | отмена загрузки | `math_model_cancel` |
| `mathModelRemove()` | удаление папки модели | `math_model_remove` |
| `mathModelFile(index, download)` | байты файла с проверкой размера и SHA-256 | `math_model_file` |
| `mathModelWasm()` | WASM читается из собранных ресурсов страницы | нет (`fetch`) |
| `shareStart`, `shareStop`, `shareStatus`, `shareSetRights`, `shareOpenTestWindow`, `shareCloudStart`, `shareCloudStop` | не предоставляются мостом | нет |

Титульная панель вызывает `window_control` (`minimize`, `maximize`, `close`, `status`) и слушает
событие `window:maximized`. Внешние http(s)-ссылки и `window.open` вне окна демонстрации уходят в
`open_external` (браузер системы). Ошибки страницы пишутся через `diagnostics_write`.

Команды проверяют, что вызваны из главного окна (метка `main`). Ошибки приходят в JavaScript как
`Error` с тем же текстом, что в Electron.

### Совместная работа (share*)

Мост не предоставляет методы `share*`. `src/app.ts` в этом случае берёт браузерную реализацию
совместной работы: комнату во вкладке и облачный ретранслятор. Сервера в Rust нет, поэтому
ложных `ok: true` нет. Это рабочий путь, а не заглушка.

Не перенесено из Electron: LAN-режим (`electron/lan.cjs`, `share.cjs`, порт 4826, HTTP и WebSocket
внутри приложения). Перенос на Rust возможен отдельной задачей: нужны HTTP/WS-сервер на `tokio`,
ограничение прав редакторов (`MAX_EDITORS`) и Rust-тесты паритета с `tests/server/electron-main.test.ts`.

## Отличия от Electron

1. **Окно демонстрации не открывается (отдельная задача).** Мост не создаёт окно `doska-present`. Ожидается,
   что `window.open('', 'doska-present')` в Tauri не открывает новое окно, и тогда `openPresent()`
   получит `null` и вернёт `false`. Это честный отказ, а не успех. Поведение проверить на Windows 11.
   Для полной поддержки нужны команда Rust, которая создаёт окно с меткой `doska-present` (рамка,
   минимум 320 на 200, без троттлинга), и мост для записи в его документ.
2. **Совместная работа через браузерную реализацию (решение владельца для первого эксперимента).**
   LAN-режим не перенесён. Перенос `lan.cjs` и `share.cjs` в Rust вынесен в отдельную задачу после
   проверки WebView2-сборки.
3. **Схема `abax://`.** Регистрирует установщик через `plugins.deep-link.desktop.schemes`. Вторая
   копия передаёт ссылку через single-instance и поднимает окно, ссылка внутрь приложения не
   передаётся (как в Electron). Если установлены обе сборки, `abax://` ведёт на ту, что установлена
   последней.
4. **Значок.** `app_set_icon` меняет значок окна. Ярлык на рабочем столе Electron обновляет отдельно
   (`shell.writeShortcutLink`), в этой сборке это не реализовано.
5. **Восстановление окна.** `window-recovery.cjs` (реакция на зависание, перезапуск рендерера)
   не портирован: Tauri не отдаёт нужные события. Портированы отключение GPU и журнал.
6. **Отключение GPU.** `ABAX_DISABLE_GPU=1`, файл `disable-gpu.flag` в профиле и аргумент
   `--disable-gpu` добавляют `--disable-gpu` в флаги WebView2. Действует при запуске.
7. **Профиль и проекты.** Папка `%APPDATA%\Doska` та же, что у Electron. Проекты в `boards\`, журнал
   в `logs\electron.log` (512 КБ, один архивный файл), формат записей такой же. Обе сборки читают
   одни и те же проекты. Не открывайте одну доску одновременно в двух сборках: последнее сохранение
   перезапишет предыдущее.
8. **Настройки в localStorage не переносятся.** Electron хранит их для origin `file://`, WebView2
   для `https://tauri.localhost`. Это разные origin, поэтому настройки приложения в WebView2 начинаются
   с значений по умолчанию. Файлы Electron не читаются и не меняются.
   Проекты при этом доступны сразу.
9. **Cross-origin isolation нет**, COOP и COEP не выставляются. Модель распознавания работает в
   однопоточном режиме (`numThreads = 1` в `src/math/model.worker.ts`), как и в Electron.
10. **Метрика не подключается.** В Electron счётчик не стартует из `file:`. В WebView2 страница
    открыта по https, поэтому скрипт удалён из desktop-сборки.
11. **Обновления.** Предлагается `Abax-WebView2.Setup.<версия>.exe`. Установщик обновляет только
    сборку WebView2.

## Ручная проверка на Windows 11

- [ ] Установщик ставится без прав администратора, создаёт ярлык и запускается.
- [ ] На чистой машине без WebView2 Runtime bootstrapper его ставит.
- [ ] Окно открывается развёрнутым, рамка своя, кнопки свернуть, развернуть и закрыть работают,
      подпись кнопки развёртывания меняется.
- [ ] Ввод: мышь, колесо, перо (если есть), клавиатура, русская раскладка, IME.
- [ ] Список проектов совпадает с Electron (та же папка `%APPDATA%\Doska\boards`).
- [ ] Создание, переименование, удаление и сохранение проекта переживают перезапуск.
- [ ] После аварийного закрытия проект не повреждён: остаётся прежний `*.json` или новый. Остаток
      `*.json.tmp` перезаписывается при следующей записи этого проекта.
- [ ] Экспорт PNG через диалог сохранения.
- [ ] Выбор PDF и изображения (проверить файл больше 10 МБ).
- [ ] Копирование формулы и картинки в буфер обмена и вставка в другой редактор.
- [ ] Внешние ссылки открываются в браузере системы, а не внутри окна приложения.
- [ ] Установка своего значка меняет значок окна.
- [ ] Модель распознавания: статус, докачка, отмена, удаление, распознавание формулы. Повреждённый
      файл модели отклоняется (проверка SHA-256).
- [ ] В `%APPDATA%\Doska\logs\electron.log` есть строка `app-ready` с `"edition":"webview2"`.
- [ ] `ABAX_DISABLE_GPU=1` запускает приложение без ошибок, в журнале `gpuDisabled: true`.
- [ ] Повторный запуск поднимает уже открытое окно.
- [ ] После установки ссылка `abax://open` поднимает окно.
- [ ] Проверка обновлений предлагает `Abax-WebView2.Setup.*.exe`, а не файл Electron.
- [ ] Совместная работа: комната во вкладке и облачный режим работают.
- [ ] Окно демонстрации: ожидаемо не открывается (известное ограничение, см. выше).
- [ ] Electron-сборка на той же машине продолжает работать, проекты видны обеим.
- [ ] Размер установщика и время запуска записаны в описании PR.

## Проверка на windows-latest (CI)

Workflow `.github/workflows/windows-webview2.yml` запускается при изменениях `src-tauri/**`,
`src/desktop/**`, `vite.desktop.config.ts`, на pull request и вручную (`workflow_dispatch`). Он
выполняет `npm run build:desktop`, `cargo test` и `cargo tauri build --bundles nsis`, пишет размеры
в сводку запуска и выкладывает артефакт `webview2-check`: установщик, переносимый exe и `Cargo.lock`.
Этот workflow ничего не публикует.

Результаты первого прогона по коммиту `ee0da5f` (до фиксации lock): `cargo test` прошёл, 9 тестов.
Установщик 11 765 609 байт. `Cargo.lock` (481 пакет, `tauri` 2.13.1) зафиксирован коммитом `6884cf9`.
Сборка при зафиксированном lock и повторный прогон после этого коммита описаны в описании PR.

## Что не проверено

- Rust в среде разработки не компилировался (в ней нет cargo). Компиляция и `cargo test` проходят в
  workflow `windows-webview2` на `windows-latest`.
- Job `windows-webview2` в `release.yml` пока не запускалась: релиз запускается вручную. Её шаги
  повторяют проверенный workflow `windows-webview2.yml`.
- Установщик не подписан (Authenticode). SmartScreen может предупреждать при первом запуске.
- Ручная проверка на Windows 11 по чек-листу выше не выполнена.
