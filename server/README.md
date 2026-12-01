# Сервер Abax

Облачный бэкенд: учётные записи, проекты и картинки в облаке, ссылки-приглашения и **облачные комнаты** совместной работы.
Node 22 + TypeScript + SQLite (`better-sqlite3`, режим WAL), HTTP на `node:http`, WebSocket на `ws`. Модули клиента из
`src/` (`file`, `delta`, `limits`, `task-element`, `room-host`, `asset-store`, `project-access`, `board-url`) сервер
использует напрямую — правила проверки и маскировки заданий у клиента и сервера общие.

```
браузер/приложение ──HTTP /api/…──┐
                   ──WS /ws/room/…─┤ server (Node) ── SQLite (.data/abax.db)
                                    └── картинки: .data/assets/ или S3-совместимое хранилище
```

## Запуск

```bash
npm run server          # собирает dist-server/ и запускает; порт 8787, данные — .data/
npm run dev:cloud       # dev-сервер Vite со встроенным сервером Abax: клиент и API на http://localhost:5173
npm run server:plan -- <userId | tg:<id>> pro 30    # вручную выдать тариф на 30 дней
```

Настройки — переменные окружения, образец — [`.env.example`](.env.example). В продакшене обязателен `JWT_SECRET`
(`openssl rand -hex 32`); в разработке секрет создаётся в `.data/jwt-secret`. За прокси (nginx, Caddy) включите `TRUST_PROXY=1`
и TLS на прокси: cookie сессии помечается `Secure` при `NODE_ENV=production`, WebSocket идёт по `wss://`.

Клиент подключается к серверу, если задан адрес: `apiUrl` в `package.json`, переменная `DOSKA_API_URL` при сборке
или (для проверки вручную) `localStorage['doska.apiUrl']`. Пустой адрес — облако выключено, всё работает на устройстве.
Адрес сервера автоматически добавляется в CSP (`connect-src`) при сборке.

## Что умеет

| Область | Маршруты |
| --- | --- |
| Вход | `POST /api/auth/anon` (токен устройства), `POST /api/auth/telegram` (Telegram Login, подпись HMAC), `POST /api/auth/logout`, `GET /api/me`, `PATCH /api/me` (имя и курсор) |
| Способы входа (Ночь №4) | `GET /api/auth/providers`; почта — `POST /api/auth/email/start` и `/verify` (6-значный код, 10 минут, 5 попыток); Telegram и Google — `POST /api/auth/flow` → переход на сайт провайдера → возврат `#abaxAuth=` → `POST /api/auth/flow/complete` (оба провайдера — OpenID Connect, Authorization Code + PKCE); режимы `login` (вход, слияние анонима) и `link` (привязка к текущему аккаунту, `409 identity-taken`, если способ у другого). Dev-провайдеры — `ABAX_DEV_AUTH=1` (в `npm run dev:cloud` включены, если нет ключей) |
| Проекты | `GET /api/projects`, `GET/PUT/DELETE /api/projects/:id`, `POST /api/projects/:id/patch`, `POST /api/projects/:id/clone`. `PUT` принимает `expectedRev` и (Ночь №5) `baseSig` — подпись содержимого автора версии, с которой клиент начинал правки (`contentSignature` из `src/sync-conflict.ts`): если `expectedRev` устарел **и** содержимое автора на сервере с тех пор изменилось — `409 rev-conflict {rev}` без записи; без `baseSig` — прежнее слияние (`mergeStale`). Ответ `PUT` и `GET` владельца содержит `sig` — подпись того, что хранит сервер |
| Картинки | `POST /api/assets` (`{dataUrl}`), `GET /api/assets/:hash` (по хэшу SHA-256 от строки data URL) |
| Приглашения | `POST /api/invites` (создать или обновить ссылку проекта на месте; подключённые гости получают новые права сразу), `GET /api/invites?projectId=`, `DELETE /api/invites/:token`, `GET /api/invites/:token` и `GET /j/:token` (JSON) |
| Приглашения по почте (Ночь №5) | `POST /api/projects/:id/email-invites` (`{email, role}`; письмо со ссылкой, повтор тому же адресу — не чаще раза в 10 минут, 20 приглашений в час; `400 bad-email`/`self-invite`, `503 mail-disabled`, `502 mail-failed`), `GET /api/projects/:id/email-invites`, `DELETE /api/projects/:id/email-invites/:inviteId` (отзыв, подключённый участник отключается), `GET /api/me/invites` (входящие по почте входа и подтверждённому адресу Google), `POST /api/me/invites/:inviteId/respond` (`{action: 'accept' \| 'decline'}`, `accept` → `{token}`). У каждого приглашения по почте — своя строка `invites` (`kind = 'email'`) |
| Доступ (Ночь №6) | Роли ссылок и приглашений: `editor` / `commenter` / `reader` (старые `edit` / `view` — синонимы с прежним поведением; ответы отдают `defaultRole`/`role` старым синонимом и новую роль в `role`/`accessRole`). `POST /api/invites` `{enabled}` — пауза общей ссылки (тот же токен; вошедшие отключаются 4403), `POST /api/invites/:token/reset` — новый токен с теми же правами. `GET /api/invites/:x` и `GET /j/:x` принимают токен или именной адрес; отказ — 404 `invite-not-found` / `link-paused` / `alias-released` / `alias-inactive` / `board-deleted`. HTML-запрос `GET /j/:x` → `302` на `<PUBLIC_WEB_URL>/?route=collab&token=…`. Именной адрес (Pro/Tutor): `GET/PUT /api/projects/:id/alias`, `DELETE /api/projects/:id/alias/:alias` (новый — 12–23 символа `[a-z0-9-]`, старые 3–11-символьные работают; `GET /api/projects/:id/alias/check?alias=` — проверка на лету: `status` `free`/`own`/`taken`/`blocked`/`short`/`bad` и до трёх свободных похожих `suggestions`, ничего не занимает; `400 bad-alias`, `403 plan-limit-alias`, `409 alias-taken` с `suggestions` — до трёх свободных похожих адресов, `409 alias-blocked`, `429 alias-limit`; бывший адрес ведёт на ту же доску, освобождённый никому не достаётся). Модерация (миграция V5, доступна в панели управления): `listAliasesForModeration(app, {since, ownerId, limit})` — адрес, состояние, владелец (id, имя, почта), доска, дата создания, блокировка; `setAliasBlocked(app, alias, true, причина)` — адрес отвечает гостям `404 alias-blocked` и не достаётся никому, снятие возвращает как было. `permissions.linkView = false` закрывает просмотр по id доски без приглашения. Чистые ссылки `prettyUrl` — при `ABAX_PRETTY_LINKS=1` или раздаче клиента (`STATIC_DIR`) |
| Комнаты | WebSocket `/ws/room/:проект`, первое сообщение `{t:'hello', proto, name, invite \| session}`. Автор может быть подключён с нескольких своих устройств (гостевые места они не занимают; бесплатная комната закрывается для гостей, когда уходит последнее устройство автора) |

Сессия — JWT HS256 на 30 дней (`Authorization: Bearer …` или cookie `abax_session`). Гостю по приглашению учётная запись не нужна.

### Временная почта

Сервер сверяет домен и его родительские домены при отправке кода и при подтверждении адреса. Если домен есть в списке, новый адрес получает `400 disposable-email`. Вход по ранее привязанному адресу доступен.

В сборку сервера входит [`disposable-email-domains.json`](disposable-email-domains.json), снимок [открытого списка CC0](https://github.com/disposable-email-domains/disposable-email-domains/blob/41ba78282d3e9a0b4f27d5d5f2c1d1d59ea82518/disposable_email_blocklist.conf). Чтобы обновить его, преобразуйте непустые строки свежего `disposable_email_blocklist.conf` в JSON-массив доменов, обновите ссылку на ревизию и соберите сервер.

## Безопасность

- **Ответы заданий** (`TaskEl.answer`) и закрытые решения не уходят никому, кроме владельца проекта: ни в REST (`projectTaskForRole`),
  ни в клон, ни в сообщения комнаты. Ответ ученика проверяет сервер.
- Всё, что приходит на сервер и пишется в базу, проходит `parseProject` / `sanitizeElement`; `data:image/…` из проектов и патчей
  выносится в хранилище, адреса картинок из интернета и чужие схемы стираются.
- Картинки отдаются с `nosniff` и `Content-Security-Policy: default-src 'none'; sandbox`; SVG — только как скачивание.
- Создание анонимных пользователей ограничено по адресу (30 в час), подключения к комнатам — 120 в минуту.

## Вход через Google

Используется OpenID Connect (Authorization Code + PKCE S256 + `nonce`) по документации Google
([OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect),
[OAuth 2.0 для веб-серверов](https://developers.google.com/identity/protocols/oauth2/web-server)); браузер уходит на
`accounts.google.com`, код меняется на токены сервером (`oauth2.googleapis.com/token`, с `client_secret`), в `id_token`
проверяются `iss`, `aud`, `exp`, `nonce`; пользователь определяется по `sub` (не по почте — так советует Google).

1. [Google Cloud Console → Branding](https://console.developers.google.com/auth/branding): название приложения, почта поддержки
   (экран согласия). Пока приложение в режиме тестирования, войти могут только тестовые пользователи (Audience → Test users).
   Области `openid email profile` — несенситивные, проверка Google для них не нужна.
2. [Clients → Create client](https://console.developers.google.com/auth/clients), тип **Web application**.
   **Authorized redirect URIs** — точный адрес (схема, хост, порт, путь):
   - разработка: `http://localhost:5173/api/auth/google/callback` (открывайте приложение именно по `localhost`, не `127.0.0.1`);
   - прод: `https://<домен API>/api/auth/google/callback` (только https и доменное имя, не IP).
   Секрет показывается один раз — сохраните его.
3. Разработка: в корне репозитория файл `.env.local` (в git не попадает):
   ```
   GOOGLE_CLIENT_ID=….apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=…
   ```
   и `npm run dev:cloud` — кнопка «Google» ведёт на настоящий Google (Telegram и почта остаются dev-заглушками, если их ключей нет).
4. Прод: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_API_URL=https://<домен API>` (из него строится redirect URI),
   `PUBLIC_WEB_URL` (или `ALLOWED_ORIGINS`) — адрес веб-клиента, куда возвращать после входа.

Ошибка `redirect_uri_mismatch` на странице Google — адрес в консоли не совпадает символ в символ с
`<PUBLIC_API_URL или адрес, по которому открыт сервер>/api/auth/google/callback`.

## Вход через Telegram

OpenID Connect по документации Telegram ([Log In With Telegram](https://core.telegram.org/widgets/login),
discovery — `https://oauth.telegram.org/.well-known/openid-configuration`), без скрипта виджета (строгий CSP):
браузер уходит на `https://oauth.telegram.org/auth` (`scope=openid profile`, `state`, PKCE S256), код меняется на токены
сервером (`https://oauth.telegram.org/token`, `Authorization: Basic base64(client_id:client_secret)`, `code_verifier`).
Подпись `id_token` проверяется обязательно — по ключам `https://oauth.telegram.org/.well-known/jwks.json` (RS256 по
умолчанию; ES256 и EdDSA тоже поддержаны), затем `iss = https://oauth.telegram.org`, `aud` = ID бота, `exp`.
Аккаунт — по числовому `id` пользователя Telegram (claim `id`), поэтому прежние входы через виджет узнаются.

1. В @BotFather откройте мини-приложение, выберите бота → **Login Widget** → добавьте **Allowed URLs**: адрес веб-клиента
   (`https://<домен>`) и redirect URI `https://<домен API>/api/auth/telegram/callback` (точно этот путь).
   Там же — **Client ID** (ID бота) и **Client Secret**. Алгоритм подписи по умолчанию (RS256) менять не нужно; EdDSA и
   ES256K запрещают scope `profile`, без него не будет имени и `id` — вход не пройдёт.
2. Переменные: `TELEGRAM_CLIENT_SECRET` (обязательно), `TELEGRAM_CLIENT_ID` (если не задан — берётся из `TELEGRAM_BOT_TOKEN`,
   часть до «:»), `PUBLIC_API_URL` (из него строится redirect URI), `PUBLIC_WEB_URL` / `ALLOWED_ORIGINS`.
3. Разработка: Telegram не принимает `http://localhost` в Allowed URLs («Domain is invalid») — нужен https-домен.
   Покупать его не обязательно: бесплатный туннель, например ngrok со статическим доменом бесплатного тарифа
   (`ngrok http 5173 --url=<имя>.ngrok-free.app`). В `.env.local`:
   ```
   PUBLIC_API_URL=https://<имя>.ngrok-free.app
   TELEGRAM_CLIENT_SECRET=…
   ```
   `npm run dev:cloud` сам разрешит этот хост в Vite и использует его как адрес облака и адрес возврата;
   в @BotFather → Login Widget → Allowed URLs — `https://<имя>.ngrok-free.app` и
   `https://<имя>.ngrok-free.app/api/auth/telegram/callback`. Открывайте приложение по адресу туннеля.

Старый `POST /api/auth/telegram` (данные Login Widget с подписью HMAC от `TELEGRAM_BOT_TOKEN`) оставлен для совместимости.

## Тарифы и лимиты

Лимиты тарифа (3 проекта, 3 страницы в проекте, один гость в комнате) сервер применяет при `ABAX_ENFORCE_LIMITS=1`.
Пока флаг не задан (по умолчанию), ограничений по числу нет, а права, доступные только платным тарифам
(запрет клонирования и копирования), режутся всегда. `GET /api/me` сообщает клиенту тариф и признак `limitsEnforced`.
Оплата тарифов через ЮKassa описана ниже; ручная выдача через `server:plan` также доступна.

### Оплата тарифов через ЮKassa

1. Задайте на сервере `YOOKASSA_SHOP_ID` и `YOOKASSA_SECRET_KEY` из кабинета магазина.
   Для проверки используйте отдельный экземпляр Abax с собственной базой (`DATA_DIR`) и ключ `test_` из тестового магазина.
   Введите реквизиты в окружение этого экземпляра или в его локальный `.env.local`. Не используйте рабочую базу и рабочий адрес уведомлений.
2. Укажите `PUBLIC_WEB_URL` — HTTPS-адрес приложения, на который вернётся покупатель, и публичный HTTPS-адрес API
   в `PUBLIC_API_URL`. Для запуска `server/index.ts` передайте окружение процессу; `npm run dev:cloud` читает `.env.local`.
3. В кабинете ЮKassa включите HTTP-уведомления на `<PUBLIC_API_URL>/api/billing/yookassa/webhook`
   для событий `payment.succeeded` и `payment.canceled`.
4. Войдите в отдельный тестовый аккаунт Abax. Выберите Pro на 30 дней и откройте форму оплаты.
   Пока платёж ожидает подтверждения, тариф должен оставаться бесплатным. Завершите платёж
   [тестовой картой ЮKassa](https://yookassa.ru/developers/payment-acceptance/testing-and-going-live/testing).
   Сверьте статус `succeeded` в кабинете и статус оплаты, тариф Pro и срок 30 дней в Abax.
   При задержке обновления вернитесь к вкладке Abax или нажмите «Проверить оплату».

Сумма и срок берутся из `src/billing.ts`. Оплата разовая, без автопродления. Сервер выдаёт тариф только после
проверки статуса `succeeded`, признака `paid`, суммы, валюты и привязки покупки через API ЮKassa.
Повторные уведомления не продлевают подписку повторно. Незавершённые и отменённые покупки видны в истории.
Повтор после сетевого сбоя использует сохранённые тело запроса и ключ идемпотентности; после 23 часов
неопределённую попытку без идентификатора провайдера требуется сверить вручную, чтобы не списать деньги дважды.

При настройке реквизитов ЮKassa мгновенная dev-оплата отключается. Частичная конфигурация или HTTP-адрес
`PUBLIC_WEB_URL` отключают покупку. Без реквизитов остаётся прежняя dev-оплата при `ABAX_DEV_AUTH=1`.
Возврат на `PUBLIC_WEB_URL` сам по себе оплату не подтверждает; при задержке уведомления приложение проверяет
незавершённые платежи через API. База должна сохраняться между перезапусками.

Справка: [быстрый старт ЮKassa](https://yookassa.ru/developers/payment-acceptance/getting-started/quick-start),
[HTTP-уведомления](https://yookassa.ru/developers/using-api/webhooks).

### Чеки НПД

[ЮKassa не формирует чеки НПД](https://yookassa.ru/developers/payment-acceptance/receipts/basics).
Для ручной выдачи используйте «Мой налог». До включения продаж обеспечьте способ получить контакт покупателя для чека:
раздел «Платежи» в админке показывает почту, если она привязана к аккаунту.

1. Сверьте платёж по идентификатору ЮKassa. Для чека нужна подтверждённая покупка в рабочем магазине.
2. В «Моём налоге» выберите «Новая продажа». Например, для покупки физлицом укажите «Доступ к Abax Pro на 30 дней»,
   сумму платежа целиком до вычета комиссии эквайринга и дату расчёта.
3. Сформируйте чек и передайте его покупателю. Для сверки храните связь номера чека с идентификатором платежа.
   При возврате скорректируйте запись о расчёте в «Моём налоге».

Тестовые платежи, пробные периоды и промокоды без оплаты не регистрируйте как доход.
Автоматическая выдача потребует отдельного уполномоченного партнёра ФНС и подключения его к платежам Abax.
[Инструкция ФНС по формированию чеков](https://www.nalog.gov.ru/rn16/news/activities_fts/16671651/).

Облачная комната: на Pro и Tutor живёт без автора (гость заходит по ссылке, когда автора нет в сети); на free — пока подключён
автор, с одним гостем. Состояние комнаты пишется в базу через 0,5 с после правки, сразу — при ответе ученика, при уходе
последнего участника и при остановке сервера. Журнал ревизий хранит последние 200 записей на проект.

## Хранилище картинок

По умолчанию — файлы `.data/assets/<xx>/<хэш>`. Для S3-совместимого облака (Yandex Object Storage, Timeweb Cloud) задайте
`S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` — запросы подписываются AWS Signature V4
без внешних библиотек.

## Панель управления

Отдельная [панель управления](DEPLOY_ADMIN.md) использует этот же сервер. Инструкция описывает локальный запуск, назначение администратора и конфигурацию HTTPS.

## Тесты

```bash
npx vitest run --project server    # сервер: tests/server/*.test.ts, база в памяти, настоящие HTTP и WebSocket
npx playwright test night3-cloud   # два изолированных браузерных контекста против настоящего сервера
```

`createAppServer({ dbPath: ':memory:', assetsDir, jwtSecret, … })` — фабрика для тестов и встраивания (см. `server/app.ts`).
