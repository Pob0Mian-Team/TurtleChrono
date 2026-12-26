import { expect, it } from 'vitest';
import { reconstructUtc, relativeTimeMs } from '../src/time-utils';

const header = {
  devUuid: 1, version: 0, startTimeMs: 100, tickOnUtcSync: 50,
  utcYear: 2024, utcMonth: 3, utcDay: 1, utcHour: 0, utcMinute: 0, utcSecond: 0,
};

it('preserves negative deltas for samples before UTC sync, including across tick rollover', () => {
  expect(reconstructUtc(header, 30).toISOString()).toBe('2024-02-29T23:59:59.980Z');
  expect(reconstructUtc(header, 0xffff_fff6).toISOString()).toBe('2024-02-29T23:59:59.940Z');
});

it('advances relative time and UTC when the device counter wraps during a session', () => {
  const sync = 0xffff_fff0;
  expect(relativeTimeMs(24, sync)).toBe(40);
  expect(reconstructUtc({ ...header, tickOnUtcSync: sync }, 24).toISOString()).toBe('2024-03-01T00:00:00.040Z');
});

it.each([
  { utcYear: 0 },
  { utcMonth: 0 },
  { utcYear: 2025, utcMonth: 2, utcDay: 29 },
  { utcHour: 24 },
  { utcMinute: 60 },
  { utcSecond: 61 },
])('does not infer a wall clock from invalid calendar fields: %o', fields => {
  expect(reconstructUtc({ ...header, ...fields }, 50).getTime()).toBeNaN();
});
