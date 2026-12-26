import { beforeEach, describe, expect, it } from 'vitest';
import { LogBuilder } from '../../core/tests/helpers';
import { useSessionStore } from '../src/store/session-store';

const state = useSessionStore.getState;
const gate = {
  pointA: { latitude: 29, longitude: 120 },
  pointB: { latitude: 31, longitude: 120 },
};

function recording(start = 0) {
  const builder = new LogBuilder().addLogHeader();
  for (const [i, time] of [0, 100, 300, 500, 600, 700].entries()) {
    builder.addGPSLocation({ timestampMs: start + time, latitude: 30, longitude: 120 + (i % 4 < 2 ? -0.001 : 0.001) });
  }
  builder.addGPSLocation({ timestampMs: start + 800, latitude: 30, longitude: 120.001 });
  return new Blob([builder.build()]);
}

beforeEach(() => useSessionStore.setState(useSessionStore.getInitialState(), true));

describe('recording replacement', () => {
  it('ignores an older read completing after a newer log or failing after it', async () => {
    const older = await recording().arrayBuffer();
    const latest = await recording(900).arrayBuffer();
    const first = state().loadFile({ arrayBuffer: () => Promise.resolve().then(() => older) });
    const second = state().loadFile({ arrayBuffer: () => Promise.resolve().then(() => { throw new Error('obsolete read'); }) });
    const third = state().loadFile({ arrayBuffer: async () => latest });
    await Promise.all([first, second, third]);
    expect(state().track?.[0].timestampMs).toBe(900);
    expect(state().error).toBeNull();
  });

  it('keeps the active lap on invalid or fully filtered input, then clears it on a valid replacement', async () => {
    await state().loadFile(recording());
    state().processTrack();
    state().setPlayback({ currentTime: 500 });
    const session = state().session;
    const filtered = new LogBuilder().addGPSQuality({ timestampMs: 0, fixType: 2 })
      .addGPSLocation({ timestampMs: 0, latitude: 30, longitude: 120 })
      .addGPSLocation({ timestampMs: 100, latitude: 30, longitude: 120.01 }).build();
    for (const file of [new Blob(['invalid']), new Blob([filtered])]) {
      await state().loadFile(file);
      expect(state().session).toBe(session);
      expect(state().playback.currentTime).toBe(500);
      expect(state().error).toBeTruthy();
    }
    await state().loadFile(recording(900));
    expect(state().session).toBeNull();
    expect(state().error).toBeNull();
    expect(state().pointIndex).toBe(0);
  });
});

describe('gate and lap selection', () => {
  it('recovers from a missed gate, preserves a good split on retry and clears stale comparison on single lap', async () => {
    await state().loadFile(recording());
    const miss = { ...gate, pointB: { latitude: 29.5, longitude: 120 } };
    state().setGateMode(true);
    state().processTrack(miss);
    expect(state().session).toBeNull();
    expect(state().gateMode).toBe(false);
    expect(state().error).toMatch(/No complete laps/);
    state().processTrack(gate);
    expect(state().session?.laps.map(l => l.durationMs)).toEqual([300, 200]);
    expect(state().referenceLapIndex).toBe(1);
    expect(state().lapDelta?.totalTimeDeltaMs).toBe(100);
    state().setPlayback({ currentTime: 190, speed: 4, isPlaying: true });
    expect(state().pointIndex).toBe(1);
    state().selectCurrentLap(1);
    expect(state().playback).toEqual({ currentTime: 0, speed: 4, isPlaying: false });
    expect(state().pointIndex).toBe(0);
    expect(state().lapDelta).toBeNull();
    state().selectReferenceLap(0);
    expect(state().lapDelta?.totalTimeDeltaMs).toBe(-100);
    state().processTrack(miss);
    expect(state().startFinishGate).toBe(gate);
    expect(state().currentLapIndex).toBe(1);
    state().setGateMode(true);
    state().processTrack();
    expect(state().session?.laps[0].durationMs).toBe(800);
    expect(state().gateMode).toBe(false);
    expect(state().startFinishGate).toBeNull();
    expect(state().lapDelta).toBeNull();
    expect(state().referenceLapIndex).toBeNull();
  });
});
