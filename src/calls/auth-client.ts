import { ApiError, createApiClient, getApi, type ApiClient } from '../api-client';
import type {
  CallAdmissionDecision,
  CallAdmissionMode,
  CallAdmissionRequestResponse,
  CallConfigResponse,
  CallCreateResponse,
  CallRoomInfo,
  CallRoomStateResponse,
  CallTokenResponse,
} from './types';

export interface CallAuthCreds {
  joinToken?: string;
  invite?: string;
  guestResumeToken?: string;
}

export interface CallsApiClient {
  getConfig(): Promise<CallConfigResponse>;
  listCalls(): Promise<Array<{ call: CallRoomInfo; joinUrl: string }>>;
  createCall(opts?: { title?: string; maxParticipants?: number; projectId?: string }): Promise<CallCreateResponse>;
  getCall(callId: string, creds?: { joinToken?: string; invite?: string }): Promise<{ call: CallRoomInfo }>;
  issueToken(
    callId: string,
    opts?: { displayName?: string; joinToken?: string; invite?: string; guestResumeToken?: string },
  ): Promise<CallTokenResponse>;
  getCallState?(callId: string, creds?: CallAuthCreds): Promise<CallRoomStateResponse>;
  requestAdmission?(
    callId: string,
    opts?: { displayName?: string; joinToken?: string; invite?: string; guestResumeToken?: string },
  ): Promise<CallAdmissionRequestResponse>;
  cancelAdmission?(callId: string, creds?: CallAuthCreds): Promise<{ ok: boolean }>;
  updateCallSettings?(
    callId: string,
    settings: { admissionMode?: CallAdmissionMode; entryLocked?: boolean },
  ): Promise<CallRoomStateResponse>;
  decideAdmission?(callId: string, identity: string, decision: CallAdmissionDecision): Promise<CallRoomStateResponse>;
  setHandRaised?(
    callId: string,
    opts: { raised: boolean; displayName?: string; joinToken?: string; invite?: string; guestResumeToken?: string },
  ): Promise<CallRoomStateResponse>;
  leaveCall?(callId: string, creds?: CallAuthCreds): Promise<{ ok: boolean }>;
  endCall(callId: string): Promise<{ ok: boolean; call: CallRoomInfo }>;
}

function resolveClient(explicit?: ApiClient | null): ApiClient {
  const api = explicit ?? getApi();
  if (!api) throw new ApiError(0, 'no-cloud');
  return api;
}

export function createCallsApiClient(opts: { api?: ApiClient | null; apiBaseUrl?: string } = {}): CallsApiClient {
  const customApi = opts.apiBaseUrl ? createApiClient({ base: opts.apiBaseUrl }) : opts.api;
  const api = () => resolveClient(customApi);

  return {
    getConfig() {
      return api().request<CallConfigResponse>('GET', '/api/calls/config', undefined, { optionalAuth: true });
    },

    listCalls() {
      return api()
        .request<{ calls: Array<{ call: CallRoomInfo; joinUrl: string }> }>('GET', '/api/calls')
        .then((r) => r.calls);
    },

    createCall(body = {}) {
      return api().request<CallCreateResponse>('POST', '/api/calls', body);
    },

    getCall(callId, creds = {}) {
      return api().request<{ call: CallRoomInfo }>('POST', `/api/calls/${encodeURIComponent(callId)}/info`, creds, {
        optionalAuth: true,
      });
    },

    issueToken(callId, body = {}) {
      return api().request<CallTokenResponse>('POST', `/api/calls/${encodeURIComponent(callId)}/token`, body, {
        optionalAuth: true,
      });
    },

    getCallState(callId, creds = {}) {
      return api().request<CallRoomStateResponse>('POST', `/api/calls/${encodeURIComponent(callId)}/state`, creds, {
        optionalAuth: true,
      });
    },

    requestAdmission(callId, body = {}) {
      return api().request<CallAdmissionRequestResponse>(
        'POST',
        `/api/calls/${encodeURIComponent(callId)}/admission/request`,
        body,
        { optionalAuth: true },
      );
    },

    cancelAdmission(callId, creds = {}) {
      return api().request<{ ok: boolean }>(
        'POST',
        `/api/calls/${encodeURIComponent(callId)}/admission/cancel`,
        creds,
        { optionalAuth: true },
      );
    },

    updateCallSettings(callId, settings) {
      return api().request<CallRoomStateResponse>(
        'POST',
        `/api/calls/${encodeURIComponent(callId)}/settings`,
        settings,
      );
    },

    decideAdmission(callId, identity, decision) {
      return api().request<CallRoomStateResponse>(
        'POST',
        `/api/calls/${encodeURIComponent(callId)}/admission/decision`,
        { identity, decision },
      );
    },

    setHandRaised(callId, body) {
      return api().request<CallRoomStateResponse>('POST', `/api/calls/${encodeURIComponent(callId)}/hand`, body, {
        optionalAuth: true,
      });
    },

    leaveCall(callId, creds = {}) {
      return api().request<{ ok: boolean }>('POST', `/api/calls/${encodeURIComponent(callId)}/leave`, creds, {
        optionalAuth: true,
      });
    },

    endCall(callId) {
      return api().request<{ ok: boolean; call: CallRoomInfo }>(
        'POST',
        `/api/calls/${encodeURIComponent(callId)}/end`,
        {},
      );
    },
  };
}
