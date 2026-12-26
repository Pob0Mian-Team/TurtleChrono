import { useSessionStore } from '../store/session-store';
import { TelemetryChart } from './TelemetryChart';
import styles from './ChartContainer.module.css';

export function ChartContainer() {
  const enabledCharts = useSessionStore(s => s.enabledCharts);
  return (
    <div className={styles.container}>
      {enabledCharts.map(type => <TelemetryChart key={type} type={type} />)}
    </div>
  );
}
