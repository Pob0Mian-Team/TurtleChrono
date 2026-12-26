import type {
  GPSLocationRecord,
  GPSQualityRecord,
  GPSPoint,
  IMURecord,
  Gate,
  Lap,
  LapDelta,
  DeltaPoint,
  RawLog,
  ProcessedSession,
} from './types';
import { relativeTimeMs } from './time-utils';
import { assignVehicleAcceleration } from './vehicle-acceleration';

type Timed = { timestampMs: number };

function inTimeOrder<T extends Timed>(records: T[], tickOrigin?: number): T[] {
  let result = records;
  let needsSort = false;
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (tickOrigin !== undefined) {
      const timestampMs = tickOrigin + relativeTimeMs(record.timestampMs, tickOrigin);
      if (timestampMs !== record.timestampMs) {
        if (result === records) result = records.slice();
        result[i] = { ...record, timestampMs };
      }
    }
    if (i > 0 && result[i].timestampMs < result[i - 1].timestampMs) needsSort = true;
  }
  if (needsSort) {
    if (result === records) result = records.slice();
    result.sort((a, b) => a.timestampMs - b.timestampMs);
  }
  return result;
}

// Return records.length after the last sample, including for a single record.
function firstAtOrAfter(records: Timed[], timestampMs: number): number {
  let lo = 0;
  let hi = records.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (records[mid].timestampMs < timestampMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// --- GPS Quality Filtering ---

export function filterGPS(
  locations: GPSLocationRecord[],
  qualities: GPSQualityRecord[],
  maxHdop?: number,
): GPSPoint[] {
  if (locations.length === 0) return [];
  return filterByQuality(locations, inTimeOrder(qualities), maxHdop);
}

function filterByQuality(
  locations: GPSLocationRecord[],
  sorted: GPSQualityRecord[],
  maxHdop: number = 5.0,
): GPSPoint[] {
  const points: GPSPoint[] = [];
  for (const loc of locations) {
    let q: GPSQualityRecord | undefined;
    if (sorted.length > 0) {
      const index = firstAtOrAfter(sorted, loc.timestampMs);
      const prev = sorted[index - 1];
      const next = sorted[index];
      q = !next || (prev && loc.timestampMs - prev.timestampMs <= next.timestampMs - loc.timestampMs)
        ? prev
        : next;
      if (q.fixType < 3 || q.fixQuality === 0) continue;
      if (!Number.isFinite(q.hdop) || q.hdop < 0 || q.hdop > maxHdop) continue;
    }

    points.push({
      timestampMs: loc.timestampMs,
      latitude: loc.latitude,
      longitude: loc.longitude,
      speedKmh: loc.speedKmh,
      courseDeg: loc.courseDeg,
      accel: [0, 0, 0],
      gyro: [0, 0, 0],
      hdop: q?.hdop ?? 1.0,
      fixType: q?.fixType ?? 3,
      satellites: q?.satellites ?? 0,
      distanceFromStart: 0,
    });
  }

  return points;
}

// --- IMU Interpolation ---

export function interpolateIMU(
  points: GPSPoint[],
  imuRecords: IMURecord[],
): GPSPoint[] {
  if (imuRecords.length === 0 || points.length === 0) return points;
  const result = points.map<GPSPoint>((point) => ({
    ...point, accel: [0, 0, 0], gyro: [0, 0, 0],
  }));
  assignIMU(result, inTimeOrder(imuRecords));
  return result;
}

function assignIMU(points: GPSPoint[], sorted: IMURecord[]): void {
  if (points.length === 0 || sorted.length === 0) return;
  for (const point of points) {
    const index = firstAtOrAfter(sorted, point.timestampMs);
    const b = sorted[Math.min(index, sorted.length - 1)];
    if (index === 0 || index === sorted.length || b.timestampMs === point.timestampMs) {
      for (let axis = 0; axis < 3; axis++) {
        point.accel[axis] = b.accel[axis];
        point.gyro[axis] = b.gyro[axis];
      }
      continue;
    }

    const a = sorted[index - 1];
    const t = (point.timestampMs - a.timestampMs) / (b.timestampMs - a.timestampMs);
    for (let axis = 0; axis < 3; axis++) {
      point.accel[axis] = a.accel[axis] + t * (b.accel[axis] - a.accel[axis]);
      point.gyro[axis] = a.gyro[axis] + t * (b.gyro[axis] - a.gyro[axis]);
    }
  }
}

// --- Distance ---

export function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return R * c;
}

export function computeCumulativeDistance(points: GPSPoint[]): GPSPoint[] {
  const result = points.map((point) => ({ ...point }));
  assignCumulativeDistance(result);
  return result;
}

function assignCumulativeDistance(points: GPSPoint[]): void {
  if (points.length === 0) return;
  points[0].distanceFromStart = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const point = points[i];
    point.distanceFromStart = prev.distanceFromStart + haversineDistance(
      prev.latitude, prev.longitude, point.latitude, point.longitude,
    );
  }
}

// --- Gate Crossing Detection ---

type Position = Gate['pointA'];

function sideOfLine(a: Position, b: Position, p: Position): number {
  return (b.latitude - a.latitude) * (p.longitude - a.longitude)
    - (b.longitude - a.longitude) * (p.latitude - a.latitude);
}

export function detectGateCrossings(points: GPSPoint[], gate: Gate): number[] {
  const { pointA, pointB } = gate;
  const crossings: number[] = [];
  let lastSide = 0;
  let lastOffLine = -1;
  for (let i = 0; i < points.length; i++) {
    const side = sideOfLine(pointA, pointB, points[i]);
    if (side === 0) continue;

    // An on-line sample counts only when we leave on the opposite side.
    if (lastSide * side < 0) {
      const from = points[lastOffLine];
      if (i === lastOffLine + 1) {
        if (sideOfLine(from, points[i], pointA) * sideOfLine(from, points[i], pointB) <= 0) {
          crossings.push(i);
        }
      } else {
        for (let j = lastOffLine + 1; j < i; j++) {
          const p = points[j];
          if (
            (p.latitude - pointA.latitude) * (p.latitude - pointB.latitude) <= 0 &&
            (p.longitude - pointA.longitude) * (p.longitude - pointB.longitude) <= 0
          ) {
            crossings.push(j);
            break;
          }
        }
      }
    }
    lastSide = side;
    lastOffLine = i;
  }
  return crossings;
}

function lapFromRange(points: GPSPoint[], startIndex: number, endIndex: number): Lap {
  const startTimeMs = points[startIndex].timestampMs;
  const endTimeMs = points[endIndex].timestampMs;
  return {
    startIndex,
    endIndex,
    startTimeMs,
    endTimeMs,
    durationMs: endTimeMs - startTimeMs,
    points: startIndex === 0 && endIndex === points.length - 1
      ? points
      : points.slice(startIndex, endIndex + 1),
  };
}

export function splitLaps(points: GPSPoint[], gate: Gate): Lap[] {
  const crossings = detectGateCrossings(points, gate);
  if (crossings.length < 2) return [];

  const laps: Lap[] = [];
  for (let i = 0; i < crossings.length - 1; i++) {
    const start = crossings[i];
    const end = crossings[i + 1];
    if (points[end].timestampMs <= points[start].timestampMs) continue;
    laps.push(lapFromRange(points, start, end));
  }
  return laps;
}

// --- Delta Computation ---

export function computeLapDelta(currentLap: Lap, referenceLap: Lap): LapDelta {
  const refPoints = referenceLap.points;
  const curPoints = currentLap.points;

  if (curPoints.length === 0 || refPoints.length === 0) {
    return { points: [], totalTimeDeltaMs: 0 };
  }

  const curBase = curPoints[0].distanceFromStart;
  const refBase = refPoints[0].distanceFromStart;
  const totalTimeDeltaMs = currentLap.durationMs - referenceLap.durationMs;
  const deltaPoints: DeltaPoint[] = [];
  let refIdx = 0;

  for (let i = 0; i < curPoints.length; i++) {
    const curPoint = curPoints[i];
    const distance = curPoint.distanceFromStart - curBase;
    while (
      refIdx < refPoints.length - 1 &&
      refPoints[refIdx].distanceFromStart - refBase < distance
    ) {
      refIdx++;
    }
    // Pair successive stationary samples rather than reusing the first arrival.
    if (
      i > 0 && curPoint.distanceFromStart === curPoints[i - 1].distanceFromStart &&
      refIdx < refPoints.length - 1 && refPoints[refIdx + 1].distanceFromStart - refBase === distance
    ) {
      refIdx++;
    }

    const right = refPoints[refIdx];
    const rightDistance = right.distanceFromStart - refBase;
    let refTime = right.timestampMs - referenceLap.startTimeMs;
    if (refIdx > 0 && rightDistance > distance) {
      const left = refPoints[refIdx - 1];
      const t = (rightDistance - distance) / (right.distanceFromStart - left.distanceFromStart);
      refTime -= t * (right.timestampMs - left.timestampMs);
    }

    // The finish gate is shared even if the recorded racing lines differ in length.
    deltaPoints.push({
      distance,
      deltaMs: i === curPoints.length - 1
        ? totalTimeDeltaMs
        : curPoint.timestampMs - currentLap.startTimeMs - refTime,
      speedKmh: curPoint.speedKmh,
    });
  }

  return { points: deltaPoints, totalTimeDeltaMs };
}

// --- Session Orchestrator ---

export function prepareTrack(rawLog: RawLog): GPSPoint[] {
  if (rawLog.gpsLocation.length === 0) return [];
  // Unwrap all three device clocks around the same tick, before sorting or filtering.
  const origin = rawLog.gpsLocation[0].timestampMs;
  const points = filterByQuality(
    inTimeOrder(rawLog.gpsLocation, origin),
    inTimeOrder(rawLog.gpsQuality, origin),
  );
  // The new points own their vectors, so enrich them without copying the track.
  if (points.length === 0) return points;
  const imu = inTimeOrder(rawLog.imu, origin);
  assignIMU(points, imu);
  assignVehicleAcceleration(points, imu);
  assignCumulativeDistance(points);
  return points;
}

export function sessionFromTrack(points: GPSPoint[], gate?: Gate): ProcessedSession {
  if (points.length === 0) {
    return { points, laps: [], totalDistance: 0, bestLapIndex: -1 };
  }
  const laps = gate ? splitLaps(points, gate) : [lapFromRange(points, 0, points.length - 1)];

  let bestLapIndex = -1;
  if (laps.length > 0) {
    bestLapIndex = 0;
    for (let i = 1; i < laps.length; i++) {
      if (laps[i].durationMs < laps[bestLapIndex].durationMs) {
        bestLapIndex = i;
      }
    }
  }

  const totalDistance = points[points.length - 1].distanceFromStart;
  return { points, laps, totalDistance, bestLapIndex };
}

export function processSession(rawLog: RawLog, gate: Gate): ProcessedSession {
  return sessionFromTrack(prepareTrack(rawLog), gate);
}
