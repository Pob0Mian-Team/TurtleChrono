import type { GPSPoint } from '@turtlechrono/core';

// A lap is nonempty and ordered by both time and cumulative distance.
export function nearestPoint(points: GPSPoint[], key: 'timestampMs' | 'distanceFromStart', target: number) {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid][key] < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  if (lo === points.length || target - points[lo - 1][key] <= points[lo][key] - target) return lo - 1;
  return lo;
}
