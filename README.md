# Abax

Локальная доска для занятий по математике: графики с параметрами, формулы, стереометрия,
таблицы, стикеры и совместная работа по комнате-хабу. Работает как веб-приложение и как
десктоп-приложение на Electron; данные проекта хранятся локально.

**[Открыть доску в браузере](https://board.abaxboard.ru/) ·
[Скачать для Windows и Android](https://abaxboard.ru/downloads/) ·
[Тарифы](https://abaxboard.ru/plans/)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/promo/readme-hero-dark.png">
  <img src="docs/promo/readme-hero-light.png" width="830" height="560"
       alt="Доска Abax: график с параметром a, формулы и призма с объёмом">
</picture>

## Параметр на графике

Панель «Графики» запускает анимацию параметра: парабола перестраивается, точки пересечения
переезжают, а координаты пересчитываются на лету. То же на доске видит второй участник —
курсор ученицы на ролике настоящий, он приходит по WebSocket из комнаты-хаба.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/promo/readme-demo-dark.gif">
  <img src="docs/promo/readme-demo-light.gif" width="960" height="540"
       alt="Анимация параметра и курсор ученицы на доске Abax">
</picture>

GitHub не проигрывает `<video>` в Markdown, поэтому в README стоит GIF (960×540, 15 fps, ≈1,2 МБ).
Для лендинга есть видео в двух форматах: `hero-light.mp4` / `.webm` и `hero-dark.mp4` / `.webm`
с постерами `hero-*-poster.png` — они живут вне репозитория, их собирает `npm run promo:capture`
с `ABAX_PROMO_OUT` (см. `docs/promo/README.md`).

## Совместная работа

Стикеры по колонкам, обсуждение прямо на доске, курсоры участников и мини-график, по которому
сверяют ответ.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/promo/readme-collab-dark.png">
  <img src="docs/promo/readme-collab-light.png" width="830" height="560"
       alt="Совместная работа: стикеры, карточка комментария и мини-график">
</picture>

## Запуск

```bash
npm install            # для better-sqlite3 в песочницах: npm install --ignore-scripts
npm run dev            # веб-версия для разработки
npm run build          # сборка клиента в dist/
npm run electron       # десктоп-приложение
```

Проверки: `npm run typecheck`, `npm run check:boundaries`, `npm test`, `npm run test:e2e`.

## Документация

- `AGENTS.md` — правила работы с репозиторием и устройство ключевых модулей;
- `CONTRIBUTING.md` — стиль кода и коммитов;
- `docs/` — отчёты по координатной плоскости, таблицам, доступу и совместной работе;
- `docs/promo/README.md` — как переснять карточки и ролики (`npm run promo:capture`),
  размеры файлов и сниппеты для встраивания.

Лицензия — `LICENSE.md`.
