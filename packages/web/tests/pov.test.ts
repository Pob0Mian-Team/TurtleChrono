import { expect, it } from 'vitest';
import { readVideoUtc, videoOffset } from '../src/utils/pov';

const utc = Date.UTC(2026, 11, 23, 7, 58, 56);
const header = {
  devUuid: 1, version: 1, startTimeMs: 2000, tickOnUtcSync: 1000,
  utcYear: 2026, utcMonth: 12, utcDay: 23, utcHour: 7, utcMinute: 54, utcSecond: 28,
};

it.each([0, 1])('reads mvhd v%i after extended mdat', async version => {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 1);
  view.setUint32(4, 0x6d646174);
  view.setBigUint64(8, 16n);
  view.setUint32(16, 28);
  view.setUint32(20, 0x6d6f6f76);
  view.setUint32(24, 20);
  view.setUint32(28, 0x6d766864);
  bytes[32] = version;
  view.setUint32(36 + version * 4, (utc - Date.UTC(1904, 0, 1)) / 1000);
  expect(await readVideoUtc(new Blob([bytes]))).toBe(utc);
  expect(await readVideoUtc(new Blob([bytes.slice(0, 39)]))).toBeNull();
});

it('uses the sync tick, not the recording start, in either time order', () => {
  expect(videoOffset(header, 2111, utc)).toBe(-266889);
  expect(videoOffset(header, 2111, utc - 300000)).toBe(33111);
});

it('falls back to manual alignment without reliable UTC', () => {
  expect(videoOffset(null, 2111, utc)).toBeNull();
  expect(videoOffset(header, 2111, null)).toBeNull();
  expect(videoOffset({ ...header, utcMonth: 0 }, 2111, utc)).toBeNull();
});
