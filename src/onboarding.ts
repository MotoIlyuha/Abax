// Окно первого входа: шаги в одной ленте со «слайдом».
// Шаг 1 — способ входа (Почта, Telegram, Google) или «Продолжить без входа».
// Шаг 2 — аватар (буквы, смайл или фото), имя (подсказка-placeholder из смешных имён), курсор с превью и,
// если вошли, привязка других способов.
// Шаг 3 — выбор предметных областей для профессиональных инструментов.
// Шаг 4 — «Создайте свой первый проект!»: то же, что окно «Создать проект» (src/project-dialog.ts), с плашкой
// о страницах; проект не создаётся — переименовывается стартовый (шаг есть, только пока он открыт).
// Весь текст пользователя — через textContent; иконки — константы.

import { getApi, type MeResponse } from './api-client';
import { publicInfoLink } from './public-info';
import { showToast } from './about';
import {
  AuthError, authErrorText, authProviders, canRedirectAuth, loginTestUser, logout, startEmail, startRedirect, verifyEmail,
  type AuthMode, type AuthResume,
} from './auth';
import { createCursorPicker, type CursorPicker } from './cursor-picker';
import { createUserAvatar } from './avatar';
import { paintIcon } from './icon-button';
import { dayLabel, pagesLabel } from './format';
import type { ProjectMeta } from './types';
import { createAvatarEditor } from './avatar-editor';
import { AVATAR_PHOTO_PX, MAX_AVATAR_PHOTO, cleanAvatar } from './avatar-value';
import { DEFAULT_CURSOR_ID } from './cursors';
import { BACK_CHEVRON_ICON, CLOSE_ICON, ICON_CHECK, ICONS, PROVIDER_ICONS, TOOL_ICONS } from './icons';
import { createEmailLogin, springLayout, type EmailLogin, type EmailStage } from './email-login';
import { nextFunnyName, randomFunnyName } from './funny-names';
import { createProjectForm, type FirstProjectStep, type ProjectForm } from './project-dialog';
import { motionEnabled, reduceMotion } from './motion';
import { createLetterLimit } from './letter-limit';
import { introEnabled, playIntro } from './onboarding-intro';
import { NAME_LIMIT, NAME_NEAR, initialChoice, resolveName, tabFill, type CursorChoice } from './onboarding-logic';
import { cursorEntitled, getProfile, setProfile } from './profile';
import { acceptAccountProfile, account, pushProfile, signedIn } from './profile-sync';
import { preferencesForSubjects, PROFESSIONAL_TOOLS, SUBJECTS, type ProfessionalTool } from '../shared/pro-tools';
import { onboardingDraftKey, readOnboardingDraft, writeOnboardingDraft, type OnboardingStep } from './onboarding-draft';
import { professionalPreferences, saveProfessionalPreferences } from './pro-tools-preferences';
import { fitSolid, solidGeometry } from './solid';

export const NO_LOGIN_NOTE = 'Без входа доски хранятся только в этом браузере. Вход нужен для синхронизации между устройствами и Pro';

const subjectToolIcons: Record<ProfessionalTool, string> = {
  solids: TOOL_ICONS.cube,
  formulas: TOOL_ICONS.handwrittenMath,
  'coordinate-plane': TOOL_ICONS.coordinatePlane,
  'trigonometric-circle': TOOL_ICONS.trigonometricCircle,
};

type Provider = 'email' | 'telegram' | 'google';
export const PROVIDER_NAMES: Record<Provider, string> = { email: 'Почта', telegram: 'Telegram', google: 'Google' };

export interface OnboardingOptions {
  /** С какого шага открыть (после возврата от провайдера — 2). */
  step?: 1 | 2;
  /** Вход из окна тарифов, без заставки и шага проекта. */
  subscriptionLogin?: boolean;
  /** Что было выбрано до перехода к провайдеру. */
  resume?: AuthResume | null;
  /** Ошибка входа после возврата — показывается на шаге 1. */
  error?: string | null;
  /** Шаг «Создайте свой первый проект!»: null — шага нет. */
  project?(): FirstProjectStep | null;
  openRecentProject?(id: string): Promise<boolean>;
  /** Подготовить стартовую доску после тестового входа. */
  onTestLogin?(): void;
  /** Окно закрыто (имя и курсор сохранены). */
  onDone?(): void;
}

type Step = OnboardingStep;
interface Open { root: HTMLElement; close(): void; step(): Step; go(step: Step): void }
let current: Open | null = null;

export function onboardingOpen(): boolean {
  return current !== null;
}

/** Показать окно первого входа на обычном запуске: знакомство ещё не пройдено. */
export function needsOnboarding(): boolean {
  return !getProfile().onboarded;
}

/** Имя аккаунта для подстановки: только у вошедшего и только «настоящее» (своё или от провайдера). */
export function accountName(me: MeResponse | null): string {
  if (!me || me.user.isAnonymous) return '';
  if (me.user.nameCustom) return me.user.displayName;
  return me.user.displayName && me.user.displayName !== 'Гость' ? me.user.displayName : '';
}

/** Привести фото провайдера к формату, общему для профиля и комнаты. */
async function providerAvatar(): Promise<string | null> {
  const api = getApi();
  if (!api) return null;
  try {
    const { photo } = await api.request<{ photo: string }>('GET', '/api/me/provider-avatar');
    const img = new Image();
    img.src = photo;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = AVATAR_PHOTO_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, AVATAR_PHOTO_PX, AVATAR_PHOTO_PX);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, AVATAR_PHOTO_PX, AVATAR_PHOTO_PX);
    for (const quality of [0.86, 0.72, 0.55, 0.4]) {
      const value = canvas.toDataURL('image/jpeg', quality);
      if (value.length <= MAX_AVATAR_PHOTO && cleanAvatar(value)) return value;
    }
  } catch { /* Фото необязательно для входа. */ }
  return null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function button(cls: string, text: string, icon?: string): HTMLButtonElement {
  const b = el('button', cls);
  b.type = 'button';
  if (icon) {
    const i = el('span', 'ob-icon');
    i.innerHTML = icon;
    b.appendChild(i);
  }
  b.appendChild(el('span', 'ob-label', text));
  return b;
}

/** Невидимые рёбра показаны пунктиром, как на доске; рядом формула и единичная окружность. */
function mathPreview(): HTMLElement {
  const preview = el('span', 'ob-subject-preview');
  const style = { id: '', color: '', width: 2 };
  const solids = [
    fitSolid('cube', 18, 37, 74, 97, style),
    fitSolid('pyramid', 94, 22, 182, 97, style),
  ];
  const edges = solids.flatMap(solid => solidGeometry(solid).prims)
    .filter(edge => edge.k === 'seg');
  const path = (hidden: boolean) => edges.filter(edge => edge.hidden === hidden)
    .map(edge => `M${edge.x0},${edge.y0} L${edge.x1},${edge.y1}`).join(' ');
  preview.setAttribute('aria-hidden', 'true');
  preview.innerHTML = `<svg viewBox="0 0 432 120" focusable="false">
    <g class="ob-math-solids" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="${path(true)}" stroke-dasharray="3 4" opacity=".65"/>
      <path d="${path(false)}"/>
    </g>
    <path class="ob-math-divider" d="M200 25v70" stroke="currentColor"/>
    <g class="ob-math-formula" fill="currentColor" font-size="25">
      <text x="216" y="70"><tspan font-style="italic">V</tspan> =</text>
      <text x="266" y="54" font-size="18" text-anchor="middle">1</text>
      <path d="M258 62h16" stroke="currentColor" stroke-width="1.5"/>
      <text x="266" y="81" font-size="18" text-anchor="middle">3</text>
      <text x="280" y="70" font-style="italic">S<tspan font-size="12" dy="5">осн</tspan><tspan dy="-5"> h</tspan></text>
    </g>
    <path class="ob-math-divider" d="M334 25v70" stroke="currentColor"/>
    <g fill="none" stroke="currentColor" stroke-linecap="round">
      <path d="M352 60h66M385 93V27" stroke-width="1.4" opacity=".55"/>
      <circle cx="385" cy="60" r="24" stroke-width="1.8"/>
      <path d="M385 60l17-17" stroke-width="2" stroke="var(--accent, #3273f5)"/>
      <circle cx="402" cy="43" r="3" fill="var(--accent, #3273f5)" stroke="none"/>
    </g>
  </svg>`;
  return preview;
}

/**
 * Поле имени с кнопкой-рандомайзером справа: по клику в поле подставляется другое случайное имя из списка
 * (и событие input — превью и бейдж обновляются). field — что ставить в ряд вместо самого поля
 * (обёртка со счётчиком). Возвращает ряд для вставки в разметку.
 */
export function nameRowWithDice(input: HTMLInputElement, field: HTMLElement = input): HTMLElement {
  const row = el('div', 'ob-name-row');
  const dice = el('button', 'ob-dice');
  dice.type = 'button';
  dice.title = 'Случайное имя';
  dice.setAttribute('aria-label', 'Случайное имя');
  dice.textContent = '🎲';
  dice.addEventListener('click', () => {
    input.value = nextFunnyName(input.value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  row.append(field, dice);
  return row;
}

/** Форма входа по почте: адрес → код. done — вошли (общая с разделом «Профиль»). */
export function emailForm(mode: AuthMode, say: (text: string, kind?: 'error' | 'info') => void, done: () => void): HTMLElement {
  const form = el('form', 'ob-email');
  form.noValidate = true;
  const email = el('input', 'ob-input');
  email.type = 'email';
  email.name = 'email';
  email.autocomplete = 'email';
  email.placeholder = 'Адрес почты';
  email.setAttribute('aria-label', 'Адрес почты');
  const send = button('ob-btn ob-primary ob-send', 'Получить код');
  send.type = 'submit';
  const codeRow = el('div', 'ob-code-row');
  codeRow.hidden = true;
  const code = el('input', 'ob-input ob-code');
  code.inputMode = 'numeric';
  code.autocomplete = 'one-time-code';
  code.maxLength = 6;
  code.placeholder = 'Код из письма';
  code.setAttribute('aria-label', 'Код из письма');
  const enter = button('ob-btn ob-primary ob-verify', 'Войти');
  const hint = el('div', 'ob-dev-hint');
  hint.hidden = true;
  codeRow.append(code, enter);
  form.append(email, send, codeRow, hint);

  let sentTo = '';
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (!codeRow.hidden && code.value.trim()) { void verify(); return; }
    void request();
  });
  enter.addEventListener('click', () => { void verify(); });

  async function request(): Promise<void> {
    const addr = email.value.trim();
    if (!addr) { say(authErrorText('bad-email'), 'error'); email.focus(); return; }
    send.disabled = true;
    try {
      const r = await startEmail(addr);
      sentTo = addr;
      codeRow.hidden = false;
      send.querySelector('.ob-label')!.textContent = 'Отправить ещё раз';
      say(`Код отправлен на ${addr}. Он действует 10 минут.`, 'info');
      if (r.devCode) {
        hint.hidden = false;
        hint.textContent = `Режим разработки: код ${r.devCode}`;
      }
      code.focus();
    } catch (e) {
      say(authErrorText(e instanceof AuthError ? e.code : 'auth-failed'), 'error');
    } finally { send.disabled = false; }
  }

  async function verify(): Promise<void> {
    enter.disabled = true;
    try {
      await verifyEmail(sentTo || email.value.trim(), code.value, mode);
      done();
    } catch (e) {
      say(authErrorText(e instanceof AuthError ? e.code : 'auth-failed'), 'error');
      code.select();
    } finally { enter.disabled = false; }
  }
  return form;
}

/** Нажали способ входа: проверки (облако, платформа, сервер), затем почта — форма, остальные — переход. */
export async function chooseProvider(p: Provider, mode: AuthMode, resume: () => AuthResume, say: (t: string, k?: 'error' | 'info') => void, showEmail: () => void): Promise<void> {
  if (!getApi()) { say(authErrorText('no-cloud'), 'error'); return; }
  if (p !== 'email' && !canRedirectAuth()) { say(authErrorText('native'), 'error'); return; }
  const providers = await authProviders();
  if (!providers) { say(authErrorText('network'), 'error'); return; }
  if (!providers[p]) { say(authErrorText(p === 'email' ? 'email-disabled' : 'provider-disabled'), 'error'); return; }
  if (p === 'email') { showEmail(); return; }
  try {
    await startRedirect(p, mode, resume());
  } catch (e) {
    say(authErrorText(e instanceof AuthError ? e.code : 'auth-failed'), 'error');
  }
}

export function openOnboarding(opts: OnboardingOptions = {}): void {
  if (current) return;
  const resume = opts.resume ?? null;
  const subscriptionLogin = opts.subscriptionLogin ?? resume?.subscriptionLogin ?? false;
  const firstDraftKey = onboardingDraftKey();
  const draft = subscriptionLogin ? null : readOnboardingDraft(firstDraftKey);
  const placeholder = resume?.placeholder || draft?.placeholder || randomFunnyName();
  const entitled = cursorEntitled();
  let choice: CursorChoice = initialChoice(resume?.cursorId ?? draft?.cursorId ?? getProfile().cursorId ?? DEFAULT_CURSOR_ID, entitled);
  let avatarValue: string | null = resume?.avatar !== undefined ? cleanAvatar(resume.avatar) ?? null : draft ? draft.avatar : getProfile().avatar;
  const subjects = new Set((resume?.subjects ?? draft?.subjects ?? []).filter(id => SUBJECTS.some(subject => subject.id === id)));
  let avatarChanged = false;
  let avatarLoading = false;
  let returning = false;
  let switching = false;
  let openingProject = false;
  let finished = false;
  let finishIntro: (() => void) | undefined;
  /** Что запомнить перед переходом к провайдеру входа. */
  const resumeNow = (): AuthResume => ({ where: 'onboarding', subscriptionLogin, name: nameInput.value, cursorId: choice.saved, placeholder, avatar: avatarValue, subjects: [...subjects] });
  let step: Step = 1;

  const root = el('div');
  root.id = 'onboarding';
  if (reduceMotion() || !motionEnabled()) root.classList.add('ob-instant');
  if (subscriptionLogin) root.classList.add('ob-no-entry');
  const win = el('div', 'ob-window');
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-modal', 'true');
  win.setAttribute('aria-label', 'Знакомство с Abax');
  win.tabIndex = -1;
  const closeBtn = el('button', 'ob-close');
  closeBtn.type = 'button';
  closeBtn.title = 'Закрыть';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.innerHTML = CLOSE_ICON;
  const viewport = el('div', 'ob-viewport');
  const track = el('div', 'ob-track');
  viewport.appendChild(track);
  win.append(closeBtn, viewport);
  root.appendChild(win);

  // ----- шаг 1 -----
  const s1 = el('section', 'ob-step ob-step1');
  s1.dataset.step = '1';
  const logo = el('img', 'ob-logo');
  logo.src = 'logo.svg';
  logo.alt = '';
  const h1 = el('h2', 'ob-title', 'Добро пожаловать в Abax');
  const sub = el('p', 'ob-sub', 'Войдите, чтобы доски были с вами на любом устройстве');
  const providers = el('div', 'ob-providers');
  const msg1 = el('div', 'ob-msg');
  msg1.setAttribute('role', 'alert');
  msg1.hidden = true;
  const say1 = (text: string, kind: 'error' | 'info' = 'error') => { msg1.hidden = false; msg1.textContent = text; msg1.dataset.kind = kind; fitHeight(); };
  // «Почта»: кнопка уступает место пружинному полю адреса, затем — клеткам кода (src/email-login.ts)
  let emailLogin: EmailLogin | null = null;
  for (const p of ['email', 'telegram', 'google'] as const) {
    const b = button(`ob-btn ob-provider ob-${p}`, PROVIDER_NAMES[p], PROVIDER_ICONS[p]);
    b.dataset.provider = p;
    b.addEventListener('click', () => {
      void chooseProvider(p, 'login', resumeNow, say1, () => {
        if (!emailLogin) {
          emailLogin = createEmailLogin({ mode: 'login', onDone: () => go(2), onResize: fitHeight, onStage: setEmailStage });
          msg1.hidden = true;
          b.replaceWith(emailLogin.el);
        }
        emailLogin.focus();
        fitHeight();
      });
    });
    providers.appendChild(b);
  }
  const others = el('div', 'ob-others', 'Другие способы входа');
  providers.insertBefore(others, providers.querySelector('.ob-telegram'));
  const api = getApi();
  if (api && !signedIn()) void authProviders(api).then(available => {
    if (!available?.dev || current?.root !== root || signedIn()) return;
    const testLogin = button('ob-btn ob-provider', 'Войти как тестовый пользователь');
    testLogin.addEventListener('click', async () => {
      if (testLogin.disabled) return;
      testLogin.disabled = true;
      msg1.hidden = true;
      try {
        await loginTestUser(api);
        if (current?.root !== root || step !== 1) return;
        if (!subscriptionLogin) {
          enterStep2();
          opts.onTestLogin?.();
        }
        finish();
      } catch (e) {
        say1(authErrorText(e instanceof AuthError ? e.code : 'auth-failed'), 'error');
      } finally {
        testLogin.disabled = false;
      }
    });
    providers.appendChild(testLogin);
    fitHeight();
  });
  const or = el('div', 'ob-or', 'или');
  const skip = button('ob-btn ob-skip', 'Продолжить без входа');
  skip.addEventListener('click', () => go(2));
  const skipRow = el('div', 'ob-skip-row');
  const skipHelp = button('ob-btn ob-skip-help', '', ICONS.help);
  skipHelp.setAttribute('aria-label', 'Что значит продолжить без входа');
  skipHelp.addEventListener('click', () => showToast(NO_LOGIN_NOTE));
  skipRow.append(skip, skipHelp);
  const note = el('p', 'ob-note');
  note.append('Продолжая, вы принимаете ', publicInfoLink('terms', 'условия использования Abax'),
    '. О том, как мы обрабатываем персональные данные, читайте в ',
    publicInfoLink('privacy', 'Политике конфиденциальности'), '.');
  s1.append(logo, h1, sub, providers, msg1, or, skipRow, note);

  // ----- шаг 2 -----
  const s2 = el('section', 'ob-step ob-step2');
  s2.dataset.step = '2';
  const backBtn = el('button', 'ob-back');
  backBtn.type = 'button';
  backBtn.title = 'Назад';
  backBtn.setAttribute('aria-label', 'Назад');
  backBtn.innerHTML = BACK_CHEVRON_ICON;
  backBtn.addEventListener('click', () => go(1));
  const h2 = el('h2', 'ob-title', 'Как вас зовут?');
  // шапка шага: кнопка «Назад» слева, заголовок по центру на той же линии
  const head = el('div', 'ob-head');
  head.append(backBtn, h2);
  const nameLabel = el('label', 'ob-field');
  const nameCaption = el('span', 'ob-caption', 'Введите имя');
  const nameHint = el('span', 'ob-hint', 'Это имя увидят участники совместной работы');
  // без maxLength: лишнее не блокируется, а отрезается и падает буквами (src/letter-limit.ts)
  const nameInput = el('input', 'ob-limit-input ob-name');
  nameInput.type = 'text';
  nameInput.setAttribute('autocomplete', 'nickname');
  nameInput.placeholder = placeholder;
  const nameField = createLetterLimit({ input: nameInput, limit: NAME_LIMIT, near: NAME_NEAR, pileHost: () => root, floorEl: () => win });
  nameField.set(resume?.name ?? draft?.name ?? (subscriptionLogin ? getProfile().name : ''), false);
  nameLabel.append(nameCaption, nameRowWithDice(nameInput, nameField.el), nameHint);
  // аватар слева от имени: по умолчанию буквы, смайл — кнопкой в углу круга, фото — «Установить фото»
  const avatarEditor = createAvatarEditor({
    value: avatarValue,
    name: resolveName(nameInput.value, placeholder),
    cursorId: choice.preview,
    overDialog: true,
    onChange: v => { avatarChanged = true; avatarValue = v; picker.setAvatar(v); saveDraft(); },
  });
  const identity = el('div', 'ob-identity');
  identity.append(avatarEditor.el, nameLabel);
  const cursorCaption = el('div', 'ob-caption', 'Выберите свой курсор');
  const picker: CursorPicker = createCursorPicker({
    choice, entitled, name: resolveName(nameInput.value, placeholder), avatar: avatarValue,
    onChange: c => { choice = c; avatarEditor.setCursor(c.preview); fitHeight(); saveDraft(); },
  });
  const link = el('div', 'ob-link');
  const msg2 = el('div', 'ob-msg');
  msg2.setAttribute('role', 'alert');
  msg2.hidden = true;
  const say2 = (text: string, kind: 'error' | 'info' = 'error') => { msg2.hidden = false; msg2.textContent = text; msg2.dataset.kind = kind; fitHeight(); };
  const done = button('ob-btn ob-primary ob-continue', 'Продолжить');
  done.addEventListener('click', next2);
  s2.append(head, identity, cursorCaption, picker.el, link, msg2, done);

  // ----- шаг 3 -----
  const s3 = el('section', 'ob-step ob-step3');
  s3.dataset.step = '3';
  const subjectHeading = el('h2', 'ob-title', 'Настройте Abax под себя');
  subjectHeading.tabIndex = -1;
  const subjectPrompt = el('p', 'ob-sub', 'В каких предметных областях вы планируете использовать Abax?');
  subjectPrompt.id = 'ob-subject-prompt';
  const subjectList = el('div', 'ob-subject-list');
  subjectList.setAttribute('role', 'group');
  subjectList.setAttribute('aria-labelledby', subjectPrompt.id);
  for (const subject of SUBJECTS) {
    const card = el('label', 'ob-subject');
    const input = el('input', 'ob-subject-input');
    input.type = 'checkbox';
    input.checked = subjects.has(subject.id);
    const title = el('span', 'ob-subject-title', subject.label);
    title.id = 'ob-subject-title-' + subject.id;
    const description = el('span', 'ob-subject-description', subject.description);
    description.id = 'ob-subject-description-' + subject.id;
    input.setAttribute('aria-labelledby', title.id);
    const check = el('span', 'ob-subject-check');
    check.setAttribute('aria-hidden', 'true');
    check.innerHTML = ICON_CHECK;
    const copy = el('span', 'ob-subject-copy');
    copy.append(title, description, check);
    const tools = el('span', 'ob-subject-tools');
    tools.id = 'ob-subject-tools-' + subject.id;
    input.setAttribute('aria-describedby', `${description.id} ${tools.id}`);
    for (const tool of subject.tools) {
      const item = el('span', 'ob-subject-tool');
      const icon = el('span', 'ob-icon');
      icon.innerHTML = subjectToolIcons[tool];
      item.append(icon, PROFESSIONAL_TOOLS[tool].label);
      tools.appendChild(item);
    }
    card.append(input, copy);
    if (subject.id === 'math') card.appendChild(mathPreview());
    card.appendChild(tools);
    subjectList.appendChild(card);
    input.addEventListener('change', () => {
      if (input.checked) subjects.add(subject.id);
      else subjects.delete(subject.id);
      syncSubjectActions();
      saveDraft();
    });
  }
  const withoutTools = 'Продолжить без дополнительных инструментов';
  const keepTools = button('ob-btn ob-primary ob-subject-continue', withoutTools);
  const continueLabel = keepTools.querySelector('.ob-label')!;
  // Длинная подпись задаёт размер кнопки при любом выборе и переносе текста.
  const labelSizer = el('span', 'ob-subject-button-sizer', withoutTools);
  labelSizer.setAttribute('aria-hidden', 'true');
  keepTools.appendChild(labelSizer);
  keepTools.addEventListener('click', next3);
  s3.append(stepHeading(2, subjectHeading), subjectPrompt, subjectList, keepTools,
    el('p', 'ob-hint ob-subject-note', 'Состав инструментов можно изменить позже в боковой панели «Инструменты».'));
  syncSubjectActions();

  function syncSubjectActions(): void {
    continueLabel.textContent = subjects.size ? 'Продолжить' : withoutTools;
  }

  // ----- шаг 4 (заполняется при переходе: стартовый проект мог смениться) -----
  const s4 = el('section', 'ob-step ob-step4');
  s4.dataset.step = '4';
  let projectStep: FirstProjectStep | null = null;
  let projectForm: ProjectForm | null = null;
  const steps = [s1, s2, s3, s4];
  track.append(...steps);

  function stepHeading(previous: Step, heading: HTMLElement): HTMLElement {
    const back = button('ob-back', '', BACK_CHEVRON_ICON);
    back.title = 'Назад';
    back.setAttribute('aria-label', 'Назад');
    back.addEventListener('click', () => go(previous));
    const sectionHead = el('div', 'ob-head');
    sectionHead.append(back, heading);
    return sectionHead;
  }

  function saveDraft(): void {
    if (subscriptionLogin || returning) return;
    const key = onboardingDraftKey();
    if (key !== firstDraftKey) writeOnboardingDraft(firstDraftKey, null);
    writeOnboardingDraft(key, {
      step, name: nameInput.value, placeholder, cursorId: choice.saved, avatar: avatarValue,
      subjects: [...subjects], project: projectForm?.draftValues() ?? draft?.project,
    });
  }

  const showName = () => {
    const n = resolveName(nameInput.value, placeholder);
    picker.setName(n);
    avatarEditor.setName(n);
  };
  nameInput.addEventListener('input', () => { showName(); saveDraft(); });
  nameInput.addEventListener('keydown', e => {
    if (e.key === 'Tab') {
      const fill = tabFill(nameInput.value, nameInput.placeholder, e.shiftKey);
      if (fill !== null) {
        e.preventDefault();
        nameField.set(fill);
        nameInput.setSelectionRange(fill.length, fill.length);
        showName();
        saveDraft();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      next2();
    }
  });

  /** Блок «Привязать ещё способ входа» — только вошедшему и только непривязанные способы. */
  function renderLink(): void {
    link.textContent = '';
    const me = account();
    if (!signedIn() || !me) { link.hidden = true; return; }
    const missing = (['email', 'telegram', 'google'] as const).filter(p => !(p === 'email' ? me.user.email : me.user[p]));
    link.hidden = missing.length === 0;
    if (link.hidden) return;
    link.appendChild(el('div', 'ob-link-title', 'Привязать ещё способ входа'));
    const row = el('div', 'ob-link-row');
    const form = el('div', 'ob-email-host');
    for (const p of missing) {
      const b = button(`ob-btn ob-chip ob-${p}`, PROVIDER_NAMES[p], PROVIDER_ICONS[p]);
      b.dataset.provider = p;
      b.addEventListener('click', () => {
        void chooseProvider(p, 'link', resumeNow, say2, () => {
          if (!form.firstChild) {
            const login = createEmailLogin({ mode: 'link', onDone: () => { renderLink(); say2('Почта привязана', 'info'); }, onResize: fitHeight });
            b.hidden = true;
            form.appendChild(login.el);
          }
          form.querySelector<HTMLInputElement>('input')?.focus();
          fitHeight();
        });
      });
      row.appendChild(b);
    }
    link.append(row, form, el('p', 'ob-link-note', 'Это можно сделать в любой момент в Настройках, раздел «Профиль»'));
  }

  function showAccount(name: string, owner: string): void {
    returning = true;
    const title = el('h2', 'ob-title', 'Вы вошли как ' + name);
    const user = account()!.user;
    const avatar = createUserAvatar({
      name, avatar: user.avatar, cursorId: user.cursorId, status: 'online', bg: 'var(--accent-soft)', fg: 'var(--fg)',
    }, 'ob-account-avatar');
    avatar.inert = true;
    avatar.disabled = true;
    const change = button('ob-btn ob-switch', 'Это не вы? Войти заново');
    const summary = el('div', 'ob-summary', 'Загружаем проекты…');
    summary.setAttribute('role', 'status');
    done.textContent = 'Начать работу';
    s2.replaceChildren(avatar, title, change, summary, link, msg2, done);
    s2.classList.add('ob-returning');
    renderLink();
    if (opts.error) say2(authErrorText(opts.error));
    change.addEventListener('click', async () => {
      if (switching || openingProject) return;
      switching = true;
      s2.inert = true;
      closeBtn.disabled = true;
      try {
        await logout();
        if (current?.root !== root) return;
        close(false);
        openOnboarding({ ...opts, subscriptionLogin, step: 1, resume: null, error: null });
      } catch {
        switching = false;
        s2.inert = false;
        closeBtn.disabled = false;
        say2(authErrorText('network'));
      }
    });
    const open = opts.openRecentProject;
    async function selectProject(id: string): Promise<void> {
      if (!open || switching || openingProject || account()?.user.id !== owner) return;
      openingProject = true;
      s2.inert = true;
      closeBtn.disabled = true;
      say2('Открываем проект…', 'info');
      let opened = false;
      try {
        opened = await open(id);
      } catch {
        // При сетевой ошибке оставляем список для повторной попытки.
      } finally {
        openingProject = false;
        s2.inert = false;
        closeBtn.disabled = false;
      }
      if (opened) finish();
      else say2('Не удалось открыть проект. Попробуйте ещё раз.');
    }

    void api?.request<{ projects: ProjectMeta[] }>('GET', '/api/projects').then(({ projects }) => {
      if (!summary.isConnected || account()?.user.id !== owner) return;
      summary.textContent = projects.length ? 'Мои проекты в облаке: ' + projects.length : 'У вас пока нет проектов в облаке';
      for (const project of projects.slice(0, 3)) {
        const row = el('button', 'project-card project-row');
        row.type = 'button';
        row.dataset.project = project.id;
        row.disabled = !open;
        const icon = el('span', 'project-icon row');
        icon.setAttribute('aria-hidden', 'true');
        if (typeof project.icon === 'string' && project.icon) paintIcon(icon, project.icon);
        else icon.innerHTML = ICONS.folder;
        const main = el('span', 'project-main');
        const label = el('span', 'project-name', project.name || 'Без названия');
        label.title = label.textContent ?? '';
        main.append(label, el('span', 'project-info', `${pagesLabel(project.pageCount)} · изменён ${dayLabel(project.updatedAt)}`));
        row.append(icon, main);
        row.addEventListener('click', () => void selectProject(project.id));
        summary.append(row);
      }
      fitHeight();
    }).catch(() => {
      summary.textContent = 'Не удалось загрузить список проектов';
      fitHeight();
    });
  }

  function enterStep2(): void {
    const user = account()?.user;
    if (user?.onboardingComplete && !user.isAnonymous) {
      showAccount(accountName(account()) || user.email || 'Гость', user.id);
      return;
    }
    // вошли — имя аккаунта (если оно есть и поле ещё пустое)
    const fromAccount = accountName(account());
    if (fromAccount && !nameInput.value.trim()) nameField.set(fromAccount);
    // вошли — и аватар аккаунта, если свой ещё не выбран
    const accountAvatar = signedIn() ? cleanAvatar(account()?.user.avatar ?? null) ?? null : null;
    if (accountAvatar && avatarValue === null) {
      avatarValue = accountAvatar;
      avatarEditor.setValue(accountAvatar);
      picker.setAvatar(accountAvatar);
    }
    if (!accountAvatar && avatarValue === null && !avatarChanged && !avatarLoading && signedIn() && account()?.user.avatarUrl) {
      avatarLoading = true;
      const accountId = account()?.user.id;
      void providerAvatar().then(photo => {
        if (!photo || avatarChanged || avatarValue !== null || account()?.user.id !== accountId) return;
        if (finished) {
          if (getProfile().avatar === null) { setProfile({ avatar: photo }); void pushProfile(); }
          return;
        }
        if (!root.isConnected) return;
        avatarValue = photo;
        avatarEditor.setValue(photo);
        picker.setAvatar(photo);
        saveDraft();
      });
    }
    h2.textContent = signedIn() ? 'Вы вошли. Как вас называть?' : 'Как вас зовут?';
    showName();
    renderLink();
  }

  /** Фокус шага 1: поле почты, если его уже открыли, иначе первая кнопка входа. */
  function focusStep1(): void {
    if (emailLogin) emailLogin.focus();
    else s1.querySelector<HTMLElement>('.ob-provider')?.focus({ preventScroll: true });
  }

  /** Вход по почте перешёл к коду (или вернулся к адресу): Telegram и Google встают в одну линию
   *  под подписью «Другие способы входа» (или обратно в столбик); всё ниже съезжает на пружинах. */
  function setEmailStage(st: EmailStage): void {
    const moving = [...providers.querySelectorAll<HTMLElement>('.ob-telegram, .ob-google'), msg1, or, skipRow, note];
    springLayout(moving, () => providers.classList.toggle('ob-stage-code', st === 'code'));
    fitHeight();
  }

  /** Настройка предметов нужна при первом выборе. */
  function next2(): void {
    if (returning || subscriptionLogin) finish();
    else if (professionalPreferences()) next3();
    else go(3);
  }

  function next3(): void {
    go(4);
  }

  /** Подсказки берутся из текущего стартового проекта, введённые данные сохраняются. */
  function buildProjectStep(p: FirstProjectStep): void {
    const previous = projectForm?.draftValues() ?? draft?.project;
    projectForm?.destroy();
    s4.textContent = '';
    const head4 = stepHeading(professionalPreferences() ? 2 : 3, el('h2', 'ob-title', 'Создайте свой первый проект!'));
    projectForm = createProjectForm({
      namePlaceholder: p.namePlaceholder, pagePlaceholder: p.pagePlaceholder,
      name: previous?.name, page: previous?.page, icon: previous ? previous.icon : p.icon,
      planNote: p.planNote, pagesNote: true,
      pileHost: () => root, floorEl: () => win, onEnter: createProject, onChange: saveDraft,
    });
    const create = button('ob-btn ob-primary ob-create', 'Создать');
    create.addEventListener('click', createProject);
    s4.append(head4, projectForm.el, create);
  }

  function createProject(): void {
    const values = projectForm?.values();
    if (projectStep && values) projectStep.apply(values);
    finish();
  }

  const stepEl = (n: Step): HTMLElement => steps[n - 1];

  let fitTimer = 0;
  /** Высота окна по активному шагу; now — высота меняется покадрово, ставим её без CSS-перехода. */
  function fitHeight(now = false): void {
    const active = stepEl(step);
    if (now) {
      viewport.style.transition = 'none';
      clearTimeout(fitTimer);
      fitTimer = window.setTimeout(() => { viewport.style.transition = ''; }, 120);
    }
    viewport.style.height = `${active.scrollHeight}px`;
  }

  function onResize(): void {
    finishIntro?.();
    fitHeight();
  }

  function go(next: Step): void {
    if (next === 2 && step === 1) enterStep2();
    if (next === 4) {
      projectStep = opts.project?.() ?? null;
      if (!projectStep) { finish(); return; }
      buildProjectStep(projectStep);
    }
    step = next;
    root.dataset.step = String(next);
    track.style.transform = next === 1 ? 'translateX(0)' : `translateX(-${100 * (next - 1) / steps.length}%)`;
    for (const n of [1, 2, 3, 4] as const) {
      stepEl(n).toggleAttribute('inert', next !== n);
      stepEl(n).setAttribute('aria-hidden', next !== n ? 'true' : 'false');
    }
    fitHeight();
    if (next === 4) projectForm?.focus();
    else if (next === 3) subjectHeading.focus({ preventScroll: true });
    else if (next === 2) (returning ? done : nameInput).focus({ preventScroll: true });
    else focusStep1();
    saveDraft();
  }

  function finish(): void {
    if (switching || openingProject) return;
    if (returning) {
      writeOnboardingDraft(onboardingDraftKey(), null);
      acceptAccountProfile();
      close();
      return;
    }
    if (subscriptionLogin && step === 1) { close(); return; }
    finished = true;
    const name = resolveName(nameInput.value, placeholder);
    if (!subscriptionLogin) {
      if (!professionalPreferences()) saveProfessionalPreferences(preferencesForSubjects([...subjects]));
      writeOnboardingDraft(firstDraftKey, null);
      writeOnboardingDraft(onboardingDraftKey(), null);
    }
    setProfile({ name, cursorId: choice.saved, avatar: avatarValue, onboarded: true });
    if (getApi()) void pushProfile(getApi(), true);
    close();
  }

  // Клавиши внутри окна: сначала обработчики полей (Tab-подстановка, Enter), затем здесь — Esc и Tab по кругу;
  // дальше окна (к доске) клавиши не уходят.
  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      finish();
    } else if (e.key === 'Tab' && !e.defaultPrevented) {
      trapFocus(e);
    }
    e.stopPropagation();
  }

  /** Клавиша пришла не из окна (фокус где-то снаружи): доске её не отдаём, фокус возвращаем в окно. */
  function onOutsideKey(e: KeyboardEvent): void {
    if (e.target instanceof Node && root.contains(e.target)) return;
    // окно поверх знакомства (выбор смайла, обрезка фото) разбирает свои клавиши само
    if (e.target instanceof Element && e.target.closest('[data-own-keys]')) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); finish(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (step === 4) projectForm?.focus();
      else if (step === 3) subjectHeading.focus();
      else if (step === 2) (returning ? done : nameInput).focus();
      else focusStep1();
    }
  }

  function trapFocus(e: KeyboardEvent): void {
    const active = stepEl(step);
    const items = [closeBtn, ...active.querySelectorAll<HTMLElement>('button, input, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter(x => !(x as HTMLButtonElement).disabled && !x.closest('[hidden]'));
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const cur = document.activeElement;
    if (!win.contains(cur)) { e.preventDefault(); first.focus(); }
    else if (cur === win) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
  }

  function close(completed = true): void {
    if (current?.root !== root) return;
    current = null;
    nameField.destroy();
    projectForm?.destroy();
    picker.dispose();
    avatarEditor.dispose();
    window.removeEventListener('keydown', onOutsideKey, true);
    window.removeEventListener('resize', onResize);
    root.remove();
    finishIntro?.();
    if (completed) opts.onDone?.();
  }

  closeBtn.addEventListener('click', finish);
  root.addEventListener('keydown', onKey);
  window.addEventListener('keydown', onOutsideKey, true);
  window.addEventListener('resize', onResize);
  document.body.appendChild(root);
  current = { root, close, step: () => step, go };
  // первый шаг всегда — способы входа; после возврата от провайдера — сразу второй
  root.dataset.step = '1';
  for (const sx of [s2, s3, s4]) {
    sx.setAttribute('inert', '');
    sx.setAttribute('aria-hidden', 'true');
  }
  if (opts.error && opts.step !== 2) say1(authErrorText(opts.error), 'error');
  let initialStep = opts.step ?? draft?.step ?? 1;
  if (!opts.step && signedIn() && !subscriptionLogin && (account()?.user.onboardingComplete || initialStep === 1)) {
    initialStep = 2;
  }
  if (initialStep > 1) {
    // без анимации: окно только что появилось
    root.classList.add('ob-no-anim');
    if (initialStep > 2) enterStep2();
    go(initialStep);
    requestAnimationFrame(() => root.classList.remove('ob-no-anim'));
  } else {
    fitHeight();
    // фокус на само окно, а не на кнопку «Почта»: без синей рамки на старте; Tab — по кнопкам как обычно
    const focusWin = () => win.focus({ preventScroll: true });
    if (!subscriptionLogin && introEnabled() && win.scrollHeight <= win.clientHeight) {
      // Заставка рассчитана на окно без прокрутки. В низком окне сразу показываем форму.
      const rest = [closeBtn, sub, providers, msg1, or, skipRow, note];
      for (const e of rest) e.classList.add('ob-rest');
      finishIntro = playIntro({ root, win, logo, title: h1, rest, onReveal: () => {
        finishIntro = undefined;
        focusWin();
      } });
    } else focusWin();
  }
}

/** Для тестов: закрыть окно без сохранения. */
export function closeOnboardingForTests(): void {
  current?.close();
  current = null;
}
