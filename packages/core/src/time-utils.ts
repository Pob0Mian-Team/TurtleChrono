import type { LogHeader } from './types';

const TICK_PERIOD_MS = 2 ** 32;

/** Returns an invalid Date if the header does not contain a valid UTC calendar time. */
export function reconstructUtc(header: LogHeader, sampleTickMs: number): Date {
  const utc = new Date(Date.UTC(
    header.utcYear,
    header.utcMonth - 1,
    header.utcDay,
    header.utcHour,
    header.utcMinute,
    header.utcSecond,
  ));

  // Date.UTC silently normalizes missing or impossible fields (e.g. February 30).
  if (utc.getUTCFullYear() !== header.utcYear ||
      utc.getUTCMonth() + 1 !== header.utcMonth ||
      utc.getUTCDate() !== header.utcDay ||
      utc.getUTCHours() !== header.utcHour ||
      utc.getUTCMinutes() !== header.utcMinute ||
      utc.getUTCSeconds() !== header.utcSecond) {
    utc.setTime(NaN);
    return utc;
  }

  utc.setTime(utc.getTime() + relativeTimeMs(sampleTickMs, header.tickOnUtcSync));
  return utc;
}

// HAL_GetTick wraps at 2^32 ms. Use the nearest signed difference; samples can
// precede the reference tick, but must be within half a period (~24.9 days).
export function relativeTimeMs(timestampMs: number, sessionStartMs: number): number {
  const delta = timestampMs - sessionStartMs;
  if (delta < -TICK_PERIOD_MS / 2) return delta + TICK_PERIOD_MS;
  if (delta > TICK_PERIOD_MS / 2) return delta - TICK_PERIOD_MS;
  return delta;
}
