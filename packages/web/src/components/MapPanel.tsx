import { useState, useEffect, useRef } from 'react';
import AMapLoader from '@amap/amap-jsapi-loader';
import { useSessionStore } from '../store/session-store';
import { useLogLoader } from '../hooks/useLogLoader';
import { wgs84ToGcj02, gcj02ToWgs84 } from '../utils/coords';
import styles from './MapPanel.module.css';

interface MapInstance {
  on(event: 'click', handle: (event: { lnglat: { getLat(): number; getLng(): number } }) => void): void;
  add(overlay: object): void;
  remove(overlay: object): void;
  setFitView(overlays: object[], immediately: boolean): void;
  destroy(): void;
}

interface PositionMarker {
  setCenter(center: [number, number]): void;
}

// The loader does not ship declarations for the JS API it loads.
interface MapSdk {
  Map: new (container: HTMLElement, options: object) => MapInstance;
  TileLayer: { Satellite: new () => object };
  LngLat: new (lng: number, lat: number) => object;
  Polyline: new (options: object) => object;
  CircleMarker: new (options: object) => PositionMarker;
}

export function MapPanel() {
  const [AMap, setAMap] = useState<MapSdk | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapInstance | null>(null);
  const polylineRef = useRef<object | null>(null);
  const markerRef = useRef<PositionMarker | null>(null);
  const gateMarkersRef = useRef<PositionMarker[]>([]);
  const fitted = useRef(false);
  const gateClickPoints = useRef<{ latitude: number; longitude: number }[]>([]);

  const [mapError, setMapError] = useState<string | null>(null);

  const session = useSessionStore((s) => s.session);
  const rawLog = useSessionStore((s) => s.rawLog);
  const currentLapIndex = useSessionStore((s) => s.currentLapIndex);
  const playback = useSessionStore((s) => s.playback);
  const gateMode = useSessionStore((s) => s.gateMode);
  const setGateMode = useSessionStore((s) => s.setGateMode);
  const { setGateAndProcess } = useLogLoader();

  // Load AMap once
  useEffect(() => {
    const key = import.meta.env.VITE_AMAP_KEY as string;
    if (!key) {
      setMapError('VITE_AMAP_KEY is not set');
      return;
    }
    const securityJsCode = import.meta.env.VITE_AMAP_SECRET;
    if (securityJsCode) {
      Object.assign(window, { _AMapSecurityConfig: { securityJsCode } });
    }
    AMapLoader.load({
      key,
      version: '2.0',
    }).then((amap: MapSdk) => {
      setAMap(amap);
    }).catch((e: unknown) => {
      setMapError(e instanceof Error ? e.message : String(e));
    });
  }, []);

  // Initialize map when AMap is ready and container exists
  useEffect(() => {
    if (mapError || !rawLog || !AMap || !containerRef.current) return;

    try {
      const map = new AMap.Map(containerRef.current, {
        viewMode: '3D',
        layers: [new AMap.TileLayer.Satellite()],
      });

      mapRef.current = map;
      map.on('click', e => {
        if (!useSessionStore.getState().gateMode) return;
        const gcjLat = e.lnglat.getLat();
        const gcjLng = e.lnglat.getLng();
        const [wgsLat, wgsLng] = gcj02ToWgs84(gcjLat, gcjLng);
        gateClickPoints.current.push({ latitude: wgsLat, longitude: wgsLng });

        // Draw marker for this gate point (in GCJ-02 for AMap)
        const gateMarker = new AMap.CircleMarker({
          center: [gcjLng, gcjLat],
          radius: 3,
          fillColor: '#e94560',
          fillOpacity: 1,
          strokeColor: '#fff',
          strokeWeight: 2,
        });
        map.add(gateMarker);
        gateMarkersRef.current.push(gateMarker);

        if (gateClickPoints.current.length === 2) {
          // Draw gate line
          const [gcjA_lat, gcjA_lng] = wgs84ToGcj02(gateClickPoints.current[0].latitude, gateClickPoints.current[0].longitude);
          const [gcjB_lat, gcjB_lng] = wgs84ToGcj02(gateClickPoints.current[1].latitude, gateClickPoints.current[1].longitude);
          const gatePath = [
            new AMap.LngLat(gcjA_lng, gcjA_lat),
            new AMap.LngLat(gcjB_lng, gcjB_lat),
          ];
          const gateLines = [
            new AMap.Polyline({
              path: gatePath,
              strokeColor: '#000',
              strokeWeight: 3,
              strokeOpacity: 1,
              zIndex: 20,
            }),
            new AMap.Polyline({
              path: gatePath,
              strokeColor: '#fff',
              strokeWeight: 3,
              strokeOpacity: 1,
              strokeStyle: 'dashed',
              strokeDasharray: [4, 4],
              zIndex: 21,
            }),
          ];
          map.add(gateLines);

          gateMarkersRef.current.forEach(m => map.remove(m));
          gateMarkersRef.current = [];

          setGateMode(false);
          setGateAndProcess({
            pointA: gateClickPoints.current[0],
            pointB: gateClickPoints.current[1],
          });
          gateClickPoints.current = [];
        }
      });
    } catch (e: unknown) {
      setMapError(e instanceof Error ? e.message : String(e));
    }
    return () => {
      mapRef.current?.destroy();
      mapRef.current = null;
      polylineRef.current = null;
      markerRef.current = null;
      gateMarkersRef.current = [];
      gateClickPoints.current = [];
      fitted.current = false;
    };
  }, [AMap, rawLog, mapError, setGateMode, setGateAndProcess]);

  // The SDK can finish loading before or after the user selects a lap.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !AMap || !rawLog) return;
    if (polylineRef.current) map.remove(polylineRef.current);
    const lap = session?.laps[currentLapIndex];
    const points = lap?.points ?? (session?.points.length ? session.points : rawLog.gpsLocation);
    if (!points.length) return;

    const path = points.map(p => {
      const [lat, lng] = wgs84ToGcj02(p.latitude, p.longitude);
      return new AMap.LngLat(lng, lat);
    });
    polylineRef.current = new AMap.Polyline({
      path,
      strokeColor: lap ? '#4ecca3' : '#fff',
      strokeWeight: lap ? 3 : 2,
      strokeOpacity: lap ? 0.9 : 0.7,
      zIndex: 10,
    });
    map.add(polylineRef.current);
    if (!fitted.current) {
      map.setFitView([polylineRef.current], true);
      fitted.current = true;
    }
  }, [AMap, rawLog, session, currentLapIndex]);

  // Moving position marker during playback
  useEffect(() => {
    if (!mapRef.current || !AMap || !session) return;

    const lap = session.laps[currentLapIndex];
    const points = lap ? lap.points : session.points;
    if (!points || points.length === 0) return;

    if (!markerRef.current) {
      markerRef.current = new AMap.CircleMarker({
        radius: 6,
        fillColor: '#e94560',
        fillOpacity: 1,
        strokeColor: '#fff',
        strokeWeight: 2,
        zIndex: 30,
      });
      mapRef.current.add(markerRef.current);
    }

    const targetTime = points[0].timestampMs + playback.currentTime;
    let closest = points[0];
    for (const p of points) {
      if (Math.abs(p.timestampMs - targetTime) < Math.abs(closest.timestampMs - targetTime)) {
        closest = p;
      }
    }

    const [gcjLat, gcjLng] = wgs84ToGcj02(closest.latitude, closest.longitude);
    markerRef.current.setCenter([gcjLng, gcjLat]);
  }, [AMap, session, currentLapIndex, playback.currentTime]);

  if (mapError) {
    return (
      <div className={styles.container}>
        <div className={styles.noData}>Map error: {mapError}</div>
      </div>
    );
  }

  if (!rawLog) {
    return (
      <div className={styles.container}>
        <div className={styles.noData}>Load a log file to view the map</div>
      </div>
    );
  }

  return (
    <div className={styles.container} style={{ position: 'relative' }}>
      {gateMode && (
        <div className={styles.gateHint}>
          Click two points
        </div>
      )}
      <div
        ref={containerRef}
        className={styles.map}
        style={{ cursor: gateMode ? 'crosshair' : 'default' }}
      />
    </div>
  );
}
