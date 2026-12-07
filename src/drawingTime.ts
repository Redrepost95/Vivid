import { addDrawingTime } from "./drawings";

export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`;
}

/** Hours, minutes and seconds, as 0:00:00. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(whole / 3600)}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}`;
}

/**
 * Counts the time a drawing's canvas is open and on screen. Call the returned
 * function when leaving it.
 */
export function trackDrawingTime(drawingId: string): () => void {
  let since: number | null = null;

  const pause = () => {
    if (since === null) return;
    addDrawingTime(drawingId, performance.now() - since);
    since = null;
  };
  const resume = () => {
    if (document.visibilityState === "visible") since ??= performance.now();
  };

  // Switching to another window or tab, or minimising, stops the clock.
  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener("blur", pause, { signal });
  window.addEventListener("focus", resume, { signal });
  window.addEventListener("pagehide", pause, { signal });
  document.addEventListener(
    "visibilitychange",
    () => (document.visibilityState === "visible" ? resume() : pause()),
    { signal },
  );
  resume();

  return () => {
    listeners.abort();
    pause();
  };
}
