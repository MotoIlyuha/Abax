import { qrButton } from './devices';
import { ApiError, getApi, saveSession, type MeResponse } from './api-client';
import { account, acceptAccountProfile, setAccount } from './profile-sync';
import {
  authErrorText,
  authProviders,
  AuthError,
  startEmail,
  startRedirect,
  canRedirectAuth,
  type AuthResume,
  type AuthOutcome,
} from './auth';
import { createUserAvatar } from './avatar';
import { pagesLabel } from './format';
import { PROVIDER_ICONS } from './icons';

interface Profile {
  name: string;
  avatar: string | null;
  methods: string[];
  projects: number;
  pages: number;
  plan: string;
}
interface Comparison {
  profiles: [Profile, Profile];
  plan: string;
  conflict: string;
  keepDevice: boolean;
}
const tariff = (p: string) => (p === 'free' ? 'Бесплатный' : p === 'tutor' ? 'Tutor' : 'Pro');
const names = { google: 'Google', telegram: 'Telegram', email: 'Почта' };
const errors: Record<string, string> = {
  'merge-missing': 'Аккаунт с таким способом входа не найден. Попробуйте другой.',
  'merge-same': 'Вы подтвердили тот же аккаунт. Выберите другой.',
  'merge-wrong': 'Сначала подтвердите текущий аккаунт.',
  'merge-changed': 'Данные изменились. Закройте окно и начните заново.',
  'merge-room': 'Закройте совместные комнаты и повторите попытку через минуту.',
  'merge-expired': 'Проверка устарела. Закройте окно и начните заново.',
};
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}
function button(text: string, run: () => void, cls = '') {
  const b = node('button', text, 'ob-btn ' + cls);
  b.type = 'button';
  b.onclick = run;
  return b;
}
export function mergeButton(resume: () => AuthResume, label = 'Объединить аккаунты') {
  return button(label, () => void openMerge(resume()), 'merge-entry');
}
export function resumeMerge(outcome: AuthOutcome | null) {
  if (!outcome?.resume?.merge) return;
  void openMerge(outcome.resume, outcome.error);
}

async function openMerge(resume: AuthResume, error?: string | null) {
  const api = getApi(),
    me = account()?.user;
  if (!me || me.isAnonymous || !api || document.querySelector('.account-merge')) return;
  const dialog = node('dialog', '', 'account-merge');
  dialog.dataset.ownKeys = '';
  dialog.setAttribute('aria-labelledby', 'merge-title');
  const title = node('h2', 'Объединение аккаунтов', 'ob-title');
  title.id = 'merge-title';
  const body = node('div', '', 'merge-body'),
    message = node('p', '', 'ob-msg');
  message.setAttribute('role', 'alert');
  message.hidden = true;
  const cancel = button('Отмена', () => dialog.close());
  dialog.append(title, body, message, cancel);
  document.body.append(dialog);
  let key = resume.merge?.key,
    stage = resume.merge?.stage ?? 0;
  if (key && !error) stage++;
  let busy = false;
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  dialog.onclose = () => {
    dialog.remove();
    if (key) void api.request('POST', '/api/auth/merge/cancel', { key }).catch(() => {});
  };
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.showModal();
  function say(code: string) {
    message.hidden = false;
    message.textContent = errors[code] ?? authErrorText(code);
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    body.inert = true;
    cancel.disabled = true;
    message.hidden = true;
    try {
      await task();
    } catch (e) {
      say(e instanceof ApiError || e instanceof AuthError ? e.code : 'network');
    } finally {
      busy = false;
      body.inert = false;
      cancel.disabled = false;
    }
  }
  async function screen() {
    if (!api || !me) return;
    body.replaceChildren();
    if (stage === 2) {
      const data = await api.request<Comparison>('POST', '/api/auth/merge/preview', { key });
      body.append(node('p', 'Выберите профиль. Мы сохраним его имя, аватар, курсор и инструменты.'));
      const cards = node('div', '', 'merge-cards');
      let choice = !me.onboardingComplete || data.profiles[1].projects > data.profiles[0].projects ? 1 : 0;
      data.profiles.forEach((profile, i) => {
        const card = node('label');
        const radio = node('input');
        radio.type = 'radio';
        radio.name = 'merge-profile';
        radio.checked = i === choice;
        radio.onchange = () => {
          choice = i;
        };
        const face = createUserAvatar({
          name: profile.name,
          avatar: profile.avatar,
          status: 'online',
          bg: 'var(--accent-soft)',
          fg: 'var(--fg)',
        });
        face.disabled = true;
        face.inert = true;
        const portrait = node('span');
        portrait.append(face);
        card.append(
          radio,
          portrait,
          node('small', i === 0 ? 'Текущий профиль' : 'Другой профиль'),
          node('strong', profile.name),
          node('span', profile.methods.join(' · ')),
          node('span', 'Проектов: ' + profile.projects + ' · ' + pagesLabel(profile.pages)),
          node('span', tariff(profile.plan)),
        );
        cards.append(card);
      });
      body.append(cards);
      if (data.conflict) {
        body.append(node('p', data.conflict, 'merge-warning'));
        return;
      }
      const [x, y] = data.profiles;
      body.append(
        node(
          'strong',
          'Итого проектов: ' +
            (x.projects + y.projects) +
            ' · ' +
            pagesLabel(x.pages + y.pages) +
            ' · ' +
            tariff(data.plan),
        ),
        node(
          'p',
          data.keepDevice
            ? 'На обоих устройствах вы останетесь в общем аккаунте. Остальные сеансы завершатся. Разделить аккаунты обратно нельзя.'
            : 'Все привязанные способы входа откроют общий аккаунт. На других устройствах потребуется войти заново. Разделить аккаунты обратно нельзя.',
        ),
      );
      body.append(
        button(
          'Объединить аккаунты',
          () =>
            void run(async () => {
              const result = await api.request<MeResponse & { token: string }>('POST', '/api/auth/merge/confirm', {
                key,
                choice,
              });
              key = undefined;
              saveSession(result.token);
              setAccount(result, api);
              acceptAccountProfile();
              location.reload();
            }),
          'ob-primary',
        ),
      );
      return;
    }
    const available = await authProviders(api);
    body.append(
      node('strong', stage === 0 ? '1 из 2 · Подтвердите текущий аккаунт' : '2 из 2 · Войдите в другой аккаунт'),
      node(
        'p',
        stage === 0
          ? 'Сейчас вы вошли как ' + me.displayName + '. Подтвердите вход, чтобы сравнить профили.'
          : 'Выберите способ, которым уже пользовались на другом устройстве. До подтверждения объединения оба профиля сохранятся.',
      ),
    );
    const form = node('div', '', 'merge-body');
    const providers = node('div', '', 'merge-methods');
    for (const provider of ['google', 'telegram', 'email'] as const) {
      const linked = !!me[provider];
      if (!available?.[provider] || linked !== (stage === 0) || (provider !== 'email' && !canRedirectAuth())) continue;
      const b = button(
        names[provider],
        () =>
          void run(async () => {
            if (provider !== 'email') {
              await startRedirect(provider, 'link', { ...resume, merge: { key: key!, stage } }, api);
              return;
            }
            const email = node('input', '', 'ob-input');
            email.type = 'email';
            email.placeholder = 'Адрес почты';
            email.setAttribute('aria-label', 'Адрес почты');
            email.value = stage === 0 ? (me.email ?? '') : '';
            const send = button(
              'Получить код',
              () =>
                void run(async () => {
                  const address = email.value.trim();
                  const result = await startEmail(address, api);
                  const code = node('input', '', 'ob-input');
                  code.placeholder = 'Код из письма';
                  code.inputMode = 'numeric';
                  code.autocomplete = 'one-time-code';
                  code.setAttribute('aria-label', 'Код из письма');
                  const verify = button(
                    'Подтвердить',
                    () =>
                      void run(async () => {
                        await api.request('POST', '/api/auth/email/verify', {
                          email: address,
                          code: code.value.trim(),
                          merge: key,
                        });
                        stage++;
                        await screen();
                      }),
                    'ob-primary',
                  );
                  form.replaceChildren(node('span', 'Письмо отправлено на ' + address), code, verify);
                  if (result.devCode) form.append(node('small', 'Код для разработки: ' + result.devCode));
                  code.onkeydown = (e) => {
                    if (e.key === 'Enter') verify.click();
                  };
                  requestAnimationFrame(() => code.focus());
                }),
            );
            form.replaceChildren(email, send);
            email.onkeydown = (e) => {
              if (e.key === 'Enter') send.click();
            };
            requestAnimationFrame(() => email.focus());
          }),
        'ob-' + provider,
      );
      const icon = node('span', '', 'ob-icon');
      icon.innerHTML = PROVIDER_ICONS[provider];
      b.prepend(icon);
      providers.append(b);
    }
    if (stage === 0 && !providers.childElementCount)
      providers.append(node('p', 'Нет доступных способов. Проверьте подключение или откройте Abax в браузере.'));
    body.append(providers, form);
    if (stage === 1 && key)
      body.append(
        qrButton(
          () =>
            void run(async () => {
              stage = 2;
              await screen();
            }),
          false,
          key,
        ),
      );
  }
  await run(async () => {
    if (!key) key = (await api.request<{ key: string }>('POST', '/api/auth/merge/start', {})).key;
    await screen();
    if (error) say(error);
  });
}
