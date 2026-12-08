import {
  advanceTrigTracks,
  applyTrigTracks,
  readTrigTracks,
  trigCircleAnimationOf,
  trigPhaseForAngle,
  type TrigPlaybackTrack,
  type TrigPlaybackTracks,
} from './trigonometric-circle';
import { clampTrigAngle } from './trigonometric-circle-math';
import { canManageTrigCircle, onChange, onFinishBoardEdits, pushHistory, replaceElements, state } from './state';
import type { Element, TrigonometricCircleAnimation, TrigonometricCircleEl } from './types';

interface TrigPlayback {
  pageId: string;
  elId: string;
  tracks: TrigPlaybackTracks;
  at: number;
  remote?: true;
  dragging?: string;
  sentAt?: number;
}

export interface TrigPlaybackUpdate {
  pageId: string;
  elId: string;
  tracks: TrigPlaybackTracks;
  active: boolean;
  dragging?: string;
}

const sessions = new Map<string, TrigPlayback>();
const snapshots = new WeakMap<
  TrigonometricCircleEl,
  {
    tracks: TrigPlaybackTracks;
    revision: number;
    playing: boolean;
    circle: TrigonometricCircleEl;
  }
>();
const listeners = new Set<() => void>();
let revision = 0;
let frame = 0;
let frameTime = 0;
let sendUpdate: (update: TrigPlaybackUpdate) => void = () => {};

const key = (pageId: string, elId: string) => JSON.stringify([pageId, elId]);

function trackPlaying(track: TrigPlaybackTrack, session: TrigPlayback, now: number): boolean {
  if (track.motion !== 'playing') return false;
  if (!session.remote || track.animation.mode !== 'once') return true;
  const elapsed = Math.max(0, now - session.at);
  const nextPhase = track.phase + (elapsed * (track.animation.speed ?? 1)) / 1000 / track.animation.duration;
  return nextPhase < 1;
}

const playing = (session: TrigPlayback) => trackPlaying(session.tracks.angle, session, frameTime);
const needsFrames = (session: TrigPlayback) => (!session.remote || session.pageId === state.pageId) && playing(session);
const editable = (circle: TrigonometricCircleEl) =>
  canManageTrigCircle() && state.view === 'board' && state.board.elements.includes(circle);

function invalidate(): void {
  revision++;
  frameTime = performance.now();
  for (const listener of listeners) listener();
  if (!frame && [...sessions.values()].some(needsFrames)) frame = requestAnimationFrame(advance);
}

function advance(now: number): void {
  frame = 0;
  if (now - frameTime < 16) {
    frame = requestAnimationFrame(advance);
    return;
  }
  for (const session of sessions.values()) {
    if (session.remote || !playing(session)) continue;
    const elapsed = now - session.at;
    const next = advanceTrigTracks(session.tracks, elapsed);
    if (next.angle.motion === 'playing' && next.angle.animation.mode === 'once' && next.angle.phase >= 1) {
      next.angle.motion = 'held';
      session.at = now;
      session.tracks = next;
      publish(session);
    }
  }
  invalidate();
}

export function onTrigPlaybackChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function currentCircle(session: TrigPlayback): TrigonometricCircleEl | undefined {
  return (
    state.project.pages
      .find((page) => page.id === session.pageId)
      ?.elements.find(
        (el): el is TrigonometricCircleEl => el.type === 'trigonometricCircle' && el.id === session.elId,
      ) ??
    (session.pageId === state.pageId
      ? state.board.elements.find(
          (el): el is TrigonometricCircleEl => el.type === 'trigonometricCircle' && el.id === session.elId,
        )
      : undefined)
  );
}

export function initTrigPlayback(send: (update: TrigPlaybackUpdate) => void): void {
  sendUpdate = send;
  onFinishBoardEdits(finishLocalTrigPlayback);
  let projectId = state.project.id;
  let pageId = state.pageId;
  onChange(() => {
    if (projectId !== state.project.id) {
      projectId = state.project.id;
      if (sessions.size) {
        sessions.clear();
        invalidate();
      }
    }
    for (const [id, session] of sessions) {
      if (currentCircle(session)) continue;
      sessions.delete(id);
      invalidate();
    }
    if (pageId !== state.pageId) {
      pageId = state.pageId;
      if (sessions.size) invalidate();
    }
  });
}

export function finishLocalTrigPlayback(): void {
  for (const session of sessions.values()) if (!session.remote) finish(session);
}

export function resetRoomTrigPlayback(): void {
  for (const [id, session] of sessions) {
    if (session.remote) sessions.delete(id);
    else finish(session);
  }
  invalidate();
}

export function receiveTrigPlayback(raw: Record<string, unknown>, latency: number): void {
  const { pageId, elId, active, ageMs, dragging } = raw;
  if (typeof pageId !== 'string' || typeof elId !== 'string' || typeof active !== 'boolean') return;
  const id = key(pageId, elId);
  if (sessions.get(id) && !sessions.get(id)!.remote) return;
  if (!active) {
    if (sessions.delete(id)) invalidate();
    return;
  }
  const at =
    performance.now() - latency - (typeof ageMs === 'number' && Number.isFinite(ageMs) ? Math.max(0, ageMs) : 0);
  const session: TrigPlayback = {
    pageId,
    elId,
    tracks: undefined as unknown as TrigPlaybackTracks,
    at,
    remote: true,
  };
  const circle = currentCircle(session);
  const tracks = circle && readTrigTracks(raw.tracks);
  if (!tracks) return;
  session.tracks = tracks;
  if (typeof dragging === 'string' && tracks.angle.motion === 'held') session.dragging = dragging;
  sessions.set(id, session);
  invalidate();
}

export function trigPlaybackSnapshot(circle: TrigonometricCircleEl, pageId: string): TrigonometricCircleEl {
  const session = sessions.get(key(pageId, circle.id));
  if (!session) return circle;
  const isPlaying = playing(session);
  const cached = snapshots.get(circle);
  if (
    cached?.tracks === session.tracks &&
    cached.playing === isPlaying &&
    (!isPlaying || cached.revision === revision)
  ) {
    return cached.circle;
  }
  const snapshot = applyTrigTracks(circle, session.tracks, frameTime - session.at);
  snapshots.set(circle, { tracks: session.tracks, revision, playing: isPlaying, circle: snapshot });
  return snapshot;
}

export function hasTrigPlayback(pageId: string): boolean {
  return [...sessions.values()].some((session) => session.pageId === pageId);
}

export function trigExportSnapshot(elements: readonly Element[], pageId: string): Element[] {
  const now = performance.now();
  return elements.map((el) => {
    if (el.type !== 'trigonometricCircle') return el;
    const session = sessions.get(key(pageId, el.id));
    return session ? applyTrigTracks(el, session.tracks, now - session.at) : el;
  });
}

export function trigPlaybackMotion(circle: TrigonometricCircleEl): TrigPlaybackTrack['motion'] | undefined {
  return sessions.get(key(state.pageId, circle.id))?.tracks.angle.motion;
}

export function isTrigPlaying(circle: TrigonometricCircleEl): boolean {
  return trigPlaybackMotion(circle) === 'playing';
}

function editSession(circle: TrigonometricCircleEl): TrigPlayback | undefined {
  if (!editable(circle)) return;
  const id = key(state.pageId, circle.id);
  const now = performance.now();
  const previous = sessions.get(id);
  if (previous?.remote) return;
  const session =
    previous ??
    ({
      pageId: state.pageId,
      elId: circle.id,
      tracks: {
        angle: {
          angle: circle.angle,
          animation: trigCircleAnimationOf(circle),
          phase: trigPhaseForAngle(circle.angle, trigCircleAnimationOf(circle)),
          motion: 'held',
        },
      },
      at: now,
    } satisfies TrigPlayback);
  session.tracks = advanceTrigTracks(session.tracks, now - session.at);
  session.at = now;
  sessions.set(id, session);
  return session;
}

function persist(circle: TrigonometricCircleEl, replacement: TrigonometricCircleEl): void {
  if (
    circle.angle === replacement.angle &&
    JSON.stringify(circle.animation) === JSON.stringify(replacement.animation)
  ) {
    return;
  }
  pushHistory(state.board.elements);
  replaceElements(
    state.board.elements.map((el) => (el === circle ? replacement : el)),
    circle.id,
  );
}

function finish(session: TrigPlayback): void {
  sessions.delete(key(session.pageId, session.elId));
  const circle = currentCircle(session);
  if (circle && session.pageId === state.pageId && canManageTrigCircle()) {
    const tracks = advanceTrigTracks(session.tracks, performance.now() - session.at);
    tracks.angle.motion = 'held';
    persist(circle, applyTrigTracks(circle, tracks, 0));
    sendUpdate({ pageId: session.pageId, elId: session.elId, tracks, active: false });
  }
  invalidate();
}

function publish(session: TrigPlayback, throttle = false): void {
  if (!session.dragging && session.tracks.angle.motion === 'held') {
    finish(session);
    return;
  }
  const now = performance.now();
  if (!throttle || now - (session.sentAt ?? -Infinity) >= 80) {
    session.sentAt = now;
    sendUpdate({
      pageId: session.pageId,
      elId: session.elId,
      tracks: advanceTrigTracks(session.tracks, now - session.at),
      active: true,
      ...(session.dragging && { dragging: session.dragging }),
    });
  }
  invalidate();
}

export function toggleTrigPlayback(circle: TrigonometricCircleEl): void {
  const session = editSession(circle);
  if (!session) return;
  const track = session.tracks.angle;
  if (track.motion === 'playing' || track.motion === 'paused') {
    track.motion = track.motion === 'playing' ? 'paused' : 'playing';
  } else {
    const animation = trigCircleAnimationOf(circle);
    let phase = trigPhaseForAngle(circle.angle, animation);
    if (animation.mode === 'once' && phase >= 1) phase = 0;
    session.tracks = {
      angle: {
        angle: circle.angle,
        animation,
        phase,
        motion: 'playing',
      },
    };
  }
  publish(session);
}

export function stopTrigPlayback(circle: TrigonometricCircleEl): void {
  const session = sessions.get(key(state.pageId, circle.id));
  if (!session || session.remote) return;
  finish(session);
}

export function setTrigAngleLive(circle: TrigonometricCircleEl, angle: number, dragging = false): void {
  if (!Number.isFinite(angle) || !editable(circle)) return;
  const clamped = clampTrigAngle(angle);
  if (!dragging) {
    const existing = sessions.get(key(state.pageId, circle.id));
    if (existing && !existing.remote) {
      const animation = existing.tracks.angle.animation;
      existing.tracks = {
        angle: {
          angle: clamped,
          animation,
          phase: trigPhaseForAngle(clamped, animation),
          motion: existing.tracks.angle.motion === 'playing' ? 'paused' : existing.tracks.angle.motion,
        },
      };
      existing.at = performance.now();
      existing.dragging = undefined;
      finish(existing);
      return;
    }
    persist(circle, { ...circle, angle: clamped });
    return;
  }
  const session = editSession(circle);
  if (!session) return;
  const animation = session.tracks.angle.animation;
  session.tracks = {
    angle: {
      angle: clamped,
      animation,
      phase: trigPhaseForAngle(clamped, animation),
      motion: 'held',
    },
  };
  session.dragging = 'angle';
  publish(session, true);
}

export function finishTrigAngleDrag(pageId: string, elId: string): void {
  const session = sessions.get(key(pageId, elId));
  if (!session || session.remote || session.dragging !== 'angle') return;
  session.dragging = undefined;
  publish(session);
}

export function updateTrigAnimationOptions(
  circle: TrigonometricCircleEl,
  patch: Partial<TrigonometricCircleAnimation>,
): void {
  if (!editable(circle)) return;
  const currentAnim = trigCircleAnimationOf(circle);
  const nextAnim: TrigonometricCircleAnimation = { ...currentAnim, ...patch };
  const session = sessions.get(key(state.pageId, circle.id));
  if (session && !session.remote) {
    const now = performance.now();
    const advanced = advanceTrigTracks(session.tracks, now - session.at);
    const liveAngle = advanced.angle.angle;
    session.tracks = {
      angle: {
        angle: liveAngle,
        animation: nextAnim,
        phase: trigPhaseForAngle(liveAngle, nextAnim),
        motion: advanced.angle.motion,
      },
    };
    session.at = now;
    persist(circle, { ...circle, animation: nextAnim });
    if (session.tracks.angle.motion !== 'held' || session.dragging) publish(session);
    else invalidate();
    return;
  }
  persist(circle, { ...circle, animation: nextAnim });
}
