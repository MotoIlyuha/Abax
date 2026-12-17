import type {
  CallAccessDenialReason,
  CallAdmissionDecision,
  CallAdmissionMode,
  CallAdmissionRequestResponse,
  CallAdmissionStatus,
  CallConfigResponse,
  CallCreateResponse,
  CallFeatureAccess,
  CallKind,
  CallLifecycleState,
  CallParticipantRole,
  CallRaisedHand,
  CallRoomInfo,
  CallRoomStateResponse,
  CallStatus,
  CallTokenResponse,
  CallWaitingRequest,
} from '../../shared/calls';

export type {
  CallAccessDenialReason,
  CallAdmissionDecision,
  CallAdmissionMode,
  CallAdmissionRequestResponse,
  CallAdmissionStatus,
  CallConfigResponse,
  CallCreateResponse,
  CallFeatureAccess,
  CallKind,
  CallLifecycleState,
  CallParticipantRole,
  CallRaisedHand,
  CallRoomInfo,
  CallRoomStateResponse,
  CallStatus,
  CallTokenResponse,
  CallWaitingRequest,
};

export type CallPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface CallMediaPermissions {
  microphone: CallPermissionState;
  camera: CallPermissionState;
}

export interface CallDeviceInfo {
  deviceId: string;
  groupId: string;
  kind: MediaDeviceKind;
  label: string;
}

export interface CallDevicesState {
  audioInputs: CallDeviceInfo[];
  videoInputs: CallDeviceInfo[];
  audioOutputs: CallDeviceInfo[];
  sinkIdSupported: boolean;
  activeAudioInputId: string;
  activeVideoInputId: string;
  activeAudioOutputId: string;
}

export interface AudioProcessingSettings {
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
}

export type AudioProcessorId = 'standard' | 'voice-highpass' | 'raw' | 'rnnoise-wasm';

export type VideoQualityPreset = 'auto' | '360p' | '480p' | '720p';

export type CallConnectionQuality = 'unknown' | 'poor' | 'good' | 'excellent' | 'lost';

export type CallErrorCode =
  | 'calls-disabled'
  | 'auth-required'
  | 'calls-not-allowed'
  | 'media-not-configured'
  | 'media-server-unavailable'
  | 'call-not-found'
  | 'call-ended'
  | 'call-access-denied'
  | 'call-entry-locked'
  | 'call-admission-required'
  | 'call-admission-rejected'
  | 'call-participant-required'
  | 'call-hand-blocked'
  | 'participant-not-found'
  | 'call-full'
  | 'rate-limited'
  | 'permission-denied'
  | 'permission-revoked'
  | 'device-not-found'
  | 'device-in-use'
  | 'device-disconnected'
  | 'media-unsupported'
  | 'token-expired'
  | 'network-offline'
  | 'reconnect-exhausted'
  | 'host-ended'
  | 'duplicate-identity'
  | 'connection-failed'
  | 'unknown';

export interface CallErrorInfo {
  code: CallErrorCode;
  message: string;
  recoverable: boolean;
  timestamp: number;
}

export interface CallParticipantView {
  sid: string;
  identity: string;
  name: string;
  isLocal: boolean;
  isHost: boolean;
  isSpeaking: boolean;
  audioLevel: number;
  micEnabled: boolean;
  cameraEnabled: boolean;
  connectionQuality: CallConnectionQuality;
  videoTrack: MediaStreamTrack | null;
  audioTrack: MediaStreamTrack | null;
  raisedHandAt?: number | null;
}

export interface CallReconnectEvent {
  timestamp: number;
  attempt: number;
  reason: string;
  outcome: 'scheduled' | 'reconnected' | 'aborted' | 'failed';
}

export interface CallTrackDiag {
  direction: 'outbound' | 'inbound';
  kind: 'audio' | 'video';
  state: 'live' | 'ended' | 'muted' | 'none';
  codec: string | null;
  bitrateKbps: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
}

export interface CallDiagnosticsSnapshot {
  collectedAt: number;
  rttMs: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  audioInKbps: number | null;
  audioOutKbps: number | null;
  videoInKbps: number | null;
  videoOutKbps: number | null;
  outboundVideoWidth: number | null;
  outboundVideoHeight: number | null;
  outboundVideoFps: number | null;
  inboundVideoWidth: number | null;
  inboundVideoHeight: number | null;
  inboundVideoFps: number | null;
  audioCodec: string | null;
  videoCodec: string | null;
  networkType: string | null;
  iceCandidatePairType: string | null;
  iceState: string | null;
  localTracks: CallTrackDiag[];
  remoteTracks: CallTrackDiag[];
  reconnectEvents: CallReconnectEvent[];
  errors: Array<{ timestamp: number; code: CallErrorCode; message: string }>;
}

export interface CallSnapshot {
  state: CallLifecycleState;
  call: CallRoomInfo | null;
  localIdentity: string | null;
  role: CallParticipantRole | null;
  admissionMode: CallAdmissionMode;
  entryLocked: boolean;
  admissionStatus: CallAdmissionStatus;
  waitingRequests: CallWaitingRequest[];
  raisedHands: CallRaisedHand[];
  handRaised: boolean;
  handBlocked: boolean;
  handBlockedIdentities: string[];
  micEnabled: boolean;
  cameraEnabled: boolean;
  localAudioLevel: number;
  audioPlaybackBlocked: boolean;
  permissions: CallMediaPermissions;
  devices: CallDevicesState;
  audioSettings: AudioProcessingSettings;
  audioProcessorId: AudioProcessorId;
  audioProcessorFallbackReason: string | null;
  videoQualityPreset: VideoQualityPreset;
  participants: CallParticipantView[];
  diagnostics: CallDiagnosticsSnapshot;
  lastError: CallErrorInfo | null;
  reconnectCount: number;
  disconnectReason: string | null;
  tokenExpiresAt: number | null;
}
