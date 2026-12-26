import { useState, useEffect, useRef } from 'react';
import AMapLoader from '@amap/amap-jsapi-loader';
import type { Gate } from '@turtlechrono/core';
import { useSessionStore } from '../store/session-store';
import { wgs84ToGcj02, gcj02ToWgs84 } from '../utils/coords';
import styles from './MapPanel.module.css';

type MapClick = (event: { lnglat: { getLat(): number; getLng(): number } }) => void;
interface MapInstance {
  on(event: 'click' | 'dblclick', handle: MapClick): void;
  off(event: 'click' | 'dblclick', handle: MapClick): void;
  setStatus(status: { doubleClickZoom: boolean }): void;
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

function coordinates(point: Gate['pointA']): [number, number] {
  const [lat, lng] = wgs84ToGcj02(point.latitude, point.longitude);
  return [lng, lat];
}

export function MapPanel() {
  const [sdk, setSdk] = useState<MapSdk | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const hasTrack = useSessionStore(s => !!s.track);
  const key = import.meta.env.VITE_AMAP_KEY;

  useEffect(() => {
    if (!key) return;
    const securityJsCode = import.meta.env.VITE_AMAP_SECRET;
    if (securityJsCode) Object.assign(window, { _AMapSecurityConfig: { securityJsCode } });
    AMapLoader.load({ key, version: '2.0' }).then(setSdk).catch((e: unknown) => {
      setMapError(e instanceof Error ? e.message : String(e));
    });
  }, [key]);

  if (key && !mapError && hasTrack && sdk) return <TrackMap sdk={sdk} onError={setMapError} />;
  return (
    <div className={styles.container}>
      <div className={styles.noData}>
        {!key ? 'Set VITE_AMAP_KEY to enable the map and gate selection.' : mapError ? `Map error: ${mapError}` :
          hasTrack ? 'Loading map…' : 'Load a log file to view the map'}
      </div>
    </div>
  );
}

function TrackMap({ sdk, onError }: { sdk: MapSdk; onError: (message: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapInstance | null>(null);
  const track = useSessionStore(s => s.track);
  const fittedTrack = useRef<typeof track>(null);
  const lap = useSessionStore(s => s.session?.laps[s.currentLapIndex]);
  const point = useSessionStore(s => s.session?.laps[s.currentLapIndex].points[s.pointIndex]);
  const gate = useSessionStore(s => s.startFinishGate);
  const gateMode = useSessionStore(s => s.gateMode);
  const displayedLap = gateMode ? undefined : lap;
  const setMapReady = useSessionStore(s => s.setMapReady);
  const processTrack = useSessionStore(s => s.processTrack);

  useEffect(() => {
    try {
      const map = new sdk.Map(container.current!, {
        viewMode: '3D', layers: [new sdk.TileLayer.Satellite()],
      });
      mapRef.current = map;
      setMapReady(true);
      return () => {
        map.destroy();
        mapRef.current = null;
        fittedTrack.current = null;
        setMapReady(false);
      };
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }, [sdk, onError, setMapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !track) return;
    const points = displayedLap?.points ?? track;
    const trace = new sdk.Polyline({
      path: points.map(p => new sdk.LngLat(...coordinates(p))),
      strokeColor: displayedLap ? '#4ecca3' : '#fff', strokeWeight: displayedLap ? 3 : 2,
      strokeOpacity: displayedLap ? 0.9 : 0.7, zIndex: 10,
    });
    map.add(trace);
    if (fittedTrack.current !== track) {
      map.setFitView([trace], true);
      fittedTrack.current = track;
    }
    return () => { mapRef.current?.remove(trace); };
  }, [sdk, track, displayedLap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !gate) return;
    const path = [gate.pointA, gate.pointB].map(p => new sdk.LngLat(...coordinates(p)));
    const lines = [
      new sdk.Polyline({ path, strokeColor: '#000', strokeWeight: 3, zIndex: 20 }),
      new sdk.Polyline({ path, strokeColor: '#fff', strokeWeight: 3, zIndex: 21,
        strokeStyle: 'dashed', strokeDasharray: [4, 4] }),
    ];
    map.add(lines);
    return () => { mapRef.current?.remove(lines); };
  }, [sdk, gate]);

  // Each edit owns its first point. Cancel, replacing the log and finishing all discard it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !gateMode) return;
    let first: Gate['pointA'] | undefined;
    let marker: PositionMarker | undefined;
    const click: MapClick = ({ lnglat }) => {
      const lng = lnglat.getLng();
      const lat = lnglat.getLat();
      const [latitude, longitude] = gcj02ToWgs84(lat, lng);
      if (first) {
        processTrack({ pointA: first, pointB: { latitude, longitude } });
        return;
      }
      first = { latitude, longitude };
      marker = new sdk.CircleMarker({ center: [lng, lat], radius: 3, fillColor: '#e94560',
        fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2, zIndex: 31 });
      map.add(marker);
    };
    // AMap can report a rapid second endpoint as a double click instead of a click.
    const doubleClick: MapClick = event => {
      if (first && useSessionStore.getState().gateMode) click(event);
    };
    map.setStatus({ doubleClickZoom: false });
    map.on('click', click);
    map.on('dblclick', doubleClick);
    return () => {
      mapRef.current?.off('click', click);
      mapRef.current?.off('dblclick', doubleClick);
      mapRef.current?.setStatus({ doubleClickZoom: true });
      if (marker) mapRef.current?.remove(marker);
    };
  }, [sdk, gateMode, processTrack]);

  const position = useRef<PositionMarker | null>(null);
  useEffect(() => {
    if (!mapRef.current || !lap) return;
    const marker = new sdk.CircleMarker({ radius: 6, fillColor: '#e94560', fillOpacity: 1,
      strokeColor: '#fff', strokeWeight: 2, zIndex: 30 });
    position.current = marker;
    mapRef.current.add(marker);
    return () => {
      mapRef.current?.remove(marker);
      position.current = null;
    };
  }, [sdk, lap]);

  useEffect(() => {
    if (point) position.current?.setCenter(coordinates(point));
  }, [point, lap, sdk]);

  return (
    <div className={styles.container}>
      {gateMode && <div className={styles.gateHint}>Click two points</div>}
      <div ref={container} className={styles.map} style={{ cursor: gateMode ? 'crosshair' : 'default' }} />
    </div>
  );
}
