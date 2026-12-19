import type { CallConnectionQuality, CallParticipantView, VideoQualityPreset } from './types';

export interface TransportDisconnectEvent {
  reason: 'host-ended' | 'duplicate-identity' | 'kicked' | 'client-initiated' | 'network' | 'unknown';
  message: string;
}

export interface TransportEvents {
  onStateChange?: (state: 'connected' | 'reconnecting' | 'disconnected', detail?: string) => void;
  onDisconnected?: (ev: TransportDisconnectEvent) => void;
  onParticipantsChanged?: (participants: CallParticipantView[]) => void;
  onActiveSpeakersChanged?: (identities: string[]) => void;
  onConnectionQualityChanged?: (identity: string, quality: CallConnectionQuality) => void;
  onAudioPlaybackChanged?: (canPlay: boolean) => void;
  onLocalTrackMuted?: (kind: 'audio' | 'video', muted: boolean) => void;
  onError?: (err: unknown) => void;
}

export interface CallTransport {
  connect(url: string, token: string): Promise<void>;
  disconnect(): Promise<void>;
  publishAudio(track: MediaStreamTrack): Promise<void>;
  unpublishAudio(): Promise<void>;
  replaceAudioTrack(track: MediaStreamTrack): Promise<void>;
  setAudioMuted(muted: boolean): Promise<void>;
  publishVideo(track: MediaStreamTrack, preset: VideoQualityPreset): Promise<void>;
  unpublishVideo(): Promise<void>;
  replaceVideoTrack(track: MediaStreamTrack): Promise<void>;
  setVideoMuted(muted: boolean): Promise<void>;
  setVideoQualityPreset(preset: VideoQualityPreset): Promise<void>;
  switchAudioOutput(deviceId: string): Promise<boolean>;
  startAudioPlayback(): Promise<void>;
  getParticipants(): CallParticipantView[];
  getStatsReports(): Promise<RTCStatsReport[]>;
  setEvents(events: TransportEvents): void;
  dispose(): Promise<void>;
}
