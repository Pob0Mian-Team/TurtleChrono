import { create } from 'zustand';
import { computeLapDelta, parseLog, prepareTrack, sessionFromTrack } from '@turtlechrono/core';
import type { Gate, GPSPoint, LapDelta, LogHeader, ProcessedSession } from '@turtlechrono/core';
import { nearestPoint } from '../utils/track';

export type ChartType = 'speed' | 'delta';

interface PlaybackState {
  currentTime: number;
  isPlaying: boolean;
  speed: 1 | 2 | 4;
}

interface SessionStore {
  track: GPSPoint[] | null;
  logHeader: LogHeader | null;
  hasIMU: boolean;
  session: ProcessedSession | null;
  currentLapIndex: number;
  referenceLapIndex: number | null;
  startFinishGate: Gate | null;
  playback: PlaybackState;
  pointIndex: number;
  lapDelta: LapDelta | null;
  mapReady: boolean;
  gateMode: boolean;
  error: string | null;
  enabledCharts: ChartType[];

  loadFile: (file: Pick<File, 'arrayBuffer'>) => Promise<void>;
  processTrack: (gate?: Gate) => void;
  selectCurrentLap: (index: number) => void;
  selectReferenceLap: (index: number | null) => void;
  setPlayback: (partial: Partial<PlaybackState>) => void;
  setMapReady: (ready: boolean) => void;
  setGateMode: (mode: boolean) => void;
  toggleChart: (type: ChartType) => void;
}

const start = { currentTime: 0, isPlaying: false, speed: 1 } as const;

function comparison(session: ProcessedSession, currentLapIndex: number, referenceLapIndex: number | null) {
  const lapDelta = referenceLapIndex !== null && referenceLapIndex !== currentLapIndex
    ? computeLapDelta(session.laps[currentLapIndex], session.laps[referenceLapIndex]) : null;
  return { currentLapIndex, referenceLapIndex, lapDelta };
}

export const useSessionStore = create<SessionStore>((set, get) => {
  let latestLoad = 0;
  return {
    track: null,
    logHeader: null,
    hasIMU: false,
    session: null,
    currentLapIndex: 0,
    referenceLapIndex: null,
    startFinishGate: null,
    playback: start,
    pointIndex: 0,
    lapDelta: null,
    mapReady: false,
    gateMode: false,
    error: null,
    enabledCharts: ['speed', 'delta'],

    async loadFile(file) {
      const id = ++latestLoad;
      try {
        const buffer = await file.arrayBuffer();
        if (id !== latestLoad) return;
        const raw = parseLog(buffer);
        const track = prepareTrack(raw);
        if (track.length < 2 || track[0].timestampMs === track[track.length - 1].timestampMs) {
          set({ error: 'Not enough valid GPS samples for playback.' });
          return;
        }
        // Commit only a usable recording. A failed replacement keeps the current lap and POV.
        set({
          track, logHeader: raw.header, hasIMU: raw.imu.length > 0,
          session: null, startFinishGate: null, gateMode: false, error: null,
          currentLapIndex: 0, referenceLapIndex: null, lapDelta: null,
          playback: start, pointIndex: 0,
        });
      } catch (e) {
        if (id === latestLoad) set({ error: e instanceof Error ? e.message : 'Failed to load log file.' });
      }
    },

    processTrack(gate) {
      const { track, playback } = get();
      if (!track) return;
      const session = sessionFromTrack(track, gate);
      if (!session.laps.length) {
        set({ gateMode: false, error: 'No complete laps. Place the gate where the kart passes at least twice, or use a single lap.' });
        return;
      }
      set({
        session, startFinishGate: gate ?? null, gateMode: false, error: null,
        ...comparison(session, 0, gate ? session.bestLapIndex : null),
        playback: { ...start, speed: playback.speed }, pointIndex: 0,
      });
    },

    selectCurrentLap(index) {
      const { session, referenceLapIndex, playback } = get();
      if (!session) return;
      set({ ...comparison(session, index, referenceLapIndex), playback: { ...start, speed: playback.speed }, pointIndex: 0 });
    },
    selectReferenceLap(index) {
      const { session, currentLapIndex } = get();
      if (session) set(comparison(session, currentLapIndex, index));
    },
    setPlayback(partial) {
      const state = get();
      const playback = { ...state.playback, ...partial };
      const lap = state.session?.laps[state.currentLapIndex];
      if (lap && partial.currentTime !== undefined) {
        const pointIndex = nearestPoint(lap.points, 'timestampMs', lap.startTimeMs + playback.currentTime);
        set({ playback, pointIndex });
      } else {
        set({ playback });
      }
    },
    setMapReady: (mapReady) => set({ mapReady }),
    setGateMode: (gateMode) => set({ gateMode, error: null }),
    toggleChart(type) {
      const { enabledCharts } = get();
      if (!enabledCharts.includes(type)) {
        set({ enabledCharts: [...enabledCharts, type] });
      } else if (enabledCharts.length > 1) {
        set({ enabledCharts: enabledCharts.filter(t => t !== type) });
      }
    },
  };
});
