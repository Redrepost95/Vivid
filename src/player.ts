// Plays an animation. Frames are put together a little ahead of when they are needed and
// dropped once shown, so a long one doesn't have to fit in memory all at once.

/** How many frames are readied in advance. */
const AHEAD = 12;

export interface PlayerOptions {
  /** The timeline, in order. */
  frames: () => { id: string; hold: number }[];
  fps: () => number;
  /** One frame as a finished picture, at whatever size it is to be shown. */
  render: (id: string) => Promise<HTMLCanvasElement>;
  show: (picture: HTMLCanvasElement) => void;
  /** Called as each frame goes up. */
  onFrame: (index: number) => void;
  /** Called when playing starts or stops. */
  onState: (playing: boolean) => void;
  loop: () => boolean;
}

export type Player = ReturnType<typeof createPlayer>;

export function createPlayer(options: PlayerOptions) {
  const { frames, fps, render, show, onFrame, onState, loop } = options;
  const ready = new Map<number, { picture?: HTMLCanvasElement; failed?: boolean }>();
  let playing = false;
  /** Goes up on every start and stop, so a stale run knows to give up. */
  let run = 0;
  let index = 0;

  const prepare = (n: number) => {
    if (ready.has(n)) return;
    const entry: { picture?: HTMLCanvasElement; failed?: boolean } = {};
    ready.set(n, entry);
    render(frames()[n].id).then(
      (picture) => (entry.picture = picture),
      (error) => {
        console.error(error);
        entry.failed = true;
      },
    );
  };

  /** Readies the frames coming up, and forgets those gone by. */
  const lookAhead = () => {
    const count = frames().length;
    const wanted = new Set<number>();
    for (let k = 0; k < Math.min(AHEAD, count); k++) {
      const n = index + k;
      if (n >= count && !loop()) break;
      wanted.add(n % count);
    }
    for (const n of ready.keys()) if (!wanted.has(n)) ready.delete(n);
    wanted.forEach(prepare);
  };

  const stop = () => {
    if (!playing) return;
    playing = false;
    run++;
    ready.clear();
    onState(false);
  };

  const start = (from: number) => {
    const count = frames().length;
    if (playing || !count) return;
    playing = true;
    const mine = ++run;
    // Starting on the last frame of a once-through goes back to the beginning.
    index = !loop() && from >= count - 1 ? 0 : from;
    onState(true);
    let due = 0;
    let length = 0;
    let shown = false;

    const tick = (now: number) => {
      if (mine !== run) return;
      lookAhead();
      const entry = ready.get(index);
      // Allow a couple milliseconds of vsync jitter so 60/30 fps doesn't skip whole refreshes.
      const slop = length ? Math.min(3, length * 0.2) : 0;
      if (!shown && (entry?.picture || entry?.failed) && now >= due - slop) {
        if (entry.picture) show(entry.picture);
        onFrame(index);
        // Counted from when it was due, so small delays don't add up; but a long wait
        // for a frame mustn't make the ones after it rush.
        length = (frames()[index].hold * 1000) / fps();
        due = (due && now - due < length ? due : now) + length;
        shown = true;
      }
      if (shown && now >= due - Math.min(3, length * 0.2)) {
        if (index + 1 >= frames().length && !loop()) return stop();
        index = (index + 1) % frames().length;
        shown = false;
        // Put the next one up at once if it is ready.
        return tick(now);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  return {
    playing: () => playing,
    start,
    stop,
    /** The frame on screen. */
    index: () => index,
  };
}
