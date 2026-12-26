import { expect, it } from 'vitest';
import { frameAt, readMovie, videoOffset, webkitVideoSource } from '../src/utils/pov';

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
  expect((await readMovie(new Blob([bytes]))).utc).toBe(utc);
  expect((await readMovie(new Blob([bytes.slice(0, 39)]))).utc).toBeNull();
});

function words(...values: number[]) {
  const data = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => data.setUint32(i * 4, v));
  return data.buffer;
}

function box(type: string, ...parts: BlobPart[]) {
  const body = new Blob(parts);
  return new Blob([words(body.size + 8), type, body]);
}

function video(...tables: Blob[]) {
  return box('mdia', box('hdlr', words(0, 0), 'vide'),
    box('mdhd', words(0, 0, 0, 30000)), box('minf', box('stbl', ...tables)));
}

function movie(...tables: Blob[]) {
  const media = video(...tables);
  return box('moov', box('trak', box('mdia', box('hdlr', words(0, 0), 'soun'))), box('trak', media));
}

it('keeps fractional frame times across variable duration runs', async () => {
  const { frames } = await readMovie(movie(box('stts', words(0, 2, 2, 1001, 2, 2002))));
  expect(frames).toEqual(new Float64Array([0, 1001 / 30, 2002 / 30, 4004 / 30]));
  expect(frameAt(frames!, -10)).toBe(0);
  expect(frameAt(frames!, 66.7)).toBe(1);
  expect(frameAt(frames!, 2002 / 30)).toBe(2);
  expect(frameAt(frames!, 500)).toBe(3);
});

it('steps in presentation order for reordered video', async () => {
  const stts = box('stts', words(0, 1, 3, 900));
  const ctts = box('ctts', words(0, 3, 1, 900, 1, 2100, 1, 0));
  expect((await readMovie(movie(stts, ctts))).frames).toEqual(new Float64Array([0, 30, 70]));
  expect((await readMovie(movie(stts, box('ctts', words(0, 1, 4, 0))))).frames).toBeNull();
});

it.each([0, 1])('limits steps to visible frames after a v%i edit starting mid-frame', async version => {
  const header = box('mvhd', words(0, (utc - Date.UTC(1904, 0, 1)) / 1000, 0, 1000, 50));
  const entry = version ? words(0, 50, 0, 1350) : words(50, 1350);
  const edits = box('edts', box('elst', words(version << 24, 1), entry, words(0x10000)));
  const media = video(box('stts', words(0, 1, 6, 900)));
  const file = box('moov', header, box('trak', edits, media));
  // The visible interval is [45, 95) ms; one frame spans the cut.
  expect(await readMovie(file)).toEqual({ utc, frames: new Float64Array([0, 15, 45]) });
  expect((await readMovie((await webkitVideoSource(file))!)).frames).toEqual(new Float64Array([0, 7.5, 22.5]));
});

it('reads signed composition offsets and rejects ambiguous frame boundaries', async () => {
  const stts = box('stts', words(0, 1, 3, 900));
  const offsets = box('ctts', words(1 << 24, 3, 1, 0, 1, 900, 1, -1200));
  expect((await readMovie(movie(stts, offsets))).frames).toEqual(new Float64Array([0, 20, 60]));
  const ordered = box('ctts', words(0, 2, 1, 0, 2, 900));
  const collision = box('ctts', words(0, 2, 1, 900, 2, 0));
  expect((await readMovie(movie(stts, ordered))).frames).toEqual(new Float64Array([0, 60, 90]));
  expect((await readMovie(movie(stts, collision))).frames).toBeNull();
});

it('keeps UTC but not a partial frame index for fragmented movies', async () => {
  const header = box('mvhd', words(0, (utc - Date.UTC(1904, 0, 1)) / 1000));
  const track = box('trak', video(box('stts', words(0, 1, 3, 900))));
  expect(await readMovie(box('moov', header, track, box('mvex')))).toEqual({ utc, frames: null });
});

it('halves WebKit media time without moving samples or changing capture UTC', async () => {
  const data = box('mdat', words(123, 456));
  const header = box('mvhd', words(0, (utc - Date.UTC(1904, 0, 1)) / 1000, 0, 1000, 3000));
  const tracks = movie(box('stts', words(0, 1, 3, 1001))).slice(8);
  const original = new Blob([data, box('moov', header, tracks)]);
  const source = await webkitVideoSource(original);
  expect(source?.size).toBe(original.size);
  expect(await source!.slice(0, data.size).arrayBuffer()).toEqual(await data.arrayBuffer());
  expect(new DataView(await source!.arrayBuffer()).getUint32(data.size + 8 + 8 + 12)).toBe(2000);
  expect(await readMovie(source!)).toEqual({ utc, frames: new Float64Array([0, 1001 / 60, 2002 / 60]) });
  expect(await webkitVideoSource(box('moov', header, tracks, box('mvex')))).toBeNull();
});

it('uses the sync tick, not the recording start, in either time order', () => {
  expect(videoOffset(header, 2111, utc)).toBe(-266889);
  expect(videoOffset(header, 2111, utc - 300000)).toBe(33111);
});

it('keeps GPS alignment when the device tick wraps after UTC sync', () => {
  expect(videoOffset({ ...header, tickOnUtcSync: 0xfffffff0 }, 16, utc)).toBe(-267968);
});

it('falls back to manual alignment without reliable UTC', () => {
  expect(videoOffset(null, 2111, utc)).toBeNull();
  expect(videoOffset(header, 2111, null)).toBeNull();
  expect(videoOffset({ ...header, utcMonth: 0 }, 2111, utc)).toBeNull();
});
