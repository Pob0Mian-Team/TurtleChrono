import { expect, it } from 'vitest';
import { filterGPS, sessionFromTrack } from '@turtlechrono/core';
import { gForceEnvelope } from '../src/utils/g-force';

function readings(values: [number, number][]) {
  const track = filterGPS(values.map((_, i) => ({
    timestampMs: i * 100, latitude: 30, longitude: i === 0 || i >= 4 ? 119.99 : 120.01,
    speedKmh: 30, courseDeg: 0,
  })), []);
  values.forEach(([lateral, longitudinal], i) => {
    track[i].vehicleAccel = { lateral, longitudinal, source: 'fused' };
  });
  return track;
}

it('fits the combined peak including samples outside timed laps without reordering the log', () => {
  const track = readings([[3, 4], [0, 0], [0, 2], [-2, 0], [0, -2], [4, 0]]);
  const session = sessionFromTrack(track, {
    pointA: { latitude: 29, longitude: 120 }, pointB: { latitude: 31, longitude: 120 },
  });
  expect(gForceEnvelope(session.laps[0].points)?.peak).toBe(2);
  const envelope = gForceEnvelope(session.points)!;
  expect(envelope.peak).toBe(5);
  expect(envelope.boundary.map(a => [a.lateral, a.longitudinal])).toEqual([[4, 0], [3, 4], [0, 2], [-2, 0], [0, -2]]);
  expect(track.map(p => p.timestampMs)).toEqual([0, 100, 200, 300, 400, 500]);
});

it('keeps the endpoints of collinear readings and ignores missing or invalid measurements', () => {
  const track = readings([[0, 0], [1, 1], [-1, -1], [1, 1], [Infinity, 0], [0, NaN]]);
  delete track[0].vehicleAccel;
  const result = gForceEnvelope(track)!;
  expect(result.boundary.map(a => a.lateral)).toEqual([1, -1]);
  expect(result.peak).toBeCloseTo(Math.SQRT2);
  expect(gForceEnvelope(track.slice(4))).toBeNull();
});

it('retains a single position for an entirely stationary log', () => {
  const result = gForceEnvelope(readings([[0, 0], [0, 0], [0, 0]]))!;
  expect(result.peak).toBe(0);
  expect(result.samples[0]).toMatchObject({ lateral: 0, longitudinal: 0 });
  expect(result.boundary).toEqual([]);
});

it('combines nearby directions across zero without losing the peak or raw samples', () => {
  const result = gForceEnvelope(readings([[2, -0.01], [3, 0.01], [0, 1]]))!;
  expect(result.boundary.map(a => a.lateral)).toEqual([3, 0]);
  expect(result.samples).toHaveLength(3);
  expect(result.peak).toBe(Math.hypot(3, 0.01));
});
