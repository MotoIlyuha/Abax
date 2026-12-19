// Аккаунт на сервере и синхронизация профиля (SPEC_NIGHT4 §8).
// Вошёл и у аккаунта своё имя — имя, курсор и аватар аккаунта переходят на устройство (сервер главнее);
// иначе имя, курсор и аватар устройства уходят на сервер. Дальше каждое изменение профиля — PATCH /api/me.
// Без облака ничего не делает; ошибки сети тихие.

import { ApiError, getApi, type ApiClient, type MeResponse } from './api-client';
import { applyServerPlan } from './plan';
import { getProfile, notifyProfileChanged, onProfileChange, setProfile } from './profile';
import { isCursorId } from './cursors';
import { AVATAR_PHOTO_PX, MAX_AVATAR_PHOTO, cleanAvatar, isAvatarEmoji } from './avatar-value';
import { applyProfessionalAccount } from './pro-tools-preferences';

let current: MeResponse | null = null;
const listeners = new Set<(me: MeResponse | null) => void>();
/** Профиль сейчас переписывается из аккаунта — эту запись обратно на сервер не отправляем. */
let applying = false;

/** Последний ответ сервера о пользователе (null — облака нет или ещё не спрашивали). */
export function account(): MeResponse | null {
  return current;
}

/** Вошёл ли пользователь (есть хоть один способ входа). */
export function signedIn(): boolean {
  return !!current && !current.user.isAnonymous;
}

export function onAccountChange(fn: (me: MeResponse | null) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Запомнить ответ сервера: тариф, аккаунт; профиль — по правилу §8.1. */
export function setAccount(me: MeResponse | null, api: ApiClient | null = getApi()): void {
  if (timer && current?.user.id !== me?.user.id) { clearTimeout(timer); timer = null; }
  current = me;
  applyProfessionalAccount(me, api);
  if (me) {
    applyServerPlan({ plan: me.plan, limitsEnforced: me.limitsEnforced });
    if (!me.user.isAnonymous && (me.user.nameCustom || me.user.onboardingComplete)) {
      // сервер главнее: имя, курсор и аватар аккаунта — на устройство (старый сервер аватар не присылает — свой остаётся)
      applying = true;
      try {
        setProfile({
          name: me.user.displayName,
          ...(isCursorId(me.user.cursorId) ? { cursorId: me.user.cursorId } : {}),
          ...(me.user.avatar !== undefined ? { avatar: cleanAvatar(me.user.avatar) ?? null } : {}),
        });
      } finally { applying = false; }
    } else if (getProfile().onboarded) {
      void pushProfile(api);
    }
  }
  // тариф мог поменяться — действующий курсор тоже
  applying = true;
  try { notifyProfileChanged(); } finally { applying = false; }
  for (const fn of [...listeners]) {
    try { fn(me); } catch (e) { console.error(e); }
  }
}

/** Спросить сервер о пользователе и применить ответ. false — облака нет или сервер недоступен. */
export async function syncAccount(api: ApiClient | null = getApi()): Promise<boolean> {
  if (!api) return false;
  try {
    const previous = current;
    const me = await api.me();
    if (previous !== current) return false;
    setAccount(me, api);
    return true;
  } catch { return false; }
}

/** Привести фото провайдера к формату, общему для профиля и комнаты. */
export async function providerAvatar(api: ApiClient | null): Promise<string | null> {
  if (!api) return null;
  try {
    const { photo } = await api.request<{ photo: string }>('GET', '/api/me/provider-avatar');
    if (isAvatarEmoji(photo)) return photo;
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(photo)) return null;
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

// Вход не ждёт фото. Если за время загрузки аватар выбрали вручную, он имеет приоритет.
export async function importProviderAvatar(api: ApiClient): Promise<string | null> {
  const user = current?.user;
  if (!user?.avatarUrl || user.avatar || user.isAnonymous || getProfile().avatar) return null;
  const photo = await providerAvatar(api);
  if (!photo || current?.user.id !== user.id || current.user.avatar || getProfile().avatar) return null;
  try {
    const saved = await api.request<MeResponse>('PATCH', '/api/me', { avatar: photo, providerAvatarOwner: user.id });
    if (current?.user.id !== user.id || getProfile().avatar || !saved.user.avatar) return null;
    current = { ...current, user: { ...current.user, avatar: saved.user.avatar } };
    applying = true;
    try { setProfile({ avatar: saved.user.avatar }); } finally { applying = false; }
    return saved.user.avatar;
  } catch { return null; }
}

/** Подтверждение входа меняет только локальную отметку о знакомстве. */
export function acceptAccountProfile(): void {
  applying = true;
  try { setProfile({ onboarded: true }); } finally { applying = false; }
}

/** Отправить профиль и при завершении знакомства сохранить его статус тем же запросом. */
export async function pushProfile(api: ApiClient | null = getApi(), complete = false): Promise<void> {
  if (!api) return;
  const accountAtStart = current;
  const p = getProfile();
  const onboardingOwner = complete && signedIn() ? current?.user.id : undefined;
  const body: { onboardingOwner?: string; displayName?: string; cursorId?: string; avatar?: string | null } = { onboardingOwner, cursorId: p.cursorId, avatar: p.avatar };
  if (p.name) body.displayName = p.name;
  const same = current && (!body.displayName || (current.user.nameCustom && current.user.displayName === body.displayName))
    && current.user.cursorId === body.cursorId && (current.user.avatar ?? null) === body.avatar;
  if (same && !onboardingOwner) return;
  try {
    const updated = await api.request<MeResponse>('PATCH', '/api/me', body);
    if (current === accountAtStart) current = updated;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'plan-cursor' && body.displayName) {
      try {
        const updated = await api.request<MeResponse>('PATCH', '/api/me', { onboardingOwner, displayName: body.displayName, avatar: body.avatar });
        if (current === accountAtStart) current = updated;
      } catch { /* тихо */ }
    }
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
let stopWatch: (() => void) | null = null;

/** Следить за профилем: изменения уходят на сервер (с небольшой паузой). Без облака — ничего. */
export function startProfileSync(delayMs = 400, includeNotOnboarded = false): void {
  if (stopWatch || !getApi()) return;
  stopWatch = onProfileChange(() => {
    if (applying || (!includeNotOnboarded && !getProfile().onboarded)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void pushProfile(); }, delayMs);
  });
}

/** Для тестов. */
export function resetProfileSyncForTests(): void {
  current = null;
  applyProfessionalAccount(null, null);
  listeners.clear();
  stopWatch?.();
  stopWatch = null;
  if (timer) clearTimeout(timer);
  timer = null;
}
