import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProcessedSession } from '@turtlechrono/core';
import { useSessionStore } from '../store/session-store';
import { frameAt, readMovie, videoOffset, webkitVideoSource, type MovieTiming } from '../utils/pov';
import styles from './PovPanel.module.css';

export function PovPanel() {
  const session = useSessionStore(s => s.session);
  return session?.laps.length ? <VideoPicker session={session} /> : null;
}

function VideoPicker({ session }: { session: ProcessedSession }) {
  const [file, setFile] = useState<File | null>(null);
  return (
    <section className={styles.panel}>
      {file ? <Player session={session} file={file} close={() => setFile(null)} /> : (
        <label className={styles.load}>Load POV video
          <input type="file" accept=".mp4,.mov,.m4v" onChange={e => setFile(e.target.files?.[0] ?? null)} />
        </label>
      )}
    </section>
  );
}

function clock(ms: number) {
  const rounded = Math.round(ms);
  const seconds = ((rounded % 60000) / 1000).toFixed(3).padStart(6, '0');
  return `${Math.floor(rounded / 60000)}:${seconds}`;
}

function Player({ session, file, close }: { session: ProcessedSession; file: File; close: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const sync = useRef({ target: 0, time: 0, driftSince: 0 });
  const [movie, setMovie] = useState<MovieTiming>();
  const { utc, frames } = movie ?? {};
  const [duration, setDuration] = useState(0);
  const [scale, setScale] = useState(1);
  const [error, setError] = useState(false);
  const [adjust, setAdjust] = useState(0);
  const [locked, setLocked] = useState(false);
  const header = useSessionStore(s => s.rawLog?.header ?? null);
  const points = session.points;
  const lap = session.laps[useSessionStore(s => s.currentLapIndex)];
  const { isPlaying, currentTime, speed } = useSessionStore(s => s.playback);
  const setPlayback = useSessionStore(s => s.setPlayback);

  useEffect(() => {
    const video = ref.current!;
    let disposed = false;
    let url: string | undefined;
    async function load() {
      const source = navigator.vendor === 'Apple Computer, Inc.'
        ? await webkitVideoSource(file).catch(() => null) : null;
      if (disposed) return;
      setScale(source ? 2 : 1);
      url = URL.createObjectURL(source ?? file);
      video.src = url;
    }
    load();
    readMovie(file).then(setMovie, () => setMovie({ utc: null, frames: null }));
    return () => {
      disposed = true;
      video.pause();
      video.removeAttribute('src');
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);

  const first = points[0].timestampMs;
  const auto = useMemo(() => videoOffset(header, first, utc ?? null), [header, first, utc]);
  const base = (auto ?? 0) + lap.startTimeMs - first;
  const offset = base + adjust;
  const correctionMs = Math.round(adjust);
  const position = (base + currentTime) + adjust;
  const ready = duration > 0 && utc !== undefined && !error;
  const outside = position < 0 || position >= duration;
  const overlap = offset < duration && offset + lap.durationMs > 0;
  const last = frames ? frames.length - 1 : 0;
  const frame = frames && !locked ? frameAt(frames, position) : 0;
  const end = frames ? frames[last] : Math.max(0, duration - 1);
  const cursor = Math.max(0, Math.min(end, position));

  function align(target: number) {
    setPlayback({ isPlaying: false });
    setAdjust(target - (base + currentTime));
  }

  function step(direction: -1 | 1) {
    if (!frames) return;
    if (outside) return align(position < 0 ? 0 : end);
    const next = frame + direction;
    // Keep the sub-frame phase so stepping back undoes a step forward.
    const phase = position - frames[frame];
    const limit = (frames[next + 1] ?? duration) - 0.001;
    align(Math.min(frames[next] + phase, limit));
  }

  useEffect(() => {
    if (!ready) return;
    const video = ref.current!;
    const play = isPlaying && !outside;
    if (!play && !video.paused) video.pause();
    const clock = sync.current;
    const now = performance.now();
    // The UI, UTC alignment and frame table always use original media time.
    const target = Math.max(0, Math.min(duration, position)) / scale;
    const rate = speed / scale;
    const drift = Math.abs(video.currentTime * 1000 - target);

    // A scrub changes the target independently of elapsed playback time.
    const expected = clock.target + (now - clock.time) * video.playbackRate;
    const jump = Math.abs(target - expected) > 120;
    clock.target = target;
    clock.time = now;
    if (video.playbackRate !== rate) video.playbackRate = rate;

    // Compare in wall-clock milliseconds. A single late frame or an unfinished
    // seek must not repeatedly flush the decoder at high playback rates.
    if (!play || video.paused || jump) {
      clock.driftSince = 0;
      if (drift > 0.1) video.currentTime = target / 1000;
    } else if (video.seeking || drift / rate <= 120) {
      clock.driftSince = 0;
    } else if (!clock.driftSince) {
      clock.driftSince = now;
    } else if (now - clock.driftSince >= 250) {
      video.currentTime = target / 1000;
      clock.driftSince = 0;
    }
    if (play && video.paused) {
      video.play().catch(e => { if (e.name !== 'AbortError') setError(true); });
    }
  }, [ready, isPlaying, speed, position, outside, duration, scale]);

  return (
    <>
      <div className={styles.frame}>
        <video ref={ref} muted playsInline onError={() => setError(true)}
          onLoadedMetadata={e => setDuration(e.currentTarget.duration * 1000 * scale)} />
        {error ? <span>Cannot play POV. Try Safari for HEVC or use H.264 MP4.</span> :
          !ready ? <span>Reading video…</span> : outside && <span>
            {!overlap ? 'No overlap with this lap' : position < 0 ? 'Before video start' : 'After video end'}
          </span>}
        {locked && ready && (
          <button className={styles.unlock} onClick={() => setLocked(false)}
            aria-label="Unlock POV alignment" title="Unlock POV alignment">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="5" y="10" width="14" height="11" rx="2" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
            </svg>
          </button>
        )}
      </div>
      {(!locked || !ready) && <div className={styles.controls}>
        <div className={styles.group}>
          <strong title={file.name}>POV · {file.name}</strong>
          {ready && <div className={styles.status}>
            <span>{auto === null ? 'Manual' : 'GPS UTC'}</span>
            <output>
              {correctionMs > 0 ? '+' : correctionMs < 0 ? '−' : ''}
              {(Math.abs(correctionMs) / 1000).toFixed(3)} s
            </output>
          </div>}
        </div>
        {ready && <div className={styles.group}>
          <div className={styles.timeline}>
            <label>
              Drag to align POV with paused log
              <input type="range" min={0} max={end} step="any" value={cursor}
                aria-label="Align POV" aria-valuetext={clock(cursor)}
                onPointerDown={() => setPlayback({ isPlaying: false })}
                onChange={e => align(e.target.valueAsNumber)} />
            </label>
            <div className={styles.status}>
              <output>{clock(Math.max(0, Math.min(duration, position)))}</output>
              <span>{clock(duration)}</span>
            </div>
          </div>
          {frames ? <div className={styles.steps}>
            <button disabled={frame === 0 && position < duration} onClick={() => step(-1)}>−1 frame</button>
            <button disabled={frame === last && position >= 0} onClick={() => step(1)}>+1 frame</button>
          </div> : <span>Frame timing unavailable · drag to align</span>}
          {overlap && offset < 0 && <button onClick={() => setPlayback({ currentTime: -offset, isPlaying: false })}>Jump to video start</button>}
        </div>}
        <div className={`${styles.group} ${styles.actions}`}>
          {ready && <button className={styles.lock} onClick={() => setLocked(true)}>Lock alignment</button>}
          <div className={styles.steps}>
            {ready && <button onClick={() => setAdjust(0)}>{auto === null ? 'Reset' : 'Reset to UTC'}</button>}
            <button onClick={close}>Remove POV</button>
          </div>
        </div>
      </div>}
    </>
  );
}
