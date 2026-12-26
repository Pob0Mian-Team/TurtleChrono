import { describe, expect, it } from 'vitest';
import { filterGPS } from '@turtlechrono/core';
import { chartData } from '../src/utils/chart-helpers';
import { formatDelta, formatLapTime, formatPlaybackTime } from '../src/utils/format';
import { nearestPoint } from '../src/utils/track';

function track(distances: number[]) {
  const points = filterGPS(distances.map((_, i) => ({
    latitude: 30, longitude: 120, timestampMs: i * 100, speedKmh: 10 * i, courseDeg: 0,
  })), []);
  points.forEach((point, i) => { point.distanceFromStart = distances[i]; });
  return points;
}

describe('distance charts', () => {
  it('aligns sub-metre samples and stationary points without extending the reference past its finish', () => {
    const lap = track([100, 100.25, 100.25, 102, 105, 106]);
    const ref = track([10, 11, 11, 15]);
    expect(chartData(lap, { type: 'speed', reference: ref })).toEqual([
      [0, 0.25, 2, 5, 6], [0, 20, 30, 40, 50], [0, 2.5, 22.5, 30, null],
    ]);
  });

  it('retains the finish delta even if the last samples are stationary', () => {
    const points = track([10, 11, 11]);
    const delta = { totalTimeDeltaMs: 150, points: [0, 50, 150].map(deltaMs => ({ distance: deltaMs ? 1 : 0, speedKmh: 0, deltaMs })) };
    expect(chartData(points, { type: 'delta', delta })).toEqual([[0, 1], [0, 150]]);
  });

  it('clamps drags outside the plot and picks the earlier sample at a time midpoint', () => {
    const points = track([5, 7, 7, 9]);
    expect(nearestPoint(points, 'distanceFromStart', -5)).toBe(0);
    expect(nearestPoint(points, 'distanceFromStart', 7)).toBe(1);
    expect(nearestPoint(points, 'distanceFromStart', 15)).toBe(3);
    expect(nearestPoint(points, 'timestampMs', 150)).toBe(1);
    expect(nearestPoint(points, 'timestampMs', 151)).toBe(2);
  });
});

it('rounds before splitting minutes and never displays signed zero', () => {
  expect(formatPlaybackTime(59949)).toBe('0:59.9');
  expect(formatPlaybackTime(59950)).toBe('1:00.0');
  expect(formatLapTime(59999.8)).toBe('1:00.000');
  expect(formatDelta(-0.4)).toBe('0.000 s');
  expect(formatDelta(-32.5)).toBe('−0.033 s');
  expect(formatDelta(32.5)).toBe('+0.033 s');
});
