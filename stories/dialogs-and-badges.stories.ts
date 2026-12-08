import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { showToast } from '../src/about';
import { showAnalyticsBanner } from '../src/analytics-consent';
import { PLAN_TITLES } from '../src/billing';
import { createEmailLogin } from '../src/email-login';
import { breakBadge, proBadge } from '../src/pro-badge';
import { createProjectForm } from '../src/project-dialog';
import { hideRoomFullModal, showRoomFullModal } from '../src/room-full';
import { closeTaskDialog, openTaskDialog } from '../src/task-dialog';
import { createHomeTierButton } from '../src/tier-button';
import type { PlanTier } from '../src/types';

const meta: Meta = { title: 'Компоненты/Диалоги и бейджи' };
export default meta;
type Story = StoryObj;

const ANALYTICS_KEY = 'abax.analytics-consent';

function storyButton(label: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = label;
  return btn;
}

export const ФормаПроекта: Story = {
  name: 'Форма создания проекта',
  render: () => {
    const { card, form } = useMemo(() => {
      const card = document.createElement('div');
      card.className = 'share-card';
      card.style.position = 'relative';
      card.style.maxWidth = '400px';
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.gap = '10px';

      const floor = document.createElement('div');
      floor.style.display = 'flex';
      floor.style.flexDirection = 'column';
      floor.style.gap = '10px';

      const status = document.createElement('div');
      status.style.fontSize = '12px';
      status.style.color = '#6b7280';
      status.textContent = 'Заполните название проекта и первой страницы';

      const form = createProjectForm({
        namePlaceholder: 'Алгебра, 10 класс',
        pagePlaceholder: 'Линейные уравнения',
        planNote: 'Бесплатный тариф: до 3 проектов и 3 страниц в каждом.',
        pagesNote: true,
        pileHost: () => card,
        floorEl: () => floor,
        onEnter: () => {
          const vals = form.values();
          status.textContent = `Проект «${vals.name}», страница «${vals.page}»`;
        },
        onChange: () => {
          const vals = form.draftValues();
          status.textContent = `Черновик: ${vals.name || 'без названия'} / ${vals.page || 'без страницы'}`;
        },
      });

      floor.append(form.el, status);
      card.append(floor);
      return { card, form };
    }, []);

    useEffect(() => () => form.destroy(), [form]);
    return card;
  },
};

export const ЛимитКомнаты: Story = {
  name: 'Окно лимита комнаты',
  render: () => {
    const wrap = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexWrap = 'wrap';
      wrap.style.gap = '10px';
      wrap.style.alignItems = 'center';

      const status = document.createElement('span');
      status.style.fontSize = '13px';
      status.style.color = '#4b5563';
      status.textContent = 'Нажмите на кнопку, чтобы открыть модальное окно';

      const freeBtn = storyButton('Лимит Free');
      freeBtn.addEventListener('click', () => {
        showRoomFullModal({
          maxGuests: 2,
          planLimited: true,
          onRetry: () => {
            status.textContent = 'Повторное подключение к комнате';
            hideRoomFullModal();
          },
        });
      });

      const hostBtn = storyButton('Лимит хоста с просмотром');
      hostBtn.addEventListener('click', () => {
        showRoomFullModal({
          maxGuests: 5,
          planLimited: false,
          onRetry: () => {
            status.textContent = 'Повторная попытка входа';
            hideRoomFullModal();
          },
          onReadOnly: () => {
            status.textContent = 'Открыто только для чтения';
          },
        });
      });

      wrap.append(freeBtn, hostBtn, status);
      return wrap;
    }, []);

    useEffect(() => () => hideRoomFullModal(), []);
    return wrap;
  },
};

export const ДиалогЗадания: Story = {
  name: 'Диалог задания',
  render: () => {
    const wrap = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '12px';

      const status = document.createElement('span');
      status.style.fontSize = '13px';
      status.style.color = '#4b5563';
      status.textContent = 'Создайте или отредактируйте карточку задания';

      const btn = storyButton('Создать задание');
      btn.addEventListener('click', () => {
        openTaskDialog(null, (values) => {
          status.textContent = `Сохранено задание (${values.subject}): ${values.topic || 'без темы'}`;
        });
      });

      wrap.append(btn, status);
      return wrap;
    }, []);

    useEffect(() => () => closeTaskDialog(), []);
    return wrap;
  },
};

export const Тост: Story = {
  name: 'Тост-уведомление',
  render: () => {
    const wrap = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.gap = '10px';

      const plainBtn = storyButton('Обычный тост');
      plainBtn.addEventListener('click', () => {
        showToast('Ссылка на доску скопирована в буфер обмена');
      });

      const actionBtn = storyButton('Тост с кнопкой');
      actionBtn.addEventListener('click', () => {
        showToast('Доступна новая версия доски', {
          label: 'Обновить',
          run: () => {},
        });
      });

      wrap.append(plainBtn, actionBtn);
      return wrap;
    }, []);

    useEffect(
      () => () => {
        document.getElementById('toast')?.remove();
      },
      [],
    );
    return wrap;
  },
};

export const БейджиТарифов: Story = {
  name: 'Бейджи тарифов',
  render: () => {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '16px';
    wrap.style.alignItems = 'flex-start';

    const proRow = document.createElement('div');
    proRow.style.display = 'flex';
    proRow.style.alignItems = 'center';
    proRow.style.gap = '10px';

    const badge = proBadge('pages', { needed: true });
    badge.hidden = false;
    badge.classList.add('is-locked');

    const unlockBtn = storyButton('Анимация разблокировки');
    unlockBtn.addEventListener('click', () => {
      if (badge.classList.contains('is-locked')) {
        breakBadge(badge);
      } else {
        badge.hidden = false;
        badge.classList.remove('is-broken');
        badge.classList.add('is-locked');
      }
    });

    proRow.append(badge, unlockBtn);

    const tiersRow = document.createElement('div');
    tiersRow.style.display = 'flex';
    tiersRow.style.alignItems = 'center';
    tiersRow.style.gap = '12px';

    const tiers: PlanTier[] = ['free', 'pro', 'tutor'];
    for (const plan of tiers) {
      const tierBtn = createHomeTierButton();
      tierBtn.dataset.plan = plan;
      const label = tierBtn.querySelector('.tier-label');
      if (label) label.textContent = PLAN_TITLES[plan];
      const innerBtn = tierBtn.querySelector('button');
      if (innerBtn) innerBtn.title = `Тариф ${PLAN_TITLES[plan]}`;
      tiersRow.append(tierBtn);
    }

    wrap.append(proRow, tiersRow);
    return wrap;
  },
};

export const ВходПоПочте: Story = {
  name: 'Вход по почте',
  render: () => {
    const card = document.createElement('div');
    card.className = 'share-card';
    card.style.width = '360px';
    card.style.maxWidth = '100%';

    const login = createEmailLogin({
      mode: 'login',
      onDone: () => {},
      onResize: () => {},
    });

    card.append(login.el);
    return card;
  },
};

export const БаннерАналитики: Story = {
  name: 'Баннер согласия на аналитику',
  render: () => {
    const wrap = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.className = 'topbar-group help-group';
      wrap.style.position = 'relative';
      wrap.style.paddingTop = '170px';
      wrap.style.display = 'inline-flex';

      const helpBtn = storyButton('Помощь');
      helpBtn.id = 'btn-help';
      wrap.append(helpBtn);
      return wrap;
    }, []);

    useEffect(() => {
      let previous: string | null = null;
      try {
        previous = localStorage.getItem(ANALYTICS_KEY);
        localStorage.removeItem(ANALYTICS_KEY);
      } catch {
        /* хранилище недоступно */
      }

      showAnalyticsBanner();

      return () => {
        document.getElementById('analytics-banner')?.remove();
        try {
          if (previous === null) localStorage.removeItem(ANALYTICS_KEY);
          else localStorage.setItem(ANALYTICS_KEY, previous);
        } catch {
          /* хранилище недоступно */
        }
      };
    }, []);

    return wrap;
  },
};
