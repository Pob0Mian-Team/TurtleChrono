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

// mvhd and mdhd have the same version-dependent clock layout.
async function readClock(header: Blob) {
  const data = new DataView(await header.slice(0, 24).arrayBuffer());
  if (data.byteLength < 16 || data.getUint8(0) > 1) return null;
  const field = data.getUint8(0) === 1 ? 20 : 12;
  if (field + 4 > data.byteLength) return null;
  const scale = data.getUint32(field);
  return scale ? { field, scale } : null;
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
    const clock = await readClock(header);
    if (!clock || clock.scale > 0x7fffffff) return false;
    replace(offset + clock.field, clock.scale * 2);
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
async function frameTicks(table: Blob) {
  const stts = await child(table, 'stts');
  if (!stts || stts.size < 8 || stts.size > 32_000_008) return null;
  const timing = new DataView(await stts.arrayBuffer());
  const runs = timing.getUint32(4);
  if (timing.getUint8(0) !== 0 || 8 + runs * 8 > timing.byteLength) return null;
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
    const version = offsets.getUint8(0);
    if (version > 1 || 8 + entries * 8 > offsets.byteLength) return null;
    let reordered = false;
    index = 0;
    for (let i = 0; i < entries; i++) {
      const end = index + offsets.getUint32(8 + i * 8);
      if (end > count) return null;
      const pos = 12 + i * 8;
      const offset = version === 1 ? offsets.getInt32(pos) : offsets.getUint32(pos);
      // Within a run the offset is constant, so only boundaries can reorder.
      if (index > 0 && index < end && times[index] + offset < times[index - 1]) reordered = true;
      while (index < end) times[index++] += offset;
    }
    if (index !== count) return null;
    if (reordered) times.sort();
  }
  return times;
}

// A trimmed recording may keep decode-only samples before the visible clip.
// Edit durations use movie ticks, but the start is in media ticks.
async function presentationTimes(movie: Blob, track: Blob, times: Float64Array, scale: number) {
  let origin = times[0];
  let duration = Infinity;
  const edits = await child(track, 'edts');
  const list = edits && await child(edits, 'elst');
  if (list) {
    // A single normal-speed edit maps directly to the player's timeline.
    // Don't offer misleading steps for splices, empty edits or rate changes.
    const edit = new DataView(await list.slice(0, 28).arrayBuffer());
    if (edit.byteLength < 20 || edit.getUint8(0) > 1 || edit.getUint32(4) !== 1) return null;
    const wide = edit.getUint8(0) === 1;
    if ((wide && edit.byteLength < 28) || edit.getUint32(wide ? 24 : 16) !== 0x10000) return null;
    origin = wide ? Number(edit.getBigInt64(16)) : edit.getInt32(12);
    if (origin < 0 || !Number.isSafeInteger(origin)) return null;
    const header = await child(movie, 'mvhd');
    const clock = header && await readClock(header);
    if (!clock) return null;
    const length = wide ? Number(edit.getBigUint64(8)) : edit.getUint32(8);
    if (length) duration = length * 1000 / clock.scale;
  }

  // Include the frame spanning the cut, even if the edit starts mid-frame.
  const start = frameAt(times, origin);
  if (start > 0 && times[start] === times[start - 1]) return null;
  let end = start;
  for (; end < times.length; end++) {
    const ms = Math.max(0, times[end] - origin) * 1000 / scale;
    if (ms >= duration) break;
    if (end > start && ms <= times[end - 1]) return null;
    times[end] = ms;
  }
  if (end === start) return null;
  return start === 0 && end === times.length ? times : times.subarray(start, end);
}

async function videoFrames(movie: Blob) {
  // A fragmented movie's sample table covers at most its initial segment.
  if (await child(movie, 'mvex')) return null;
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
    const clock = await readClock(mdhd);
    if (!clock) continue;
    const ticks = await frameTicks(table);
    return ticks && presentationTimes(movie, track.data, ticks, clock.scale);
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
  const offset = reconstructUtc(header, firstTick).getTime() - videoUtc;
  return Number.isFinite(offset) ? offset : null;
}
