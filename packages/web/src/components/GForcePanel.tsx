import { useRef, useEffect } from 'react';
import { useSessionStore } from '../store/session-store';
import styles from './GForcePanel.module.css';

const CANVAS_SIZE = 240;
const MAX_G = 2.0;

export function GForcePanel() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lap = useSessionStore(s => s.session?.laps[s.currentLapIndex]);
  const hasIMU = useSessionStore(s => s.hasIMU);
  const pointIndex = useSessionStore(s => s.pointIndex);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !lap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = CANVAS_SIZE;
    const cx = size / 2;
    const cy = size / 2;
    const scale = (size / 2 - 20) / MAX_G;

    ctx.clearRect(0, 0, size, size);

    // Background circle
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2 - 10, 0, Math.PI * 2);
    ctx.fillStyle = '#0f3460';
    ctx.fill();
    ctx.strokeStyle = '#1a4a8a';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Grid lines
    ctx.strokeStyle = '#1a3a6a';
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(cx, 10);
    ctx.lineTo(cx, size - 10);
    ctx.moveTo(10, cy);
    ctx.lineTo(size - 10, cy);
    ctx.stroke();

    // Derive the trail from this lap, not from the frame rate or previous seeks.
    const points = lap.points;
    const first = Math.max(0, pointIndex - 30);
    for (let i = first; i < pointIndex; i++) {
      const [x, y] = points[i].accel;
      const alpha = (i - first + 1) / (pointIndex - first) * 0.5;
      ctx.fillStyle = `rgba(233, 69, 96, ${alpha})`;
      ctx.beginPath();
      ctx.arc(cx + x / 9.81 * scale, cy - y / 9.81 * scale, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    const [x, y] = points[pointIndex].accel;
    ctx.beginPath();
    ctx.arc(cx + x / 9.81 * scale, cy - y / 9.81 * scale, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#e94560';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.stroke();
  }, [lap, pointIndex]);

  if (!lap || !hasIMU) {
    return (
      <div className={styles.container}>
        <span className={styles.noData}>{lap ? 'No IMU samples' : 'No data'}</span>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <canvas ref={canvasRef} width={CANVAS_SIZE} height={CANVAS_SIZE} />
    </div>
  );
}
