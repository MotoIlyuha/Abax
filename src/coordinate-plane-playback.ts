import {
  advanceParameterTracks,
  applyParameterTracks,
  readParameterTracks,
  storedParameter,
  trackPhase,
  type ParameterTrack,
  type ParameterTracks,
} from './coordinate-plane-parameters';
import { canManagePlaneGraphs, onChange, onFinishBoardEdits, pushHistory, replaceElements, state } from './state';
import type { CoordinatePlaneEl, Element, PlaneParameter } from './types';

interface Playback {
  pageId: string;
  elId: string;
  tracks: ParameterTracks;
  at: number;
  remote?: true;
  dragging?: string;
  sentAt?: number;
}

export interface PlaybackUpdate {
  pageId: string;
  elId: string;
  tracks: ParameterTracks;
  active: boolean;
  dragging?: string;
}

const sessions = new Map<string, Playback>();
const snapshots = new WeakMap<
  CoordinatePlaneEl,
  {
    tracks: ParameterTracks;
    revision: number;
    playing: boolean;
    plane: CoordinatePlaneEl;
  }
>();
const dynamicPlanes = new WeakMap<CoordinatePlaneEl, { source: CoordinatePlaneEl; names: ReadonlySet<string> }>();
const listeners = new Set<() => void>();
let revision = 0;
let frame = 0;
let frameTime = 0;
let sendUpdate: (update: PlaybackUpdate) => void = () => {};
const key = (pageId: string, elId: string) => JSON.stringify([pageId, elId]);
function trackPlaying(track: ParameterTrack, session: Playback, now: number): boolean {
  return (
    track.motion === 'playing' &&
    (!session.remote || track.parameter.mode !== 'once' || trackPhase(track, now - session.at) < 1)
  );
}

const playing = (session: Playback) =>
  Object.values(session.tracks).some((track) => trackPlaying(track, session, frameTime));
const needsFrames = (session: Playback) => (!session.remote || session.pageId === state.pageId) && playing(session);
const editable = (plane: CoordinatePlaneEl) =>
  canManagePlaneGraphs() && state.view === 'board' && state.board.elements.includes(plane);

function invalidate(): void {
  revision++;
  frameTime = performance.now();
  for (const listener of listeners) listener();
  if (!frame && [...sessions.values()].some(needsFrames)) frame = requestAnimationFrame(advance);
}

function advance(now: number): void {
  frame = 0;
  if (now - frameTime < 28) {
    frame = requestAnimationFrame(advance);
    return;
  }
  for (const session of sessions.values()) {
    if (session.remote || !playing(session)) continue;
    const elapsed = now - session.at;
    const next = advanceParameterTracks(session.tracks, elapsed);
    let completed = false;
    for (const track of Object.values(next)) {
      if (track.motion === 'playing' && track.parameter.mode === 'once' && track.phase >= 1) {
        track.motion = 'held';
        completed = true;
      }
    }
    if (completed) {
      session.at = now;
      session.tracks = next;
      publish(session);
    }
  }
  invalidate();
}

export function onPlanePlaybackChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function currentPlane(session: Playback): CoordinatePlaneEl | undefined {
  return (
    state.project.pages
      .find((page) => page.id === session.pageId)
      ?.elements.find((el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && el.id === session.elId) ??
    (session.pageId === state.pageId
      ? state.board.elements.find(
          (el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && el.id === session.elId,
        )
      : undefined)
  );
}

export function initPlanePlayback(send: (update: PlaybackUpdate) => void): void {
  sendUpdate = send;
  onFinishBoardEdits(finishLocalPlanePlayback);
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
      const plane = currentPlane(session);
      const tracks = Object.entries(session.tracks);
      const retained = tracks.filter(([name]) => plane && storedParameter(plane, name));
      if (tracks.length === retained.length) continue;
      if (retained.length) {
        session.tracks = Object.fromEntries(retained);
        if (session.dragging && !Object.hasOwn(session.tracks, session.dragging)) session.dragging = undefined;
        if (!session.remote && !session.dragging && session.pageId === state.pageId) publish(session);
      } else sessions.delete(id);
      invalidate();
    }
    if (pageId !== state.pageId) {
      pageId = state.pageId;
      if (sessions.size) invalidate();
    }
  });
}

export function finishLocalPlanePlayback(): void {
  for (const session of sessions.values()) if (!session.remote) finish(session);
}

export function resetRoomPlanePlayback(): void {
  for (const [id, session] of sessions) {
    if (session.remote) sessions.delete(id);
    else finish(session);
  }
  invalidate();
}

export function receivePlanePlayback(raw: Record<string, unknown>, latency: number): void {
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
  const session: Playback = { pageId, elId, tracks: {}, at, remote: true };
  const plane = currentPlane(session);
  const tracks = plane && readParameterTracks(raw.tracks, plane);
  if (!tracks) return;
  session.tracks = tracks;
  if (typeof dragging === 'string' && tracks[dragging]?.motion === 'held') session.dragging = dragging;
  sessions.set(id, session);
  invalidate();
}

export function planePlaybackSnapshot(plane: CoordinatePlaneEl, pageId: string): CoordinatePlaneEl {
  const session = sessions.get(key(pageId, plane.id));
  if (!session) return plane;
  const isPlaying = playing(session);
  const cached = snapshots.get(plane);
  if (
    cached?.tracks === session.tracks &&
    cached.playing === isPlaying &&
    (!isPlaying || cached.revision === revision)
  ) {
    return cached.plane;
  }
  const snapshot = applyParameterTracks(plane, session.tracks, frameTime - session.at);
  const names = new Set(
    Object.entries(session.tracks)
      .filter(([name, track]) => trackPlaying(track, session, frameTime) || name === session.dragging)
      .map(([name]) => name),
  );
  if (names.size) dynamicPlanes.set(snapshot, { source: plane, names });
  snapshots.set(plane, { tracks: session.tracks, revision, playing: isPlaying, plane: snapshot });
  return snapshot;
}

export function hasPlanePlayback(pageId: string): boolean {
  return [...sessions.values()].some((session) => session.pageId === pageId);
}

export function graphExportSnapshot(elements: readonly Element[], pageId: string): Element[] {
  const now = performance.now();
  return elements.map((el) => {
    if (el.type !== 'coordinatePlane') return el;
    const session = sessions.get(key(pageId, el.id));
    return session ? applyParameterTracks(el, session.tracks, now - session.at) : el;
  });
}

export function movingPlaneParameters(plane: CoordinatePlaneEl) {
  return dynamicPlanes.get(plane);
}

export function planePlaybackMotion(plane: CoordinatePlaneEl, name: string): ParameterTrack['motion'] | undefined {
  return sessions.get(key(state.pageId, plane.id))?.tracks[name]?.motion;
}

function editSession(plane: CoordinatePlaneEl, name: string): Playback | undefined {
  if (!editable(plane) || !storedParameter(plane, name)) return;
  const id = key(state.pageId, plane.id);
  const now = performance.now();
  const previous = sessions.get(id);
  if (previous?.remote) return;
  const session = previous ?? { pageId: state.pageId, elId: plane.id, tracks: {}, at: now };
  session.tracks = advanceParameterTracks(session.tracks, now - session.at);
  session.at = now;
  sessions.set(id, session);
  return session;
}

function persist(plane: CoordinatePlaneEl, replacement: CoordinatePlaneEl): void {
  if (JSON.stringify(plane.parameters) === JSON.stringify(replacement.parameters)) return;
  pushHistory(state.board.elements);
  replaceElements(
    state.board.elements.map((el) => (el === plane ? replacement : el)),
    plane.id,
  );
}

function finish(session: Playback): void {
  sessions.delete(key(session.pageId, session.elId));
  const plane = currentPlane(session);
  if (plane && session.pageId === state.pageId && canManagePlaneGraphs()) {
    const tracks = advanceParameterTracks(session.tracks, performance.now() - session.at);
    for (const track of Object.values(tracks)) track.motion = 'held';
    persist(plane, applyParameterTracks(plane, tracks, 0));
    sendUpdate({ pageId: session.pageId, elId: session.elId, tracks, active: false });
  }
  invalidate();
}

function publish(session: Playback, throttle = false): void {
  if (!session.dragging && !Object.values(session.tracks).some((track) => track.motion !== 'held')) {
    finish(session);
    return;
  }
  const now = performance.now();
  if (!throttle || now - (session.sentAt ?? -Infinity) >= 80) {
    session.sentAt = now;
    sendUpdate({
      pageId: session.pageId,
      elId: session.elId,
      tracks: advanceParameterTracks(session.tracks, now - session.at),
      active: true,
      ...(session.dragging && { dragging: session.dragging }),
    });
  }
  invalidate();
}

export function togglePlaneParameter(plane: CoordinatePlaneEl, name: string): void {
  const session = editSession(plane, name);
  if (!session) return;
  const track = session.tracks[name];
  if (track?.motion === 'playing' || track?.motion === 'paused') {
    track.motion = track.motion === 'playing' ? 'paused' : 'playing';
  } else {
    const parameter = track?.parameter ?? storedParameter(plane, name)!;
    const phase = (parameter.value - parameter.min) / (parameter.max - parameter.min);
    session.tracks[name] = { parameter, phase: phase >= 1 && parameter.mode === 'once' ? 0 : phase, motion: 'playing' };
  }
  publish(session);
}

export function finishPlaneParameterDrag(pageId: string, elId: string, name: string): void {
  const session = sessions.get(key(pageId, elId));
  if (!session || session.remote || session.dragging !== name) return;
  session.dragging = undefined;
  publish(session);
}

export function setPlaneParameterValue(plane: CoordinatePlaneEl, name: string, value: number, dragging = false): void {
  if (!Number.isFinite(value)) return;
  const session = editSession(plane, name);
  if (!session) return;
  const parameter = session.tracks[name]?.parameter ?? storedParameter(plane, name)!;
  const clamped = Math.max(parameter.min, Math.min(parameter.max, value));
  session.tracks[name] = { parameter: { ...parameter, value: clamped }, phase: 0, motion: 'held' };
  session.dragging = dragging ? name : undefined;
  publish(session, dragging);
}

export type PlaneParameterOptions = Partial<Pick<PlaneParameter, 'step' | 'duration' | 'mode' | 'speed'>>;

export function updatePlaneParameterOptions(
  plane: CoordinatePlaneEl,
  name: string,
  options: PlaneParameterOptions,
): void {
  const saved = storedParameter(plane, name);
  if (!saved || !editable(plane)) return;
  const active = sessions.get(key(state.pageId, plane.id));
  if (active?.remote) return;
  const session = active?.tracks[name] && editSession(plane, name);
  let replacement = { ...saved, ...options };
  if (session) {
    const track = session.tracks[name];
    const parameter = { ...track.parameter, ...options };
    const phase =
      parameter.mode === track.parameter.mode
        ? track.phase
        : (parameter.value - parameter.min) / (parameter.max - parameter.min);
    session.tracks[name] = { ...track, parameter, phase };
    replacement =
      track.motion === 'held'
        ? parameter
        : { ...parameter, value: Math.max(parameter.min, Math.min(parameter.max, saved.value)) };
  }
  // Настройки записываются сразу, текущее значение анимации - при завершении сеанса.
  persist(plane, { ...plane, parameters: { ...plane.parameters, [name]: replacement } });
  if (session) publish(session);
}

export function setPlaneParameterSettings(
  plane: CoordinatePlaneEl,
  name: string,
  parameter: PlaneParameter,
  dragging?: boolean,
): void {
  const session = editSession(plane, name);
  if (!session) return;
  const previous = session.tracks[name];
  const ascending = (parameter.value - parameter.min) / (parameter.max - parameter.min);
  const phase = parameter.mode === 'alternate' && previous && trackPhase(previous, 0) > 1 ? 2 - ascending : ascending;
  const motion = dragging === undefined && previous?.motion === 'paused' ? 'paused' : 'held';
  session.tracks[name] = { parameter, phase, motion };
  session.dragging = dragging ? name : undefined;
  publish(session, dragging);
}
