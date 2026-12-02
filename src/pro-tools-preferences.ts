import { cleanProfessionalPreferences, type ProfessionalPreferences } from '../shared/pro-tools';
import type { ApiClient, MeResponse } from './api-client';

interface Saved {
  preferences: ProfessionalPreferences;
  pending: boolean;
}

const key = 'doska.professional-tools';
const ownerKey = key + '.owner';
const memory = new Map<string, Saved | null>();
const listeners = new Set<() => void>();

function rememberedOwner(): string | null {
  try {
    return localStorage.getItem(ownerKey);
  } catch {
    return null;
  }
}

function read(owner: string | null): Saved | null {
  const id = owner ?? '';
  if (memory.has(id)) return memory.get(id) ?? null;
  try {
    const saved = JSON.parse(localStorage.getItem(key + '.' + id) ?? 'null') as Saved | null;
    const preferences = cleanProfessionalPreferences(saved?.preferences);
    return preferences ? { preferences, pending: saved?.pending === true } : null;
  } catch {
    return memory.get(id) ?? null;
  }
}

function write(owner: string | null, saved: Saved | null): void {
  const id = owner ?? '';
  try {
    if (saved) localStorage.setItem(key + '.' + id, JSON.stringify(saved));
    else localStorage.removeItem(key + '.' + id);
    memory.delete(id);
  } catch {
    memory.set(id, saved);
  }
}

let owner = rememberedOwner();
let api: ApiClient | null = null;
let supported = false;
let sending = false;
let sendAgain = false;
let refreshPending = false;
let generation = 0;

export function professionalOwner(): string | null {
  return owner;
}

export function professionalPreferences(): ProfessionalPreferences | null {
  return read(owner)?.preferences ?? (owner && supported ? (read(null)?.preferences ?? null) : null);
}

export function onProfessionalPreferencesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function saveProfessionalPreferences(preferences: ProfessionalPreferences): void {
  generation++;
  write(owner, { preferences, pending: owner !== null });
  notify();
  void send();
}

export function applyProfessionalAccount(me: MeResponse | null, client: ApiClient | null): void {
  const previous = owner;
  const oldPreferences = professionalPreferences();
  owner = me && !me.user.isAnonymous ? me.user.id : null;
  api = client;
  supported = owner !== null && me?.user.professionalTools !== undefined;
  try {
    if (owner) localStorage.setItem(ownerKey, owner);
    else localStorage.removeItem(ownerKey);
  } catch {
    // Подтверждённый аккаунт остаётся известен до перезагрузки.
  }

  if (owner && supported && !read(owner)?.pending) {
    const remote = cleanProfessionalPreferences(me?.user.professionalTools);
    write(owner, remote ? { preferences: remote, pending: false } : null);
  }
  if (previous !== owner || JSON.stringify(oldPreferences) !== JSON.stringify(professionalPreferences())) notify();
  void send();
}

async function send(): Promise<void> {
  if (sending) {
    sendAgain = true;
    return;
  }
  if (!api || !supported || !owner) return;

  const accountId = owner;
  const started = generation;
  const local = read(accountId);
  const guest = read(null);
  const seed = local === null && guest !== null;
  const candidate = seed ? guest : local;
  if (!candidate || (!seed && !candidate.pending)) return;

  sending = true;
  try {
    const updated = await api.request<MeResponse>('PATCH', '/api/me', {
      professionalTools: candidate.preferences,
      professionalToolsOwner: accountId,
      professionalToolsIfUnset: seed,
    });
    const preferences = cleanProfessionalPreferences(updated.user.professionalTools);
    const unchanged = seed ? read(accountId) === null : generation === started;
    if (updated.user.id === accountId && preferences && unchanged) {
      write(accountId, { preferences, pending: false });
      if (owner === accountId) notify();
    }
  } catch {
    // Повтор при восстановлении сети, возврате в приложение или следующем изменении.
  } finally {
    sending = false;
    if (sendAgain) {
      sendAgain = false;
      void send();
    }
  }
}

export async function refreshProfessionalPreferences(): Promise<void> {
  if (!api || !owner || refreshPending) return;
  if (read(owner)?.pending) {
    await send();
    return;
  }
  if (sending) return;

  const started = generation;
  const accountId = owner;
  refreshPending = true;
  try {
    const me = await api.me();
    if (owner === accountId && me.user.id === accountId && generation === started && !sending) {
      applyProfessionalAccount(me, api);
    }
  } catch {
    // Продолжает действовать локальная копия.
  } finally {
    refreshPending = false;
  }
}
