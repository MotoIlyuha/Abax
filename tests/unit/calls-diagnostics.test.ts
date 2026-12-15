import { describe, expect, it } from 'vitest';
import { exportAnonymizedReport, parseRtcStatsReports } from '../../src/calls/diagnostics';

function makeReport(entries: Array<Record<string, unknown> & { id: string }>): RTCStatsReport {
  const m = new Map<string, unknown>();
  for (const e of entries) m.set(e.id, e);
  return m as unknown as RTCStatsReport;
}

describe('Диагностика WebRTC и обезличивание отчёта', () => {
  it('вычисляет RTT, потери, jitter, битрейты, разрешение, fps, кодеки и тип ICE без утечки IP', () => {
    const report1 = makeReport([
      { id: 'c-opus', type: 'codec', mimeType: 'audio/opus' },
      { id: 'c-vp8', type: 'codec', mimeType: 'video/VP8' },
      {
        id: 'lc-1',
        type: 'local-candidate',
        candidateType: 'srflx',
        protocol: 'udp',
        networkType: 'wifi',
        ip: '192.168.1.44',
        port: 51234,
      },
      {
        id: 'rc-1',
        type: 'remote-candidate',
        candidateType: 'relay',
        protocol: 'udp',
        ip: '203.0.113.10',
        port: 54000,
      },
      {
        id: 'pair-1',
        type: 'candidate-pair',
        state: 'succeeded',
        nominated: true,
        localCandidateId: 'lc-1',
        remoteCandidateId: 'rc-1',
        currentRoundTripTime: 0.042,
      },
      { id: 'out-a', type: 'outbound-rtp', kind: 'audio', codecId: 'c-opus', bytesSent: 10_000 },
      {
        id: 'out-v',
        type: 'outbound-rtp',
        kind: 'video',
        codecId: 'c-vp8',
        bytesSent: 100_000,
        frameWidth: 1280,
        frameHeight: 720,
        framesPerSecond: 24,
      },
      {
        id: 'in-a',
        type: 'inbound-rtp',
        kind: 'audio',
        codecId: 'c-opus',
        bytesReceived: 12_000,
        packetsReceived: 100,
        packetsLost: 1,
        jitter: 0.008,
      },
      {
        id: 'in-v',
        type: 'inbound-rtp',
        kind: 'video',
        codecId: 'c-vp8',
        bytesReceived: 150_000,
        packetsReceived: 200,
        packetsLost: 2,
        jitter: 0.014,
        frameWidth: 640,
        frameHeight: 360,
        framesPerSecond: 29.6,
      },
    ]);

    const first = parseRtcStatsReports([report1], null, 1000, {
      localTracks: [],
      remoteTracks: [],
      reconnectEvents: [],
      errors: [],
    });

    const report2 = makeReport([
      { id: 'c-opus', type: 'codec', mimeType: 'audio/opus' },
      { id: 'c-vp8', type: 'codec', mimeType: 'video/VP8' },
      {
        id: 'lc-1',
        type: 'local-candidate',
        candidateType: 'srflx',
        protocol: 'udp',
        networkType: 'wifi',
        ip: '192.168.1.44',
      },
      { id: 'rc-1', type: 'remote-candidate', candidateType: 'relay', protocol: 'udp', ip: '203.0.113.10' },
      {
        id: 'pair-1',
        type: 'candidate-pair',
        state: 'succeeded',
        nominated: true,
        localCandidateId: 'lc-1',
        remoteCandidateId: 'rc-1',
        currentRoundTripTime: 0.042,
      },
      { id: 'out-a', type: 'outbound-rtp', kind: 'audio', codecId: 'c-opus', bytesSent: 18_000 },
      {
        id: 'out-v',
        type: 'outbound-rtp',
        kind: 'video',
        codecId: 'c-vp8',
        bytesSent: 225_000,
        frameWidth: 1280,
        frameHeight: 720,
        framesPerSecond: 24,
      },
      {
        id: 'in-a',
        type: 'inbound-rtp',
        kind: 'audio',
        codecId: 'c-opus',
        bytesReceived: 22_000,
        packetsReceived: 150,
        packetsLost: 1,
        jitter: 0.008,
      },
      {
        id: 'in-v',
        type: 'inbound-rtp',
        kind: 'video',
        codecId: 'c-vp8',
        bytesReceived: 275_000,
        packetsReceived: 247,
        packetsLost: 5,
        jitter: 0.015,
        frameWidth: 640,
        frameHeight: 360,
        framesPerSecond: 30,
      },
    ]);

    const second = parseRtcStatsReports([report2], first.sample, 3000, {
      localTracks: [],
      remoteTracks: [],
      reconnectEvents: [],
      errors: [],
    });

    expect(second.snapshot.rttMs).toBe(42);
    expect(second.snapshot.jitterMs).toBe(15);
    expect(second.snapshot.audioOutKbps).toBe(32);
    expect(second.snapshot.audioInKbps).toBe(40);
    expect(second.snapshot.videoOutKbps).toBe(500);
    expect(second.snapshot.videoInKbps).toBe(500);
    expect(second.snapshot.packetLossPct).toBe(3);
    expect(second.snapshot.outboundVideoWidth).toBe(1280);
    expect(second.snapshot.outboundVideoHeight).toBe(720);
    expect(second.snapshot.inboundVideoWidth).toBe(640);
    expect(second.snapshot.inboundVideoHeight).toBe(360);
    expect(second.snapshot.inboundVideoFps).toBe(30);
    expect(second.snapshot.audioCodec).toBe('opus');
    expect(second.snapshot.videoCodec).toBe('VP8');
    expect(second.snapshot.iceCandidatePairType).toBe('srflx -> relay (udp)');
    expect(second.snapshot.networkType).toBe('wifi');

    const serialized = JSON.stringify(second.snapshot);
    expect(serialized).not.toContain('192.168.1.44');
    expect(serialized).not.toContain('203.0.113.10');
  });

  it('удаляет токены, секреты, JWT и IP-адреса при экспорте отчёта', () => {
    const snap = {
      collectedAt: Date.UTC(2026, 11, 11, 10, 0, 0),
      rttMs: 20,
      packetLossPct: 0,
      jitterMs: 2,
      audioInKbps: 32,
      audioOutKbps: 32,
      videoInKbps: null,
      videoOutKbps: null,
      outboundVideoWidth: null,
      outboundVideoHeight: null,
      outboundVideoFps: null,
      inboundVideoWidth: null,
      inboundVideoHeight: null,
      inboundVideoFps: null,
      audioCodec: 'opus',
      videoCodec: null,
      networkType: 'ethernet',
      iceCandidatePairType: 'host -> host (udp)',
      iceState: 'succeeded',
      localTracks: [],
      remoteTracks: [],
      reconnectEvents: [
        {
          timestamp: 1,
          attempt: 1,
          reason: 'https://board.abaxboard.ru/labs/calls/?call=1&join=SECRET_JOIN_123 Bearer mySecretToken',
          outcome: 'scheduled' as const,
        },
      ],
      errors: [
        {
          timestamp: 2,
          code: 'connection-failed' as const,
          message: 'ICE failed for 10.20.30.40:7881 jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.sig123',
        },
      ],
    };

    const report = exportAnonymizedReport(snap, {
      state: 'connected',
      callStatus: 'active',
      role: 'host',
      participantCount: 2,
      audioProcessorId: 'standard',
      videoQualityPreset: 'auto',
      audioSettings: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
    });

    const json = JSON.stringify(report);
    expect(json).not.toContain('SECRET_JOIN_123');
    expect(json).not.toContain('mySecretToken');
    expect(json).not.toContain('10.20.30.40');
    expect(json).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(json).toContain('[redacted-ip]');
    expect(json).toContain('[redacted-jwt]');
    expect(json).toContain('[redacted]');
  });
});
