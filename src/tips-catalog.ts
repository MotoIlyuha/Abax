import { DRAFT_KEY, comboLabel, macKeys } from './hotkeys';
import type { ToolId } from './types';

export type TipSetting = 'snapToGrid' | 'alignGuides' | 'keepImageAspect' | 'wheelMode' | 'smoothPan'
  | 'animationMode' | 'closePagesOnPick' | 'coordLabels';
export type TipDemo = 'laser' | 'ink-shape' | 'spread' | 'tool-group' | 'touch' | 'grid' | 'guides';
export type TipAction = { tool: ToolId } | { setting: TipSetting } | 'crop' | 'pages' | 'comments' | 'present';

export interface TipContext {
  mouse: boolean;
  touch: boolean;
  keyboard: boolean;
  edit: boolean;
  pointer: boolean;
  comment: boolean;
  anotherParticipant: boolean;
  openThreads: boolean;
  image: boolean;
  selectedImage: boolean;
  content: boolean;
  draft: boolean;
  severalPages: boolean;
  toolGroup: boolean;
  snapping: boolean;
  coordinates: boolean;
  present: boolean;
}

export interface Tip {
  id: string;
  title: string;
  text: string | ((context: TipContext) => string);
  when?: (context: TipContext) => boolean;
  hint?: string;
  action?: TipAction;
  demo?: TipDemo;
}

export const TIPS: readonly Tip[] = [
  {
    id: 'laser', title: 'Лазерная указка', demo: 'laser',
    text: 'На панели инструментов откройте группу **Указка** и выберите **Лазерная указка**. Проведите по холсту, чтобы выделить главное неоновым следом. Его видят участники доски.',
    when: c => c.pointer, hint: 'Нужно право пользоваться указкой.', action: { tool: 'laser' },
  }, {
    id: 'ink-shape', title: 'Фигуры от руки', demo: 'ink-shape',
    text: 'Нарисуйте пером линию, эллипс, прямоугольник, треугольник или многоугольник. Задержитесь в конце штриха, и Abax превратит набросок в фигуру.',
    when: c => c.edit, hint: 'Нужно право редактировать страницу.', action: { tool: 'pen' },
  }, {
    id: 'spread', title: 'Раздвинуть', demo: 'spread',
    text: 'Выберите **Раздвинуть** на панели инструментов и потяните холст вниз от места, где нужны новые записи. Объекты ниже этой точки сдвинутся.',
    when: c => c.edit, hint: 'Нужно право редактировать страницу.', action: { tool: 'spread' },
  }, {
    id: 'comment', title: 'Комментарий в любом месте',
    text: 'Выберите **Комментировать** на панели инструментов. Нажмите на объект, чтобы привязать к нему обсуждение, или на свободное место холста, чтобы поставить отдельную метку.',
    when: c => c.comment, hint: 'Нужно право комментировать страницу.', action: { tool: 'comment' },
  }, {
    id: 'touch', title: 'Холст под двумя пальцами', demo: 'touch',
    text: 'Двигайте два пальца вместе, чтобы переместить холст. Сведите или разведите их, чтобы изменить масштаб.',
    when: c => c.touch, hint: 'На сенсорном экране.',
  }, {
    id: 'follow', title: 'Следить за участником',
    text: 'Нажмите на аватар участника вверху доски и выберите **Следить за участником**. Доска покажет ту область, которую он сейчас видит.',
    when: c => c.anotherParticipant, hint: 'В совместной работе с другим участником.',
  }, {
    id: 'fade-pen', title: 'Исчезающий маркер',
    text: 'На панели инструментов откройте группу **Указка** и выберите **Исчезающий маркер**. След начнёт исчезать через две секунды после того, как вы закончите рисовать.',
    when: c => c.pointer, hint: 'Нужно право пользоваться указкой.', action: { tool: 'fadePen' },
  }, {
    id: 'tool-group', title: 'Быстрый выбор инструмента', demo: 'tool-group',
    text: 'Зажмите кнопку группы, проведите к нужному инструменту и отпустите. Так можно выбрать его одним движением.',
    when: c => c.toolGroup, hint: 'Когда на панели есть группа инструментов.',
  }, {
    id: 'crop', title: 'Обрезка прямо на доске',
    text: 'Выделите картинку или импортированную страницу PDF и нажмите **Кадрировать** на появившейся панели. Рамку можно изменить позже: исходник сохраняется.',
    when: c => c.edit && c.selectedImage, hint: 'Выделите редактируемое изображение.', action: 'crop',
  }, {
    id: 'sticker', title: 'Стикер на картинке',
    text: 'Поставьте липкий стикер на изображение, чтобы заметка перемещалась вместе с ним.',
    when: c => c.edit && c.image, hint: 'На редактируемой странице с картинкой.', action: { tool: 'stikyNote' },
  }, {
    id: 'fit', title: 'Показать всё',
    text: 'В правом нижнем углу найдите панель **Масштаб, вид и взаимодействия**. Нажмите **Показать всё**, кнопку сразу справа от **+**. Abax подберёт масштаб, чтобы все объекты страницы поместились на экране.',
    when: c => c.content, hint: 'На странице с объектами.',
  }, {
    id: 'draft', title: 'Черновик только для вас',
    text: c => {
      const how = c.mouse && c.keyboard ? 'Нажмите **Страница +**, удерживая Alt.'
        : c.touch ? 'Задержите палец на кнопке **Страница +**.' : `Нажмите ${comboLabel(DRAFT_KEY)}.`;
      return `${how} Черновик видите только вы. Он исчезнет, когда вы закроете доску.`;
    },
    when: c => c.draft, hint: 'На своей доске.', action: 'pages',
  }, {
    id: 'right-eraser', title: 'Ластик под правой кнопкой',
    text: 'Пока выбрано перо или маркер, зажмите правую кнопку мыши и проведите по штриху, чтобы стереть его часть.',
    when: c => c.mouse && c.edit, hint: 'С мышью и правом редактирования.', action: { tool: 'pen' },
  }, {
    id: 'space-pan', title: 'Перемещение с пробелом',
    text: 'Зажмите пробел и перетащите холст. Отпустите клавишу, чтобы продолжить работу выбранным инструментом.',
    when: c => c.keyboard, hint: 'С клавиатурой.',
  }, {
    id: 'free-move', title: 'Временно отключить привязку',
    text: () => macKeys('Удерживайте Ctrl при перетаскивании объекта, чтобы на время отключить привязку к сетке и направляющим.'),
    when: c => c.mouse && c.keyboard && c.edit && c.snapping, hint: 'С мышью и клавиатурой, если включена привязка или направляющие.',
  }, {
    id: 'mention', title: 'Позвать в обсуждение',
    text: 'Введите @ в комментарии и выберите участника. Он получит уведомление и сможет сразу открыть нужную ветку.',
    when: c => c.anotherParticipant && c.comment, hint: 'В совместной работе при праве комментирования.',
  }, {
    id: 'open-threads', title: 'Следующая открытая ветка',
    text: 'Откройте **Чат, комментарии и уведомления** вверху доски и перейдите на вкладку **Комментарии**. Включите **Нерешённые** и нажмите **Следующая открытая ветка** над списком.',
    when: c => c.openThreads, hint: 'Когда есть нерешённые ветки.', action: 'comments',
  }, {
    id: 'present', title: 'Демонстрация без панелей',
    text: 'Откройте отдельное окно с холстом и покажите его в видеозвонке. Инструменты останутся в рабочем окне.',
    when: c => c.present, hint: 'В настольном приложении или браузере с поддержкой отдельных окон.', action: 'present',
  }, {
    id: 'grid', title: 'Привязка к сетке', demo: 'grid',
    text: 'Включите привязку, чтобы при перетаскивании объекты вставали на узлы сетки. Для свободного размещения её можно отключить.',
    when: c => c.edit, hint: 'На редактируемой доске.', action: { setting: 'snapToGrid' },
  }, {
    id: 'guides', title: 'Направляющие', demo: 'guides',
    text: 'Включите направляющие, чтобы выравнивать объекты по краям и центрам соседних элементов. Пунктир покажет, когда они совпадут.',
    when: c => c.edit, hint: 'На редактируемой доске.', action: { setting: 'alignGuides' },
  }, {
    id: 'image-aspect', title: 'Пропорциональное редактирование',
    text: 'Включите эту настройку, чтобы картинки и страницы PDF сохраняли пропорции при изменении размера. Отключите её, если нужно отдельно менять ширину и высоту.',
    when: c => c.edit && c.image, hint: 'При работе с изображениями или PDF.', action: { setting: 'keepImageAspect' },
  }, {
    id: 'wheel', title: 'Колёсико мыши',
    text: 'Выберите, будет ли колёсико приближать доску или прокручивать её. Настройка также действует на вертикальный жест тачпада.',
    when: c => c.mouse, hint: 'С мышью или тачпадом.', action: { setting: 'wheelMode' },
  }, {
    id: 'smooth-pan', title: 'Плавное движение',
    text: 'Включите небольшую инерцию, чтобы холст плавно останавливался после перетаскивания. Отключите её для мгновенной остановки.',
    action: { setting: 'smoothPan' },
  }, {
    id: 'animations', title: 'Анимации',
    text: 'Выберите **Обычные**, **Улучшенные** или **Выкл**. Разницу можно посмотреть на примере прямо в настройках.',
    action: { setting: 'animationMode' },
  }, {
    id: 'pages-list', title: 'Список страниц',
    text: 'Включите **Закрывать после выбора страницы**, чтобы освобождать место на холсте. Если часто переключаетесь между страницами, список можно оставлять открытым.',
    when: c => c.severalPages, hint: 'На доске с несколькими страницами.', action: { setting: 'closePagesOnPick' },
  }, {
    id: 'coordinate-labels', title: 'Показать деления',
    text: 'На координатной плоскости можно включать и скрывать числовые отметки на осях. Изменение увидят все участники страницы.',
    when: c => c.edit && c.coordinates, hint: 'На редактируемой странице с координатной плоскостью.', action: { setting: 'coordLabels' },
  },
];

export function tipAvailable(tip: Tip, context: TipContext): boolean {
  return tip.when?.(context) ?? true;
}
