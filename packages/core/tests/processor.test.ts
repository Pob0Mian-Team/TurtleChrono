import { describe, it, expect } from 'vitest';
import {
  filterGPS,
  interpolateIMU,
  haversineDistance,
  computeCumulativeDistance,
  detectGateCrossings,
  splitLaps,
  computeLapDelta,
  prepareTrack,
  sessionFromTrack,
  processSession,
} from '../src/processor';
import type { GPSLocationRecord, GPSQualityRecord, IMURecord, GPSPoint, Gate, Lap } from '../src/types';

describe('filterGPS', () => {
  const locations: GPSLocationRecord[] = [
    { timestampMs: 1000, latitude: 31.23, longitude: 121.47, speedKmh: 50, courseDeg: 0 },
    { timestampMs: 2000, latitude: 31.24, longitude: 121.48, speedKmh: 60, courseDeg: 90 },
    { timestampMs: 3000, latitude: 31.25, longitude: 121.49, speedKmh: 70, courseDeg: 180 },
    { timestampMs: 4000, latitude: 31.26, longitude: 121.50, speedKmh: 80, courseDeg: 270 },
  ];

  const qualities: GPSQualityRecord[] = [
    { timestampMs: 1000, hdop: 1.0, vdop: 1.0, fixQuality: 1, satellites: 10, fixType: 3 },
    { timestampMs: 2000, hdop: 6.0, vdop: 8.0, fixQuality: 1, satellites: 4, fixType: 2 },
    { timestampMs: 3000, hdop: 0.9, vdop: 1.0, fixQuality: 2, satellites: 12, fixType: 3 },
    { timestampMs: 4000, hdop: 2.0, vdop: 2.0, fixQuality: 1, satellites: 8, fixType: 3 },
  ];

  it('keeps only 3D fix with hdop <= threshold', () => {
    const result = filterGPS(locations, qualities, 5.0);
    expect(result).toHaveLength(3);
    expect(result[0].timestampMs).toBe(1000);
    expect(result[1].timestampMs).toBe(3000);
    expect(result[2].timestampMs).toBe(4000);
  });

  it('applies hdop threshold', () => {
    const result = filterGPS(locations, qualities, 1.5);
    expect(result).toHaveLength(2);
  });

  it('passes all locations through when no quality records exist', () => {
    const noQualities: GPSQualityRecord[] = [];
    const result = filterGPS(locations, noQualities);
    expect(result).toHaveLength(4);
    expect(result[0].fixType).toBe(3);
    expect(result[0].hdop).toBe(1.0);
  });

  it('uses a lone quality record before and after its timestamp', () => {
    const points = filterGPS(locations, [qualities[2]]);
    expect(points.map((p) => p.satellites)).toEqual([12, 12, 12, 12]);
  });

  it('rejects no-fix and invalid HDOP records even with a 3D fix type', () => {
    const invalid = { ...qualities[0], fixQuality: 0 };
    const badHdop = { ...qualities[2], hdop: NaN };
    expect(filterGPS(locations, [badHdop, invalid])).toEqual([]);
  });

  it('matches quality by nearest timestamp when timestamps differ', () => {
    const locs: GPSLocationRecord[] = [
      { timestampMs: 1000, latitude: 31.23, longitude: 121.47, speedKmh: 50, courseDeg: 0 },
      { timestampMs: 2000, latitude: 31.24, longitude: 121.48, speedKmh: 60, courseDeg: 90 },
      { timestampMs: 3000, latitude: 31.25, longitude: 121.49, speedKmh: 70, courseDeg: 180 },
    ];
    const quals: GPSQualityRecord[] = [
      { timestampMs: 1050, hdop: 1.0, vdop: 1.0, fixQuality: 1, satellites: 10, fixType: 3 },
      { timestampMs: 2100, hdop: 6.0, vdop: 8.0, fixQuality: 1, satellites: 4, fixType: 2 },
      { timestampMs: 2950, hdop: 0.9, vdop: 1.0, fixQuality: 2, satellites: 12, fixType: 3 },
    ];

    const result = filterGPS(locs, quals, 5.0);
    expect(result).toHaveLength(2);
    expect(result[0].timestampMs).toBe(1000);
    expect(result[0].hdop).toBeCloseTo(1.0, 2);
    expect(result[1].timestampMs).toBe(3000);
    expect(result[1].hdop).toBeCloseTo(0.9, 2);
  });
});

describe('interpolateIMU', () => {
  const imuRecords: IMURecord[] = [
    { timestampMs: 1000, accel: [1, 0, 9.8], gyro: [0.1, 0, 0] },
    { timestampMs: 2000, accel: [2, 0, 9.8], gyro: [0.2, 0, 0] },
    { timestampMs: 3000, accel: [3, 0, 9.8], gyro: [0.3, 0, 0] },
  ];

  it('interpolates IMU at GPS timestamps', () => {
    const points: GPSPoint[] = [
      {
        timestampMs: 1500, latitude: 0, longitude: 0, speedKmh: 0, courseDeg: 0,
        accel: [0, 0, 0], gyro: [0, 0, 0], hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
      },
      {
        timestampMs: 2500, latitude: 0, longitude: 0, speedKmh: 0, courseDeg: 0,
        accel: [0, 0, 0], gyro: [0, 0, 0], hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
      },
    ];

    const result = interpolateIMU(points, imuRecords);
    expect(result[0].accel[0]).toBeCloseTo(1.5, 5);
    expect(result[0].gyro[0]).toBeCloseTo(0.15, 5);
    expect(result[1].accel[0]).toBeCloseTo(2.5, 5);
    expect(result[1].gyro[0]).toBeCloseTo(0.25, 5);
  });

  it('clamps to nearest if GPS is outside IMU range', () => {
    const points: GPSPoint[] = [
      {
        timestampMs: 500, latitude: 0, longitude: 0, speedKmh: 0, courseDeg: 0,
        accel: [0, 0, 0], gyro: [0, 0, 0], hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
      },
    ];

    const result = interpolateIMU(points, imuRecords);
    expect(result[0].accel[0]).toBeCloseTo(1, 5);
  });

  it('holds the last IMU measurement without extrapolating or mutating GPS input', () => {
    const point = filterGPS([
      { timestampMs: 4000, latitude: 0, longitude: 0, speedKmh: 0, courseDeg: 0 },
    ], [])[0];
    const last = imuRecords[2];
    for (const records of [[last], [last, imuRecords[0]], [last, last]]) {
      const [result] = interpolateIMU([point], records);
      expect(result.accel).toEqual(last.accel);
      expect(result.gyro).toEqual(last.gyro);
    }
    expect(point.accel).toEqual([0, 0, 0]);
  });

  it('returns points unchanged when no IMU records', () => {
    const points: GPSPoint[] = [
      {
        timestampMs: 1000, latitude: 0, longitude: 0, speedKmh: 0, courseDeg: 0,
        accel: [0, 0, 0], gyro: [0, 0, 0], hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
      },
    ];

    const result = interpolateIMU(points, []);
    expect(result[0].accel).toEqual([0, 0, 0]);
  });
});

describe('haversineDistance', () => {
  it('computes distance between two known points', () => {
    const dist = haversineDistance(31.2304, 121.4737, 31.2990, 120.5853);
    expect(dist).toBeGreaterThan(80_000);
    expect(dist).toBeLessThan(110_000);
  });

  it('returns 0 for same point', () => {
    expect(haversineDistance(31.23, 121.47, 31.23, 121.47)).toBeCloseTo(0, 1);
  });
});

describe('computeCumulativeDistance', () => {
  it('computes running distance sum', () => {
    const points: GPSPoint[] = [
      {
        timestampMs: 0, latitude: 31.2304, longitude: 121.4737, speedKmh: 50, courseDeg: 0,
        accel: [0, 0, 0], gyro: [0, 0, 0], hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
      },
      {
        timestampMs: 40, latitude: 31.2314, longitude: 121.4737, speedKmh: 50, courseDeg: 0,
        accel: [0, 0, 0], gyro: [0, 0, 0], hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
      },
      {
        timestampMs: 80, latitude: 31.2324, longitude: 121.4737, speedKmh: 50, courseDeg: 0,
        accel: [0, 0, 0], gyro: [0, 0, 0], hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
      },
    ];

    const result = computeCumulativeDistance(points);
    expect(result[0].distanceFromStart).toBe(0);
    expect(result[1].distanceFromStart).toBeGreaterThan(0);
    expect(result[2].distanceFromStart).toBeGreaterThan(result[1].distanceFromStart);
    expect(result[1].distanceFromStart).toBeGreaterThan(100);
    expect(result[1].distanceFromStart).toBeLessThan(120);
  });
});

describe('detectGateCrossings', () => {
  const gate: Gate = {
    pointA: { latitude: 31.232, longitude: 121.470 },
    pointB: { latitude: 31.232, longitude: 121.480 },
  };

  function makePoint(ts: number, lat: number): GPSPoint {
    return {
      timestampMs: ts, latitude: lat, longitude: 121.475,
      speedKmh: 50, courseDeg: 0,
      accel: [0, 0, 0], gyro: [0, 0, 0],
      hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
    };
  }

  it('detects a single gate crossing', () => {
    const points = [
      makePoint(0, 31.230),
      makePoint(40, 31.231),
      makePoint(80, 31.233),
      makePoint(120, 31.234),
    ];
    const crossings = detectGateCrossings(points, gate);
    expect(crossings).toEqual([2]);
  });

  it('detects multiple gate crossings (two laps)', () => {
    const points = [
      makePoint(0, 31.228),
      makePoint(40, 31.236),
      makePoint(80, 31.228),
      makePoint(120, 31.236),
    ];
    const crossings = detectGateCrossings(points, gate);
    expect(crossings).toEqual([1, 2, 3]);
  });

  it('counts the first on-gate sample once, only if the path changes sides', () => {
    const below = makePoint(0, 31.231);
    const onGate = makePoint(40, 31.232);
    const stillOnGate = makePoint(80, 31.232);
    const above = makePoint(120, 31.233);
    expect(detectGateCrossings([below, onGate, stillOnGate, above], gate)).toEqual([1]);
    expect(detectGateCrossings([below, onGate, below], gate)).toEqual([]);
    expect(detectGateCrossings([onGate, stillOnGate, above], gate)).toEqual([]);
  });

  it('includes the gate endpoint but not the extension of the gate line', () => {
    const points = [makePoint(0, 31.231), makePoint(40, 31.233)];
    const atEnd = points.map((p) => ({ ...p, longitude: gate.pointB.longitude }));
    const outside = [...points, makePoint(80, 31.232), makePoint(120, 31.231)]
      .map((p) => ({ ...p, longitude: 121.481 }));
    expect(detectGateCrossings(atEnd, gate)).toEqual([1]);
    expect(detectGateCrossings(outside, gate)).toEqual([]);
  });

  it('returns empty if no crossings', () => {
    const points = [
      makePoint(0, 31.225),
      makePoint(40, 31.226),
      makePoint(80, 31.227),
    ];
    const crossings = detectGateCrossings(points, gate);
    expect(crossings).toEqual([]);
  });
});

describe('splitLaps', () => {
  const gate: Gate = {
    pointA: { latitude: 31.232, longitude: 121.470 },
    pointB: { latitude: 31.232, longitude: 121.480 },
  };

  function makePoint(ts: number, lat: number): GPSPoint {
    return {
      timestampMs: ts, latitude: lat, longitude: 121.475,
      speedKmh: 50, courseDeg: 0,
      accel: [0, 0, 0], gyro: [0, 0, 0],
      hdop: 1, fixType: 3, satellites: 8, distanceFromStart: 0,
    };
  }

  it('splits into three laps for four crossings', () => {
    const points = [
      makePoint(0, 31.228),
      makePoint(40, 31.236),
      makePoint(80, 31.236),
      makePoint(120, 31.228),
      makePoint(160, 31.228),
      makePoint(200, 31.236),
      makePoint(240, 31.236),
      makePoint(280, 31.228),
    ];
    const laps = splitLaps(points, gate);
    expect(laps).toHaveLength(3);
    expect(laps[0].startTimeMs).toBe(points[1].timestampMs);
    expect(laps[0].endTimeMs).toBe(points[3].timestampMs);
    expect(laps[1].startTimeMs).toBe(points[3].timestampMs);
    expect(laps[1].endTimeMs).toBe(points[5].timestampMs);
    expect(laps[2].startTimeMs).toBe(points[5].timestampMs);
    expect(laps[2].endTimeMs).toBe(points[7].timestampMs);
  });

  it('orders session samples before computing distance, laps and the best time', () => {
    const gpsLocation = [
      makePoint(200, 31.231), makePoint(40, 31.233), makePoint(0, 31.231),
      makePoint(240, 31.233), makePoint(240, 31.231),
    ];
    const session = processSession({ gpsLocation, header: null, gpsQuality: [], imu: [] }, gate);
    expect(session.points.map((p) => p.timestampMs)).toEqual([0, 40, 200, 240, 240]);
    expect(gpsLocation[0].timestampMs).toBe(200);
    expect(session.totalDistance).toBeCloseTo(4 * haversineDistance(31.231, 121.475, 31.233, 121.475));
    expect(session.laps.map((lap) => lap.durationMs)).toEqual([160, 40]);
    expect(session.bestLapIndex).toBe(1);
    expect(session.laps[1].points[0].distanceFromStart).toBeCloseTo(session.totalDistance / 2);
  });

  it('returns empty array for fewer than 2 crossings', () => {
    const points = [makePoint(0, 31.230), makePoint(40, 31.233)];
    const laps = splitLaps(points, gate);
    expect(laps).toHaveLength(0);
  });
});

describe('prepareTrack', () => {
  const wrap = 2 ** 32;
  const location = (timestampMs: number): GPSLocationRecord => ({
    timestampMs, latitude: 31, longitude: 121, speedKmh: 50, courseDeg: 0,
  });
  const quality = (timestampMs: number, hdop: number): GPSQualityRecord => ({
    timestampMs, hdop, vdop: 1, fixQuality: 1, satellites: 8, fixType: 3,
  });
  const imuSample = (timestampMs: number, x: number): IMURecord => ({
    timestampMs, accel: [x, 0, 0], gyro: [0, x, 0],
  });

  it('orders a wrapped track and aligns quality and IMU without changing raw ticks', () => {
    const gpsLocation = [location(wrap - 20), location(50), location(10)];
    const gpsQuality = [quality(60, 0.8), quality(wrap - 5, 1.1)];
    const imu = [imuSample(wrap - 30, 0), imuSample(30, 6)];
    const points = prepareTrack({ header: null, gpsLocation, gpsQuality, imu });
    expect(points.map((p) => p.timestampMs)).toEqual([wrap - 20, wrap + 10, wrap + 50]);
    expect(points.map((p) => p.hdop)).toEqual([1.1, 1.1, 0.8]);
    expect(points.map((p) => p.accel[0])).toEqual([1, 4, 6]);
    expect(sessionFromTrack(points).laps[0].durationMs).toBe(70);
    expect(gpsLocation[1].timestampMs).toBe(50);
    expect(gpsQuality[0].timestampMs).toBe(60);
    expect(imu[1].timestampMs).toBe(30);
  });

  it('interpolates across rollover when the first position comes after the wrap', () => {
    const [point] = prepareTrack({
      header: null, gpsLocation: [location(10)],
      gpsQuality: [quality(wrap - 1, 1), quality(40, 6)],
      imu: [imuSample(wrap - 10, 0), imuSample(30, 6)],
    });
    expect(point.timestampMs).toBe(10);
    expect(point.gyro[1]).toBe(3);
  });
});

describe('sessionFromTrack', () => {
  it('reuses the entire prepared track as one lap only when the gate is omitted', () => {
    const points = prepareTrack({
      header: null, gpsQuality: [], imu: [],
      gpsLocation: [
        { timestampMs: 1000, latitude: 31, longitude: 121, speedKmh: 50, courseDeg: 0 },
        { timestampMs: 1600, latitude: 31.001, longitude: 121, speedKmh: 50, courseDeg: 0 },
      ],
    });
    const single = sessionFromTrack(points);
    expect(single.laps[0].points).toBe(points);
    expect(single.laps[0]).toMatchObject({ startIndex: 0, endIndex: 1, startTimeMs: 1000, durationMs: 600 });
    expect(single.bestLapIndex).toBe(0);
    const gated = sessionFromTrack(points, {
      pointA: { latitude: 31.0005, longitude: 120.999 },
      pointB: { latitude: 31.0005, longitude: 121.001 },
    });
    expect(gated.laps).toEqual([]);
    expect(gated.bestLapIndex).toBe(-1);
  });

  it('does not create a single lap for an empty track', () => {
    expect(sessionFromTrack([])).toEqual({ points: [], laps: [], totalDistance: 0, bestLapIndex: -1 });
  });
});

describe('computeLapDelta', () => {
  function makeLap(times: number[], speeds: number[]): Lap {
    const points: GPSPoint[] = times.map((t, i) => ({
      timestampMs: t,
      latitude: 31.23 + i * 0.001,
      longitude: 121.47,
      speedKmh: speeds[i] ?? 50,
      courseDeg: 0,
      accel: [0, 0, 0] as [number, number, number],
      gyro: [0, 0, 0] as [number, number, number],
      hdop: 1, fixType: 3, satellites: 8,
      distanceFromStart: i * 11.1,
    }));
    return {
      startIndex: 0,
      endIndex: points.length - 1,
      startTimeMs: points[0].timestampMs,
      endTimeMs: points[points.length - 1].timestampMs,
      durationMs: points[points.length - 1].timestampMs - points[0].timestampMs,
      points,
    };
  }

  it('computes zero delta for identical laps', () => {
    const lap = makeLap([0, 1000, 2000, 3000], [50, 50, 50, 50]);
    const ref = makeLap([0, 1000, 2000, 3000], [50, 50, 50, 50]);
    const delta = computeLapDelta(lap, ref);
    expect(delta.points.length).toBe(4);
    for (const dp of delta.points) {
      expect(dp.deltaMs).toBeCloseTo(0, 1);
    }
  });

  it('shows positive delta when current lap is slower', () => {
    const current = makeLap([0, 1200, 2400, 3600], [50, 50, 50, 50]);
    const reference = makeLap([0, 1000, 2000, 3000], [50, 50, 50, 50]);
    const delta = computeLapDelta(current, reference);
    expect(delta.totalTimeDeltaMs).toBeGreaterThan(0);
  });

  it('shows negative delta when current lap is faster', () => {
    const current = makeLap([0, 800, 1600, 2400], [50, 50, 50, 50]);
    const reference = makeLap([0, 1000, 2000, 3000], [50, 50, 50, 50]);
    const delta = computeLapDelta(current, reference);
    expect(delta.totalTimeDeltaMs).toBeLessThan(0);
  });

  it('compares equal meters mid-lap and actual finish times for unequal lap lengths', () => {
    const current = makeLap([5000, 5800, 7100], []);
    const reference = makeLap([1000, 2000, 3000], []);
    current.points.forEach((point, i) => { point.distanceFromStart = 100 + i * 5; });
    reference.points.forEach((point, i) => { point.distanceFromStart = 200 + i * 10; });
    const delta = computeLapDelta(current, reference);
    expect(delta.points.map((p) => p.distance)).toEqual([0, 5, 10]);
    expect(delta.points.map((p) => p.deltaMs)).toEqual([0, 300, 100]);
    expect(delta.totalTimeDeltaMs).toBe(100);
  });

  it('does not accumulate a delta against an identical lap while stationary', () => {
    const lap = makeLap([0, 1000, 2000, 3000], []);
    lap.points[2].distanceFromStart = lap.points[1].distanceFromStart;
    expect(computeLapDelta(lap, lap).points.map((p) => p.deltaMs)).toEqual([0, 0, 0, 0]);
  });

  it('handles empty laps', () => {
    const empty: Lap = {
      startIndex: 0, endIndex: 0, startTimeMs: 0, endTimeMs: 0, durationMs: 0, points: [],
    };
    const lap = makeLap([0, 1000], [50, 50]);
    const delta = computeLapDelta(empty, lap);
    expect(delta.points).toHaveLength(0);
    expect(delta.totalTimeDeltaMs).toBe(0);
  });
});
