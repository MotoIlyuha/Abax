import { getApi } from './api-client';
import type { SettingsSection } from './settings-dialog';
import type { CallConfigResponse } from '../shared/calls';
let inCall = () => false;
export const confirmCallExit = () => !inCall() || window.confirm('При смене доски вы выйдете из звонка. Продолжить?');
let sections: SettingsSection[] = [];
export const callSections = () => sections;
export async function initBoardCalls(settings: (id: string) => void) {
  const api = getApi();
  if (!api) return;
  const config = await api
    .request<CallConfigResponse>('GET', '/api/calls/config', undefined, { optionalAuth: true })
    .catch(() => null);
  if (!config?.projectCalls) return;
  const { mountCalls } = await import('./calls/board-ui');
  sections = [
    mountCalls(
      api,
      config,
      () => settings('calls'),
      (check) => {
        inCall = check;
      },
    ),
  ];
}
