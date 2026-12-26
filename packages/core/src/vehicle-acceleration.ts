import type { GPSPoint, IMURecord } from './types';

type Vec = [number, number, number];
type Quaternion = [number, number, number, number];

interface Sample {
  time: number;
  force: Vec;
  count: number;
  segment: number;
  east: number;
  north: number;
  sin: number;
  cos: number;
  speed: number;
  hasVelocityChange: boolean;
}

// All windows are centred: the entire log is available before playback.
const VIBRATION_MS = 100;
const VELOCITY_MS = 250;
const DRIFT_MS = 800;
const ALIGN_MS = 6000;
const MIN_SPEED = 0.5; // m/s; course is unreliable at walking speed and below

function dot(a: Vec, b: Vec) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec, b: Vec, out: Vec) {
  out[0] = a[1] * b[2] - a[2] * b[1];
  out[1] = a[2] * b[0] - a[0] * b[2];
  out[2] = a[0] * b[1] - a[1] * b[0];
}

// q maps the current sensor frame to the sensor frame at the start of this
// continuous run. No assumption about the wheel axis or initial attitude.
function integrate(q: Quaternion, a: IMURecord, b: IMURecord) {
  const halfDt = (b.timestampMs - a.timestampMs) / 2000;
  const x = (a.gyro[0] + b.gyro[0]) / 2;
  const y = (a.gyro[1] + b.gyro[1]) / 2;
  const z = (a.gyro[2] + b.gyro[2]) / 2;
  const rate = Math.hypot(x, y, z);
  if (!rate) return;
  const c = Math.cos(rate * halfDt);
  const s = Math.sin(rate * halfDt) / rate;
  const [w, i, j, k] = q;
  q[0] = w * c - (i * x + j * y + k * z) * s;
  q[1] = i * c + (w * x + j * z - k * y) * s;
  q[2] = j * c + (w * y + k * x - i * z) * s;
  q[3] = k * c + (w * z + i * y - j * x) * s;
}

function stabilize(samples: Sample[], imu: IMURecord[]) {
  const q: Quaternion = [1, 0, 0, 0];
  let previous: IMURecord | undefined;
  let segment = 0;
  let first = 0;
  for (const record of imu) {
    const { timestampMs: time, accel, gyro } = record;
    if (!gyro.every(Number.isFinite)) {
      previous = undefined;
      continue;
    }
    if (!previous || time - previous.timestampMs > 2 * VIBRATION_MS) {
      segment++;
      q[0] = 1;
      q[1] = q[2] = q[3] = 0;
    } else {
      integrate(q, previous, record);
    }
    previous = record;
    if (!accel.every(Number.isFinite)) continue;

    // Rotate each full-rate reading before averaging. Averaging in the moving
    // sensor frame would mix steering motion into the gravity estimate.
    const [w, i, j, k] = q;
    const [x, y, z] = accel;
    const tx = 2 * (j * z - k * y);
    const ty = 2 * (k * x - i * z);
    const tz = 2 * (i * y - j * x);
    const fx = x + w * tx + j * tz - k * ty;
    const fy = y + w * ty + k * tx - i * tz;
    const fz = z + w * tz + i * ty - j * tx;
    while (first < samples.length && samples[first].time < time - VIBRATION_MS) first++;
    if (first === samples.length) break;
    for (let n = first; n < samples.length && samples[n].time <= time + VIBRATION_MS; n++) {
      const sample = samples[n];
      if (sample.count && sample.segment !== segment) continue;
      sample.segment = segment;
      sample.count++;
      sample.force[0] += fx;
      sample.force[1] += fy;
      sample.force[2] += fz;
    }
  }
  for (const { force, count } of samples) {
    if (count) for (let d = 0; d < 3; d++) force[d] /= count;
  }
}

// Differencing velocity vectors (not angles) handles the 359° → 0° seam.
function gpsAcceleration(samples: Sample[], start: number, end: number) {
  let left = start;
  let right = start;
  for (let i = start; i < end; i++) {
    const p = samples[i];
    while (left < i && samples[left].time < p.time - VELOCITY_MS) left++;
    while (right + 1 < end && samples[right + 1].time <= p.time + VELOCITY_MS) right++;
    const a = samples[left === i && i > start ? i - 1 : left];
    const b = samples[right === i && i + 1 < end ? i + 1 : right];
    const dt = (b.time - a.time) / 1000;
    if (dt < 0.1) continue;
    p.hasVelocityChange = true;
    p.east = (b.speed * b.sin - a.speed * a.sin) / dt;
    p.north = (b.speed * b.cos - a.speed * a.cos) / dt;
  }
}

// Running sums for a local fit, independent of sampling rate and lap boundaries.
class MotionWindow {
  private left = 0;
  private right = 0;
  private force: Vec = [0, 0, 0];
  private east = 0;
  private north = 0;
  private eastForce: Vec = [0, 0, 0];
  private northForce: Vec = [0, 0, 0];
  private up: Vec = [0, 0, 0];
  private northCov: Vec = [0, 0, 0];
  readonly eastAxis: Vec = [0, 0, 0];
  readonly northAxis: Vec = [0, 0, 0];

  constructor(private radius: number) {}

  private add(p: Sample, sign: number) {
    this.east += sign * p.east;
    this.north += sign * p.north;
    for (let d = 0; d < 3; d++) {
      const f = sign * p.force[d];
      this.force[d] += f;
      if (this.radius === ALIGN_MS) {
        this.eastForce[d] += f * p.east;
        this.northForce[d] += f * p.north;
      }
    }
  }

  move(samples: Sample[], at: Sample, start: number, end: number) {
    while (this.right < end && samples[this.right].time <= at.time + this.radius) this.add(samples[this.right++], 1);
    while (this.left < start || (this.left < this.right && samples[this.left].time < at.time - this.radius)) {
      this.add(samples[this.left++], -1);
    }
  }

  // Gravity fixes tilt but not yaw. Fit horizontal axes to changes in GPS
  // acceleration: maximize east·cov(E,f) + (up × east)·cov(N,f).
  align(): boolean {
    const n = this.right - this.left;
    const magnitude = Math.hypot(...this.force);
    if (n < 3 || magnitude < 5 * n) return false;
    const { up, eastAxis, northAxis, northCov } = this;
    for (let d = 0; d < 3; d++) {
      up[d] = this.force[d] / magnitude;
      eastAxis[d] = this.eastForce[d] - this.force[d] * this.east / n;
      northCov[d] = this.northForce[d] - this.force[d] * this.north / n;
    }
    cross(northCov, up, northAxis);
    const vertical = dot(eastAxis, up);
    for (let d = 0; d < 3; d++) eastAxis[d] += northAxis[d] - vertical * up[d];
    const strength = Math.hypot(...eastAxis);
    // Below the covariance noise floor (m/s²)², yaw is not observable.
    if (strength < 0.02 * n) return false;
    for (let d = 0; d < 3; d++) eastAxis[d] /= strength;
    cross(up, eastAxis, northAxis);
    return true;
  }

  // Long-term acceleration comes from GPS. Only project the short-term IMU
  // residual, cancelling gravity and gyro drift without erasing sustained turns.
  project(force: Vec, axis: Vec, direction: 'east' | 'north') {
    return dot(force, axis) + (this[direction] - dot(this.force, axis)) / (this.right - this.left);
  }
}

export function assignVehicleAcceleration(points: GPSPoint[], imu: IMURecord[]) {
  if (points.length < 2) return;
  const samples = points.map<Sample>(p => {
    const heading = p.courseDeg * Math.PI / 180;
    return {
      time: p.timestampMs, speed: p.speedKmh / 3.6, sin: Math.sin(heading), cos: Math.cos(heading),
      east: 0, north: 0, force: [0, 0, 0], count: 0, segment: 0, hasVelocityChange: false,
    };
  });
  if (imu.length) stabilize(samples, imu);
  const alignment = new MotionWindow(ALIGN_MS);
  const drift = new MotionWindow(DRIFT_MS);
  let gpsEnd = 0;
  let start = 0;
  let end = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i];
    if (i === gpsEnd) {
      gpsEnd++;
      while (gpsEnd < samples.length && samples[gpsEnd].time - samples[gpsEnd - 1].time <= 1000) gpsEnd++;
      gpsAcceleration(samples, i, gpsEnd);
    }
    if (i === end) {
      start = i;
      end++;
      while (end < gpsEnd && samples[end].segment === p.segment) end++;
    }
    alignment.move(samples, p, start, end);
    drift.move(samples, p, start, end);
    if (!p.hasVelocityChange) continue;
    if (p.speed < MIN_SPEED) {
      points[i].vehicleAccel = { lateral: 0, longitudinal: 0, source: 'stopped' };
      continue;
    }
    const fused = p.count > 0 && alignment.align();
    const east = fused ? drift.project(p.force, alignment.eastAxis, 'east') : p.east;
    const north = fused ? drift.project(p.force, alignment.northAxis, 'north') : p.north;
    const { sin, cos } = p;
    points[i].vehicleAccel = {
      lateral: east * cos - north * sin,
      longitudinal: east * sin + north * cos,
      source: fused ? 'fused' : 'gps',
    };
  }
}
