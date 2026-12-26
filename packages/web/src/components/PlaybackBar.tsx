import { usePlayback } from '../hooks/usePlayback';
import { formatPlaybackTime } from '../utils/format';
import styles from './PlaybackBar.module.css';

const speeds = [1, 2, 4] as const;

export function PlaybackBar() {
  const { playback, duration, setPlayback, togglePlayback } = usePlayback();
  const action = playback.isPlaying ? 'Pause' : 'Play';
  const time = formatPlaybackTime(playback.currentTime);
  const end = formatPlaybackTime(duration);

  return (
    <div className={styles.bar}>
      <button className={styles.playBtn} aria-label={action} title={action} disabled={!duration} onClick={togglePlayback}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d={playback.isPlaying ? 'M3 2h4v12H3zM9 2h4v12H9z' : 'M3 1l12 7-12 7z'} />
        </svg>
      </button>
      <input
        className={styles.scrubber}
        aria-label="Playback position"
        aria-valuetext={time}
        type="range"
        min={0}
        max={duration}
        disabled={!duration}
        value={playback.currentTime}
        onChange={e => setPlayback({ currentTime: e.target.valueAsNumber })}
      />
      <span className={styles.timeLabel} style={{ width: `${end.length * 2 + 3}ch` }}>
        {time} / {end}
      </span>
      {speeds.map(speed => (
        <button key={speed} className={styles.speedBtn} disabled={!duration}
          aria-pressed={playback.speed === speed} onClick={() => setPlayback({ speed })}>
          {speed}x
        </button>
      ))}
    </div>
  );
}
