import { useLayoutEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { useSessionStore, type ChartType } from '../store/session-store';
import { chartData, formatDistance } from '../utils/chart-helpers';
import { formatDelta } from '../utils/format';
import { nearestPoint } from '../utils/track';
import styles from './TelemetryChart.module.css';

function options(type: ChartType, hasReference: boolean): uPlot.Options {
  const speed = type === 'speed';
  const series: uPlot.Series[] = [{}, { stroke: '#4ecca3', width: speed ? 2 : 1 }];
  if (speed && hasReference) series.push({ stroke: '#e94560', width: 2 });
  return {
    width: 0, height: 0,
    cursor: { show: false }, legend: { show: false }, padding: [12, 12, 12, 12],
    scales: {
      x: { time: false },
      y: speed ? { auto: true } : {
        range: (_, min, max) => {
          const bound = 1.2 * Math.max(Math.abs(min), Math.abs(max), 100);
          return Number.isFinite(bound) ? [-bound, bound] : [-1000, 1000];
        },
      },
    },
    axes: [
      { stroke: '#afc4de', grid: { show: false }, size: 28, values: (_, ticks) => ticks.map(formatDistance) },
      { stroke: '#afc4de', grid: { stroke: '#1a3a6a' }, size: 68,
        values: (_, ticks) => ticks.map(v => speed ? `${v.toFixed(0)} km/h` : `${(v / 1000).toFixed(2)} s`) },
    ],
    series,
  };
}

export function TelemetryChart({ type }: { type: ChartType }) {
  const container = useRef<HTMLDivElement>(null);
  const lap = useSessionStore(s => s.session?.laps[s.currentLapIndex]);
  const reference = useSessionStore(s => s.referenceLapIndex === null || s.referenceLapIndex === s.currentLapIndex
    ? undefined : s.session?.laps[s.referenceLapIndex]);
  const delta = useSessionStore(s => type === 'delta' ? s.lapDelta : null);
  const speed = type === 'speed';

  useLayoutEffect(() => {
    const el = container.current;
    if (!el || !lap) return;
    const { points, startTimeMs } = lap;
    const origin = points[0].distanceFromStart;
    const data = chartData(points, type === 'speed' ? { type, reference: reference?.points } : { type, delta });
    const line = document.createElement('div');
    line.className = styles.vLine;
    const tooltip = document.createElement('div');
    tooltip.className = styles.tooltip;
    const current = document.createElement('div');
    const ref = document.createElement('div');
    ref.className = styles.reference;
    tooltip.append(current, ref);
    line.append(tooltip);

    function position(chart: uPlot) {
      const index = useSessionStore.getState().pointIndex;
      const point = points[index];
      const distance = point.distanceFromStart - origin;
      const x = chart.valToPos(distance, 'x');
      line.style.left = `${x}px`;
      tooltip.style.transform = x > chart.over.clientWidth / 2 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)';
      if (speed) {
        current.textContent = `${point.speedKmh.toFixed(0)} km/h`;
        const refSpeed = data[2]?.[chart.valToIdx(distance)];
        ref.textContent = refSpeed == null ? '' : `Ref ${refSpeed.toFixed(0)} km/h`;
      } else if (delta) {
        const ms = delta.points[index].deltaMs;
        current.textContent = formatDelta(ms);
        current.className = ms > 0 ? styles.reference : '';
      } else {
        current.textContent = 'No ref lap';
      }
    }

    const opts = options(type, !!reference);
    opts.width = el.clientWidth;
    opts.height = el.clientHeight;
    opts.hooks = { draw: [position] };
    const chart = new uPlot(opts, data, el);
    const over = chart.over;
    over.append(line);
    const unsubscribe = useSessionStore.subscribe((state, previous) => {
      if (state.pointIndex !== previous.pointIndex && state.session?.laps[state.currentLapIndex] === lap) position(chart);
    });
    const observer = new ResizeObserver(() => chart.setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);

    function scrub(event: PointerEvent) {
      const x = event.clientX - over.getBoundingClientRect().left;
      const target = origin + chart.posToVal(x, 'x');
      const point = points[nearestPoint(points, 'distanceFromStart', target)];
      useSessionStore.getState().setPlayback({ currentTime: point.timestampMs - startTimeMs });
    }
    over.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      over.setPointerCapture(event.pointerId);
      scrub(event);
    };
    over.onpointermove = event => {
      if (event.isPrimary && over.hasPointerCapture(event.pointerId)) scrub(event);
    };
    return () => {
      unsubscribe();
      observer.disconnect();
      chart.destroy();
    };
  }, [type, speed, lap, reference, delta]);

  return (
    <div className={styles.container}>
      <div className={styles.header}>{speed ? 'Speed (km/h)' : 'Time Delta (s)'}</div>
      {lap ? <div ref={container} className={styles.chart} /> : (
        <div className={styles.noData}>Select a lap to view charts</div>
      )}
    </div>
  );
}
