import { reconstructUtc, type LogHeader } from '@turtlechrono/core';

// ISO BMFF / QuickTime timestamps count seconds from 1904, not 1970.
const epoch = Date.UTC(1904, 0, 1);

export async function readVideoUtc(file: Blob): Promise<number | null> {
  // Skip media payloads (often gigabytes) even when moov follows mdat.
  let end = file.size;
  let inMovie = false;
  for (let pos = 0, boxes = 0; pos + 8 <= end && boxes < 4096; boxes++) {
    const view = new DataView(await file.slice(pos, Math.min(end, pos + 28)).arrayBuffer());
    const type = view.getUint32(4);
    let size = view.getUint32(0);
    const header = size === 1 ? 16 : 8;
    if (view.byteLength < header) return null;
    if (size === 1) size = Number(view.getBigUint64(8));
    else if (size === 0) size = end - pos;
    if (size < header || size > end - pos) return null;

    if (!inMovie && type === 0x6d6f6f76) { // moov
      inMovie = true;
      end = pos + size;
      pos += header;
      continue;
    }
    if (inMovie && type === 0x6d766864) { // mvhd
      if (size < header + 8) return null;
      const version = view.getUint8(header);
      if (version > 1 || (version === 1 && size < header + 12)) return null;
      const seconds = version === 1 ? Number(view.getBigUint64(header + 4)) : view.getUint32(header + 4);
      const utc = epoch + seconds * 1000;
      return utc >= 0 && utc < Date.UTC(10000, 0) ? utc : null;
    }
    pos += size;
  }
  return null;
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
