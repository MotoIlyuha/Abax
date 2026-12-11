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
