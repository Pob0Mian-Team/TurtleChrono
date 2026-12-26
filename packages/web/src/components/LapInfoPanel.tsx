import { useSessionStore } from '../store/session-store';
import { formatLapTime, formatDelta } from '../utils/format';
import styles from './LapInfoPanel.module.css';

export function LapInfoPanel() {
  const session = useSessionStore((s) => s.session);
  const currentLapIndex = useSessionStore((s) => s.currentLapIndex);
  const bestLapIndex = useSessionStore((s) => s.session?.bestLapIndex ?? -1);
  const lapDelta = useSessionStore((s) => s.lapDelta);
  const playback = useSessionStore((s) => s.playback);
  const pointIndex = useSessionStore(s => s.pointIndex);

  if (!session || session.laps.length === 0) {
    return (
      <div className={styles.panel}>
        <span className={styles.noData}>No lap data</span>
      </div>
    );
  }

  const lap = session.laps[currentLapIndex];
  const bestLap = session.laps[bestLapIndex];
  const currentSpeed = lap.points[pointIndex].speedKmh;
  const currentDeltaMs = lapDelta?.points[pointIndex].deltaMs ?? null;

  return (
    <div className={styles.panel}>
      <div className={styles.row}>
        <span className={styles.label}>Current</span>
        <span className={styles.value}>
          {formatLapTime(playback.currentTime)}
        </span>
      </div>
      <div className={styles.row}>
        <span className={styles.label}>Lap Time</span>
        <span className={styles.value}>
          {formatLapTime(lap.durationMs)}
        </span>
      </div>
      {bestLap && bestLapIndex !== currentLapIndex && (
        <div className={styles.row}>
          <span className={styles.label}>Best</span>
          <span className={`${styles.value} ${styles.best}`}>
            {formatLapTime(bestLap.durationMs)}
          </span>
        </div>
      )}
      {currentDeltaMs !== null && (
        <div className={styles.row}>
          <span className={styles.label}>Delta</span>
          <span
            className={`${styles.value} ${
              currentDeltaMs > 0 ? styles.deltaPos : styles.deltaNeg
            }`}
          >
            {formatDelta(currentDeltaMs)}
          </span>
        </div>
      )}
      <div className={styles.row}>
        <span className={styles.label}>Speed</span>
        <span className={`${styles.value} ${styles.speed}`}>
          {currentSpeed.toFixed(0)}
          <span style={{ fontSize: 14, fontWeight: 'normal' }}> km/h</span>
        </span>
      </div>
    </div>
  );
}
