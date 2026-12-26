import { useRef, useEffect } from 'react';
import { useSessionStore } from '../store/session-store';
import styles from './GForcePanel.module.css';

const CANVAS_SIZE = 240;
const MAX_G = 2;
const G = 9.80665;
const sources = { fused: 'IMU + GPS', gps: 'GPS only', stopped: 'Stopped' };

export function GForcePanel() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lap = useSessionStore(s => s.session?.laps[s.currentLapIndex]);
  const pointIndex = useSessionStore(s => s.pointIndex);
  const acceleration = lap?.points[pointIndex].vehicleAccel;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !lap || !acceleration) return;
    const center = CANVAS_SIZE / 2;
    const scale = (center - 20) / (MAX_G * G);
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.beginPath();
    ctx.arc(center, center, center - 10, 0, Math.PI * 2);
    ctx.fillStyle = '#0f3460';
    ctx.fill();
    ctx.strokeStyle = '#315883';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(center, 36);
    ctx.lineTo(center, CANVAS_SIZE - 36);
    ctx.moveTo(36, center);
    ctx.lineTo(CANVAS_SIZE - 36, center);
    ctx.stroke();

    ctx.font = '12px system-ui';
    ctx.fillStyle = '#afc4de';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Accel', center, 24);
    ctx.fillText('Brake', center, CANVAS_SIZE - 24);
    ctx.fillText('L', 24, center);
    ctx.fillText('R', CANVAS_SIZE - 24, center);

    // Never carry a trail across a stop or a gap in GPS coverage.
    if (acceleration.source !== 'stopped') {
      for (let i = pointIndex - 1; i >= Math.max(0, pointIndex - 30); i--) {
        const p = lap.points[i];
        const a = p.vehicleAccel;
        if (!a || a.source === 'stopped' || lap.points[i + 1].timestampMs - p.timestampMs > 1000) break;
        ctx.fillStyle = `rgba(233, 69, 96, ${(31 + i - pointIndex) / 60})`;
        ctx.beginPath();
        ctx.arc(center + a.lateral * scale, center - a.longitudinal * scale, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.beginPath();
    ctx.arc(center + acceleration.lateral * scale, center - acceleration.longitudinal * scale, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#e94560';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }, [lap, pointIndex, acceleration]);

  return (
    <div className={styles.container}>
      {acceleration ? (
        <>
          <span className={styles.source}>{sources[acceleration.source]}</span>
          <canvas ref={canvasRef} width={CANVAS_SIZE} height={CANVAS_SIZE} role="img"
            aria-label={`Lateral ${(acceleration.lateral / G).toFixed(2)} g, longitudinal ${(acceleration.longitudinal / G).toFixed(2)} g`} />
        </>
      ) : <span className={styles.noData}>{lap ? 'Insufficient GPS data' : 'No data'}</span>}
    </div>
  );
}
