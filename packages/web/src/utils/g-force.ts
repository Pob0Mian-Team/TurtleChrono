import type { GPSPoint } from '@turtlechrono/core';

type Acceleration = NonNullable<GPSPoint['vehicleAccel']>;
const SECTORS = 36;

export function gForceEnvelope(track: GPSPoint[]) {
  const samples: Acceleration[] = [];
  const sectors = new Array<Acceleration | undefined>(SECTORS);
  const radii = new Float64Array(SECTORS);
  let peak = 0;
  for (const { vehicleAccel: a } of track) {
    if (!a || !Number.isFinite(a.lateral) || !Number.isFinite(a.longitudinal)) continue;
    samples.push(a);
    const radius = Math.hypot(a.lateral, a.longitudinal);
    if (!radius) continue;
    const angle = Math.atan2(a.longitudinal, a.lateral);
    const index = (Math.round(angle * SECTORS / (2 * Math.PI)) + SECTORS) % SECTORS;
    if (radius > radii[index]) {
      sectors[index] = a;
      radii[index] = radius;
      peak = Math.max(peak, radius);
    }
  }
  if (!samples.length) return null;
  const boundary = sectors.filter((a): a is Acceleration => a !== undefined);
  return { samples, boundary, peak };
}
