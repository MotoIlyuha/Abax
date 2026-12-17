import { ApiError } from '../api-client';
import type { CallErrorCode } from './types';

export class CallError extends Error {
  constructor(
    readonly code: CallErrorCode,
    message: string,
    readonly recoverable: boolean = false,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'CallError';
  }
}

const CODE_MESSAGES: Record<CallErrorCode, { message: string; recoverable: boolean }> = {
  'calls-disabled': {
    message: 'Экспериментальные звонки отключены на сервере.',
    recoverable: false,
  },
  'auth-required': {
    message: 'Для создания звонка нужно войти в аккаунт.',
    recoverable: false,
  },
  'calls-not-allowed': {
    message: 'У этого аккаунта нет доступа к программе тестирования звонков.',
    recoverable: false,
  },
  'media-not-configured': {
    message: 'Медиасервер LiveKit не настроен на сервере.',
    recoverable: false,
  },
  'media-server-unavailable': {
    message: 'Медиасервер недоступен. Проверьте, запущен ли LiveKit.',
    recoverable: true,
  },
  'call-not-found': {
    message: 'Комната звонка не найдена.',
    recoverable: false,
  },
  'call-ended': {
    message: 'Звонок уже завершён.',
    recoverable: false,
  },
  'call-access-denied': {
    message: 'Нет доступа к этому звонку. Проверьте ссылку или код комнаты.',
    recoverable: false,
  },
  'call-entry-locked': {
    message: 'Вход в звонок закрыт ведущим.',
    recoverable: false,
  },
  'call-admission-required': {
    message: 'Для входа требуется подтверждение ведущего.',
    recoverable: false,
  },
  'call-admission-rejected': {
    message: 'Ведущий отклонил запрос на вход в звонок.',
    recoverable: false,
  },
  'call-participant-required': {
    message: 'Действие доступно только подключённым участникам звонка.',
    recoverable: false,
  },
  'call-hand-blocked': {
    message: 'Ведущий запретил вам поднимать руку в этом звонке.',
    recoverable: false,
  },
  'participant-not-found': {
    message: 'Участник уже вышел из звонка.',
    recoverable: true,
  },
  'call-full': {
    message: 'Достигнут лимит участников в комнате.',
    recoverable: false,
  },
  'rate-limited': {
    message: 'Слишком много запросов. Подождите немного и попробуйте снова.',
    recoverable: true,
  },
  'permission-denied': {
    message: 'Браузер не выдал доступ к устройству. Разрешите доступ в настройках сайта.',
    recoverable: true,
  },
  'permission-revoked': {
    message: 'Доступ к микрофону или камере был отозван.',
    recoverable: true,
  },
  'device-not-found': {
    message: 'Микрофон или камера не найдены.',
    recoverable: true,
  },
  'device-in-use': {
    message: 'Устройство занято другим приложением или не отвечает.',
    recoverable: true,
  },
  'device-disconnected': {
    message: 'Выбранное устройство было отключено.',
    recoverable: true,
  },
  'media-unsupported': {
    message: 'Браузер не поддерживает захват медиа или страница открыта в небезопасном контексте.',
    recoverable: false,
  },
  'token-expired': {
    message: 'Срок действия токена подключения истёк.',
    recoverable: true,
  },
  'network-offline': {
    message: 'Отсутствует подключение к сети интернет.',
    recoverable: true,
  },
  'reconnect-exhausted': {
    message: 'Не удалось восстановить связь после нескольких попыток.',
    recoverable: false,
  },
  'host-ended': {
    message: 'Организатор завершил звонок.',
    recoverable: false,
  },
  'duplicate-identity': {
    message: 'Сессия была заменена новым подключением того же участника.',
    recoverable: false,
  },
  'connection-failed': {
    message: 'Не удалось установить соединение с медиасервером.',
    recoverable: true,
  },
  unknown: {
    message: 'Произошла ошибка звонка.',
    recoverable: true,
  },
};

export function describeCallError(code: CallErrorCode, overrideMessage?: string): CallError {
  const meta = CODE_MESSAGES[code] ?? CODE_MESSAGES.unknown;
  return new CallError(code, overrideMessage || meta.message, meta.recoverable);
}

const API_CODE_MAP: Record<string, CallErrorCode> = {
  'calls-disabled': 'calls-disabled',
  unauthorized: 'auth-required',
  'auth-required': 'auth-required',
  'calls-not-allowed': 'calls-not-allowed',
  'media-not-configured': 'media-not-configured',
  'media-server-unavailable': 'media-server-unavailable',
  'call-not-found': 'call-not-found',
  'call-ended': 'call-ended',
  'call-access-denied': 'call-access-denied',
  'call-host-only': 'call-access-denied',
  'call-entry-locked': 'call-entry-locked',
  'call-admission-required': 'call-admission-required',
  'call-admission-rejected': 'call-admission-rejected',
  'call-participant-required': 'call-participant-required',
  'call-hand-blocked': 'call-hand-blocked',
  'participant-not-found': 'participant-not-found',
  'call-full': 'call-full',
  'rate-limited': 'rate-limited',
  'too-many-active-calls': 'rate-limited',
};

export function normalizeCallError(err: unknown): CallError {
  if (err instanceof CallError) return err;
  if (err instanceof ApiError) {
    if (err.isNetwork) return describeCallError('media-server-unavailable');
    const mapped = API_CODE_MAP[err.code];
    if (mapped) return describeCallError(mapped);
    if (err.status === 401) return describeCallError('auth-required');
    if (err.status === 403) return describeCallError('call-access-denied');
    if (err.status === 404) return describeCallError('call-not-found');
    if (err.status === 503) return describeCallError('media-server-unavailable');
    return new CallError('unknown', `Ошибка сервера (${err.status})`, err.status >= 500, err);
  }
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return describeCallError('permission-denied');
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return describeCallError('device-not-found');
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return describeCallError('device-in-use');
  }
  if (/expired|401/i.test(msg)) return describeCallError('token-expired');
  if (/network|offline|websocket|ice/i.test(msg)) return describeCallError('connection-failed');
  return new CallError('unknown', msg || CODE_MESSAGES.unknown.message, true, err);
}
