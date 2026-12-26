import { useEffect } from 'react';
import { useSessionStore } from '../store/session-store';

export function usePlayback() {
  const playback = useSessionStore(s => s.playback);
  const duration = useSessionStore(s => s.session?.laps[s.currentLapIndex].durationMs ?? 0);
  const setPlayback = useSessionStore(s => s.setPlayback);

  useEffect(() => {
    if (!playback.isPlaying) return;
    let lastTime: number | undefined;
    let frame = requestAnimationFrame(animate);
    function animate(timestamp: number) {
      // Read the latest seek and speed without restarting the animation on each render.
      const { isPlaying, currentTime, speed } = useSessionStore.getState().playback;
      if (!isPlaying) return;
      const next = currentTime + (timestamp - (lastTime ?? timestamp)) * speed;
      lastTime = timestamp;
      if (next >= duration) {
        setPlayback({ currentTime: duration, isPlaying: false });
        return;
      }
      if (next !== currentTime) setPlayback({ currentTime: next });
      frame = requestAnimationFrame(animate);
    }
    return () => cancelAnimationFrame(frame);
  }, [playback.isPlaying, duration, setPlayback]);

  function togglePlayback() {
    if (playback.isPlaying) setPlayback({ isPlaying: false });
    else if (duration > 0) setPlayback({ isPlaying: true, currentTime: playback.currentTime >= duration ? 0 : playback.currentTime });
  }

  return { playback, duration, setPlayback, togglePlayback };
}
