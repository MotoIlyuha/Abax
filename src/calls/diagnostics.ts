import type {
  AudioProcessingSettings,
  AudioProcessorId,
  CallDiagnosticsSnapshot,
  CallErrorCode,
  CallLifecycleState,
  CallParticipantRole,
  CallReconnectEvent,
  CallStatus,
  CallTrackDiag,
  VideoQualityPreset,
} from './types';

export interface RtcStatsSample {
  timestampMs: number;
  audioOutBytes: number;
  audioInBytes: number;
  videoOutBytes: number;
  videoInBytes: number;
  packetsReceived: number;
  packetsLost: number;
}

export interface AnonymizedCallReport {
  version: 1;
  exportedAt: string;
  state: CallLifecycleState;
  callStatus: CallStatus | null;
  role: CallParticipantRole | null;
  participantCount: number;
  audioProcessorId: AudioProcessorId;
  videoQualityPreset: VideoQualityPreset;
  audioSettings: AudioProcessingSettings;
  metrics: {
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
  };
  localTracks: CallTrackDiag[];
  remoteTracks: CallTrackDiag[];
  reconnectEvents: CallReconnectEvent[];
  errors: Array<{ timestamp: number; code: CallErrorCode; message: string }>;
}

type StatRecord = Record<string, unknown> & { id?: string; type?: string };

export function emptyDiagnosticsSnapshot(nowMs = Date.now()): CallDiagnosticsSnapshot {
  return {
    collectedAt: nowMs,
    rttMs: null,
    packetLossPct: null,
    jitterMs: null,
    audioInKbps: null,
    audioOutKbps: null,
    videoInKbps: null,
    videoOutKbps: null,
    outboundVideoWidth: null,
    outboundVideoHeight: null,
    outboundVideoFps: null,
    inboundVideoWidth: null,
    inboundVideoHeight: null,
    inboundVideoFps: null,
    audioCodec: null,
    videoCodec: null,
    networkType: null,
    iceCandidatePairType: null,
    iceState: null,
    localTracks: [],
    remoteTracks: [],
    reconnectEvents: [],
    errors: [],
  };
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function shortCodecName(mime: string | null): string | null {
  if (!mime) return null;
  const slash = mime.indexOf('/');
  return slash >= 0 ? mime.slice(slash + 1) : mime;
}

export function trackStateFromMedia(track: MediaStreamTrack | null, muted: boolean): CallTrackDiag['state'] {
  if (!track) return 'none';
  if (track.readyState === 'ended') return 'ended';
  if (muted || !track.enabled) return 'muted';
  return 'live';
}

export function parseRtcStatsReports(
  reports: readonly RTCStatsReport[],
  prev: RtcStatsSample | null,
  nowMs: number,
  extra: {
    localTracks: CallTrackDiag[];
    remoteTracks: CallTrackDiag[];
    reconnectEvents: CallReconnectEvent[];
    errors: Array<{ timestamp: number; code: CallErrorCode; message: string }>;
  },
): { snapshot: CallDiagnosticsSnapshot; sample: RtcStatsSample } {
  const codecs = new Map<string, string>();
  const localCandidates = new Map<string, { type: string; protocol: string; networkType: string | null }>();
  const remoteCandidates = new Map<string, { type: string; protocol: string }>();
  const seenIds = new Set<string>();
  const allStats: StatRecord[] = [];

  for (const report of reports) {
    report.forEach((value, key) => {
      const stat = value as StatRecord;
      const id = str(stat.id) ?? String(key);
      if (seenIds.has(id)) return;
      seenIds.add(id);
      allStats.push(stat);
      if (stat.type === 'codec') {
        const mime = shortCodecName(str(stat.mimeType));
        if (mime) codecs.set(id, mime);
      } else if (stat.type === 'local-candidate') {
        localCandidates.set(id, {
          type: str(stat.candidateType) ?? 'unknown',
          protocol: str(stat.protocol) ?? 'udp',
          networkType: str(stat.networkType),
        });
      } else if (stat.type === 'remote-candidate') {
        remoteCandidates.set(id, {
          type: str(stat.candidateType) ?? 'unknown',
          protocol: str(stat.protocol) ?? 'udp',
        });
      }
    });
  }

  let rttMs: number | null = null;
  let iceCandidatePairType: string | null = null;
  let iceState: string | null = null;
  let networkType: string | null = null;

  let activePair: StatRecord | null = null;
  for (const stat of allStats) {
    if (stat.type === 'transport' && typeof stat.selectedCandidatePairId === 'string') {
      const found = allStats.find((s) => s.type === 'candidate-pair' && s.id === stat.selectedCandidatePairId);
      if (found) {
        activePair = found;
        break;
      }
    }
  }
  if (!activePair) {
    activePair =
      allStats.find((s) => s.type === 'candidate-pair' && s.nominated === true && s.state === 'succeeded') ??
      allStats.find((s) => s.type === 'candidate-pair' && s.state === 'succeeded') ??
      null;
  }

  if (activePair) {
    const rttSec = num(activePair.currentRoundTripTime);
    if (rttSec !== null) rttMs = Math.round(rttSec * 1000);
    iceState = str(activePair.state);
    const localId = str(activePair.localCandidateId);
    const remoteId = str(activePair.remoteCandidateId);
    const lc = localId ? localCandidates.get(localId) : undefined;
    const rc = remoteId ? remoteCandidates.get(remoteId) : undefined;
    if (lc || rc) {
      const proto = lc?.protocol ?? rc?.protocol ?? 'udp';
      iceCandidatePairType = `${lc?.type ?? 'unknown'} -> ${rc?.type ?? 'unknown'} (${proto})`;
      networkType = lc?.networkType ?? null;
    }
  }

  let audioOutBytes = 0;
  let audioInBytes = 0;
  let videoOutBytes = 0;
  let videoInBytes = 0;
  let packetsReceived = 0;
  let packetsLost = 0;
  let jitterMaxMs: number | null = null;
  let audioCodec: string | null = null;
  let videoCodec: string | null = null;
  let outboundVideoWidth: number | null = null;
  let outboundVideoHeight: number | null = null;
  let outboundVideoFps: number | null = null;
  let inboundVideoWidth: number | null = null;
  let inboundVideoHeight: number | null = null;
  let inboundVideoFps: number | null = null;

  for (const stat of allStats) {
    const kind = str(stat.kind) ?? str(stat.mediaType);
    const codec = str(stat.codecId) ? (codecs.get(str(stat.codecId)!) ?? null) : null;

    if (stat.type === 'outbound-rtp') {
      const bytes = num(stat.bytesSent) ?? 0;
      if (kind === 'audio') {
        audioOutBytes += bytes;
        if (codec && !audioCodec) audioCodec = codec;
      } else if (kind === 'video') {
        videoOutBytes += bytes;
        if (codec && !videoCodec) videoCodec = codec;
        const w = num(stat.frameWidth);
        const h = num(stat.frameHeight);
        const fps = num(stat.framesPerSecond);
        if (w !== null && (outboundVideoWidth === null || w > outboundVideoWidth)) {
          outboundVideoWidth = w;
          outboundVideoHeight = h;
        }
        if (fps !== null && (outboundVideoFps === null || fps > outboundVideoFps)) {
          outboundVideoFps = Math.round(fps);
        }
      }
    } else if (stat.type === 'inbound-rtp') {
      const bytes = num(stat.bytesReceived) ?? 0;
      const rx = num(stat.packetsReceived) ?? 0;
      const lost = Math.max(0, num(stat.packetsLost) ?? 0);
      packetsReceived += rx;
      packetsLost += lost;
      const jitterSec = num(stat.jitter);
      if (jitterSec !== null) {
        const jMs = Number((jitterSec * 1000).toFixed(1));
        if (jitterMaxMs === null || jMs > jitterMaxMs) jitterMaxMs = jMs;
      }
      if (kind === 'audio') {
        audioInBytes += bytes;
        if (codec && !audioCodec) audioCodec = codec;
      } else if (kind === 'video') {
        videoInBytes += bytes;
        if (codec && !videoCodec) videoCodec = codec;
        const w = num(stat.frameWidth);
        const h = num(stat.frameHeight);
        const fps = num(stat.framesPerSecond);
        if (w !== null && (inboundVideoWidth === null || w > inboundVideoWidth)) {
          inboundVideoWidth = w;
          inboundVideoHeight = h;
        }
        if (fps !== null && (inboundVideoFps === null || fps > inboundVideoFps)) {
          inboundVideoFps = Math.round(fps);
        }
      }
    } else if (stat.type === 'remote-inbound-rtp') {
      if (rttMs === null) {
        const rttSec = num(stat.roundTripTime);
        if (rttSec !== null) rttMs = Math.round(rttSec * 1000);
      }
      if (jitterMaxMs === null) {
        const jSec = num(stat.jitter);
        if (jSec !== null) jitterMaxMs = Number((jSec * 1000).toFixed(1));
      }
    }
  }

  let audioOutKbps: number | null = null;
  let audioInKbps: number | null = null;
  let videoOutKbps: number | null = null;
  let videoInKbps: number | null = null;
  let packetLossPct: number | null = null;

  if (prev && nowMs > prev.timestampMs) {
    const dtSec = (nowMs - prev.timestampMs) / 1000;
    const rate = (cur: number, old: number) => (cur >= old ? Math.round(((cur - old) * 8) / (dtSec * 1000)) : 0);
    audioOutKbps = rate(audioOutBytes, prev.audioOutBytes);
    audioInKbps = rate(audioInBytes, prev.audioInBytes);
    videoOutKbps = rate(videoOutBytes, prev.videoOutBytes);
    videoInKbps = rate(videoInBytes, prev.videoInBytes);

    const dRx = Math.max(0, packetsReceived - prev.packetsReceived);
    const dLost = Math.max(0, packetsLost - prev.packetsLost);
    if (dRx + dLost > 0) {
      packetLossPct = Number(((dLost / (dRx + dLost)) * 100).toFixed(2));
    }
  } else if (packetsReceived + packetsLost > 0) {
    packetLossPct = Number(((packetsLost / (packetsReceived + packetsLost)) * 100).toFixed(2));
  }

  const snapshot: CallDiagnosticsSnapshot = {
    collectedAt: nowMs,
    rttMs,
    packetLossPct,
    jitterMs: jitterMaxMs,
    audioInKbps,
    audioOutKbps,
    videoInKbps,
    videoOutKbps,
    outboundVideoWidth,
    outboundVideoHeight,
    outboundVideoFps,
    inboundVideoWidth,
    inboundVideoHeight,
    inboundVideoFps,
    audioCodec,
    videoCodec,
    networkType,
    iceCandidatePairType,
    iceState,
    localTracks: extra.localTracks,
    remoteTracks: extra.remoteTracks,
    reconnectEvents: extra.reconnectEvents,
    errors: extra.errors,
  };

  return {
    snapshot,
    sample: {
      timestampMs: nowMs,
      audioOutBytes,
      audioInBytes,
      videoOutBytes,
      videoInBytes,
      packetsReceived,
      packetsLost,
    },
  };
}

const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;
const IPV6_RE = /\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const SECRET_PARAM_RE = /([?&](?:join|joinToken|invite|token|secret|apiKey|apiSecret)=)[^&\s]+/gi;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;

export function redactSensitiveText(input: string): string {
  return input
    .replace(JWT_RE, '[redacted-jwt]')
    .replace(BEARER_RE, 'Bearer [redacted]')
    .replace(SECRET_PARAM_RE, '$1[redacted]')
    .replace(IPV4_RE, '[redacted-ip]')
    .replace(IPV6_RE, '[redacted-ip]');
}

export function exportAnonymizedReport(
  diagnostics: CallDiagnosticsSnapshot,
  meta: {
    state: CallLifecycleState;
    callStatus: CallStatus | null;
    role: CallParticipantRole | null;
    participantCount: number;
    audioProcessorId: AudioProcessorId;
    videoQualityPreset: VideoQualityPreset;
    audioSettings: AudioProcessingSettings;
  },
): AnonymizedCallReport {
  return {
    version: 1,
    exportedAt: new Date(diagnostics.collectedAt || Date.now()).toISOString(),
    state: meta.state,
    callStatus: meta.callStatus,
    role: meta.role,
    participantCount: meta.participantCount,
    audioProcessorId: meta.audioProcessorId,
    videoQualityPreset: meta.videoQualityPreset,
    audioSettings: { ...meta.audioSettings },
    metrics: {
      rttMs: diagnostics.rttMs,
      packetLossPct: diagnostics.packetLossPct,
      jitterMs: diagnostics.jitterMs,
      audioInKbps: diagnostics.audioInKbps,
      audioOutKbps: diagnostics.audioOutKbps,
      videoInKbps: diagnostics.videoInKbps,
      videoOutKbps: diagnostics.videoOutKbps,
      outboundVideoWidth: diagnostics.outboundVideoWidth,
      outboundVideoHeight: diagnostics.outboundVideoHeight,
      outboundVideoFps: diagnostics.outboundVideoFps,
      inboundVideoWidth: diagnostics.inboundVideoWidth,
      inboundVideoHeight: diagnostics.inboundVideoHeight,
      inboundVideoFps: diagnostics.inboundVideoFps,
      audioCodec: diagnostics.audioCodec,
      videoCodec: diagnostics.videoCodec,
      networkType: diagnostics.networkType ? redactSensitiveText(diagnostics.networkType) : null,
      iceCandidatePairType: diagnostics.iceCandidatePairType
        ? redactSensitiveText(diagnostics.iceCandidatePairType)
        : null,
      iceState: diagnostics.iceState ? redactSensitiveText(diagnostics.iceState) : null,
    },
    localTracks: diagnostics.localTracks.map((t) => ({ ...t })),
    remoteTracks: diagnostics.remoteTracks.map((t) => ({ ...t })),
    reconnectEvents: diagnostics.reconnectEvents.map((ev) => ({
      ...ev,
      reason: redactSensitiveText(ev.reason),
    })),
    errors: diagnostics.errors.map((err) => ({
      ...err,
      message: redactSensitiveText(err.message),
    })),
  };
}
