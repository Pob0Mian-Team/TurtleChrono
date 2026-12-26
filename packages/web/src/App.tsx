import { Sidebar } from './components/Sidebar';
import { MapPanel } from './components/MapPanel';
import { GForcePanel } from './components/GForcePanel';
import { ChartContainer } from './components/ChartContainer';
import { PlaybackBar } from './components/PlaybackBar';
import { LapInfoPanel } from './components/LapInfoPanel';
import { PovPanel } from './components/PovPanel';
import styles from './App.module.css';

export default function App() {
  return (
    <div className={styles.app}>
      <div className={styles.sidebar}>
        <Sidebar />
      </div>
      <div className={styles.leftColumn}>
        <div className={styles.instrument}>
          <MapPanel />
        </div>
        <div className={styles.instrument}>
          <GForcePanel />
        </div>
        <div className={styles.lapInfoPanel}>
          <LapInfoPanel />
        </div>
      </div>
      <div className={styles.chartColumn}>
        <PovPanel />
        <ChartContainer />
      </div>
      <div className={styles.playbackBar}>
        <PlaybackBar />
      </div>
    </div>
  );
}
