import type { GPSPoint } from '@turtlechrono/core';

type Acceleration = NonNullable<GPSPoint['vehicleAccel']>;

function turn(a: Acceleration, b: Acceleration, c: Acceleration) {
  return (b.lateral - a.lateral) * (c.longitudinal - a.longitudinal)
    - (b.longitudinal - a.longitudinal) * (c.lateral - a.lateral);
}

export function gForceEnvelope(track: GPSPoint[]) {
  // Only sort references to readings, never the chronological track itself.
  const samples: Acceleration[] = [];
  let peak = 0;
  for (const { vehicleAccel: a } of track) {
    if (!a || !Number.isFinite(a.lateral) || !Number.isFinite(a.longitudinal)) continue;
    samples.push(a);
    peak = Math.max(peak, Math.hypot(a.lateral, a.longitudinal));
  }
  if (!samples.length) return null;
  samples.sort((a, b) => a.lateral - b.lateral || a.longitudinal - b.longitudinal);
  const first = samples[0];
  const final = samples[samples.length - 1];
  if (first.lateral === final.lateral && first.longitudinal === final.longitudinal) {
    return { samples, hull: [first], peak };
  }

  // Monotone chain: the lower and upper boundaries share their two endpoints.
  const hull: Acceleration[] = [];
  function append(p: Acceleration, start: number) {
    while (hull.length >= start + 2 && turn(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop();
    hull.push(p);
  }
  for (const p of samples) append(p, 0);
  const last = hull.length - 1;
  for (let i = samples.length - 2; i >= 0; i--) append(samples[i], last);
  hull.pop();
  return { samples, hull, peak };
}
