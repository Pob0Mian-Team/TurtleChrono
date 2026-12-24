import { reconstructUtc, type LogHeader } from '@turtlechrono/core';

// ISO BMFF / QuickTime timestamps count seconds from 1904, not 1970.
const epoch = Date.UTC(1904, 0, 1);

// Slice only box headers and timing tables, never the encoded video payload.
async function* boxes(parent: Blob) {
  for (let pos = 0, count = 0; pos + 8 <= parent.size && count < 4096; count++) {
    const view = new DataView(await parent.slice(pos, pos + 16).arrayBuffer());
    let size = view.getUint32(0);
    const header = size === 1 ? 16 : 8;
    if (view.byteLength < header) return;
    if (size === 1) size = Number(view.getBigUint64(8));
    else if (!size) size = parent.size - pos;
    if (size < header || size > parent.size - pos) return;
    const type = String.fromCharCode(...new Uint8Array(view.buffer, 4, 4));
    yield { type, start: pos, payload: pos + header, data: parent.slice(pos + header, pos + size) };
    pos += size;
  }
}

async function child(parent: Blob, name: string) {
  for await (const box of boxes(parent)) {
    if (box.type === name) return box.data;
  }
}

// AVFoundation can switch to keyframes only above 2x. Give WebKit a half-length
// video clock so even 4x stays within that limit. All offsets and sample bytes
// stay intact: only replace fixed-width fields in a local, video-only Blob.
export async function webkitVideoSource(file: Blob) {
  const parts: BlobPart[] = [];
  let cursor = 0;
  let movieClock = false;
  let videoClock = false;

  function replace(offset: number, value: number) {
    const word = new DataView(new ArrayBuffer(4));
    word.setUint32(0, value);
    parts.push(file.slice(cursor, offset), word.buffer);
    cursor = offset + 4;
  }

  async function doubleScale(header: Blob, offset: number) {
    const data = new DataView(await header.slice(0, 24).arrayBuffer());
    if (data.byteLength < 16 || data.getUint8(0) > 1) return false;
    const field = data.getUint8(0) === 1 ? 20 : 12;
    if (field + 4 > data.byteLength) return false;
    const scale = data.getUint32(field);
    if (!scale || scale > 0x7fffffff) return false;
    replace(offset + field, scale * 2);
    return true;
  }

  for await (const movie of boxes(file)) {
    if (movie.type !== 'moov') continue;
    for await (const box of boxes(movie.data)) {
      const offset = movie.payload + box.payload;
      if (box.type === 'mvex') return null;
      if (box.type === 'mvhd') movieClock = await doubleScale(box.data, offset);
      if (box.type !== 'trak') continue;
      for await (const media of boxes(box.data)) {
        if (media.type !== 'mdia') continue;
        const handler = await child(media.data, 'hdlr');
        if (await handler?.slice(8, 12).text() !== 'vide') {
          replace(movie.payload + box.start + 4, 0x66726565); // free
          break;
        }
        for await (const header of boxes(media.data)) {
          if (header.type !== 'mdhd') continue;
          if (!await doubleScale(header.data, offset + media.payload + header.payload)) return null;
          videoClock = true;
          break;
        }
        break;
      }
    }
    break;
  }
  if (!movieClock || !videoClock) return null;
  parts.push(file.slice(cursor));
  return new Blob(parts, { type: file.type || 'video/mp4' });
}

async function movieUtc(movie: Blob) {
  const header = await child(movie, 'mvhd');
  if (!header || header.size < 8) return null;
  const view = new DataView(await header.slice(0, 12).arrayBuffer());
  const version = view.getUint8(0);
  if (version > 1 || (version === 1 && header.size < 12)) return null;
  const seconds = version === 1 ? Number(view.getBigUint64(4)) : view.getUint32(4);
  const utc = epoch + seconds * 1000;
  return utc >= 0 && utc < Date.UTC(10000, 0) ? utc : null;
}

// stts gives decode durations; ctts reorders B-frames into presentation order.
async function frameTimes(table: Blob, scale: number) {
  const stts = await child(table, 'stts');
  if (!scale || !stts || stts.size < 8 || stts.size > 32_000_008) return null;
  const timing = new DataView(await stts.arrayBuffer());
  const runs = timing.getUint32(4);
  if (8 + runs * 8 > timing.byteLength) return null;
  let count = 0;
  for (let i = 0; i < runs; i++) count += timing.getUint32(8 + i * 8);
  if (!count || count > 4_000_000) return null;

  const times = new Float64Array(count);
  let index = 0;
  let tick = 0;
  for (let i = 0; i < runs; i++) {
    const end = index + timing.getUint32(8 + i * 8);
    const delta = timing.getUint32(12 + i * 8);
    while (index < end) {
      times[index++] = tick;
      tick += delta;
    }
  }
  const ctts = await child(table, 'ctts');
  if (ctts) {
    if (ctts.size < 8 || ctts.size > 8 + count * 8) return null;
    const offsets = new DataView(await ctts.arrayBuffer());
    const entries = offsets.getUint32(4);
    if (8 + entries * 8 > offsets.byteLength) return null;
    index = 0;
    for (let i = 0; i < entries; i++) {
      const end = index + offsets.getUint32(8 + i * 8);
      if (end > count) return null;
      const pos = 12 + i * 8;
      const offset = offsets.getUint8(0) === 1 ? offsets.getInt32(pos) : offsets.getUint32(pos);
      while (index < end) times[index++] += offset;
    }
    if (index !== count) return null;
    times.sort();
  }
  const first = times[0];
  for (let i = 0; i < count; i++) times[i] = (times[i] - first) * 1000 / scale;
  return times;
}

async function videoFrames(movie: Blob) {
  for await (const track of boxes(movie)) {
    if (track.type !== 'trak') continue;
    const media = await child(track.data, 'mdia');
    if (!media) continue;
    const handler = await child(media, 'hdlr');
    if (await handler?.slice(8, 12).text() !== 'vide') continue;
    const mdhd = await child(media, 'mdhd');
    const info = await child(media, 'minf');
    const table = info && await child(info, 'stbl');
    if (!table || !mdhd) continue;
    const header = new DataView(await mdhd.slice(0, 24).arrayBuffer());
    if (header.byteLength < 16) continue;
    const pos = header.getUint8(0) === 1 ? 20 : 12;
    if (header.byteLength >= pos + 4) return frameTimes(table, header.getUint32(pos));
  }
  return null;
}

export interface MovieTiming {
  utc: number | null;
  frames: Float64Array | null;
}

export async function readMovie(file: Blob): Promise<MovieTiming> {
  const movie = await child(file, 'moov');
  if (!movie) return { utc: null, frames: null };
  const [utc, frames] = await Promise.all([movieUtc(movie), videoFrames(movie)]);
  return { utc, frames };
}

export function frameAt(times: Float64Array, position: number) {
  let low = 0;
  let high = times.length;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (times[mid] <= position + 0.0001) low = mid;
    else high = mid;
  }
  return low;
}

// Video position at the first session point. Lap changes only shift the playhead.
export function videoOffset(header: LogHeader | null, firstTick: number, videoUtc: number | null) {
  if (!header || videoUtc === null || header.utcYear < 1980) return null;
  const sync = reconstructUtc(header, header.tickOnUtcSync);
  if (sync.getUTCFullYear() !== header.utcYear || sync.getUTCMonth() + 1 !== header.utcMonth ||
      sync.getUTCDate() !== header.utcDay || sync.getUTCHours() !== header.utcHour ||
      sync.getUTCMinutes() !== header.utcMinute || sync.getUTCSeconds() !== header.utcSecond) return null;
  return sync.getTime() + firstTick - header.tickOnUtcSync - videoUtc;
}
