import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { createChatComposer } from '../src/chat-composer';
import { createChatFeed, type FeedItem } from '../src/chat-feed';
import type { ChatSendResult } from '../src/collab-chat';
import { noticeContent, paintNoticeTime } from '../src/notice-card';
import type { Notice } from '../src/notify-center';

const meta: Meta = { title: 'Компоненты/Чат и уведомления' };
export default meta;
type Story = StoryObj;

export const КарточкиУведомлений: Story = {
  name: 'Карточки уведомлений',
  render: () => {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '10px';
    wrap.style.width = '340px';

    const now = Date.now();
    const notices: Notice[] = [
      {
        id: 'n-chat',
        kind: 'chat',
        level: 'info',
        title: 'Борис Ли',
        body: 'Посмотри, пожалуйста, второй график в задаче.',
        user: { userId: 2, name: 'Борис Ли', cursorId: 'mint', avatar: '🦊' },
        action: { label: 'Ответить', run: () => {} },
        ts: now - 30_000,
        read: false,
      },
      {
        id: 'n-comment',
        kind: 'comment',
        level: 'info',
        title: 'Анна Соколова',
        body: 'Добавила реакцию к выделенному треугольнику.',
        user: { userId: 3, name: 'Анна Соколова', cursorId: 'lavender' },
        emoji: '🔥',
        action: { label: 'Перейти', run: () => {} },
        actions: [{ label: 'Посмотреть', run: () => {} }],
        ts: now - 5 * 60_000,
        read: false,
      },
      {
        id: 'n-system',
        kind: 'system',
        level: 'ok',
        title: 'Ссылка создана',
        body: 'Приглашение для учеников готово к отправке.',
        icon: 'link',
        ts: now - 25 * 60_000,
        read: true,
      },
    ];

    for (const notice of notices) {
      const card = document.createElement('div');
      card.className = 'ns-card';
      card.dataset.level = notice.level;
      card.style.position = 'relative';
      card.style.width = '100%';
      const { content, time } = noticeContent(notice);
      paintNoticeTime(time, notice.ts);
      card.append(content);
      wrap.append(card);
    }

    return wrap;
  },
};

export const ПолеВводаЧата: Story = {
  name: 'Поле ввода чата',
  render: () => {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '10px';
    wrap.style.width = '340px';

    let mode: ChatSendResult = 'ok';
    const log = document.createElement('div');
    log.style.fontSize = '12px';
    log.style.color = '#6b7280';
    log.textContent = 'Нажмите Enter или кнопку отправки';

    const composer = createChatComposer({
      label: 'Сообщение в чат',
      placeholder: 'Напишите сообщение...',
      submit: (text) => {
        if (mode === 'ok') log.textContent = `Отправлено: ${text}`;
        return mode;
      },
    });

    const modes = document.createElement('div');
    modes.style.display = 'flex';
    modes.style.gap = '6px';
    modes.style.flexWrap = 'wrap';

    const labels: Array<{ value: ChatSendResult; label: string }> = [
      { value: 'ok', label: 'Обычный режим' },
      { value: 'rate', label: 'Лимит частоты' },
      { value: 'offline', label: 'Офлайн' },
    ];
    for (const item of labels) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        mode = item.value;
        composer.setHint(
          item.value === 'ok'
            ? ''
            : item.value === 'rate'
              ? 'Слишком часто - подождите пару секунд'
              : 'Нет соединения с комнатой',
        );
      });
      modes.append(btn);
    }

    wrap.append(composer.el, modes, log);
    return wrap;
  },
};

export const ЛентаЧата: Story = {
  name: 'Лента чата',
  render: () => {
    const { shell, feed } = useMemo(() => {
      const shell = document.createElement('div');
      shell.className = 'share-card';
      shell.style.width = '360px';
      shell.style.height = '420px';
      shell.style.display = 'flex';
      shell.style.flexDirection = 'column';
      shell.style.padding = '8px';

      const now = Date.now();
      const yesterday = now - 24 * 60 * 60 * 1000;

      const items: FeedItem[] = [
        {
          kind: 'msg',
          id: 'm1',
          ts: yesterday,
          m: {
            id: 'm1',
            by: 2,
            name: 'Борис Ли',
            cursorId: 'mint',
            text: 'Привет! Начинаем разбор варианта №4?',
            ts: yesterday,
          },
        },
        {
          kind: 'msg',
          id: 'm2',
          ts: yesterday + 60_000,
          m: {
            id: 'm2',
            by: 1,
            name: 'Иван Петров',
            cursorId: 'default',
            text: 'Да, открой первую страницу и посмотри на условие.',
            ts: yesterday + 60_000,
          },
        },
        {
          kind: 'event',
          id: 'e1',
          ts: now - 10 * 60_000,
          n: {
            id: 'e1',
            kind: 'system',
            level: 'info',
            title: 'Анна Соколова',
            body: 'присоединилась к доске',
            user: { userId: 3, name: 'Анна Соколова', cursorId: 'lavender' },
            icon: 'join',
            ts: now - 10 * 60_000,
            read: true,
          },
        },
        {
          kind: 'msg',
          id: 'm3',
          ts: now - 3 * 60_000,
          m: {
            id: 'm3',
            by: 3,
            name: 'Анна Соколова',
            cursorId: 'lavender',
            text: '👍',
            ts: now - 3 * 60_000,
          },
        },
        {
          kind: 'msg',
          id: 'm4',
          ts: now - 60_000,
          m: {
            id: 'm4',
            by: 1,
            name: 'Иван Петров',
            cursorId: 'default',
            text: 'Отлично, тогда переходим к доказательству.',
            ts: now - 60_000,
          },
        },
      ];

      const feed = createChatFeed({
        items: () => items,
        me: () => 1,
        label: 'История чата',
      });

      shell.append(feed.el);
      return { shell, feed };
    }, []);

    useEffect(() => {
      feed.render();
    }, [feed]);

    return shell;
  },
};
