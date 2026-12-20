import type { TableEl } from './tables/model';
import type { TaskIllustration } from './task-illustration';
import type { TaskBoardContent } from '../shared/task-content';
import type { ReactionStampKind } from './reaction-stamp';

/** Стереометрические тела (id инструмента совпадает с видом тела). */
export type SolidKind =
  | 'cube' | 'box' | 'prism' | 'pyramid' | 'truncPyramid'
  | 'cylinder' | 'cone' | 'truncCone' | 'sphere';

export type ToolId =
  | 'select' | 'pen' | 'highlighter' | 'eraser' | 'partEraser' | 'pan'
  | 'table' | 'text' | 'handwrittenMath' | 'coordinatePlane' | 'trigonometricCircle' | 'stikyNote' | 'task' | 'comment' | 'reactionStamp' | 'spread' | 'rect' | 'ellipse' | 'triangle' | 'line' | 'arrow' | 'poly'
  | PointerKind
  | SolidKind;

/** Инструменты группы «Указка»: ничего не оставляют на доске. */
export type PointerKind = 'laser' | 'fadePen' | 'flash';

/** Общие поля всех элементов доски. */
export interface BaseEl {
  id: string;
  /** Идентификатор группы, если элемент сгруппирован. */
  groupId?: string;
  /** Реакции: эмодзи → id пользователей, поставивших её. */
  reactions?: Record<string, string[]>;
  /**
   * Автор элемента: u:<userId> (сессия облака) или c:<id> (участник P2P-хаба). Ставит только хаб или сервер.
   * Нет поля — элемент владельца доски (SPEC_NIGHT6 §2.6).
   */
  by?: string;
}

/** Точка в координатах сцены; p — давление 0..1 (мышь даёт 0.5). */
export interface Pt { x: number; y: number; p: number }

export interface StrokeEl extends BaseEl {
  type: 'stroke';
  planeId?: string;
  tool: 'pen' | 'highlighter';
  color: string;
  /** Базовая толщина в юнитах сцены (умножается на давление при рендере). */
  width: number;
  /** Непрозрачность 0..1; нет поля — непрозрачный. */
  opacity?: number;
  pts: Pt[];
  /**
   * Основа, на которой нарисован штрих: id картинки, липкого стикера или фигуры; null — вне основы.
   * Нет поля у старых проектов — привязка фиксируется при открытии (см. attachment.ts).
   */
  baseId?: string | null;
}

/** Выравнивание надписи в фигуре по горизонтали и по вертикали. */
export interface TextLayoutStyle {
  font?: string;
  vertical?: boolean;
  list?: 'bullet' | 'number';
}

export type TextAlign = 'left' | 'center' | 'right';
export type TextVAlign = 'top' | 'middle' | 'bottom';

/** Тип наконечника на конце линии. */
export type LineCap = 'none' | 'arrow' | 'stealth' | 'sharp' | 'triangle';
/** Тип изгиба (маршрутизации) линии. */
export type LineCurve = 'straight' | 'ortho' | 'curve';
/** Тип штриха линии. */
export type LineDash = 'solid' | 'dashed' | 'dotted';
/** Промежуточный узел линии в локальных координатах (смещение от якоря x, y). */
export interface LinePt { x: number; y: number }

export interface ShapeEl extends BaseEl, TextLayoutStyle {
  type: 'shape';
  planeId?: string;
  shape: 'rect' | 'ellipse' | 'triangle' | 'line';
  /** x,y — якорь; w,h — смещения (для линии могут быть отрицательными). */
  x: number; y: number; w: number; h: number;
  color: string;
  /** Цвет заливки; отсутствие означает прозрачную заливку. */
  fill?: string;
  /** Непрозрачность заливки; старые фигуры наследуют opacity. */
  fillOpacity?: number;
  width: number;
  opacity?: number;
  /** Поворот вокруг центра в радианах (только rect/ellipse/triangle). */
  rot?: number;
  /** Радиус скругления углов в юнитах сцены (только rect). */
  radius?: number;
  /** Надпись внутри фигуры (только rect/ellipse/triangle). */
  text?: string;
  /** Кегль надписи; нет поля — подбирается под размер фигуры. */
  textSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  runs?: TextRun[];
  /** Выравнивание надписи; нет поля — по центру. */
  align?: TextAlign;
  valign?: TextVAlign;
  /** Наконечник в начале линии; отсутствие означает 'none'. */
  startCap?: LineCap;
  /** Наконечник в конце линии; отсутствие означает 'none'. */
  endCap?: LineCap;
  /** Тип изгиба линии; отсутствие означает 'straight'. */
  lineCurve?: LineCurve;
  /** Направление осей ортогонального маршрута в радианах. */
  orthoAngle?: number;
  /** Тип штриха линии; отсутствие означает 'solid'. */
  lineDash?: LineDash;
  /** Промежуточные узлы линии как смещения от (x, y). */
  pts?: LinePt[];
}

/** Ломаная: открытая или замкнутая (контур). */
export interface PolyEl extends BaseEl {
  type: 'poly';
  planeId?: string;
  closed: boolean;
  color: string;
  width: number;
  opacity?: number;
  pts: Pt[];
}

/** Фрагмент текста со своим начертанием/цветом: n символов подряд; неуказанное берётся у блока. */
export interface TextRun {
  n: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  background?: string;
}

export interface TextEl extends BaseEl, TextLayoutStyle {
  type: 'text';
  align?: TextAlign;
  /** x,y — левый верхний угол текстового блока. */
  x: number; y: number;
  text: string;
  /** Заданная ширина текстового блока; без неё ширина определяется содержимым. */
  w?: number;
  size: number;
  color: string;
  opacity?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Смешанное форматирование: фрагменты идут подряд по `text`; символы после последнего — в стиле блока. */
  runs?: TextRun[];
}
export interface MathEl extends BaseEl {
  type: 'math';
  x: number; y: number; w: number; h: number;
  rot?: number;
  color: string;
  opacity?: number;
  /** Способ создания формулы, сохраняется при клавиатурной правке. */
  source: 'handwritten' | 'keyboard';
  latex: string;
  math: string;
  mathml?: string;
  /** Актуальные штрихи в долях рамки до поворота. */
  strokes?: Pt[][];
  /** Толщина штриха в долях высоты формулы. */
  inkWidth?: number;
}

export interface CoordinatePlaneSettings {
  /** Начало в единицах холста от левого верхнего угла рамки. */
  originX: number;
  originY: number;
  /** Сколько единиц холста соответствует единице математической оси. */
  scaleX: number;
  scaleY: number;
  linkedScales: boolean;
  gridStep: number;
  labelStep: number;
  showGrid: boolean;
  showAxes: boolean;
  showLabels: boolean;
  showArrows: boolean;
  /** null для линий означает автоматический цвет. */
  axisColor: string | null;
  axisWidth: number;
  gridColor: string | null;
  gridWidth: number;
  gridOpacity: number;
  /** null в старых проектах отображается белым. */
  backgroundColor: string | null;
}

export interface CoordinatePlaneGraph {
  id: string;
  latex: string;
  color: string;
  width: number;
  style: 'solid' | 'dashed' | 'dotted';
  visible: boolean;
}

export interface PlaneGraphPointOptions {
  roots?: true;
  yIntercept?: true;
  extrema?: true;
}

export interface PlanePointOptions {
  graphs?: Record<string, PlaneGraphPointOptions>;
  intersections?: true;
  coordinates?: true;
}

export interface PlaneParameter {
  value: number;
  min: number;
  max: number;
  step: number;
  duration: number;
  speed?: number;
  mode: 'once' | 'loop' | 'alternate';
}

export interface CoordinatePlaneEl extends BaseEl {
  type: 'coordinatePlane';
  x: number; y: number; w: number; h: number;
  settings: CoordinatePlaneSettings;
  graphs?: CoordinatePlaneGraph[];
  graphLegend?: true;
  graphLegendScale?: number;
  significantPoints?: PlanePointOptions;
  /** Ключи вида «id графика:имя». В старых досках общие значения хранятся по имени. */
  parameters?: Record<string, PlaneParameter>;
  color?: string;
  width?: number;
  locked?: boolean;
}

export type TrigonometricCircleUnit = 'deg' | 'rad';
export type TrigonometricCircleAngleFormat = 'deg' | 'rad' | 'both';
export type TrigonometricCircleValueFormat = 'exact' | 'decimal' | 'hidden';
export type TrigonometricCircleValuePlacement = 'auto' | 'card' | 'inline' | 'both';

export interface TrigonometricCircleAnimation {
  start: number;
  end: number;
  duration: number;
  speed?: number;
  step: number;
  direction: 'ccw' | 'cw';
  mode: 'once' | 'loop' | 'alternate';
}

export interface TrigonometricCircleSettings {
  unit: TrigonometricCircleUnit;
  significantAngleFormat: TrigonometricCircleAngleFormat;
  valueFormat: TrigonometricCircleValueFormat;
  valuePlacement: TrigonometricCircleValuePlacement;
  showAxes: boolean;
  showAxisArrowsAndLabels: boolean;
  showGrid: boolean;
  showRadiusVector: boolean;
  showPoint: boolean;
  showAngleArc: boolean;
  showAngleLabel: boolean;
  showSignificantAngles: boolean;
  showQuadrants: boolean;
  showRightTriangle: boolean;
  showPointCoords: boolean;
  showFunctionProjections: boolean;
  showFunctionValues: boolean;
  showSin: boolean;
  showCos: boolean;
  showTg: boolean;
  showCtg: boolean;
  snapToSignificant: boolean;
  /** null означает автоматический подбор цвета под фон. */
  circleColor: string | null;
  axisColor: string | null;
  gridColor: string | null;
  radiusColor: string | null;
  sinColor: string | null;
  cosColor: string | null;
  tgColor: string | null;
  ctgColor: string | null;
  backgroundColor: string | null;
}

export interface TrigonometricCircleEl extends BaseEl {
  type: 'trigonometricCircle';
  x: number; y: number; w: number; h: number;
  /** Текущий угол в радианах. */
  angle: number;
  settings: TrigonometricCircleSettings;
  animation?: TrigonometricCircleAnimation;
  color?: string;
  width?: number;
  locked?: boolean;
}

export interface StikyNoteEl extends BaseEl, TextLayoutStyle {
  runs?: TextRun[];
  type: 'stikyNote';
  align?: TextAlign;
  valign?: TextVAlign;
  x: number; y: number; w: number; h: number;
  text: string;
  color: string;
  /**
   * Основа, на которой поставлен липкий стикер: id картинки; null — вне основы.
   * Нет поля у старых проектов — привязка фиксируется при открытии (см. attachment.ts).
   */
  baseId?: string | null;
}

/** Импортированная страница PDF или картинка — фон для аннотирования. */
export interface ImageEl extends BaseEl {
  type: 'image';
  x: number; y: number; w: number; h: number;
  /** data:image/jpeg;base64,... или data:image/png;base64,... */
  src: string;
  /** Видимая область исходного изображения в долях его размера. */
  crop?: { x: number; y: number; w: number; h: number };
  /** Поворот вокруг центра в радианах. */
  rot?: number;
  /** Рамка: цвет, толщина и непрозрачность; без цвета рамки нет. */
  color?: string;
  width?: number;
  opacity?: number;
  /** Радиус скругления углов (картинка обрезается вместе с рамкой). */
  radius?: number;
  /**
   * Страница на холсте (раздел «Экспериментальные»): вместо картинки — превью страницы проекта с этим id,
   * клик по нему переходит на неё (src пустой). Не поворачивается: переход приближением был бы не бесшовным.
   */
  page?: string;
}

/**
 * Стереометрическое тело — каркасная модель: невидимые рёбра рисуются пунктиром.
 * Многогранники — в кабинетной проекции (глубина под 45° с сокращением 0.5),
 * тела вращения — с основаниями-эллипсами, как в школьных учебниках.
 */
export interface SolidEl extends BaseEl {
  type: 'solid';
  solid: SolidKind;
  /**
   * Якорь в сцене: у многогранников — передний левый нижний угол (3D-начало координат),
   * у тел вращения — центр нижнего основания, у шара — центр.
   */
  x: number; y: number;
  /** Ширина (у тел вращения — диаметр основания). */
  w: number;
  /** Глубина: у многогранников — истинная (рисуется с сокращением), у тел вращения — высота эллипса основания. */
  d: number;
  /** Высота тела. */
  h: number;
  /** Число сторон основания призмы/пирамиды. */
  n?: number;
  /** Отношение верхнего основания к нижнему (усечённые пирамида и конус), 0..1. */
  t?: number;
  color: string;
  width: number;
  opacity?: number;
}

/** Попытка ученика ответить на задание. */
export interface TaskAttempt {
  value: string;
  timestamp: number;
  isCorrect: boolean;
}

export type TaskExamType = 'oge' | 'ege_base' | 'ege_prof' | 'vpr' | 'custom';
export type TaskSubject = 'math' | 'physics' | 'informatics' | 'other';

/** Интерактивное задание ОГЭ/ЕГЭ (Abax Tutor): условие, ответ и попытки ученика. */
export interface TaskEl extends BaseEl {
  type: 'task';
  x: number; y: number; w: number; h: number;
  taskId: string;
  catalogTaskId?: string;
  fipiSource?: { code: string; url: string };
  examType: TaskExamType;
  topic: string;
  /** Заголовок карточки из банка заданий. */
  title?: string;
  statementMd: string;
  statementImages?: TaskIllustration[];
  statementContent?: TaskBoardContent;
  manualReview?: boolean;
  subjectLabel?: string;
  /** Правильный ответ; несколько допустимых — через «|». Ученику не отправляется. */
  answer: string;
  solutionMd?: string;
  /** Текущий ввод ученика в реальном времени. */
  studentDraft?: string;
  attempts?: TaskAttempt[];
  /** Отметка задания на доске. Имя поля сохранено для совместимости проектов. */
  markedHard?: boolean;
  /** Показывать ли решение ученику. */
  solutionVisibleToStudent?: boolean;
  /** Предмет; нет поля — математика. */
  subject?: TaskSubject;
  /** Единицы измерения ответа (физика): «м/с», «кДж». */
  answerUnit?: string;
  /** Фрагмент кода (информатика). */
  codeSnippet?: { lang: 'python' | 'cpp' | 'text'; code: string };
}

export interface ReactionStampEl extends BaseEl {
  type: 'reactionStamp';
  stamp: ReactionStampKind;
  x: number; y: number; w: number; h: number;
  rot?: number;
  /** Подпись профиля на момент установки, как в комментариях. */
  authorName: string;
  authorAvatar?: string;
}

export type Element = (StrokeEl | ShapeEl | PolyEl | TextEl | MathEl | CoordinatePlaneEl | TrigonometricCircleEl | StikyNoteEl | ImageEl | SolidEl | TaskEl | TableEl | ReactionStampEl) & {
  /** Закрепление относительно обычных слоёв. */
  layerPin?: 'top' | 'bottom';
};

/** Экран = (сцена - камера) * zoom. */
export interface Camera { x: number; y: number; zoom: number }

/** Страница — один холст: свой фон и набор элементов. */
export interface Page {
  id: string;
  name: string;
  grid: GridMode;
  backgroundColor?: string;
  /** Подписи делений координатной плоскости; false — скрыты, по умолчанию показаны. Часть фона страницы. */
  coordLabels?: boolean;
  elements: Element[];
  /** Ветки комментариев к странице. */
  comments?: CommentThread[];
}

export interface CommentMessage {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: number;
}

export interface CommentThread {
  id: string;
  x: number;
  y: number;
  /** Если привязан к элементу доски — двигается вместе с ним. */
  targetElementId?: string;
  /** Смещение от верхнего левого угла рамки объекта. */
  offset?: { x: number; y: number };
  resolved?: boolean;
  messages: CommentMessage[];
}

/** Тариф владельца проекта. */
export type PlanTier = 'free' | 'pro' | 'tutor';

/** Право на страницу для ссылки совместной работы. */
export type PageRight = 'edit' | 'view' | 'hidden';

export interface ProjectPermissions {
  /** Запретить клонирование проекта по ссылке просмотра (Pro/Tutor). */
  forbidClone?: boolean;
  /** Разрешить читателям выделять и копировать элементы (нет поля — разрешено). */
  allowCopy?: boolean;
  /** Права по страницам для ссылки совместной работы (pageId → право). */
  pageRights?: Record<string, PageRight>;
  /** Максимум гостей в комнате (Pro/Tutor); null, 0 или нет поля — без ограничений автора (SPEC_NIGHT5 §3.3). */
  maxGuests?: number | null;
  /** Защита чужих элементов: участники правят только свои элементы (SPEC_NIGHT6 §4). Нет поля — выключена. */
  protectElements?: boolean;
  /** Просмотр по ссылке на доску и страницу (/p/…) без приглашения. Нет поля — включён. */
  linkView?: boolean;
  /** Кто может «Позвать всех сюда»: 'owner' (нет поля) или 'editors'. */
  summon?: 'owner' | 'editors';
}

/** Проект — набор страниц. */
export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  pages: Page[];
  /** Закреплён в избранном на домашней странице. */
  pinned?: boolean;
  /** Иконка рядом с названием: эмодзи или загруженная картинка (data:image/…). */
  icon?: string;
  /** Тариф владельца; нет поля — free. */
  ownerPlan?: PlanTier;
  permissions?: ProjectPermissions;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  pageCount: number;
  pinned?: boolean;
  icon?: string;
}

export type GridMode = 'none' | 'dots' | 'square' | 'coord';

/**
 * Точка лазерной указки в экранных координатах с меткой времени.
 * Экранных, а не сцены: при масштабировании след не раздувается вместе с доской.
 */
export interface LaserPt {
  x: number; y: number; t: number;
  /** Первая точка нового росчерка: след рвётся здесь, значение — цвет росчерка. */
  start?: string;
}

/** Лазерная указка другого участника: точки в координатах сцены (экран у каждого свой), t — время прихода. */
export interface RemoteLaser { down: boolean; pts: LaserPt[] }

/** Росчерк исчезающего маркера; endT — когда оторвали перо (с этого момента гаснет). */
export interface FadeStroke { color: string; width: number; opacity?: number; pts: Pt[]; endT: number | null; by?: number }

/** Кратковременная подсветка контура элементов; t — момент начала, ms — длительность (нет — по умолчанию). */
export interface Flash { ids: string[]; t: number; ms?: number }

/** Ручка редактирования выделенного элемента. */
export type Handle =
  | { kind: 'end'; i: 0 | 1 }
  | { kind: 'node'; i: number }
  | { kind: 'insert'; i: number }
  | { kind: 'segment'; i: number; axis: 'x' | 'y' }
  | { kind: 'resize'; dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
  | { kind: 'rotate' }
  /** Параметр тела: a — ребро куба (меняет w, d, h разом). */
  | { kind: 'param'; key: 'w' | 'd' | 'h' | 't' | 'a' };

/** Направляющая выравнивания: axis 'x' — вертикальная линия x = at (от y = from до y = to), 'y' — горизонтальная. */
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }

/** from — начало направляющей (высота, радиус), которую рисуем к ручке; axis/len — для пилюли сегмента линии. */
export interface HandlePos { h: Handle; x: number; y: number; from?: { x: number; y: number }; axis?: 'x' | 'y'; len?: number; angle?: number }

/** Позиция панели инструментов. */
export type ToolbarPos = 'left' | 'right' | 'top' | 'bottom';

/** Поведение колёсика мыши: прокрутка холста или масштаб (как в Figma). */
export type WheelMode = 'scroll' | 'zoom';

/** Анимация перехода на другую страницу. */
export type PageTransition = 'none' | 'slide' | 'fade' | 'zoom';

/** Режим анимаций интерфейса (настройка доски «Анимации»). */
export type AnimationMode = 'off' | 'normal' | 'enhanced';

/** Модификатор перехода на страницу по номеру: Ctrl+1…9 или Alt+1…9. */
export type PageKeyMod = 'ctrl' | 'alt';

/** Ориентация откреплённой панели инструментов: v — колонкой, h — строкой. */
export type ToolbarOrient = 'v' | 'h';

/** Положение откреплённой панели инструментов: левый верхний угол в координатах холста (#canvas-wrap). */
export interface ToolbarFloat { x: number; y: number; orient: ToolbarOrient }

export interface BoardSettings {
  toolbarPos: ToolbarPos;
  /** Панель инструментов можно открепить за ручку сверху (по умолчанию выключено). */
  toolbarDetachable: boolean;
  /** Откреплённая панель: где стоит и как повёрнута; null — пристыкована у края (toolbarPos). */
  toolbarFloat: ToolbarFloat | null;
  /** Привязка перемещения/размеров к видимому шагу сетки. */
  snapToGrid: boolean;
  /** Колёсико без модификаторов: прокрутка или масштаб. */
  wheelMode: WheelMode;
  pageTransition: PageTransition;
  pageKeyMod: PageKeyMod;
  mouseMode: 'pages' | 'history' | 'custom';
  mouseBindings: Record<'1' | '3' | '4', { action: string; label: string } | null>;
  /** Сочетание «новая страница» («Ctrl+KeyN», см. hotkeys.ts); null — без сочетания. */
  newPageKey: string | null;
  /**
   * Режим анимаций: «off» — без движения; «normal» — меню и панели плавно выплывают, без пружин;
   * «enhanced» — всё, включая пружины (подсказка панели перетекает, иконки пружинят, см. motion.ts).
   */
  animationMode: AnimationMode;
  /** Скрыть кнопки «Отменить» и «Повторить» в шапке (Ctrl+Z / Ctrl+Y работают). */
  hideUndoRedo: boolean;
  /** Показывать пункт открытия окна демонстрации в главном меню. */
  showPresentInMenu: boolean;
  /** Изображения (и страницы PDF) меняют размер только пропорционально — без Shift и Ctrl. */
  keepImageAspect: boolean;
  /** Плавное перемещение: небольшая инерция камеры после перетаскивания холста. */
  smoothPan: boolean;
  /** Направляющие выравнивания по соседним объектам при переносе и изменении размера (с примагничиванием). */
  alignGuides: boolean;
  /** Список страниц закрывается, когда в нём выбрали страницу. */
  closePagesOnPick: boolean;
  /** На превью текущей страницы — рамка видимой сейчас области (цветом курсора). */
  thumbViewport: boolean;
  /** Экспериментальное: страницу из списка можно перетащить на холст — ссылкой на неё. */
  pageLinks: boolean;
  /** Показывать вложенные страницы вместо пасхалки при самоссылке. */
  recursionEnabled: boolean;
}
