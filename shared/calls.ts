/** Общий контракт и валидаторы подсистемы голосовых и видеозвонков Abax. */

export type CallStatus = 'active' | 'ended';

export type CallAdmissionMode = 'auto' | 'manual';

export type CallAdmissionStatus = 'none' | 'pending' | 'approved' | 'rejected' | 'locked';

export type CallAdmissionDecision = 'approve' | 'reject';

export type CallLifecycleState =
  'idle' | 'waiting' | 'connecting' | 'connected' | 'reconnecting' | 'disconnecting' | 'disconnected' | 'failed';

export type CallKind = 'lab' | 'project';

export type CallParticipantRole = 'host' | 'participant' | 'guest';

export type CallAccessDenialReason =
  'calls-disabled' | 'auth-required' | 'calls-not-allowed' | 'media-not-configured' | 'call-access-denied';

export interface CallFeatureAccess {
  enabled: boolean;
  devMode: boolean;
  mediaConfigured: boolean;
  canCreate: boolean;
  reason?: CallAccessDenialReason;
}

export interface CallConfigResponse extends CallFeatureAccess {
  projectCalls?: boolean;
  maxParticipants: number;
  tokenTtlSec: number;
  maxActivePerHost: number;
}

export interface CallRoomInfo {
  id: string;
  roomName: string;
  kind: CallKind;
  projectId: string | null;
  title: string;
  status: CallStatus;
  maxParticipants: number;
  isHost: boolean;
  admissionMode: CallAdmissionMode;
  entryLocked: boolean;
  createdAt: number;
  endedAt: number | null;
  /** Секретный код подключения к комнате; отдаётся сервером только хосту. */
  joinCode?: string;
}

export interface CallWaitingRequest {
  identity: string;
  displayName: string;
  requestedAt: number;
}

export interface CallRaisedHand {
  identity: string;
  displayName: string;
  raisedAt: number;
}

export interface CallRoomStateResponse {
  call: CallRoomInfo;
  admissionStatus: CallAdmissionStatus;
  raisedHands: CallRaisedHand[];
  /** Запрещено ли текущему участнику поднимать руку в этом звонке. */
  handBlocked?: boolean;
  /** Список участников с запретом поднимать руку; отдаётся сервером только ведущему. */
  handBlockedIdentities?: string[];
  /** Список ожидающих допуска; отдаётся сервером только ведущему. */
  waitingRequests?: CallWaitingRequest[];
}

export interface CallAdmissionRequestResponse {
  status: 'pending' | 'approved';
  callId: string;
  identity: string;
  displayName: string;
  role: CallParticipantRole;
  guestResumeToken?: string;
}

export interface CallCreateResponse {
  call: CallRoomInfo;
  joinUrl: string;
}

export interface CallTokenResponse {
  callId: string;
  roomName: string;
  url: string;
  token: string;
  identity: string;
  displayName: string;
  role: CallParticipantRole;
  expiresAt: number;
  refreshAfterMs: number;
  maxParticipants: number;
  guestResumeToken?: string;
}

export const CALL_TOKEN_TTL_SEC = 600;
export const CALL_TOKEN_MIN_TTL_SEC = 60;
export const CALL_TOKEN_MAX_TTL_SEC = 3600;

export const CALL_DEFAULT_MAX_PARTICIPANTS = 6;
export const CALL_MIN_PARTICIPANTS = 2;
export const CALL_MAX_PARTICIPANTS = 12;

export const CALL_DEFAULT_MAX_ACTIVE_PER_HOST = 3;
export const CALL_TITLE_MAX = 80;
export const CALL_DISPLAY_NAME_MAX = 40;
export const CALL_JOIN_TOKEN_LEN = 24;

const CALL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/;
const JOIN_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const CALL_IDENTITY_RE = /^(?:u:[A-Za-z0-9_-]{1,64}|g:[0-9a-f]{16})$/;

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    out += code < 0x20 || code === 0x7f ? ' ' : input[i];
  }
  return out;
}

export function sanitizeCallTitle(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return stripControlChars(raw).replace(/\s+/g, ' ').trim().slice(0, CALL_TITLE_MAX);
}

export function sanitizeCallDisplayName(raw: unknown, fallback = 'Участник'): string {
  if (typeof raw !== 'string') return fallback;
  const clean = stripControlChars(raw).replace(/\s+/g, ' ').trim().slice(0, CALL_DISPLAY_NAME_MAX);
  return clean || fallback;
}

export function isValidCallId(raw: unknown): raw is string {
  return typeof raw === 'string' && CALL_ID_RE.test(raw);
}

export function isValidJoinToken(raw: unknown): raw is string {
  return typeof raw === 'string' && JOIN_TOKEN_RE.test(raw);
}

export function isValidCallAdmissionMode(raw: unknown): raw is CallAdmissionMode {
  return raw === 'auto' || raw === 'manual';
}

export function isValidCallAdmissionDecision(raw: unknown): raw is CallAdmissionDecision {
  return raw === 'approve' || raw === 'reject';
}

export function isValidCallIdentity(raw: unknown): raw is string {
  return typeof raw === 'string' && CALL_IDENTITY_RE.test(raw);
}

export function clampMaxParticipants(raw: unknown, fallback = CALL_DEFAULT_MAX_PARTICIPANTS): number {
  const base = Number.isInteger(fallback)
    ? Math.min(CALL_MAX_PARTICIPANTS, Math.max(CALL_MIN_PARTICIPANTS, fallback))
    : CALL_DEFAULT_MAX_PARTICIPANTS;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return base;
  const n = Math.trunc(raw);
  return Math.min(CALL_MAX_PARTICIPANTS, Math.max(CALL_MIN_PARTICIPANTS, n));
}

export function clampTokenTtlSec(raw: unknown, fallback = CALL_TOKEN_TTL_SEC): number {
  const base = Number.isInteger(fallback)
    ? Math.min(CALL_TOKEN_MAX_TTL_SEC, Math.max(CALL_TOKEN_MIN_TTL_SEC, fallback))
    : CALL_TOKEN_TTL_SEC;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return base;
  const n = Math.trunc(raw);
  return Math.min(CALL_TOKEN_MAX_TTL_SEC, Math.max(CALL_TOKEN_MIN_TTL_SEC, n));
}
