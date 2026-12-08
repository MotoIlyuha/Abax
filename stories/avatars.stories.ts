import type { Meta, StoryObj } from '@storybook/html-vite';
import { useEffect, useMemo } from 'storybook/preview-api';
import { createUserAvatar, updateUserAvatar, type AvatarData } from '../src/avatar';
import { closeAvatarCrop, openAvatarCrop } from '../src/avatar-crop';
import { createAvatarEditor } from '../src/avatar-editor';
import { createAvatarGroup, type AvatarGroupItem } from '../src/avatar-group';
import { closeAvatarMenu, openAvatarMenu, type AvatarMenuEntry } from '../src/avatar-menu';
import { cursorPreset } from '../src/cursors';
import { ICONS } from '../src/icons';

const meta: Meta = { title: 'Компоненты/Аватары' };
export default meta;
type Story = StoryObj;

function avatarFromPreset(cursorId: string, extra: Omit<AvatarData, 'bg' | 'fg' | 'cursorId'>): AvatarData {
  const preset = cursorPreset(cursorId);
  return {
    ...extra,
    cursorId: preset.id,
    bg: preset.badgeBg,
    fg: preset.badgeText,
  };
}

function drawSampleCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 160, 160);
    grad.addColorStop(0, '#4c6ef5');
    grad.addColorStop(1, '#15aabf');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 160, 160);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(80, 62, 28, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(80, 146, 50, Math.PI, 0);
    ctx.fill();
  }
  return canvas;
}

function samplePhotoDataUrl(): string {
  return drawSampleCanvas().toDataURL('image/png');
}

function samplePhotoFile(): Promise<File> {
  return new Promise((resolve, reject) => {
    drawSampleCanvas().toBlob((blob) => {
      if (!blob) {
        reject(new Error('Не удалось создать тестовое изображение'));
        return;
      }
      resolve(new File([blob], 'avatar-sample.png', { type: 'image/png' }));
    }, 'image/png');
  });
}

function storyRow(): HTMLDivElement {
  const row = document.createElement('div');
  row.style.display = 'flex';
  row.style.flexWrap = 'wrap';
  row.style.alignItems = 'center';
  row.style.gap = '14px';
  return row;
}

function storyButton(label: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = label;
  return btn;
}

export const ВариантыАватара: Story = {
  name: 'Варианты аватара',
  render: () => {
    const photo = samplePhotoDataUrl();
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '16px';

    const row = storyRow();
    const variants: Array<{ label: string; data: AvatarData; size?: number }> = [
      {
        label: 'Инициалы',
        data: avatarFromPreset('default', { name: 'Анна Соколова', status: 'online' }),
      },
      {
        label: 'Смайл',
        data: avatarFromPreset('mint', { name: 'Борис Ли', avatar: '🦊', status: 'online' }),
      },
      {
        label: 'Фото',
        data: avatarFromPreset('lavender', { name: 'Вера Новикова', avatar: photo, status: 'online' }),
      },
      {
        label: 'Отошёл',
        data: avatarFromPreset('coral', { name: 'Глеб Орлов', status: 'away' }),
      },
      {
        label: 'На скрытой странице',
        data: avatarFromPreset('amber', { name: 'Дарья Зимина', status: 'hidden-page' }),
      },
      {
        label: 'Мой аватар',
        data: avatarFromPreset('graphite', { name: 'Иван Петров', status: 'online', self: true }),
      },
      {
        label: 'Скрытый курсор',
        data: avatarFromPreset('coral', { name: 'Елена Ким', status: 'online', cursorHidden: true }),
      },
      {
        label: 'Крупный (40px)',
        data: avatarFromPreset('mint', { name: 'Максим Титов', avatar: '🦉', status: 'online' }),
        size: 40,
      },
    ];

    for (const item of variants) {
      const cell = document.createElement('div');
      cell.style.display = 'flex';
      cell.style.flexDirection = 'column';
      cell.style.alignItems = 'center';
      cell.style.gap = '6px';

      const avatar = createUserAvatar(item.data);
      if (item.size) avatar.style.setProperty('--ua-size', `${item.size}px`);

      const caption = document.createElement('span');
      caption.style.fontSize = '12px';
      caption.style.color = '#6b7280';
      caption.textContent = item.label;

      cell.append(avatar, caption);
      row.append(cell);
    }

    wrap.append(row);
    return wrap;
  },
};

export const ГруппаАватаров: Story = {
  name: 'Группа аватаров',
  render: () => {
    const { wrap, group } = useMemo(() => {
      const photo = samplePhotoDataUrl();
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'flex-start';
      wrap.style.gap = '14px';

      const group = createAvatarGroup({ label: 'Участники на доске' });
      const status = document.createElement('div');
      status.style.fontSize = '12px';
      status.style.color = '#6b7280';
      status.textContent = 'Наведите курсор или нажмите на стопку, чтобы раскрыть её';

      const pool: AvatarData[] = [
        avatarFromPreset('default', { name: 'Анна Соколова', status: 'online', self: true }),
        avatarFromPreset('mint', { name: 'Борис Ли', avatar: '🦊', status: 'online' }),
        avatarFromPreset('lavender', { name: 'Вера Новикова', avatar: photo, status: 'online' }),
        avatarFromPreset('coral', { name: 'Глеб Орлов', status: 'away' }),
        avatarFromPreset('amber', { name: 'Дарья Зимина', status: 'hidden-page' }),
        avatarFromPreset('graphite', { name: 'Иван Петров', avatar: '🚀', status: 'online' }),
      ];

      let visibleCount = 4;
      let extraCount = 3;

      const sync = () => {
        const items: AvatarGroupItem[] = pool.slice(0, visibleCount).map((data, index) => ({
          key: `u-${index + 1}`,
          data,
          onActivate: () => {
            status.textContent = `Выбран участник: ${data.name}`;
          },
        }));
        if (extraCount > 0) {
          items.push({
            key: 'more',
            more: { count: extraCount, title: `Ещё ${extraCount} участника` },
            onActivate: () => {
              status.textContent = `Вне видимой стопки ещё ${extraCount} участника`;
            },
          });
        }
        group.set(items);
      };

      const controls = storyRow();
      const addBtn = storyButton('Добавить участника');
      addBtn.addEventListener('click', () => {
        if (visibleCount < pool.length) {
          visibleCount += 1;
          sync();
        }
      });

      const removeBtn = storyButton('Убрать участника');
      removeBtn.addEventListener('click', () => {
        if (visibleCount > 1) {
          visibleCount -= 1;
          sync();
        }
      });

      const toggleMoreBtn = storyButton('Переключить +N');
      toggleMoreBtn.addEventListener('click', () => {
        extraCount = extraCount > 0 ? 0 : 3;
        sync();
      });

      const collapseBtn = storyButton('Свернуть');
      collapseBtn.addEventListener('click', () => group.collapse());

      sync();
      controls.append(addBtn, removeBtn, toggleMoreBtn, collapseBtn);
      wrap.append(group.el, controls, status);
      return { wrap, group };
    }, []);

    useEffect(() => () => group.collapse(), [group]);
    return wrap;
  },
};

export const МенюАватара: Story = {
  name: 'Меню аватара',
  render: () => {
    const wrap = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '12px';
      wrap.style.minHeight = '48px';

      const face = avatarFromPreset('mint', { name: 'Борис Ли', avatar: '🦊', status: 'online' });
      const anchor = createUserAvatar(face);
      const log = document.createElement('span');
      log.style.fontSize = '13px';
      log.style.color = '#4b5563';
      log.textContent = 'Нажмите на аватар или кнопку, чтобы открыть меню';

      let followChecked = false;
      let cursorHidden = false;

      const openMenu = () => {
        const entries: AvatarMenuEntry[] = [
          {
            kind: 'action',
            id: 'jump',
            label: 'Перейти к участнику',
            icon: ICONS.eye,
            run: () => {
              log.textContent = 'Действие: переход к участнику';
            },
          },
          {
            kind: 'switch',
            id: 'follow',
            label: 'Следовать за камерой',
            icon: ICONS.present,
            checked: followChecked,
            onChange: (on) => {
              followChecked = on;
              log.textContent = `Следование: ${on ? 'включено' : 'выключено'}`;
            },
          },
          {
            kind: 'switch',
            id: 'hide-cursor',
            label: 'Скрыть курсор',
            icon: ICONS.eyeOff,
            checked: cursorHidden,
            onChange: (on) => {
              cursorHidden = on;
              updateUserAvatar(anchor, { ...face, cursorHidden: on });
              log.textContent = `Курсор: ${on ? 'скрыт' : 'виден'}`;
            },
          },
          {
            kind: 'submenu',
            id: 'access',
            label: 'Настройки доступа',
            icon: ICONS.settings,
            content: () => {
              const sub = document.createElement('div');
              sub.style.display = 'flex';
              sub.style.flexDirection = 'column';
              sub.style.gap = '4px';
              for (const role of ['Редактор', 'Комментатор', 'Только просмотр']) {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'avatar-menu-item';
                item.setAttribute('role', 'menuitem');
                item.textContent = role;
                item.addEventListener('click', () => {
                  log.textContent = `Назначена роль: ${role}`;
                  closeAvatarMenu();
                });
                sub.append(item);
              }
              return { el: sub };
            },
          },
          { kind: 'sep' },
          {
            kind: 'action',
            id: 'kick',
            label: 'Удалить с доски',
            icon: ICONS.trash,
            danger: true,
            confirm: 'Точно удалить?',
            run: () => {
              log.textContent = 'Действие: участник удалён';
            },
          },
        ];

        openAvatarMenu({
          anchor,
          face: { ...face, cursorHidden },
          name: face.name,
          sub: 'В сети - редактор',
          entries,
        });
      };

      anchor.addEventListener('click', openMenu);
      const trigger = storyButton('Открыть меню аватара');
      trigger.addEventListener('click', openMenu);

      wrap.append(anchor, trigger, log);
      return wrap;
    }, []);

    useEffect(() => () => closeAvatarMenu(true), []);
    return wrap;
  },
};

export const РедакторАватара: Story = {
  name: 'Редактор аватара',
  render: () => {
    const { wrap, editor } = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'flex-start';
      wrap.style.gap = '12px';

      const stateLabel = document.createElement('div');
      stateLabel.style.fontSize = '13px';
      stateLabel.style.color = '#4b5563';

      const editor = createAvatarEditor({
        value: null,
        name: 'Анна Соколова',
        cursorId: 'mint',
        onChange: (value) => {
          stateLabel.textContent = value
            ? value.startsWith('data:image/')
              ? 'Выбрано фото'
              : `Выбран смайл: ${value}`
            : 'Отображаются инициалы';
        },
      });
      stateLabel.textContent = 'Отображаются инициалы';

      const presets = storyRow();
      for (const id of ['default', 'mint', 'coral', 'lavender', 'amber']) {
        const preset = cursorPreset(id);
        const btn = storyButton(preset.name);
        btn.addEventListener('click', () => editor.setCursor(id));
        presets.append(btn);
      }

      wrap.append(editor.el, presets, stateLabel);
      return { wrap, editor };
    }, []);

    useEffect(() => () => editor.dispose(), [editor]);
    return wrap;
  },
};

export const ОбрезкаФото: Story = {
  name: 'Обрезка фото',
  render: () => {
    const wrap = useMemo(() => {
      const wrap = document.createElement('div');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '12px';

      const face = avatarFromPreset('lavender', { name: 'Вера Новикова', status: 'online' });
      const preview = createUserAvatar(face);
      preview.style.setProperty('--ua-size', '44px');

      const btn = storyButton('Открыть обрезку фото');
      btn.addEventListener('click', async () => {
        const file = await samplePhotoFile();
        const cropped = await openAvatarCrop(file);
        if (cropped) {
          updateUserAvatar(preview, { ...face, avatar: cropped });
        }
      });

      wrap.append(preview, btn);
      return wrap;
    }, []);

    useEffect(() => () => closeAvatarCrop(), []);
    return wrap;
  },
};
