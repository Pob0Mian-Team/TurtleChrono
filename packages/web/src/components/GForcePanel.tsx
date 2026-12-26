import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../store/session-store';
import { gForceEnvelope } from '../utils/g-force';
import styles from './GForcePanel.module.css';

const G = 9.80665;
const sources = { fused: 'IMU + GPS', gps: 'GPS only', stopped: 'Stopped' };

function canvasContext(canvas: HTMLCanvasElement, size: number) {
  const pixels = Math.round(size * window.devicePixelRatio);
  if (canvas.width !== pixels || canvas.height !== pixels) canvas.width = canvas.height = pixels;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(pixels / size, 0, 0, pixels / size, pixels / 2, pixels / 2);
  ctx.clearRect(-size / 2, -size / 2, size, size);
  return ctx;
}

export function GForcePanel() {
  const container = useRef<HTMLDivElement>(null);
  const background = useRef<HTMLCanvasElement>(null);
  const foreground = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(0);
  const track = useSessionStore(s => s.track);
  const lap = useSessionStore(s => s.session?.laps[s.currentLapIndex]);
  const pointIndex = useSessionStore(s => s.pointIndex);
  const acceleration = lap?.points[pointIndex].vehicleAccel;
  const envelope = useMemo(() => track && gForceEnvelope(track), [track]);
  // Keep the peak marker inside the panel and clear of the direction labels.
  const radius = Math.max(0, size / 2 - 24);
  const scale = envelope?.peak ? radius / envelope.peak : 0;

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setSize(Math.min(entry.contentRect.width, entry.contentRect.height));
    });
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);

  // This layer is independent of lap selection and the playback clock.
  useLayoutEffect(() => {
    if (!background.current || !envelope || !radius) return;
    const ctx = canvasContext(background.current, size);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#0f3460';
    ctx.fill();
    ctx.strokeStyle = '#315883';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius / 2, 0, Math.PI * 2);
    ctx.moveTo(0, -radius);
    ctx.lineTo(0, radius);
    ctx.moveTo(-radius, 0);
    ctx.lineTo(radius, 0);
    ctx.stroke();

    const { boundary } = envelope;
    if (boundary.length >= 3) {
      // Joining at midpoints keeps the tangent continuous, including at 360°.
      ctx.beginPath();
      const first = boundary[0];
      const last = boundary[boundary.length - 1];
      ctx.moveTo((last.lateral + first.lateral) * scale / 2, -(last.longitudinal + first.longitudinal) * scale / 2);
      for (let i = 0; i < boundary.length; i++) {
        const a = boundary[i];
        const b = boundary[(i + 1) % boundary.length];
        ctx.quadraticCurveTo(a.lateral * scale, -a.longitudinal * scale,
          (a.lateral + b.lateral) * scale / 2, -(a.longitudinal + b.longitudinal) * scale / 2);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(78, 204, 163, 0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(78, 204, 163, 0.30)';
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(78, 204, 163, 0.28)';
    for (const a of envelope.samples) ctx.fillRect(a.lateral * scale - 0.75, -a.longitudinal * scale - 0.75, 1.5, 1.5);

    ctx.font = '12px system-ui';
    ctx.fillStyle = '#afc4de';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = radius + 13;
    ctx.fillText('Accel', 0, -label);
    ctx.fillText('Brake', 0, label);
    ctx.fillText('L', -label, 0);
    ctx.fillText('R', label, 0);
  }, [envelope, radius, scale, size]);

  useLayoutEffect(() => {
    if (!foreground.current || !size) return;
    const ctx = canvasContext(foreground.current, size);
    if (!lap || !acceleration) return;
    if (acceleration.source !== 'stopped') {
      for (let i = pointIndex - 1; i >= Math.max(0, pointIndex - 30); i--) {
        const p = lap.points[i];
        const a = p.vehicleAccel;
        if (!a || a.source === 'stopped' || lap.points[i + 1].timestampMs - p.timestampMs > 1000) break;
        ctx.fillStyle = `rgba(233, 69, 96, ${(31 + i - pointIndex) / 60})`;
        ctx.beginPath();
        ctx.arc(a.lateral * scale, -a.longitudinal * scale, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.beginPath();
    ctx.arc(acceleration.lateral * scale, -acceleration.longitudinal * scale, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#e94560';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }, [lap, pointIndex, acceleration, scale, size]);

  return (
    <div ref={container} className={styles.container}>
      {envelope ? (
        <>
          <canvas ref={background} aria-hidden="true" />
          <canvas ref={foreground} role="img" aria-label={acceleration
            ? `Lateral ${(acceleration.lateral / G).toFixed(2)} g, longitudinal ${(acceleration.longitudinal / G).toFixed(2)} g`
            : 'Full log G-force envelope'} />
          {lap && <span className={styles.source}>{acceleration ? sources[acceleration.source] : 'No GPS'}</span>}
          <span className={styles.peak} title="Peak combined acceleration across the entire log">Peak {(envelope.peak / G).toFixed(2)} g</span>
        </>
      ) : <span className={styles.noData}>{track ? 'Insufficient GPS data' : 'No data'}</span>}
    </div>
  );
}
