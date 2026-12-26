import { describe, expect, it } from 'vitest';
import { prepareTrack } from '../src/processor';
import type { IMURecord, RawLog } from '../src/types';

type Vec = IMURecord['accel'];

// Independent forward model: vehicle axes are right, forward, up. The steering
// column lies in the forward/up plane, with the sensor strapped on at a roll.
function sensor(v: Vec, tilt: number, angle: number, roll: number): Vec {
  const [x, y, z] = v;
  const c = Math.cos(tilt), s = Math.sin(tilt);
  const along = y * c + z * s;
  const across = z * c - y * s;
  const right = x * Math.cos(angle) - across * Math.sin(angle);
  const normal = across * Math.cos(angle) + x * Math.sin(angle);
  const forward = along * c - normal * s;
  return [right * Math.cos(roll) + forward * Math.sin(roll),
    forward * Math.cos(roll) - right * Math.sin(roll), along * s + normal * c];
}

function drive(tilt: number, roll: number, steer: boolean, bump = false): RawLog {
  const log: RawLog = { header: null, imu: [], gpsLocation: [], gpsQuality: [] };
  for (let timestampMs = 0; timestampMs <= 12000; timestampMs += 10) {
    const t = timestampMs / 1000;
    const speed = 9 + 1.5 * Math.sin(1.5 * t);
    const course = 0.48 * Math.sin(t);
    const yawRate = 0.48 * Math.cos(t);
    const angle = steer ? 1.2 + 1.4 * Math.sin(3 * t) : 0;
    const rate = steer ? 4.2 * Math.cos(3 * t) : 0;
    const extra = bump && Math.abs(timestampMs - 6000) <= 100 ? 3 : 0;
    log.imu.push({
      timestampMs,
      accel: sensor([speed * yawRate, 2.25 * Math.cos(1.5 * t) + extra, 9.81], tilt, angle, roll),
      gyro: sensor([0, rate * Math.cos(tilt), rate * Math.sin(tilt) - yawRate], tilt, angle, roll),
    });
    if (timestampMs % 50 === 0) {
      log.gpsLocation.push({ timestampMs, speedKmh: speed * 3.6, courseDeg: (course * 180 / Math.PI + 360) % 360,
        latitude: 30, longitude: 120 });
    }
  }
  return log;
}

describe('vehicle-frame acceleration', () => {
  it.each([[0, 0], [0.65, 2.4], [1.5, -1.2]])('removes steering at tilt %s and mounting roll %s, starting in motion', (tilt, roll) => {
    const rigid = prepareTrack(drive(0, 0, false));
    const raw = drive(tilt, roll, true);
    const original = [...raw.imu[600].accel];
    const points = prepareTrack(raw);
    for (let i = 20; i <= 220; i += 5) {
      const t = points[i].timestampMs / 1000;
      const a = points[i].vehicleAccel!;
      expect(a.source).toBe('fused');
      expect(Math.abs(a.lateral - rigid[i].vehicleAccel!.lateral)).toBeLessThan(0.02);
      expect(Math.abs(a.longitudinal - rigid[i].vehicleAccel!.longitudinal)).toBeLessThan(0.02);
      expect(Math.abs(a.lateral - (9 + 1.5 * Math.sin(1.5 * t)) * 0.48 * Math.cos(t))).toBeLessThan(0.4);
      expect(Math.abs(a.longitudinal - 2.25 * Math.cos(1.5 * t))).toBeLessThan(0.4);
    }
    expect(raw.imu[600].accel).toEqual(original);
    expect(points[120].accel).toEqual(original);
  });

  it('retains a brief IMU acceleration absent from the GPS velocity', () => {
    const normal = prepareTrack(drive(0.8, 0.5, true))[120].vehicleAccel!;
    const bump = prepareTrack(drive(0.8, 0.5, true, true))[120].vehicleAccel!;
    expect(bump.longitudinal - normal.longitudinal).toBeGreaterThan(2);
    expect(Math.abs(bump.lateral - normal.lateral)).toBeLessThan(0.25);
  });

  it('does not interpret wheel rotation or gravity as acceleration at rest or at constant velocity', () => {
    const raw = drive(0.7, 0.9, true);
    for (const p of raw.gpsLocation) { p.speedKmh = 0; p.courseDeg = 0; }
    expect(prepareTrack(raw)[60].vehicleAccel).toEqual({ source: 'stopped', lateral: 0, longitudinal: 0 });
    for (const p of raw.gpsLocation) p.speedKmh = 36;
    expect(prepareTrack(raw)[60].vehicleAccel).toEqual({ source: 'gps', lateral: 0, longitudinal: 0 });
  });

  it('uses GPS across an IMU gap and does not differentiate across missing GPS coverage', () => {
    const raw = drive(0.75, 1, true);
    raw.imu = raw.imu.filter(p => Math.abs(p.timestampMs - 6000) > 600);
    const points = prepareTrack(raw);
    expect(points[120].vehicleAccel?.source).toBe('gps');
    expect(points[180].vehicleAccel?.source).toBe('fused');
    raw.gpsLocation = [raw.gpsLocation[0], raw.gpsLocation[180]];
    expect(prepareTrack(raw).map(p => p.vehicleAccel)).toEqual([undefined, undefined]);
  });

  it('preserves a sustained right turn across north without an IMU or a fixed mounting direction', () => {
    const raw = drive(0, 0, false);
    raw.imu = [];
    for (const p of raw.gpsLocation) {
      p.speedKmh = 36;
      p.courseDeg = (360 + (p.timestampMs - 6000) * 0.01) % 360;
    }
    const turn = prepareTrack(raw)[120].vehicleAccel!;
    expect(turn.source).toBe('gps');
    expect(turn.lateral).toBeCloseTo(10 * Math.PI / 18, 2);
    expect(turn.longitudinal).toBeCloseTo(0, 5);
  });
});
