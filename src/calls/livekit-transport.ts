import {
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  VideoQuality,
  type Participant,
  type RemoteParticipant,
} from 'livekit-client';
import type { CallTransport, TransportDisconnectEvent, TransportEvents } from './transport';
import type { CallConnectionQuality, CallParticipantView, VideoQualityPreset } from './types';

export function mapQuality(q: ConnectionQuality): CallConnectionQuality {
  switch (q) {
    case ConnectionQuality.Excellent:
      return 'excellent';
    case ConnectionQuality.Good:
      return 'good';
    case ConnectionQuality.Poor:
      return 'poor';
    case ConnectionQuality.Lost:
      return 'lost';
    default:
      return 'unknown';
  }
}

function isHostMetadata(metadata: string | undefined): boolean {
  if (!metadata) return false;
  try {
    const parsed = JSON.parse(metadata) as { role?: unknown };
    return parsed?.role === 'host';
  } catch {
    return false;
  }
}

function mapDisconnectReason(reason: DisconnectReason | undefined): TransportDisconnectEvent {
  switch (reason) {
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
      return { reason: 'host-ended', message: 'Организатор завершил звонок.' };
    case DisconnectReason.PARTICIPANT_REMOVED:
      return { reason: 'kicked', message: 'Доступ к звонку прекращён организатором.' };
    case DisconnectReason.DUPLICATE_IDENTITY:
      return { reason: 'duplicate-identity', message: 'Вы подключились к звонку с другой вкладки или устройства.' };
    case DisconnectReason.CLIENT_INITIATED:
      return { reason: 'client-initiated', message: 'Отключено пользователем.' };
    case DisconnectReason.SIGNAL_CLOSE:
    case DisconnectReason.STATE_MISMATCH:
    case DisconnectReason.JOIN_FAILURE:
      return { reason: 'network', message: 'Соединение с медиасервером потеряно.' };
    default:
      return { reason: 'unknown', message: 'Соединение с медиасервером прервано.' };
  }
}

function maxBitrateForPreset(preset: VideoQualityPreset): number | undefined {
  switch (preset) {
    case '360p':
      return 450_000;
    case '480p':
      return 850_000;
    case '720p':
      return 1_700_000;
    default:
      return undefined;
  }
}

function remoteQualityForPreset(preset: VideoQualityPreset): VideoQuality {
  switch (preset) {
    case '360p':
      return VideoQuality.LOW;
    case '480p':
      return VideoQuality.MEDIUM;
    default:
      return VideoQuality.HIGH;
  }
}

export function createLiveKitTransport(): CallTransport {
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    stopLocalTrackOnUnpublish: false,
    disconnectOnPageLeave: false,
    publishDefaults: {
      dtx: true,
      red: true,
      videoCodec: 'vp8',
      simulcast: true,
      videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
      videoEncoding: VideoPresets.h720.encoding,
    },
  });

  let events: TransportEvents = {};
  let localAudio: LocalAudioTrack | null = null;
  let localVideo: LocalVideoTrack | null = null;
  let currentPreset: VideoQualityPreset = 'auto';
  let intentionalDisconnect = false;

  function toParticipantView(p: Participant, isLocal: boolean): CallParticipantView {
    const micPub = p.getTrackPublication(Track.Source.Microphone);
    const camPub = p.getTrackPublication(Track.Source.Camera);
    const audioMedia = micPub?.track?.mediaStreamTrack ?? null;
    const videoMedia = camPub?.track?.mediaStreamTrack ?? null;
    return {
      sid: p.sid || p.identity,
      identity: p.identity,
      name: p.name || (isLocal ? 'Вы' : 'Участник'),
      isLocal,
      isHost: isHostMetadata(p.metadata),
      isSpeaking: p.isSpeaking,
      audioLevel: p.audioLevel ?? 0,
      micEnabled: Boolean(micPub && !micPub.isMuted),
      cameraEnabled: Boolean(camPub && !camPub.isMuted && videoMedia),
      connectionQuality: mapQuality(p.connectionQuality),
      videoTrack: camPub && !camPub.isMuted ? videoMedia : null,
      audioTrack: !isLocal && micPub ? audioMedia : null,
    };
  }

  function snapshotParticipants(): CallParticipantView[] {
    if (room.state === ConnectionState.Disconnected) return [];
    const list: CallParticipantView[] = [];
    if (room.localParticipant.identity) {
      list.push(toParticipantView(room.localParticipant, true));
    }
    for (const remote of room.remoteParticipants.values()) {
      list.push(toParticipantView(remote, false));
    }
    return list;
  }

  const emitParticipants = () => {
    events.onParticipantsChanged?.(snapshotParticipants());
  };

  room.on(RoomEvent.Connected, () => {
    events.onStateChange?.('connected');
    emitParticipants();
  });
  room.on(RoomEvent.Reconnecting, () => {
    events.onStateChange?.('reconnecting', 'Потеряна связь с медиасервером');
  });
  room.on(RoomEvent.Reconnected, () => {
    events.onStateChange?.('connected');
    emitParticipants();
  });
  room.on(RoomEvent.Disconnected, (reason) => {
    localAudio = null;
    localVideo = null;
    const mapped = intentionalDisconnect
      ? ({ reason: 'client-initiated', message: 'Отключено пользователем.' } satisfies TransportDisconnectEvent)
      : mapDisconnectReason(reason);
    intentionalDisconnect = false;
    events.onDisconnected?.(mapped);
  });

  const participantEvents = [
    RoomEvent.ParticipantConnected,
    RoomEvent.ParticipantDisconnected,
    RoomEvent.TrackPublished,
    RoomEvent.TrackUnpublished,
    RoomEvent.TrackSubscribed,
    RoomEvent.TrackUnsubscribed,
    RoomEvent.TrackMuted,
    RoomEvent.TrackUnmuted,
    RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished,
    RoomEvent.ParticipantNameChanged,
    RoomEvent.ParticipantMetadataChanged,
  ] as const;

  for (const ev of participantEvents) {
    room.on(ev, emitParticipants);
  }

  for (const ev of [RoomEvent.TrackMuted, RoomEvent.TrackUnmuted] as const) {
    room.on(ev, (publication, participant) => {
      if (participant !== room.localParticipant) return;
      if (publication.source === Track.Source.Microphone) {
        events.onLocalTrackMuted?.('audio', publication.isMuted);
      } else if (publication.source === Track.Source.Camera) {
        events.onLocalTrackMuted?.('video', publication.isMuted);
      }
    });
  }

  room.on(RoomEvent.TrackSubscribed, (_track, publication) => {
    if (publication.kind === Track.Kind.Video && 'setVideoQuality' in publication) {
      try {
        publication.setVideoQuality(remoteQualityForPreset(currentPreset));
      } catch {
        /* адаптация качества поддерживается не на всех треках */
      }
    }
    emitParticipants();
  });

  room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
    events.onActiveSpeakersChanged?.(speakers.map((s) => s.identity));
    emitParticipants();
  });

  room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
    events.onConnectionQualityChanged?.(participant.identity, mapQuality(quality));
    emitParticipants();
  });

  room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
    events.onAudioPlaybackChanged?.(room.canPlaybackAudio);
  });

  room.on(RoomEvent.MediaDevicesError, (err) => {
    events.onError?.(err);
  });

  async function applyLocalVideoBitrateCap(preset: VideoQualityPreset): Promise<void> {
    const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const sender = pub?.track?.sender;
    if (!sender) return;
    const cap = maxBitrateForPreset(preset);
    try {
      const params = sender.getParameters();
      if (params.encodings && params.encodings.length > 0) {
        for (const enc of params.encodings) {
          if (cap === undefined) delete enc.maxBitrate;
          else enc.maxBitrate = cap;
        }
        await sender.setParameters(params);
      }
    } catch {
      /* некоторые браузеры не разрешают менять параметры sender на лету */
    }
  }

  return {
    setEvents(next) {
      events = next;
    },

    async connect(url, token) {
      intentionalDisconnect = false;
      await room.connect(url, token, {
        autoSubscribe: true,
        maxRetries: 1,
        websocketTimeout: 10_000,
        peerConnectionTimeout: 12_000,
      });
      events.onAudioPlaybackChanged?.(room.canPlaybackAudio);
      emitParticipants();
    },

    async disconnect() {
      intentionalDisconnect = true;
      localAudio = null;
      localVideo = null;
      await room.disconnect(false);
    },

    async publishAudio(track) {
      if (localAudio) {
        await localAudio.replaceTrack(track, true);
        emitParticipants();
        return;
      }
      localAudio = new LocalAudioTrack(track, undefined, true);
      await room.localParticipant.publishTrack(localAudio, {
        source: Track.Source.Microphone,
        dtx: true,
        red: true,
      });
      emitParticipants();
    },

    async unpublishAudio() {
      if (!localAudio) return;
      const prev = localAudio;
      localAudio = null;
      await room.localParticipant.unpublishTrack(prev, false);
      emitParticipants();
    },

    async replaceAudioTrack(track) {
      if (!localAudio) {
        await this.publishAudio(track);
        return;
      }
      await localAudio.replaceTrack(track, true);
      emitParticipants();
    },

    async setAudioMuted(muted) {
      if (!localAudio) return;
      if (muted) await localAudio.mute();
      else await localAudio.unmute();
      emitParticipants();
    },

    async publishVideo(track, preset) {
      currentPreset = preset;
      if (localVideo) {
        await localVideo.replaceTrack(track, true);
        await applyLocalVideoBitrateCap(preset);
        emitParticipants();
        return;
      }
      localVideo = new LocalVideoTrack(track, undefined, true);
      await room.localParticipant.publishTrack(localVideo, {
        source: Track.Source.Camera,
        videoCodec: 'vp8',
        simulcast: true,
        videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
        videoEncoding: VideoPresets.h720.encoding,
      });
      await applyLocalVideoBitrateCap(preset);
      emitParticipants();
    },

    async unpublishVideo() {
      if (!localVideo) return;
      const prev = localVideo;
      localVideo = null;
      await room.localParticipant.unpublishTrack(prev, false);
      emitParticipants();
    },

    async replaceVideoTrack(track) {
      if (!localVideo) {
        await this.publishVideo(track, currentPreset);
        return;
      }
      await localVideo.replaceTrack(track, true);
      emitParticipants();
    },

    async setVideoMuted(muted) {
      if (!localVideo) return;
      if (muted) await localVideo.mute();
      else await localVideo.unmute();
      emitParticipants();
    },

    async setVideoQualityPreset(preset) {
      currentPreset = preset;
      await applyLocalVideoBitrateCap(preset);
      const remoteQuality = remoteQualityForPreset(preset);
      for (const remote of room.remoteParticipants.values() as Iterable<RemoteParticipant>) {
        const camPub = remote.getTrackPublication(Track.Source.Camera);
        if (camPub && 'setVideoQuality' in camPub) {
          try {
            camPub.setVideoQuality(remoteQuality);
          } catch {
            /* не все кодеки поддерживают смену слоя */
          }
        }
      }
    },

    async switchAudioOutput(deviceId) {
      try {
        return await room.switchActiveDevice('audiooutput', deviceId || 'default');
      } catch {
        return false;
      }
    },

    async startAudioPlayback() {
      await room.startAudio();
      events.onAudioPlaybackChanged?.(room.canPlaybackAudio);
    },

    getParticipants: snapshotParticipants,

    async getStatsReports() {
      const reports: RTCStatsReport[] = [];
      const engine = (
        room as unknown as {
          engine?: {
            pcManager?: {
              publisher?: { getStats?: () => Promise<RTCStatsReport> | undefined };
              subscriber?: { getStats?: () => Promise<RTCStatsReport> | undefined };
            };
          };
        }
      ).engine;
      const pcManager = engine?.pcManager;
      const pubPromise = pcManager?.publisher?.getStats?.();
      const pubStats = pubPromise ? await pubPromise.catch(() => undefined) : undefined;
      if (pubStats) reports.push(pubStats);
      const subPromise = pcManager?.subscriber?.getStats?.();
      const subStats = subPromise ? await subPromise.catch(() => undefined) : undefined;
      if (subStats && subStats !== pubStats) reports.push(subStats);
      if (reports.length === 0) {
        for (const pub of room.localParticipant.trackPublications.values()) {
          const r = await pub.track?.getRTCStatsReport().catch(() => undefined);
          if (r) reports.push(r);
        }
        for (const remote of room.remoteParticipants.values()) {
          for (const pub of remote.trackPublications.values()) {
            const r = await pub.track?.getRTCStatsReport().catch(() => undefined);
            if (r) reports.push(r);
          }
        }
      }
      return reports;
    },

    async dispose() {
      events = {};
      localAudio = null;
      localVideo = null;
      intentionalDisconnect = true;
      await room.dispose().catch(() => {});
    },
  };
}
