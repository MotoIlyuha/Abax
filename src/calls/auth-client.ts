import { ApiError, createApiClient, getApi, type ApiClient } from '../api-client';
import type { CallConfigResponse, CallCreateResponse, CallRoomInfo, CallTokenResponse } from './types';

export interface CallsApiClient {
  getConfig(): Promise<CallConfigResponse>;
  listCalls(): Promise<Array<{ call: CallRoomInfo; joinUrl: string }>>;
  createCall(opts?: { title?: string; maxParticipants?: number; projectId?: string }): Promise<CallCreateResponse>;
  getCall(callId: string, creds?: { joinToken?: string; invite?: string }): Promise<{ call: CallRoomInfo }>;
  issueToken(
    callId: string,
    opts?: { displayName?: string; joinToken?: string; invite?: string; guestResumeToken?: string },
  ): Promise<CallTokenResponse>;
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

    endCall(callId) {
      return api().request<{ ok: boolean; call: CallRoomInfo }>(
        'POST',
        `/api/calls/${encodeURIComponent(callId)}/end`,
        {},
      );
    },
  };
}
