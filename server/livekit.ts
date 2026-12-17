import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpError } from './router';

export interface LiveKitVideoGrant {
  roomJoin?: boolean;
  room?: string;
  canPublish?: boolean;
  canPublishSources?: Array<'microphone' | 'camera'>;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  roomCreate?: boolean;
  roomList?: boolean;
  roomAdmin?: boolean;
}

export interface SignLiveKitTokenOptions {
  apiKey: string;
  apiSecret: string;
  identity: string;
  nowMs: number;
  ttlSec: number;
  name?: string;
  metadata?: string;
  jti?: string;
  video: LiveKitVideoGrant;
}

export interface LiveKitTokenClaims {
  iss: string;
  sub: string;
  jti: string;
  nbf: number;
  exp: number;
  name?: string;
  metadata?: string;
  video: LiveKitVideoGrant;
}

export interface LiveKitTrackInfo {
  sid: string;
  type?: string | number;
  source?: string | number;
  muted?: boolean;
}

export interface LiveKitParticipantInfo {
  sid?: string;
  identity: string;
  name?: string;
  state?: string | number;
  joinedAt?: number | string;
  tracks?: LiveKitTrackInfo[];
}

export interface LiveKitService {
  createRoom(opts: {
    name: string;
    maxParticipants: number;
    emptyTimeoutSec?: number;
    departureTimeoutSec?: number;
  }): Promise<void>;
  listParticipants(room: string): Promise<LiveKitParticipantInfo[] | null>;
  deleteRoom(room: string): Promise<void>;
  removeParticipant(room: string, identity: string): Promise<void>;
  mutePublishedTrack(room: string, identity: string, trackSid: string, muted: boolean): Promise<boolean>;
}

const b64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Преобразует клиентский ws(s):// адрес LiveKit во внутренний http(s):// для Twirp API. */
export function normalizeLiveKitInternalUrl(clientUrl: string | null, internalUrl?: string | null): string | null {
  const raw = (internalUrl ?? '').trim();
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === 'http:' || u.protocol === 'https:') return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
    } catch {
      return null;
    }
    return null;
  }
  if (!clientUrl) return null;
  try {
    const u = new URL(clientUrl);
    if (u.protocol === 'ws:') u.protocol = 'http:';
    else if (u.protocol === 'wss:') u.protocol = 'https:';
    else if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** Нормализует публичный URL LiveKit для клиента (ws:// или wss://). */
export function normalizeLiveKitClientUrl(rawUrl: string | null | undefined): string | null {
  const raw = (rawUrl ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** Подписывает LiveKit Access Token (JWT HS256) с минимально необходимыми правами. */
export function signLiveKitToken(opts: SignLiveKitTokenOptions): string {
  const nowSec = Math.floor(opts.nowMs / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: LiveKitTokenClaims = {
    iss: opts.apiKey,
    sub: opts.identity,
    jti: opts.jti ?? randomUUID(),
    nbf: nowSec - 5,
    exp: nowSec + Math.max(1, Math.trunc(opts.ttlSec)),
    ...(opts.name ? { name: opts.name } : {}),
    ...(opts.metadata ? { metadata: opts.metadata } : {}),
    video: { ...opts.video },
  };
  const payload = b64url(JSON.stringify(payloadObj));
  const sig = createHmac('sha256', opts.apiSecret).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64url(sig)}`;
}

/** Проверяет подпись и срок действия LiveKit JWT (для серверной валидации и тестов). */
export function verifyLiveKitToken(apiSecret: string, token: string, nowMs: number): LiveKitTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, sigPart] = parts;
  let header: { alg?: unknown };
  let payload: Partial<LiveKitTokenClaims>;
  try {
    header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as { alg?: unknown };
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as Partial<LiveKitTokenClaims>;
  } catch {
    return null;
  }
  if (header.alg !== 'HS256') return null;
  const expected = createHmac('sha256', apiSecret).update(`${headerPart}.${payloadPart}`).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(sigPart, 'base64url');
  } catch {
    return null;
  }
  if (!safeEqual(expected, actual)) return null;
  const nowSec = nowMs / 1000;
  if (typeof payload.iss !== 'string' || typeof payload.sub !== 'string' || typeof payload.exp !== 'number')
    return null;
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec) return null;
  if (payload.exp <= nowSec) return null;
  if (!payload.video || typeof payload.video !== 'object') return null;
  return payload as LiveKitTokenClaims;
}

const TWIRP_TIMEOUT_MS = 5000;

export function createLiveKitService(deps: {
  internalUrl: string;
  apiKey: string;
  apiSecret: string;
  fetch: typeof fetch;
  now: () => number;
}): LiveKitService {
  const baseUrl = deps.internalUrl.replace(/\/+$/, '');

  async function twirp<T>(
    method: string,
    body: Record<string, unknown>,
    grant: LiveKitVideoGrant,
  ): Promise<{ ok: true; data: T } | { ok: false; notFound: boolean }> {
    const token = signLiveKitToken({
      apiKey: deps.apiKey,
      apiSecret: deps.apiSecret,
      identity: 'abax-server',
      nowMs: deps.now(),
      ttlSec: 60,
      video: grant,
    });
    let res: Response;
    try {
      res = await deps.fetch(`${baseUrl}/twirp/livekit.RoomService/${method}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TWIRP_TIMEOUT_MS),
      });
    } catch {
      throw new HttpError(503, 'media-server-unavailable');
    }
    const text = await res.text().catch(() => '');
    let parsed: Record<string, unknown> = {};
    try {
      if (text) parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* не JSON */
    }
    if (!res.ok) {
      if (parsed.code === 'not_found') return { ok: false, notFound: true };
      throw new HttpError(503, 'media-server-unavailable');
    }
    return { ok: true, data: parsed as T };
  }

  return {
    async createRoom({ name, maxParticipants, emptyTimeoutSec = 300, departureTimeoutSec = 20 }) {
      const res = await twirp(
        'CreateRoom',
        {
          name,
          empty_timeout: emptyTimeoutSec,
          departure_timeout: departureTimeoutSec,
          max_participants: maxParticipants,
        },
        { roomCreate: true, room: name },
      );
      if (!res.ok) throw new HttpError(503, 'media-server-unavailable');
    },

    async listParticipants(room) {
      const res = await twirp<{ participants?: LiveKitParticipantInfo[] }>(
        'ListParticipants',
        { room },
        { roomAdmin: true, room },
      );
      if (!res.ok) return null;
      return Array.isArray(res.data.participants) ? res.data.participants : [];
    },

    async deleteRoom(room) {
      await twirp('DeleteRoom', { room }, { roomCreate: true, roomAdmin: true, room });
    },

    async removeParticipant(room, identity) {
      await twirp('RemoveParticipant', { room, identity }, { roomAdmin: true, room });
    },

    async mutePublishedTrack(room, identity, trackSid, muted) {
      const res = await twirp(
        'MutePublishedTrack',
        { room, identity, track_sid: trackSid, muted },
        { roomAdmin: true, room },
      );
      return res.ok;
    },
  };
}
