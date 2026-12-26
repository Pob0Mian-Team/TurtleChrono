function clock(ms: number, precision: number) {
  const rounded = Math.round(ms / precision) * precision;
  const digits = precision === 1 ? 3 : 1;
  const seconds = ((rounded % 60000) / 1000).toFixed(digits).padStart(3 + digits, '0');
  return `${Math.floor(rounded / 60000)}:${seconds}`;
}

export const formatLapTime = (ms: number) => clock(ms, 1);
export const formatPlaybackTime = (ms: number) => clock(ms, 100);

export function formatDelta(ms: number) {
  const rounded = Math.round(Math.abs(ms));
  const sign = rounded === 0 ? '' : ms < 0 ? '−' : '+';
  return `${sign}${(rounded / 1000).toFixed(3)} s`;
}
