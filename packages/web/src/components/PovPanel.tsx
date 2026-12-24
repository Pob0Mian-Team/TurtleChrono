import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProcessedSession } from '@turtlechrono/core';
import { useSessionStore } from '../store/session-store';
import { readVideoUtc, videoOffset } from '../utils/pov';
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

function Player({ session, file, close }: { session: ProcessedSession; file: File; close: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [utc, setUtc] = useState<number | null>();
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(false);
  const [correction, setCorrection] = useState('0');
  const adjust = Number(correction);
  const setAdjust = (value: number) => setCorrection(String(value));
  const header = useSessionStore(s => s.rawLog?.header ?? null);
  const points = session.points;
  const lap = session.laps[useSessionStore(s => s.currentLapIndex)];
  const { isPlaying, currentTime, speed } = useSessionStore(s => s.playback);
  const setPlayback = useSessionStore(s => s.setPlayback);

  useEffect(() => {
    const video = ref.current!;
    const url = URL.createObjectURL(file);
    video.src = url;
    readVideoUtc(file).then(setUtc, () => setUtc(null));
    return () => {
      video.pause();
      video.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const first = points[0].timestampMs;
  const auto = useMemo(() => videoOffset(header, first, utc ?? null), [header, first, utc]);
  const base = (auto ?? 0) + lap.startTimeMs - first;
  const offset = base + adjust;
  const position = offset + currentTime;
  const ready = duration > 0 && utc !== undefined && !error;
  const outside = position < 0 || position >= duration;
  const overlap = offset < duration && offset + lap.durationMs > 0;

  useEffect(() => {
    if (!ready) return;
    const video = ref.current!;
    const play = isPlaying && !outside;
    if (!play) video.pause();
    video.playbackRate = speed;
    const target = Math.max(0, Math.min(duration, position)) / 1000;
    // Let the decoder run between seeks; lock to the exact playhead when paused.
    if (Math.abs(video.currentTime - target) > (play && !video.paused ? 0.12 : 0.0001)) {
      video.currentTime = target;
    }
    if (play && video.paused) {
      video.play().catch(e => { if (e.name !== 'AbortError') setError(true); });
    }
  }, [ready, isPlaying, speed, position, outside, duration]);

  return (
    <>
      <div className={styles.frame}>
        <video ref={ref} muted playsInline onError={() => setError(true)}
          onLoadedMetadata={e => setDuration(Math.round(e.currentTarget.duration * 1000))} />
        {error ? <span>Cannot play POV. Try Safari for HEVC or use H.264 MP4.</span> :
          !ready ? <span>Reading video…</span> : outside && <span>
            {!overlap ? 'No overlap with this lap' : position < 0 ? 'Before video start' : 'After video end'}
          </span>}
      </div>
      <div className={styles.controls}>
        <strong title={file.name}>POV · {file.name}</strong>
        {ready && <>
          <span>{auto === null ? 'No UTC · manual alignment' : `UTC · ${auto} ms at log start`}</span>
          <label>Correction (ms)
            <input type="number" step="1" value={correction} onChange={e => {
              if (!e.target.value || Number.isSafeInteger(e.target.valueAsNumber)) setCorrection(e.target.value);
            }} onBlur={() => setAdjust(adjust)} />
          </label>
          <span>Positive shows a later frame</span>
          <div>
            <button onClick={() => setAdjust(adjust - 10)}>−10 ms</button>
            <button onClick={() => setAdjust(adjust + 10)}>+10 ms</button>
            <button onClick={() => setAdjust(0)}>Reset</button>
          </div>
          <button onClick={() => setAdjust(Math.round(-base - currentTime))}>Set video start here</button>
          <button onClick={() => setAdjust(duration - (points[points.length - 1].timestampMs - first) - (auto ?? 0))}>Match log & video ends</button>
          {overlap && offset < 0 && <button onClick={() => setPlayback({ currentTime: -offset, isPlaying: false })}>Jump to video start</button>}
        </>}
        <button onClick={close}>Remove POV</button>
      </div>
    </>
  );
}
