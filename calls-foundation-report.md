# Отчёт: Техническая основа голосовых и видеозвонков Abax

Связанный issue: `MotoIlyuha/Abax#69`<br>
Ветка разработки: `feature/calls` (отдельный worktree)<br>
Базовый коммит: `5e06d44` (`origin/main`)<br>
ADR выбора технологии: [docs/adr/0001-calls-livekit-self-hosted.md](./docs/adr/0001-calls-livekit-self-hosted.md)

---

## 1. Выбранные технологии и причины выбора

Для встроенных голосовых и видеозвонков Abax выбран **LiveKit Self-hosted** (Apache-2.0, контейнер `livekit/livekit-server:v1.14.0`, браузерный SDK `livekit-client@2.26.3`). Выбор подробно обоснован в [docs/adr/0001-calls-livekit-self-hosted.md](./docs/adr/0001-calls-livekit-self-hosted.md).

Краткое сравнение рассмотренных вариантов:

| Критерий | LiveKit Self-hosted | Прямой P2P WebRTC + свой signaling + coturn | Существующий `relay/` (WebSocket холста) |
| --- | --- | --- | --- |
| Масштабирование 1 на 1 -> группа | Готовый SFU с маршрутизацией потоков | Сетка O(N^2) по каналам учеников, без SFU | Непригоден (нет RTP/SRTP/jitter buffer/NACK) |
| NAT, TURN и TURN/TLS | Встроенный STUN/TURN/TURN-TLS (443/5349/3478) в одном бинарнике | Отдельное сопровождение `coturn`, связки секретов и TLS | Отсутствует UDP/ICE |
| Переподключение и адаптация видео | Встроенные ICE restart, `adaptiveStream`, `dynacast`, Simulcast (`h180`/`h360`/`h720`) | Полная ручная реализация | Отсутствует |
| Поддержка Web и Electron | Один клиентский пакет `livekit-client` | Дублирование логики сигналинга | Не применимо |
| Лицензия и размещение | Apache-2.0, полностью self-hosted (VPS в РФ без платного облака) | Бесплатно, но высокая стоимость разработки и поддержки | Свой, но неподходящий транспорт |
| Зависимости на сервере Abax | 0 новых npm-пакетов: HS256 JWT + Twirp HTTP через встроенные `node:crypto` и `fetch` (`server/livekit.ts`) | Требует сложного stateful WS-сигналинга | Ломает изоляцию ретранслятора доски |

Ключевые инженерные решения:

- Существующий ретранслятор доски (`relay/`) не перегружается медиапотоками и не мешает совместному рисованию.
- Сервер Abax (`server/livekit.ts`) работает без тяжёлой зависимости `livekit-server-sdk`, так как скрипт выкладки (`deploy/tutor/deploy-release.sh`) переиспользует общие `node_modules`: подпись токенов доступа LiveKit HS256 и вызовы `twirp/livekit.RoomService/*` реализованы на стандартных модулях Node.js.
- На клиенте добавлена единственная зависимость `livekit-client@2.26.3`, изолированная в отдельном entry point (`dist/assets/callsLab-*.js`), и не попадает в бандл самой доски (`dist/index.html`).

---

## 2. Архитектура

Подсистема построена слоями так, чтобы логика звонков не зависела от DOM-верстки доски и могла переиспользоваться как в веб-версии Abax, так и в Electron:

```
+-----------------------------------------------------------------------+
|  Экспериментальный UI / Будущий UI доски или Electron                 |
|  (labs/calls/main.ts - подписан на CallSnapshot из CallController)    |
+-----------------------------------+-----------------------------------+
                                    | CallsSnapshot / действия
+-----------------------------------v-----------------------------------+
|  Ядро звонков src/calls/call-controller.ts                            |
|  - Конечный автомат состояний: idle -> connecting -> connected ->     |
|    reconnecting -> disconnecting -> disconnected / failed             |
|  - Согласование сессии через sessionEpoch (защита от гонок)           |
|  - Раздельные контуры: permissions, devices, media, pipeline,          |
|    reconnect, auth-client, transport, diagnostics                     |
+----+------------------+-------------------+-------------------+-------+
     |                  |                   |                   |
     v                  v                   v                   v
+-----------+   +---------------+   +---------------+   +---------------+
| auth-     |   | media-manager |   | CallTransport |   | diagnostics   |
| client.ts |   | + audio-      |   | (transport.ts)|   | (RTCStats API |
| (/api/*)  |   | pipeline.ts   |   | -> livekit-   |   | + redact IP/  |
+-----+-----+   +---------------+   | transport.ts) |   | JWT/secrets)  |
      | HTTPS REST                  +-------+-------+   +---------------+
      v                                     | WSS signaling + WebRTC SRTP
+-----------------------------------+       |
|  Сервер Abax (server/calls.ts)    |       |
|  - Feature Flag + Allowlist БД    |       |
|  - Привязка к projectId/invites   |       v
|  - Ограничение участников и       |  +--------------------------------+
|    rate limit                     |  | LiveKit SFU (+ встроенный TURN)|
|  - Twirp -> CreateRoom /          +--| (livekit/livekit-server:v1.14) |
|    ListParticipants / DeleteRoom  |  +--------------------------------+
+-----------------------------------+
```

Принципы разделения ответственности:

- **`CallTransport` (`src/calls/transport.ts`)**: абстрагирует ядро от конкретного SDK. `createLiveKitTransport()` инкапсулирует `Room`, события `RoomEvent`, `adaptiveStream`, `dynacast`, `Simulcast`, `DTX/RED` для Opus и сбор `RTCStatsReport`.
- **Никакого автозахвата медиа**: `createCallController` при старте только обновляет статусы прав и список устройств (`refreshEnvironment()`). Запрос микрофона/камеры происходит только в ответ на явное действие пользователя (`join({ withMicrophone: true })`, `setMicrophoneEnabled(true)`, `setCameraEnabled(true)`).
- **Переиспользование в Electron**: основное окно/рендерер Electron использует тот же клиентский модуль `src/calls/*`, а в `electron/main.cjs` добавлен обработчик разрешений медиа (`configureMediaPermissions()` + проверка `isTrustedMediaOrigin()`), разрешающий доступ к камере/микрофону только доверенным источникам Abax (`file://`, локальный dev-порт и домены Abax) и блокирующий сторонние origin и лишние типы разрешений.
- **Связь с проектами Abax без переработки редактора**: таблица `call_rooms` поддерживает `kind = 'lab' | 'project'` и `project_id`, а маршрут `GET /api/projects/:id/call` позволяет найти активный звонок доски для владельца или приглашённого по `invite` ученика, не затрагивая `src/app.ts` и `src/main.ts`.

---

## 3. Структура модулей

| Путь | Назначение |
| --- | --- |
| `shared/calls.ts` | Общие типы API и состояний (`CallLifecycleState`, `CallConfigResponse`, `CallRoomInfo`, `CallTokenResponse`), лимиты и санитизаторы (`sanitizeCallTitle`, `sanitizeCallDisplayName`, `clampMaxParticipants`, `clampTokenTtlSec`, `isValidCallId`, `isValidJoinToken`) |
| `server/livekit.ts` | Подпись и проверка LiveKit HS256 JWT (`signLiveKitToken`, `verifyLiveKitToken`), нормализация WS/HTTP URL, Twirp HTTP-клиент `createLiveKitService()` |
| `server/calls.ts` | Логика Feature Flag (`evaluateCallsAccess`, `resolveCallsDevMode`), маршруты `/api/calls/*` и `/api/projects/:id/call`, гостевой `guestResumeToken`, управление allowlist в БД |
| `server/calls-cli.ts` | Консольная утилита выдачи/отзыва/просмотра доступа к тесту (`npm run server:calls -- grant \| revoke \| list`) |
| `server/db.ts` | Миграция `V17` (`SCHEMA_CALLS`): таблицы `call_rooms` и `call_feature_access` |
| `server/users.ts` | Перенос `call_feature_access` при слиянии анонимного и постоянного аккаунта (`mergeUsers()`) |
| `server/context.ts`, `server/app.ts`, `server/index.ts`, `server/.env.example` | Конфигурация звонков, защита `/labs/calls*` при выключенном флаге (`404`), редирект `308`, заголовки `Permissions-Policy` и `Referrer-Policy`, динамический `connect-src` в CSP только на стенде |
| `src/calls/types.ts` | Публичные клиентские типы (`CallSnapshot`, `CallErrorCode`, `CallParticipantView`, `CallDiagnosticsSnapshot`, `AudioProcessingSettings`) |
| `src/calls/errors.ts` | Нормализация ошибок API/DOM/WebRTC (`CallError`, `describeCallError`, `normalizeCallError`) с разделением на восстановимые и фатальные |
| `src/calls/permissions.ts` | Проверка статуса разрешений `microphone`/`camera` (`navigator.permissions.query` с безопасным fallback для Firefox/Safari) и отслеживание отзыва (`onRevoked`) |
| `src/calls/device-manager.ts` | Перечисление аудио/видео устройств, отслеживание `devicechange`, обнаружение отключения активного устройства (`onActiveDeviceLost`) и проверка `setSinkId` |
| `src/calls/audio-pipeline.ts` | Менеджер сменных аудиопроцессоров (`STANDARD_PROCESSOR`, `VOICE_HIGHPASS_PROCESSOR` 85 Гц, контракт `AudioTrackProcessor` и `ExternalDenoiserSpec` для Fast-DPDFNet) |
| `src/calls/media-manager.ts` | Захват микрофона (с NS/EC/AGC) и камеры, расчёт RMS-уровня звука (Web Audio `AnalyserNode`), остановка и освобождение треков |
| `src/calls/auth-client.ts` | HTTP-обёртка `createCallsApiClient()` над серверными endpoint-ами `/api/calls/*` |
| `src/calls/reconnect.ts` | Политика переподключения `ReconnectPolicy`: экспоненциальный backoff (`800 мс` .. `12 000 мс` + 20% jitter), лимит попыток (5) и общий бюджет (60 с), защита от переподключения при фатальных ошибках |
| `src/calls/transport.ts` | Независимый интерфейс медиа-транспорта `CallTransport` и событий `TransportEvents` |
| `src/calls/livekit-transport.ts` | Адаптер `livekit-client`: публикация/замена треков, Simulcast, переключение пресетов качества, `setSinkId`, сбор `RTCStatsReport` |
| `src/calls/diagnostics.ts` | Парсинг `RTCStatsReport` (`parseRtcStatsReports`: RTT, loss, jitter, битрейты, разрешение, FPS, кодеки, ICE candidate pair) и экспорт обезличенного отчёта (`exportAnonymizedReport`, `redactSensitiveText`) |
| `src/calls/call-controller.ts` | Главный оркестратор жизненного цикла, обновлений токенов, обработки потери сети, отключения устройств, ухода со страницы (`pagehide`/`beforeunload`) |
| `src/calls/index.ts` | Публичная точка экспорта модуля звонков |
| `labs/calls/index.html`, `labs/calls/main.ts`, `labs/calls/style.css` | Независимая диагностическая страница `/labs/calls/` без UI-фреймворков и без интеграции в меню доски |
| `electron/main.cjs` | `isTrustedMediaOrigin()` и `configureMediaPermissions()` (`session.defaultSession`) |
| `deploy/calls/*` | Воспроизводимая локальная конфигурация Docker Compose (`livekit.local.yaml`, `docker-compose.local.yml`, `.env.local.example`) и шаблоны будущего VPS (`livekit.vps.yaml.example`, `docker-compose.vps.yml`, `nginx-calls.conf.example`, `.env.vps.example`, `README.md`) |
| `docs/adr/0001-calls-livekit-self-hosted.md` | Архитектурное решение о выборе LiveKit Self-hosted |
| `tests/unit/calls-*.test.ts`, `tests/server/calls*.test.ts`, `e2e/calls-*.spec.ts` | Модульные, серверные, бандл-изоляционные и E2E автотесты |

---

## 4. Инструкция запуска медиасервера (локально и заготовки VPS)

### Локальное окружение (Docker Compose)

1. Запустите локальный LiveKit:

```bash
cd /home/antigravity/MotoIlyuha/Abax-calls
docker compose -f deploy/calls/docker-compose.local.yml up -d
```

2. Проверьте готовность сервера (`200 OK`):

```bash
curl -fsS -i http://127.0.0.1:7880/
```

3. Скопируйте локальные переменные для сервера Abax (из `deploy/calls/.env.local.example`):

```env
ABAX_CALLS_ENABLED=1
ABAX_CALLS_DEV_MODE=1
LIVEKIT_URL=ws://127.0.0.1:7880
LIVEKIT_INTERNAL_URL=http://127.0.0.1:7880
LIVEKIT_API_KEY=abax_local_key
LIVEKIT_API_SECRET=abax_local_secret_dev_only_32_chars_minimum_length
```

4. Для проверки между двумя реальными ПК в одной локальной сети передайте локальный IP компьютера:

```bash
LIVEKIT_NODE_IP=192.168.1.50 docker compose -f deploy/calls/docker-compose.local.yml up -d
```

5. Остановка локального контейнера:

```bash
docker compose -f deploy/calls/docker-compose.local.yml down
```

### Шаблоны будущего развёртывания на VPS (без изменения production)

В каталоге `deploy/calls/` подготовлены шаблоны для выделенного медиа-VPS (действующая production-инфраструктура, DNS и порты не изменялись):

- `deploy/calls/livekit.vps.yaml.example` - конфигурация SFU + встроенного TURN/TLS (`port: 7880`, `rtc.tcp_port: 7881`, `udp 50000-60000`, `turn.tls_port: 5349`, `turn.udp_port: 3478`, `use_external_ip: true`).
- `deploy/calls/docker-compose.vps.yml` - запуск с `network_mode: host` и монтированием `/etc/letsencrypt:ro`.
- `deploy/calls/nginx-calls.conf.example` - проксирование HTTPS/WSS на `127.0.0.1:7880` для `calls.abaxboard.ru`.
- `deploy/calls/.env.vps.example` - переменные для `/etc/abax/abax.env` (`ABAX_CALLS_DEV_MODE=0`, `LIVEKIT_URL=wss://calls.abaxboard.ru`).

---

## 5. Адрес экспериментальной страницы

- Маршрут стенда: **`/labs/calls/`** (запрос `/labs/calls` без слеша автоматически перенаправляется на `/labs/calls/` с кодом `308` на сервере или `302` в Vite dev, с сохранением query-параметров).
- Ссылки на `/labs/calls/` **не добавлены** в навигацию доски, лендинг, настройки или другие страницы Abax.
- В HTML стенда установлены `meta[name="robots"][content="noindex, nofollow"]`, `Referrer-Policy: no-referrer`, `Permissions-Policy: microphone=(self), camera=(self)` и `Cache-Control: no-store`.
- При выключенном Feature Flag сервер возвращает **`404 Not Found`**.

---

## 6. Инструкция проведения тестового звонка

### Вариант А: Быстрый локальный запуск (`npm run dev:cloud`)

1. В первом терминале поднимите Docker LiveKit: `docker compose -f deploy/calls/docker-compose.local.yml up -d`.
2. Во втором терминале запустите сервер и фронтенд с dev-флагом:

```bash
ABAX_CALLS_ENABLED=1 ABAX_CALLS_DEV_MODE=1 \
LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_INTERNAL_URL=http://127.0.0.1:7880 \
LIVEKIT_API_KEY=abax_local_key \
LIVEKIT_API_SECRET=abax_local_secret_dev_only_32_chars_minimum_length \
npm run dev:cloud
```

3. Откройте в первом браузере `http://localhost:5173/labs/calls/`.
4. Введите имя (например, «Преподаватель») и нажмите **«Создать тестовую комнату»** (в `DEV_MODE` стенд автоматически создаст анонимную сессию при первом нажатии).
5. Нажмите **«Подключиться с микрофоном»** (или без микрофона), разрешите доступ в браузере.
6. Нажмите **«Скопировать ссылку подключения»** и откройте скопированный URL во втором окне/браузере (например, Firefox или второй профиль Chromium). В адресной строке параметр `join=` автоматически очистится через `history.replaceState` после считывания.
7. Второе окно нажимает **«Подключиться с микрофоном»**.
8. Проверьте прохождение звука (индикатор уровня и таблицу участников), включите камеру кнопкой **«Включить камеру»** посреди голосового звонка (переподключения не происходит), переключите устройства ввода/вывода, процессор звука и качество видео.
9. Откройте блок **«Техническая диагностика WebRTC»** и проверьте обновление RTT, jitter, битрейта и кодеков (`opus` / `VP8`); нажмите **«Скачать JSON-отчёт»**.
10. Выйдите кнопкой **«Выйти из звонка»** или завершите комнату для всех кнопкой **«Завершить комнату»**.

### Вариант Б: Тест на двух разных компьютерах (LAN или будущий VPS)

1. В одной локальной сети запустите LiveKit с IP вашей машины (`LIVEKIT_NODE_IP=192.168.x.y docker compose -f deploy/calls/docker-compose.local.yml up -d`) и поднимите HTTPS-прокси / туннель к Abax и LiveKit (без HTTPS на не-`localhost` адресах браузеры блокируют `getUserMedia`). На тестовом VPS используйте конфиги из `deploy/calls/` (`wss://calls.abaxboard.ru` + TURN/TLS).
2. На сервере Abax включите `ABAX_CALLS_ENABLED=1` и выдайте доступ аккаунту преподавателя командой `npm run server:calls -- grant teacher@example.com`.
3. Преподаватель входит в аккаунт на стенде `/labs/calls/`, создаёт комнату и отправляет скопированную ссылку `?call=...&join=...` на второй компьютер или смартфон в другой сети (например, 4G/LTE).
4. Второй участник открывает ссылку без входа в аккаунт, нажимает **«Подключиться с микрофоном»** и затем **«Включить камеру»**, проверяя задержку, качество звука и выбранный ICE-маршрут (`host`/`srflx`/`relay`) в карточке диагностики.

---

## 7. Реализованные сценарии

- **Голосовые звонки**: явное подключение с микрофоном или только в режиме слушателя, переключение mute/unmute, индикатор уровня микрофона (Web Audio `AnalyserNode`), определение говорящего участника и уровня звука, настройки `noiseSuppression`, `echoCancellation`, `autoGainControl` с применением через `applyConstraints()` или бесшовным перезахватом дорожки.
- **Устройства**: выбор микрофона (`audioinput`), камеры (`videoinput`) и динамиков (`audiooutput` через `setSinkId` с проверкой поддержки платформы; если браузер не поддерживает `setSinkId`, селектор отключается и показывается пояснение). При горячем отключении устройства во время звонка звонок не падает: сломанная дорожка аккуратно снимается, выставляется восстанавливаемая ошибка.
- **Видео без переподключения**: включение и выключение камеры в существующем голосовом звонке через публикацию/отмену публикации видеотрека без пересоздания WebSocket/PeerConnection сессии; отказ в доступе к камере фиксируется предупреждением и не срывает голосовой звонок; переключение пресета качества (`auto` / `360p` / `480p` / `720p`) через `sender.setParameters` и `publication.setVideoQuality`.
- **Жизненный цикл (7 состояний)**: `idle`, `connecting`, `connected`, `reconnecting`, `disconnecting`, `disconnected`, `failed` с единой epoch-синхронизацией (`sessionEpoch`) и обязательным освобождением `MediaStreamTrack` в `leave()`, `endCall()`, `dispose()`, `pagehide`/`beforeunload` и при исчерпании попыток переподключения.
- **Переподключение и сбои**: обработка временного пропадания сети (`offline`/`online` и `RoomEvent.Reconnecting`), автоматическое обновление короткоживущего токена на 75% TTL, ограничение повторов (`maxAttempts = 5`, `totalBudgetMs = 60 000`), отработка отзыва разрешений, закрытия комнаты хостом (`DisconnectReason.ROOM_DELETED`), дублирующегося входа (`DUPLICATE_IDENTITY`) и недоступности медиасервера (`503`).
- **Диагностика**: сбор WebRTC Stats API каждые 2 секунды (RTT, packet loss, jitter, входящий/исходящий битрейт аудио и видео, разрешение и FPS, кодеки, выбранная пара ICE candidate pair и тип сети, список переподключений, состояние локальных/удалённых треков, ошибки) и экспорт обезличенного JSON-отчёта.

---

## 8. Формат авторизации

Все подключения авторизуются исключительно на сервере Abax (`server/calls.ts`):

1. **Идентификация участника**:
   - Авторизованный пользователь Abax получает identity `u:<userId>` на основании проверенной сессии (`Authorization: Bearer` или cookie `abax_session`).
   - Приглашённый гость без аккаунта получает криптостойкий identity `g:<16 hex>` и HMAC-SHA256 `guestResumeToken` (`g:<hex>.<hmac>`), позволяющий переподключаться и обновлять токен без смены identity и без дубликатов.
2. **Права доступа к комнате (`authorizeRoomAccess`)**:
   - **Создатель комнаты (`host`)**: `user.id === room.host_user_id` + действующее право по Feature Flag. Только хост видит секретный `joinCode` (`randomBytes(18).toString('base64url')`, 24 символа >= 108 бит, и в шаренной ссылке `join=`) и только хост может вызывать `POST /api/calls/:id/end` / `DELETE /api/calls/:id`.
   - **Участник по ссылке комнаты**: предъявление валидного `joinToken`, проверяемого через `timingSafeEqual`.
   - **Участник по приглашению доски (`invite`)**: для звонка, привязанного к `projectId`, проверяется действительное приглашение проекта (`findActiveInvite`), в том числе для ученика, не входящего в allowlist тестирования.
3. **Выдача LiveKit JWT (`POST /api/calls/:id/token`)**:
   - Сервер подписывает токен HS256 (`LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`) с ограниченным TTL (по умолчанию `600` сек, настраивается в пределах `60..3600` сек).
   - Клиент не может подменить `role`, `identity`, `roomName` или `ttl`: любые такие поля в теле запроса игнорируются; имя участника очищается функцией `sanitizeCallDisplayName` (`<= 40` символов без управляющих символов).
   - В `video` grant выставляется только нужное для конкретной комнаты: `roomJoin: true`, `room`, `canPublish: true`, `canSubscribe: true`, `canPublishData: false` (чат и произвольные data-каналы выключены).

---

## 9. Устройство Feature Flag и экспериментальный доступ

Доступ регулируется тремя механизмами (`evaluateCallsAccess` в `server/calls.ts`):

1. **`ABAX_CALLS_ENABLED`** (по умолчанию выключен — `false`):
   - Когда выключен (`0` / не задан и выключен dev-режим), `/labs/calls/` отдаёт `404`, `GET /api/calls/config` возвращает `{ enabled: false, canCreate: false, reason: 'calls-disabled' }`, а все API создания/входа в комнаты отклоняются с `403 calls-disabled`.
2. **Allowlist тестировщиков**:
   - Переменная окружения `ABAX_CALLS_ALLOW_USERS` (через запятую `userId`, `email` или `tg:<id>`).
   - Таблица БД `call_feature_access` с CLI-управлением:
     ```bash
     npm run server:calls -- grant <userId|email|tg:<id>> "комментарий"
     npm run server:calls -- list
     npm run server:calls -- revoke <userId|email|tg:<id>>
     ```
   - При слиянии анонимного и постоянного аккаунта (`mergeUsers()`) запись `call_feature_access` автоматически переносится на объединённый профиль.
   - Пользователи вне allowlist не могут создавать комнаты (`403 calls-not-allowed`), однако приглашённые преподавателем ученики могут подключаться к существующей комнате по `joinToken` или `invite` проекта без попадания в allowlist.
3. **Локальный тестовый режим (`ABAX_CALLS_DEV_MODE`)**:
   - Включается явно для локальной разработки (`ABAX_CALLS_DEV_MODE=1`).
   - При `NODE_ENV=production` функция `resolveCallsDevMode()` принудительно возвращает `false` независимо от значения переменной.

---

## 10. Модель безопасности и конфиденциальности

### Модель шифрования транспорта (честная формулировка)

- **Сигналинг и API**: HTTPS/WSS (TLS) в боевой среде; в локальном стенде - `ws://127.0.0.1:7880`.
- **Медиапотоки (WebRTC)**: стандартное для WebRTC транспортное шифрование **DTLS-SRTP** между каждым клиентом и медиасервером **LiveKit SFU**.
- **Граница доверия**: **E2EE (сквозное шифрование от устройства к устройству) в текущей версии НЕ реализовано и не заявляется**. LiveKit SFU (self-hosted сервер под контролем Abax) расшифровывает заголовки/ключи SRTP транспортного плеча для маршрутизации и выбора слоёв Simulcast.
- **Хранение медиа**: запись звонков, сохранение аудио/видео для аналитики или отладки полностью отсутствуют.

### Защита доступа и изоляция

- **Секреты LiveKit (`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`)**: никогда не отдаются клиенту и не попадают в клиентские бандлы или диагностические отчёты.
- **Ограничения и анти-злоупотребление**:
  - `POST /api/calls`: не более `10` созданий за 10 минут на пару `user.id + IP` и не более `ABAX_CALLS_MAX_ACTIVE_PER_HOST` (`3`) активных комнат у одного организатора (`409 too-many-active-calls`).
  - `POST /api/calls/:id/token`: не более `30` запросов за 10 минут, проверка лимита участников через LiveKit `ListParticipants` (`409 call-full`, по умолчанию до 6, максимум 12 участников; уже подключённому участнику обновление токена разрешено).
  - Секретный `joinToken` удаляется из адресной строки браузера (`history.replaceState`) сразу при загрузке стенда `/labs/calls/`, передаётся в `Referer`-безопасном режиме (`Referrer-Policy: no-referrer`).
- **CSP и политики браузера / Electron**:
  - В `labs/calls/index.html`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; form-action 'none'` без `'unsafe-inline'`.
  - В рантайме (`server/app.ts`) и при dev/build (`vite.config.ts`) в `connect-src` стенда автоматически добавляется только HTTP(S)-origin из `LIVEKIT_URL` (нужный `livekit-client` для `/rtc/validate`), не ослабляя CSP основной доски (`index.html`).
  - В Electron `configureMediaPermissions()` одобряет `media` только для доверенных источников Abax и блокирует сторонние сайты.
- **Обезличенная диагностика (`exportAnonymizedReport`)**: из строковых полей (`networkType`, `iceCandidatePairType`, `iceState`, сообщений об ошибках и событий переподключения) функцией `redactSensitiveText()` принудительно вырезаются IPv4/IPv6-адреса, JWT (`eyJ...`), заголовки `Bearer` и query-параметры `join`/`joinToken`/`invite`/`token`/`secret`/`apiKey`/`apiSecret`.

---

## 11. Результаты тестов

> Ниже приведены фактические результаты последнего актуального прогона на ветке `feature/calls` после rebase на `origin/main` (`5e06d44`), с явным разделением автоматических проверок на синтетических потоках и проверок на реальных устройствах/сетях.

### Автоматические проверки (выполнено фактически)

| Проверка | Область | Результат |
| --- | --- | --- |
| `npm run format:check` | Стиль Prettier | Пройдено |
| `npm run check:boundaries` | Границы импортов `server/` и отсутствие циклов в `src/` | Пройдено |
| `npm run typecheck` | Типы TypeScript (`src/`, `labs/`, `shared/`) | Пройдено |
| `npm run typecheck:tests` | Типы тестов и сервера (`tests/`, `server/`, `e2e/`) | Пройдено |
| `npm run build` | Сборка Vite: доска `dist/assets/board-*.js` и отдельный чанк `dist/assets/callsLab-aA7IXAyB.js` (`677.60 kB` / `185.23 kB` gzip; CSS `5.21 kB` / `1.60 kB` gzip) | Пройдено |
| `npm run server:build` | Сборка `dist-server/{index,plan-cli,promo-cli,calls-cli}.mjs` | Пройдено |
| `npm test` (Vitest `unit` + `server`) | Вся модульная и серверная линейка, включая `calls-audio-pipeline.test.ts` (2), `calls-diagnostics.test.ts` (2), `calls-state-machine.test.ts` (5), `calls.test.ts` (6), `calls-bundle-isolation.test.ts` (2), `electron-main.test.ts` (37, включая media permissions) | **179 файлов, 2205 тестов пройдено (0 падений)** |
| CLI `node dist-server/calls-cli.mjs` | Проверка `list`, `grant u_test_cli`, `revoke cli@abax.test` на изолированной SQLite БД | Пройдено (`exit 0`) |
| `npx playwright test e2e/calls-labs.spec.ts` | 404 при выключенном флаге; отсутствие ссылок и загрузки `livekit` на доске; отсутствие вызова `getUserMedia` при открытии стенда; ошибка на чужую комнату и отказ прав микрофона | 3 passed |
| `npx playwright test e2e/calls-livekit.spec.ts` (без `LIVEKIT_E2E_URL`) | Корректный пропуск при отсутствии запущенного LiveKit | 2 skipped |
| `LIVEKIT_E2E_URL=ws://127.0.0.1:7880 npx playwright test e2e/calls-livekit.spec.ts` | **Реальное WebRTC-соединение через Docker `livekit/livekit-server:v1.14.0`** (синтетические аудио/видео-потоки):<br>1) `Chromium <-> Chromium` (`10.3s`): создание комнаты, вход гостя по `join`-ссылке (без аккаунта/allowlist), реальный обмен Opus/VP8 RTP, включение/выключение камеры без переподключения (`reconnectCount === 0`), смена аудиопроцессора на `voice-highpass` без разрыва, экспорт обезличенного JSON без IP/токена/секрета, потеря сети (`setOffline`) -> `reconnecting` -> восстановление `connected`, выход и повторный вход, завершение комнаты хостом.<br>2) `Chromium <-> Firefox` (`9.4s`): реальный кроссбраузерный аудио/видеозвонок (в headless Firefox с `media.peerconnection.ice.loopback: true` и `media.peerconnection.ice.obfuscate_host_addresses: false` для работы без mDNS на локальном `127.0.0.1`) | **2 passed** (`48.7s`) |
| `npx playwright test e2e/drawing.spec.ts` | Регрессия инструментов доски после rebase на `origin/main` | **51 passed** (совместный прогон с `calls-labs`: `54 passed, 2 skipped`) |

### Фактические диагностические метрики локального E2E-стенда (`Chromium <-> Chromium`, Docker LiveKit)

Сняты реальным `RTCPeerConnection.getStats()` во время прогона `e2e/calls-livekit.spec.ts` (синтетические медиапотоки `fake-device-for-media-stream`, локальная loopback-сеть):

- **RTT**: `1–3 мс`
- **Потеря пакетов**: `0%`
- **Jitter**: `7–11 мс`
- **Битрейт аудио (вх / исх)**: `14–54 kbps` / `25–43 kbps`
- **Битрейт видео (вх / исх)**: `58–216 kbps` / `872–995 kbps`
- **Разрешение и FPS**: исходящее `640x360 @ 17–20 fps`, входящее `320x180 @ 24 fps` – `640x360 @ 20 fps` (AdaptiveStream/Simulcast)
- **Кодеки**: `opus` / `VP8`
- **ICE candidate pair**: `prflx -> host (udp)` (`succeeded`)
- **Ошибки страницы и CSP**: `0` (`errors: []`, `cspErrors: []`)

*Оговорка*: приведённые выше E2E-метрики получены на синтетических аудио/видео-устройствах в одном хосте через loopback Docker. Поведение физических микрофонов/камер, качество связи в разных сетях (домашний Wi-Fi <-> 4G/LTE) и прохождение через TURN/TLS не могут быть заменены локальными автотестами и вынесены в раздел 17 для ручной проверки.

---

## 12. Скриншоты экспериментальной страницы

Активный видеозвонок между двумя реальными клиентами Chromium (панель управления комнатой, статус, индикатор микрофона, селекторы устройств и обработчиков):

![Стенд /labs/calls — активный звонок](./docs/screenshots/calls-labs-active.png)

Участники, видеоплитки и блок технической диагностики WebRTC (метрики `RTT`, `Jitter`, битрейт, разрешение, кодеки, ICE candidate pair и состояние треков):

![Стенд /labs/calls — видеоплитки и диагностика WebRTC](./docs/screenshots/calls-labs-diagnostics.png)

---

## 13. Производительность, сетевые требования и оценка себестоимости

> **Разделение оценок и фактов**: фактические замеры ниже относятся только к одному локальному звонку в Docker (`~0.9–1.0 Mbps` исходящего видео `640x360` на пике + `~25–54 kbps` аудио Opus). Расчёты для `10`, `50` и `100` одновременных занятий, а также для `480p`/`720p`, `TURN` и стоимости VPS являются **теоретическими расчётами планирования**, требующими нагрузочного теста перед массовым запуском.

### Допущения модели расчёта

- Каждое занятие состоит из **2 активных участников** (преподаватель и ученик): каждый шлёт 1 исходящий поток на SFU и получает 1 входящий поток от SFU -> на 1 занятие приходится **2x** потока на вход SFU и **2x** потока на выход SFU (`4x` суммарной нагрузки на сетевой интерфейс).
- Перевод пропускной способности в объём данных: `1 Mbps x 3600 с / 8 = 0.45 ГБ/час` (указан суммарный трафик Вход + Выход; при тарификации по исходящему трафику делится на `2`).
- Плановые средние битрейты на 1 участника (с учётом заголовков UDP/RTP/SRTP и Opus DTX/RED):
  - **Голос (Opus DTX)**: `~40 kbps` (`0.04 Mbps`, фактически в E2E наблюдалось `14–54 kbps`).
  - **Видео 360p + голос**: `~450 kbps` (`0.45 Mbps`, ограничено пресетом `360p` в `livekit-transport.ts`).
  - **Видео 480p + голос**: `~850 kbps` (`0.85 Mbps`, ограничено пресетом `480p`).
  - **Видео 720p + голос (с Simulcast `h180+h360+h720`)**: `~1.7 Mbps` отдачи к подписчику и до `~2.1 Mbps` на вход SFU при активном аплинке 3 слоёв (в расчётах ниже указаны ориентиры на 1.7 Mbps/поток, для аплинка 720p с Simulcast добавляется ~20–25% входящего канала).

### Таблица A: Пропускная способность SFU и трафик (2 участника на занятие)

| Профиль | Занятий (участников) | SFU Вход (Mbps) | SFU Выход (Mbps) | Сумма NIC (Mbps) | Трафик Вх+Вых (ГБ/час) | Мин. канал сервера (с запасом x1.5) |
| --- | --- | --- | --- | --- | --- | --- |
| **Голос (Opus)** | 1 (2 чел.) | 0.08 | 0.08 | 0.16 | 0.07 ГБ | >= 10 Mbps |
| Голос (Opus) | 10 (20 чел.) | 0.8 | 0.8 | 1.6 | 0.72 ГБ | >= 50 Mbps |
| Голос (Opus) | 50 (100 чел.) | 4.0 | 4.0 | 8.0 | 3.6 ГБ | >= 100 Mbps |
| Голос (Opus) | 100 (200 чел.) | 8.0 | 8.0 | 16.0 | 7.2 ГБ | >= 100 Mbps |
| **Видео 360p** | 1 (2 чел.) | 0.9 | 0.9 | 1.8 | 0.81 ГБ | >= 50 Mbps |
| Видео 360p | 10 (20 чел.) | 9.0 | 9.0 | 18.0 | 8.1 ГБ | >= 100 Mbps |
| Видео 360p | 50 (100 чел.) | 45 | 45 | 90 | 40.5 ГБ | >= 250 Mbps |
| Видео 360p | 100 (200 чел.) | 90 | 90 | 180 | 81.0 ГБ | >= 500 Mbps |
| **Видео 480p** | 1 (2 чел.) | 1.7 | 1.7 | 3.4 | 1.53 ГБ | >= 50 Mbps |
| Видео 480p | 10 (20 чел.) | 17 | 17 | 34 | 15.3 ГБ | >= 100 Mbps |
| Видео 480p | 50 (100 чел.) | 85 | 85 | 170 | 76.5 ГБ | >= 500 Mbps |
| Видео 480p | 100 (200 чел.) | 170 | 170 | 340 | 153.0 ГБ | >= 1 Gbps |
| **Видео 720p** | 1 (2 чел.) | 3.4 | 3.4 | 6.8 | 3.06 ГБ | >= 50 Mbps |
| Видео 720p | 10 (20 чел.) | 34 | 34 | 68 | 30.6 ГБ | >= 250 Mbps |
| Видео 720p | 50 (100 чел.) | 170 | 170 | 340 | 153.0 ГБ | >= 1 Gbps |
| Видео 720p | 100 (200 чел.) | 340 | 340 | 680 | 306.0 ГБ | 1–2 Gbps (или 2 узла SFU) |

### Таблица B: Нагрузка встроенного TURN (оценка 15–25% клиентов через TURN/TLS)

Когда участник находится за жёстким корпоративным NAT / симметричным NAT мобильного оператора (оценочно 15–25% сессий, среднее 20%), медиатрафик идёт двойным плечом `Клиент <-> TURN/TLS <-> SFU`, что добавляет на сетевую карту TURN-узла `2x` битрейта каждого такого участника и нагрузку TLS-шифрования на CPU:

| Сценарий | Участников через TURN (при ~20%) | Доп. нагрузка TURN при голосе | Доп. нагрузка TURN при 360p | Доп. нагрузка TURN при 720p |
| --- | --- | --- | --- | --- |
| 1 занятие (весь сценарий может быть TURN в тесте) | 1–2 чел. | 0.08–0.16 Mbps | 0.9–1.8 Mbps | 3.4–6.8 Mbps |
| 10 занятий | 4 чел. | ~0.32 Mbps | ~3.6 Mbps | ~13.6 Mbps |
| 50 занятий | 20 чел. | ~1.6 Mbps | ~18 Mbps | ~68 Mbps |
| 100 занятий | 40 чел. | ~3.2 Mbps | ~36 Mbps | ~136 Mbps (+1–2 vCPU на TLS) |

### Таблица C: Ресурсы CPU / RAM и ориентировочная стоимость VPS в РФ

| Одновременных занятий | Профиль | Рекомендуемый сервер (SFU + TURN) | Ориентировочная стоимость VPS (РФ, в месяц) | Примечание по трафику и архитектуре |
| --- | --- | --- | --- | --- |
| **1–10** (до 20 чел.) | Голос или видео до 720p | Отдельный VPS **2 vCPU / 2–4 GB RAM / 200–1000 Mbps** | **600 – 1 200 ₽** | Отдельно от текущего VPS доски (`MemoryMax=768M`). Укладывается в стандартный безлимит / 5–10 ТБ. |
| **50** (100 чел.) | Голос | VPS **2 vCPU / 2 GB RAM / 100+ Mbps** | **600 – 900 ₽** | Нагрузка минимальна (`~8 Mbps`), запас огромный. |
| **50** (100 чел.) | Видео 360p / 480p | VPS **4 vCPU / 8 GB RAM / 1 Gbps** | **1 500 – 3 000 ₽** | При 4 часах пика в день (~120 ч/мес): 9–18 ТБ/мес суммарного трафика. |
| **50** (100 чел.) | Видео 720p | VPS **6–8 vCPU / 8–16 GB RAM / 1 Gbps гарантированный** | **3 500 – 6 000 ₽** | Пик >340 Mbps (+TURN/TLS); проверять лимит ТБ у хостера (120 ч/мес ≈ 18 ТБ). |
| **100** (200 чел.) | Голос | VPS **4 vCPU / 4 GB RAM / 250+ Mbps** | **1 200 – 2 000 ₽** | Всего ~16 Mbps NIC, легко держится одним узлом. |
| **100** (200 чел.) | Видео 360p / 480p | VPS **6–8 vCPU / 8–16 GB RAM / 1 Gbps** | **3 500 – 6 500 ₽** | До 340 Mbps + TURN; для 480p при 120 ч/мес ≈ 18 ТБ/мес. |
| **100** (200 чел.) | Видео 720p | **Dedicated / 8–16 vCPU / 16 GB RAM / 1 Gbps unmetered** (либо 2x узла SFU/TURN) | **6 000 – 12 000 ₽** | Пик до 680–820 Mbps с TURN и Simulcast; при 120 ч/мес ≈ 36 ТБ/мес (выгоднее тариф без жёсткой отсечки по ТБ). |

### Необходимость отдельного медиасервера и рекомендация для старта

- **Почему нужен отдельный сервер**: действующий VPS ретранслятора (`abax-relay.service`) работает в конфигурации с 2 GiB RAM (`MemoryMax=768M`). Размещение на нём ещё и LiveKit с потоками UDP 50000–60000 и TURN/TLS создаёт риск нехватки памяти и задержек на совместной доске. Поэтому LiveKit выносится на отдельный сервер сразу при выходе в публичный пилот.
- **Рекомендуемая стартовая конфигурация для первых пользователей Abax**: 1 выделенный VPS в российском ДЦ уровня **4 vCPU / 8 GB RAM / 1 Gbps** (~**1 500 – 2 500 ₽/мес**) с включённым `AdaptiveStream`, `Dynacast`, Simulcast (`h180`/`h360`/`h720`) и встроенным TURN/TLS на порту `443`/`5349`. Этого достаточно для первых **20–40 одновременных видеозанятий** (или >100 аудиозанятий) без доработок и без изменения текущих тарифов.

---

## 14. Ограничения текущей фазы

В рамках задачи P0 намеренно **не реализовывались**:

- Кнопки и интерфейс звонков внутри редактора/шапки доски, ссылки на `/labs/calls` в навигации.
- Входящие звонки, рингтоны, уведомления о пропущенных звонках, история и запись уроков.
- Демонстрация экрана через WebRTC, виртуальные фоны, размытие фона и видеоэффекты.
- Чат внутри звонка, ИИ-конспекты и платные тарифы/лимиты звонков.
- Полноценный раздел Abax Labs и перенос весов Fast-DPDFNet в JS/WASM.
- Работа в production (изменения не вливались в `main`, DNS/порты на VPS не открывались).

---

## 15. Подготовка к подключению шумоподавления Fast-DPDFNet

В модуле `src/calls/audio-pipeline.ts` заложена архитектура горячего подключения сменных аудиопроцессоров без разрыва звонка:

1. **Контракт `AudioTrackProcessor`**: любой процессор получает исходный `MediaStreamTrack` и `AudioProcessorContext` (`ensureAudioContext()`, `onRuntimeError(err)`) и возвращает обработанный `MediaStreamTrack`.
2. **Контракт `ExternalDenoiserSpec` (отложенная загрузка)**: рассчитан на будущую связку `Web Audio API` + `AudioWorklet` + `Web Worker` + `WASM` / `ONNX Runtime Web`. Веса модели и runtime не импортируются статически и не попадают ни в основной бандл доски, ни в базовый чанк звонков.
3. **Замена трека без переподключения**: `MediaManager` сохраняет сырой `rawMicTrack` отдельно от обработанного `activeMicTrack`. При вызове `controller.setAudioProcessor(id)` перестраивается только аудиограф, после чего `LiveKitTransport.replaceAudioTrack(track)` вызывает `LocalAudioTrack.replaceTrack(track, true)` на активном peer connection.
4. **Отказоустойчивость**: проверено модульными тестами (`tests/unit/calls-audio-pipeline.test.ts`), что при ошибке инициализации или при асинхронном сбое worklet/WASM (`onRuntimeError`) звонок автоматически возвращается на `STANDARD_PROCESSOR` (исходный `rawMicTrack`), фиксирует предупреждение и продолжает передачу звука.

Для будущей интеграции Fast-DPDFNet потребуется:

- экспортировать модель в формат ONNX (с фиксированным frame/hop для `16 кГц` или `48 кГц` и ресемплингом внутри worklet/worker);
- загружать `AudioWorkletProcessor` (кольцевой буфер + пересылка кадров через `MessagePort` в `Web Worker` с `onnxruntime-web` / WASM);
- зарегистрировать процессор в `controller.registerAudioProcessor(...)` через динамический `import()`.

---

## 16. Необходимые действия для интеграции звонков непосредственно в доску

1. **Продуктовый дизайн и UI-компонент**: разработать компактную панель/плашку звонка для шапки доски и мобильной вёрстки с использованием `createCallController()` без изменения ядра `src/calls/*`.
2. **Подключение к звонку проекта (`projectId`)**:
   - Для владельца доски в облачном режиме: кнопка запуска вызывает `POST /api/calls { projectId }` (сервер уже идемпотентно возвращает активный звонок комнаты или создаёт новый).
   - Для приглашённого ученика: при входе по ссылке `/j/...` или `invite` доски клиент опрашивает `GET /api/projects/:id/call?invite=...` и показывает кнопку «Присоединиться к звонку».
3. **Ленивая загрузка**: импортировать `src/calls/livekit-transport.ts` (и `livekit-client`) строго динамическим `import()` только в момент нажатия «Начать/Присоединиться к звонку», сохраняя нулевое влияние на время загрузки доски.
4. **Инфраструктурный шаг перед открытым тестированием**: арендовать отдельный медиа-VPS по шаблону `deploy/calls/`, привязать DNS `calls.abaxboard.ru` и `turn.abaxboard.ru`, выпустить TLS-сертификаты Let's Encrypt и задать переменные в `/etc/abax/abax.env`, постепенно открывая `ABAX_CALLS_ENABLED=1` тестовым преподавателям через `npm run server:calls -- grant`.

---

## 17. Проверено фактически vs Требует ручной проверки

### Что проверено фактически

- Весь контур `format:check`, `check:boundaries`, `typecheck`, `typecheck:tests`, `vite build`, `esbuild` сборки сервера и CLI `server:calls`.
- Серверные права доступа, Feature Flag, запрет `devMode` в `production`, allowlist в БД и `.env`, защита чужих комнат, защита от подмены `role`/`identity`/`roomName`/`ttl`, привязка к `projectId`/`invite`, лимит участников (`409 call-full`), лимит комнат на хоста, завершение комнаты только хостом, `503` при падении LiveKit без утечки секретов.
- Миграция SQLite `V17` (`call_rooms`, `call_feature_access`) и перенос доступа при `mergeUsers()`.
- Изоляция бандла: `dist/index.html` и чанки доски не содержат `livekit-client`, на доске нет ссылок на `/labs/calls`.
- Конечный автомат `CallController`, отказ камеры без срыва голоса, обработка отзыва разрешений и пропажи устройства, ограничение попыток переподключения (`ReconnectPolicy`), горячая смена аудиопроцессора и fallback при сбое, обезличивание IP/JWT/секретов в `exportAnonymizedReport()`.
- Политика разрешений `media` в `electron/main.cjs` с юнит-проверками на `fakeElectron`.
- **Реальные двухклиентские WebRTC-звонки через Docker `livekit/livekit-server:v1.14.0`** на синтетических медиапотоках: `Chromium <-> Chromium` и `Chromium <-> Firefox`, включая передачу голоса Opus и видео VP8, динамическое включение/выключение камеры без переподключения, смену аудиопроцессора, потерю сети (`offline -> reconnecting -> connected`), выход/повторный вход и завершение комнаты хостом.

### Что требует ручной проверки (чек-лист и инструкция для пользователя)

Автоматическая среда в облачной VM имеет только loopback-сеть и эмулированные медиаустройства (`fake-media`), без реального macOS/Windows Electron и без Safari. Перед включением теста пользователям необходимо вручную проверить:

1. **Два разных физических ПК в разных сетях** (например: ноутбук на домашнем Wi-Fi <-> компьютер или смартфон в сети 4G/LTE или через корпоративный NAT):
   - Развернуть стенд по `deploy/calls/README.md` на тестовом VPS с белым IP, доменом `wss://calls.<домен>` и включённым TURN/TLS (`443` / `5349` / `3478`).
   - Открыть `https://<ваш-домен>/labs/calls/` на двух устройствах, провести 10–15-минутный голосовой и видеозвонок.
   - Убедиться в диагностике на стенде, что при блокировке UDP (`3G/4G/корпоративный файрвол`) ICE успешно устанавливает соединение через TURN (`relay` в поле `ICE candidate pair`).
2. **Физические устройства ввода/вывода**:
   - Проверить реальные микрофон, веб-камеру, Bluetooth/проводную гарнитуру, эхоподавление (разговор без наушников рядом с динамиками) и переключение устройств на лету (подключение/отключение USB-гарнитуры).
   - Проверить работу селектора «Устройство вывода (`setSinkId`)» в Chrome/Edge и корректное поведение в Firefox (селектор отключён, звук идёт в системный выход).
3. **Платформы, недоступные для живого прогона в Linux CI**:
   - **Desktop Electron** (Windows / macOS): запустить десктоп-сборку против тестового сервера с `/labs/calls/` и проверить запрос системного разрешения микрофона/камеры OS и корректное освобождение индикатора камеры после выхода.
   - **Safari / iOS Safari**: проверить вход по ссылке гостя, отработку политики автовоспроизведения звука (`unlockAudioPlayback()` при первом клике) и переключение камеры с фронтальной на тыловую/внешнюю.
4. **Нагрузочный тест на VPS**:
   - Перед выходом за 10+ одновременных уроков прогнать `lk load-test` (встроенная утилита LiveKit CLI) на выбранном VPS с замером реальной нагрузки CPU/RAM/NIC и отсутствием потерь пакетов.
