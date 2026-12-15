# Медиасервер звонков Abax (LiveKit Self-hosted)

Каталог содержит воспроизводимое локальное окружение и шаблоны конфигурации для будущего развёртывания на VPS. Действующая production-инфраструктура не затрагивается.

## 1. Локальный запуск (один компьютер)

1. Запустите LiveKit Server:

   ```bash
   docker compose -f deploy/calls/docker-compose.local.yml up -d
   curl -fs http://127.0.0.1:7880/
   ```

2. Запустите Abax с включённым локальным тестовым режимом звонков:

   ```bash
   ABAX_CALLS_ENABLED=1 \
   ABAX_CALLS_DEV_MODE=1 \
   LIVEKIT_URL=ws://127.0.0.1:7880 \
   LIVEKIT_API_KEY=abax_local_key \
   LIVEKIT_API_SECRET=abax_local_secret_dev_only_32_chars_minimum_length \
   npm run dev:cloud
   ```

3. Откройте `http://localhost:5173/labs/calls/`.

4. Остановка медиасервера:

   ```bash
   docker compose -f deploy/calls/docker-compose.local.yml down
   ```

## 2. Проверка с двух компьютеров в локальной сети (LAN)

Для WebRTC на другом компьютере требуется защищённый контекст (`https://`), кроме `localhost`.

1. Узнайте локальный IP машины с Docker (например, `192.168.1.50`).
2. Запустите LiveKit с этим адресом:

   ```bash
   LIVEKIT_NODE_IP=192.168.1.50 docker compose -f deploy/calls/docker-compose.local.yml up -d
   ```

3. Пробросьте HTTPS-туннель (или обратный прокси с TLS) на `127.0.0.1:5173` (Abax) и `127.0.0.1:7880` (LiveKit `wss://`), задав `PUBLIC_API_URL`, `LIVEKIT_URL=wss://<домен-livekit>`, `LIVEKIT_INTERNAL_URL=http://127.0.0.1:7880`.
4. На первом устройстве создайте комнату и скопируйте ссылку подключения; откройте ссылку на втором устройстве.

## 3. Закрытая альфа через интернет

Для отдельного VPS и TURN/TLS на TCP 443 используется [инструкция Preview](../preview/README.md).

## Запуск LiveKit на компьютере для проверки с телефоном по Wi-Fi

Для нативного LiveKit 1.14.0 используйте отдельный профиль. В PowerShell задайте имя адаптера в переменной окружения `ABAX_WIFI_INTERFACE`. Имя можно узнать через `Get-NetAdapter`. При каждом запуске выполняйте обе команды из корня проекта.

```powershell
$env:LIVEKIT_CONFIG = node deploy/calls/livekit-wifi.mjs $env:ABAX_WIFI_INTERFACE | Out-String
if ($LASTEXITCODE -ne 0 -or !$env:LIVEKIT_KEYS) { throw 'Проверьте адаптер и ключи LiveKit' }
livekit-server
```

Передайте `LIVEKIT_KEYS` через окружение в формате YAML со случайным секретом. Укажите ту же пару в настройках сервера Abax. Внутренний API LiveKit слушает только `http://127.0.0.1:17880`. На HTTPS-сервере стенда направьте запросы и WebSocket для `/rtc` на этот адрес. Для клиента задайте `LIVEKIT_URL` с протоколом WSS и именем стенда. Для телефона нужен действительный сертификат. При смене адреса обновите адрес стенда и сертификат или используйте стабильное локальное DNS-имя.

Медиатрафик идёт напрямую на выбранный IPv4 по UDP 17982 или TCP 17981. Проверьте доступность этих портов из своей частной сети. Сам по себе флаг `--node-ip` не исключает адаптеры VPN из ICE. Скрипт ограничивает список через `rtc.ips.includes` и прекращает запуск при неоднозначном выборе. Профиль предназначен для запуска на хосте, сетевые интерфейсы Docker могут отличаться.

Проверка выбора интерфейса выполняется командой `node --test deploy/calls/livekit-wifi.test.mjs`.
