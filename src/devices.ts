import { ApiError, currentSession, getApi, saveSession, type MeResponse } from './api-client';
import { account, setAccount, signedIn, syncAccount, acceptAccountProfile } from './profile-sync';
import { clearServerPlan } from './plan';
import { deviceQr } from './device-qr';

export const DEVICES_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M11 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v2M9 17v4M5 21h7"/><rect x="14" y="10" width="8" height="12" rx="1.6"/><path d="M17.5 19h1"/></svg>';
const qrIcon =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 13v4h4v4m-5 0h2m2-7h4v3m0 2v3"/></svg>';
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}
function btn(text: string, click: () => void, cls = '') {
  const b = el('button', text, 'ob-btn ' + cls);
  b.type = 'button';
  b.onclick = click;
  return b;
}
function modal(title: string) {
  const d = el('dialog', '', 'device-dialog');
  d.dataset.ownKeys = '';
  d.setAttribute('aria-label', title);
  const body = el('div', '', 'device-body');
  d.append(el('h2', title, 'ob-title'), body);
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
  return { d, body };
}
function errorText(e: unknown) {
  if (e instanceof ApiError) {
    if (e.code === 'merge-same') return 'Это тот же аккаунт. Откройте код на устройстве с другим профилем.';
    if (e.code === 'merge-expired') return 'Проверка устарела. Начните объединение заново.';
    if (e.status === 410) return 'Код устарел или уже использован. Получите новый код на другом устройстве.';
    if (e.status === 429) return 'Слишком много попыток. Попробуйте позже.';
    if (e.status === 409) return 'На этом устройстве уже выполнен вход.';
    if (e.status === 403 || e.status === 401) return 'Войдите в аккаунт и попробуйте снова.';
  }
  return 'Нет связи с сервером. Проверьте подключение и повторите попытку.';
}
type Ticket = { key: string; proof: string; number: string; check: string; ttl: number };
export function qrButton(done: () => void, compact = false, merge?: string) {
  const b = btn(
    merge ? 'Объединить по QR-коду' : compact ? 'QR-код' : 'Войти по QR-коду',
    () => {
      const api = getApi();
      if (!api) return;
      const { d, body } = modal(merge ? 'Объединение по QR-коду' : 'Вход по QR-коду');
      const cancel = btn('Отмена', () => d.close());
      d.append(cancel);
      let ticket: Ticket | undefined,
        timer = 0;
      function stop() {
        window.clearTimeout(timer);
        if (ticket)
          void api!.request('POST', '/api/auth/qr/cancel', { key: ticket.key, proof: ticket.proof }).catch(() => {});
        ticket = undefined;
      }
      d.addEventListener('close', stop);
      function retry(text: string) {
        stop();
        body.replaceChildren(el('p', text), btn('Получить новый код', start, 'ob-primary'));
      }
      async function start() {
        body.replaceChildren(el('p', 'Создаём код…'));
        try {
          const t = await api!.request<Ticket>('POST', '/api/auth/qr/start', { merge });
          ticket = t;
          if (!d.open) {
            stop();
            return;
          }
          const qr = /^https?:$/.test(location.protocol)
            ? deviceQr(location.origin + '/?route=board#device=' + t.key)
            : null;
          const clock = el('small');
          const until = Date.now() + t.ttl * 1000;
          body.replaceChildren();
          if (merge)
            body.append(
              el(
                'p',
                'Отсканируйте код на устройстве, где открыт второй аккаунт Abax. Затем выберите профиль на этом экране.',
              ),
            );
          else if (qr)
            body.append(el('p', 'Откройте камеру телефона, на котором вы вошли в Abax, и отсканируйте код.'));
          if (qr) body.append(qr);
          body.append(el('strong', 'Код сверки · ' + t.check, 'device-check'), clock);
          const manual = el('details');
          manual.open = !qr;
          manual.append(
            el('summary', 'Ввести код вручную'),
            el('p', 'На другом устройстве откройте «Настройки», затем «Устройства» и нажмите «Подключить устройство».'),
            el('strong', t.number.slice(0, 4) + ' ' + t.number.slice(4), 'device-number'),
          );
          body.append(manual);
          async function poll() {
            if (!d.open || ticket !== t) return;
            const left = Math.ceil((until - Date.now()) / 1000);
            if (left <= 0) {
              retry('Срок действия кода истёк.');
              return;
            }
            clock.textContent = 'Действует ещё ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
            try {
              const r = await api!.request<{ verified?: boolean; denied?: boolean; token?: string } & MeResponse>(
                'POST',
                '/api/auth/qr/poll',
                { key: t.key, proof: t.proof },
              );
              if (!d.open || ticket !== t) return;
              if (r.denied) {
                retry(merge ? 'Объединение отклонено. Оба аккаунта сохранены.' : 'Вход отклонён на другом устройстве.');
                return;
              }
              if (merge && r.verified) {
                ticket = undefined;
                d.close();
                done();
                return;
              }
              if (r.token) {
                ticket = undefined;
                saveSession(r.token);
                setAccount(r, api);
                document.dispatchEvent(new CustomEvent('doska:account-changed'));
                d.close();
                done();
                return;
              }
              timer = window.setTimeout(poll, 1200);
            } catch (e) {
              if (d.open) retry(errorText(e));
            }
          }
          void poll();
        } catch (e) {
          if (d.open) retry(errorText(e));
        }
      }
      void start();
    },
    (compact ? 'ob-chip' : 'ob-provider') + ' device-login',
  );
  const icon = el('span', '', 'ob-icon');
  icon.innerHTML = qrIcon;
  b.prepend(icon);
  return b;
}

export function confirmDevice(key: string, refresh?: () => void) {
  const { d, body } = modal('Подключить устройство');
  const api = getApi();
  const close = btn('Закрыть', () => d.close());
  d.append(close);
  if (!api || !signedIn()) {
    body.append(
      el(
        'p',
        'Откройте ссылку в браузере, где вы уже вошли в Abax, или введите код в разделе «Устройства» на авторизованном устройстве.',
      ),
    );
    return;
  }
  body.append(el('p', 'Проверяем код…'));
  function failure(e: unknown) {
    body.replaceChildren(el('p', errorText(e)));
    close.disabled = false;
    close.textContent = 'Закрыть';
  }
  void api
    .request<{ key: string; device: string; check: string; mergeName?: string }>('POST', '/api/auth/qr/inspect', {
      key,
    })
    .then((info) => {
      if (!d.open) return;
      const merge = info.mergeName !== undefined;
      if (merge) {
        d.querySelector('h2')!.textContent = 'Объединение аккаунтов';
        d.setAttribute('aria-label', 'Объединение аккаунтов');
      }
      const submit = async (allow: boolean) => {
        accept.disabled = reject.disabled = close.disabled = true;
        try {
          await api.request('POST', '/api/auth/qr/' + (allow ? (merge ? 'approve-merge' : 'approve') : 'reject'), {
            key: info.key,
            check: info.check,
          });
          body.replaceChildren(
            el(
              'strong',
              merge
                ? allow
                  ? 'Объединение разрешено'
                  : 'Объединение отклонено'
                : allow
                  ? 'Вход разрешён'
                  : 'Вход отклонён',
            ),
            el(
              'p',
              merge
                ? allow
                  ? 'Завершите выбор профиля на другом устройстве. После объединения вы останетесь в аккаунте на обоих устройствах.'
                  : 'Оба аккаунта сохранены.'
                : allow
                  ? 'Дождитесь открытия профиля на другом устройстве.'
                  : 'Устройство не получило доступ к аккаунту.',
            ),
          );
          close.disabled = false;
          if (allow && merge) d.dataset.mergeApproved = '';
          close.textContent = 'Готово';
          if (allow && refresh) window.setTimeout(refresh, 2000);
        } catch (e) {
          failure(e);
        }
      };
      const accept = btn(merge ? 'Разрешить объединение' : 'Подтвердить вход', () => void submit(true), 'ob-primary');
      const reject = btn('Отклонить', () => void submit(false), 'device-danger');
      close.textContent = 'Отмена';
      body.replaceChildren(
        el('strong', info.device),
        el(
          'p',
          merge
            ? 'Разрешить объединить ваш аккаунт «' +
                account()?.user.displayName +
                '» с «' +
                info.mergeName +
                '»? На другом устройстве увидят ваш профиль и смогут завершить объединение. Все способы входа получат доступ ко всем проектам. Отменить объединение нельзя.'
            : 'Открыть доступ к аккаунту «' + account()?.user.displayName + '» и его проектам?',
        ),
        el('strong', 'Код сверки · ' + info.check, 'device-check'),
        el(
          'p',
          'Сверьте цифры на обоих экранах. Если вы не начинали действие или получили код в сообщении, отклоните запрос.',
        ),
        accept,
        reject,
      );
    })
    .catch(failure);
}
interface Device {
  id: string;
  device: string;
  method: string;
  started: number;
  seen: number;
}
// В неактивной вкладке проверяем доступ только после возвращения.
export function watchDeviceSession(onEnd: () => void, login: () => void) {
  const api = getApi();
  if (!api) return;
  let checking = false;
  async function check() {
    const token = currentSession(),
      id = account()?.user.id;
    if (checking || !token || !signedIn() || document.hidden) return;
    checking = true;
    try {
      const data = await api!.request<{ userId: string; transferred?: boolean }>(
        'GET',
        '/api/devices/status',
        undefined,
        {
          anonymous: true,
          headers: { Authorization: 'Bearer ' + token },
        },
      );
      if (data.userId === id || currentSession() !== token || account()?.user.id !== id) return;
      // Смена аккаунта в другой вкладке не является объединением.
      if (!data.transferred) {
        if (await syncAccount(api)) document.dispatchEvent(new CustomEvent('doska:account-changed'));
        return;
      }
      if ((await syncAccount(api)) && account()?.user.id === data.userId && currentSession() === token) {
        acceptAccountProfile();
        onEnd();
        document.dispatchEvent(new CustomEvent('doska:account-changed'));
        document.querySelector<HTMLDialogElement>('.device-dialog[data-merge-approved]')?.close();
        const { d, body } = modal('Аккаунты объединены');
        body.append(
          el(
            'p',
            'Вы вошли как ' + account()?.user.displayName + '. Проекты обоих профилей доступны в общем аккаунте.',
          ),
          btn('Начать работу', () => d.close(), 'ob-primary'),
        );
      }
      return;
    } catch (e) {
      if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) return;
    } finally {
      checking = false;
    }
    if (token !== currentSession() || id !== account()?.user.id) return;
    saveSession(null);
    clearServerPlan();
    setAccount(null, api);
    onEnd();
    const { d, body } = modal('Сеанс завершён');
    body.append(
      el('p', 'Чтобы снова открыть облачные проекты, войдите в аккаунт. Локальные файлы остались на устройстве.'),
      btn(
        'Войти снова',
        () => {
          d.close();
          login();
        },
        'ob-primary',
      ),
      btn('Закрыть', () => d.close()),
    );
  }
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  window.setInterval(check, 15000);
}

export function renderDevices(host: HTMLElement, login: () => void) {
  const api = getApi();
  const root = el('div', '', 'devices');
  host.append(root);
  if (!api || !signedIn()) {
    root.append(
      el('p', 'Войдите в аккаунт, чтобы увидеть свои устройства и управлять доступом.'),
      btn('Войти в аккаунт', login, 'ob-primary'),
    );
    return;
  }
  const current = el('div', '', 'device-group'),
    others = el('div', '', 'device-group'),
    status = el('p');
  status.setAttribute('role', 'status');
  const form = el('form', '', 'device-connect');
  form.hidden = true;
  const number = el('input', '', 'ob-input');
  number.inputMode = 'numeric';
  number.placeholder = '8 цифр';
  number.setAttribute('aria-label', 'Код подключения');
  number.maxLength = 9;
  const check = btn('Продолжить', () => form.requestSubmit());
  form.append(
    el(
      'p',
      'На новом устройстве выберите «Войти по QR-коду», затем «Ввести код вручную». Или отсканируйте QR-код камерой телефона.',
    ),
    number,
    check,
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    const key = number.value.replace(/\s/g, '');
    if (!/^\d{8}$/.test(key)) {
      status.textContent = 'Введите 8 цифр с нового устройства.';
      return;
    }
    status.textContent = '';
    number.value = '';
    form.hidden = true;
    confirmDevice(key, load);
  };
  const connect = btn(
    'Подключить устройство',
    () => {
      form.hidden = !form.hidden;
      if (!form.hidden) number.focus();
    },
    'ob-primary',
  );
  const update = btn('Обновить', load, 'device-refresh');
  const actions = el('div', '', 'device-actions');
  actions.append(connect, update);
  root.append(el('h3', 'Текущее устройство'), current, actions, form, el('h3', 'Другие устройства'), others, status);
  function revoke(device?: Device) {
    const { d, body } = modal(device ? 'Завершить сеанс?' : 'Выйти на всех других устройствах?');
    body.append(
      el('p', device ? device.device + ' · ' + device.method : 'Текущий сеанс останется активным.'),
      el('p', 'Для доступа к облачным проектам потребуется снова войти. Локальные файлы останутся на устройстве.'),
    );
    const yes = btn(
      device ? 'Завершить сеанс' : 'Выйти на остальных',
      async () => {
        yes.disabled = true;
        try {
          await api!.request('POST', '/api/devices/revoke', device ? { id: device.id } : { others: true });
          d.close();
          void load();
        } catch (e) {
          d.close();
          status.textContent = errorText(e);
        }
      },
      'device-danger',
    );
    body.append(
      yes,
      btn('Отмена', () => d.close()),
    );
  }
  function row(dev: Device, self: boolean) {
    const card = el('div', '', 'device-item');
    const icon = el('span', '', 'device-icon');
    icon.innerHTML = DEVICES_ICON;
    const text = el('div');
    const date = (n: number) => new Date(n).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
    text.append(
      el('strong', dev.device),
      el('small', dev.method + ' · Вход ' + date(dev.started)),
      el('small', self ? 'Сейчас на этом устройстве' : 'Активность ' + date(dev.seen)),
    );
    card.append(icon, text);
    if (!self) card.append(btn('Завершить', () => revoke(dev), 'device-danger'));
    return card;
  }
  async function load() {
    if (!root.isConnected || update.disabled) return;
    update.disabled = true;
    status.textContent = '';
    try {
      const data = await api!.request<{ current: string; devices: Device[] }>('GET', '/api/devices');
      const self = data.devices.find((x) => x.id === data.current);
      if (self) current.replaceChildren(row(self, true));
      const rest = data.devices.filter((x) => x.id !== data.current);
      others.replaceChildren(...rest.map((x) => row(x, false)));
      if (!rest.length) others.append(el('p', 'Других активных сеансов нет.'));
      others.append(btn('Выйти на всех других устройствах', () => revoke(), 'device-danger'));
    } catch (e) {
      status.textContent = errorText(e);
    } finally {
      update.disabled = false;
    }
  }
  void Promise.resolve().then(load);
  window.addEventListener('focus', load);
  const timer = window.setInterval(() => {
    if (!document.hidden) void load();
  }, 15000);
  return {
    dispose() {
      window.removeEventListener('focus', load);
      window.clearInterval(timer);
    },
  };
}
