import { useRef } from 'react';
import { useSessionStore, type ChartType } from '../store/session-store';
import { formatLapTime } from '../utils/format';
import styles from './Sidebar.module.css';

const chartTypes: ChartType[] = ['speed', 'delta'];

export function Sidebar() {
  const fileInput = useRef<HTMLInputElement>(null);
  const session = useSessionStore(s => s.session);
  const currentLapIndex = useSessionStore(s => s.currentLapIndex);
  const referenceLapIndex = useSessionStore(s => s.referenceLapIndex);
  const hasTrack = useSessionStore(s => !!s.track);
  const mapReady = useSessionStore(s => s.mapReady);
  const gateMode = useSessionStore(s => s.gateMode);
  const error = useSessionStore(s => s.error);
  const enabledCharts = useSessionStore(s => s.enabledCharts);
  const { loadFile, setGateMode, processTrack, selectCurrentLap, selectReferenceLap, toggleChart } = useSessionStore.getState();

  return (
    <div className={styles.sidebar} onDragOver={e => e.preventDefault()} onDrop={e => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      if (file && /\.bin$/i.test(file.name)) loadFile(file);
    }}>
      <button className={styles.loadBtn} onClick={() => fileInput.current?.click()}>Load .bin File</button>
      <input ref={fileInput} hidden type="file" accept=".bin" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) loadFile(file);
      }} />
      {error && <p role="alert" className={styles.error}>{error}</p>}

      {hasTrack && (
        <div className={styles.group}>
          <button className={styles.gateBtn} aria-pressed={gateMode} disabled={!mapReady}
            onClick={() => setGateMode(!gateMode)}>
            {gateMode ? 'Cancel Gate' : session ? 'Redraw S/F Gate' : 'Set S/F Gate'}
          </button>
          {(!session || gateMode) && (
            <button className={styles.gateBtn} onClick={() => processTrack()}>Treat as Single Lap</button>
          )}
        </div>
      )}

      {session && (
        <>
          <p className={styles.sectionTitle}>Laps</p>
          <ul className={styles.lapList}>
            {session.laps.map((lap, i) => {
              const reference = i === referenceLapIndex;
              return (
                <li key={i} className={`${styles.lapItem} ${i === currentLapIndex ? styles.current : ''}`}>
                  <button className={styles.lapBtn} aria-current={i === currentLapIndex} onClick={() => selectCurrentLap(i)}>
                    <span>L{i + 1}{i === session.bestLapIndex && <span className={styles.best} aria-label="Best lap"> ★</span>}</span>
                    <span className={styles.lapTime}>{formatLapTime(lap.durationMs)}</span>
                  </button>
                  <button className={styles.refBtn} aria-pressed={reference}
                    aria-label={`Reference lap ${i + 1}`} onClick={() => selectReferenceLap(reference ? null : i)}>
                    {reference ? 'Unref' : 'Ref'}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className={`${styles.group} ${styles.chartsSection}`}>
        <p className={styles.sectionTitle}>Charts</p>
        {chartTypes.map(type => {
          const enabled = enabledCharts.includes(type);
          return (
            <button key={type} className={styles.chip} aria-pressed={enabled}
              disabled={enabled && enabledCharts.length === 1} onClick={() => toggleChart(type)}>
              {enabled && '✓ '}{type === 'speed' ? 'Speed' : 'Delta'}
            </button>
          );
        })}
      </div>
    </div>
  );
}
