import type { GPSPoint, LapDelta } from '@turtlechrono/core';
import type uPlot from 'uplot';

type Series = { type: 'speed'; reference?: GPSPoint[] } | { type: 'delta'; delta: LapDelta | null };

// uPlot requires strictly increasing X. Preserve sub-metre samples and use the
// last observation at each stationary position, including the finish line.
export function chartData(points: GPSPoint[], series: Series): uPlot.AlignedData {
  const distances: number[] = [];
  const values: (number | null)[] = [];
  const origin = points[0].distanceFromStart;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if (point.distanceFromStart === points[i + 1]?.distanceFromStart) continue;
    distances.push(point.distanceFromStart - origin);
    values.push(series.type === 'speed' ? point.speedKmh : series.delta?.points[i].deltaMs ?? null);
  }
  if (series.type === 'delta' || !series.reference) return [distances, values];
  const { reference } = series;

  // Sample the reference at the current lap's distances, never extrapolating
  // beyond its finish. Exact metre matches are rare at different speeds.
  const base = reference[0].distanceFromStart;
  let index = 0;
  const speeds = distances.map(distance => {
    while (index + 1 < reference.length && reference[index + 1].distanceFromStart - base <= distance) index++;
    const a = reference[index];
    const offset = distance - (a.distanceFromStart - base);
    if (offset === 0) return a.speedKmh;
    const b = reference[index + 1];
    if (!b) return null;
    return a.speedKmh + (b.speedKmh - a.speedKmh) * offset / (b.distanceFromStart - a.distanceFromStart);
  });
  return [distances, values, speeds];
}

export function formatDistance(d: number): string {
  return d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${d.toFixed(0)} m`;
}
