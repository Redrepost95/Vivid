// The timelapse watcher: plays back a drawing being made.
import { openContextMenu } from "./contextMenu";
import { isTransparent, type Drawing } from "./drawings";
import { formatClock } from "./drawingTime";
import { openExportDialog } from "./exportDialog";
import { exportAnimatedGif } from "./exportGif";
import { saveAs, type ExportOptions } from "./exportImage";
import { behindColor, runArtworkExport } from "./exportSaved";
import { exportVideo } from "./exportVideo";
import { bindHotkeys, hint, type HotkeyId } from "./hotkeys";
import { KEBAB_ICON, PAUSE_ICON, PLAY_ICON, RESTART_ICON, SAVE_IMAGE_ICON, VIDEO_ICON } from "./icons";
import { showNote } from "./imageExport";
import type { Screen } from "./screen";
import { loadFrames, type Frame } from "./timelapse";

/** Recorded changes shown per second at normal speed. */
const FRAME_RATE = 20;
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

function control(label: string, icon: string, key: HotkeyId | null, action: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "viewer-button";
  button.title = key ? `${label} (${hint(key)})` : label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  button.addEventListener("click", () => {
    // Or Space would press this button again instead of playing and pausing.
    button.blur();
    action();
  });
  return button;
}

export interface TimelapseScreen extends Screen {
  togglePlay: () => void;
  restart: () => void;
  stepBy: (delta: number) => void;
  saveSnapshot: () => void;
}

export function createTimelapseViewer(drawing: Drawing, onLeave: () => void): TimelapseScreen {
  const { width, height } = drawing;
  const element = document.createElement("main");
  element.className = "timelapse";

  const stage = document.createElement("div");
  stage.className = "timelapse-stage";
  const canvas = () => {
    const made = document.createElement("canvas");
    made.width = width;
    made.height = height;
    return made;
  };
  const shown = canvas();
  shown.setAttribute("aria-label", `Timelapse of ${drawing.name}`);
  if (isTransparent(drawing.background)) shown.className = `bg-${drawing.background}`;
  /** Frames are put together here, out of sight, then shown in one go. */
  const built = canvas().getContext("2d")!;
  const message = document.createElement("p");
  message.textContent = "Loading the recording…";
  stage.append(shown, message);

  let frames: Frame[] = [];
  /** The frame that has been put together, and the one that is wanted. */
  let drawn = -1;
  let wanted = 0;
  let working = false;
  let playing = false;
  let position = 0;
  let speed = 1;
  let request = 0;
  let gone = false;

  const show = () => {
    const context = shown.getContext("2d")!;
    context.clearRect(0, 0, width, height);
    context.drawImage(built.canvas, 0, 0);
  };

  /** Brings the picture up to the wanted frame. */
  const catchUp = async () => {
    if (working) return;
    working = true;
    while (!gone && drawn !== wanted) {
      const target = wanted;
      // Start from the last whole picture, unless carrying on is shorter.
      let whole = target;
      while (whole > 0 && !frames[whole].full) whole--;
      const from = target < drawn || whole > drawn ? whole : drawn + 1;
      for (let i = from; i <= target && !gone; i++) {
        const frame = frames[i];
        const piece = await createImageBitmap(frame.blob);
        built.clearRect(frame.x, frame.y, frame.width, frame.height);
        built.drawImage(piece, frame.x, frame.y);
        piece.close();
        drawn = i;
      }
      show();
    }
    working = false;
  };

  const timeline = document.createElement("input");
  timeline.type = "range";
  timeline.min = "0";
  timeline.setAttribute("aria-label", "Timeline");
  const time = document.createElement("output");

  const total = () => frames.length / FRAME_RATE;
  const reflect = () => {
    timeline.value = String(wanted);
    const at = wanted === frames.length - 1 ? total() : wanted / FRAME_RATE;
    time.value = `${formatClock(Math.ceil(at))} / ${formatClock(Math.ceil(total()))}`;
    play.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
    play.title = `${playing ? "Pause" : "Play"} (${hint("lapsePlay")})`;
    play.setAttribute("aria-label", playing ? "Pause" : "Play");
  };

  const goTo = (frame: number) => {
    if (!frames.length) return;
    wanted = Math.min(frames.length - 1, Math.max(0, Math.round(frame)));
    reflect();
    void catchUp().catch(console.error);
  };

  const pause = () => {
    playing = false;
    cancelAnimationFrame(request);
    if (frames.length) reflect();
  };

  const start = () => {
    if (!frames.length) return;
    // Playing from the end starts over.
    position = wanted >= frames.length - 1 ? 0 : wanted;
    playing = true;
    let before = performance.now();
    const step = (now: number) => {
      position += (Math.max(0, now - before) / 1000) * FRAME_RATE * speed;
      before = now;
      goTo(Math.floor(position));
      if (position >= frames.length - 1) return pause();
      request = requestAnimationFrame(step);
    };
    goTo(position);
    request = requestAnimationFrame(step);
  };

  const toggle = () => (playing ? pause() : start());
  const restart = () => {
    pause();
    goTo(0);
  };
  const stepBy = (by: number) => {
    pause();
    goTo(wanted + by);
  };

  const rate = document.createElement("select");
  rate.title = `Playback speed (${hint("lapseSlower")} and ${hint("lapseFaster")})`;
  rate.setAttribute("aria-label", "Playback speed");
  for (const value of SPEEDS) rate.add(new Option(`${value}×`, String(value), value === 1, value === 1));
  const setSpeed = (value: number) => {
    speed = value;
    rate.value = String(value);
  };
  const nudgeSpeed = (by: number) => {
    const next = SPEEDS[SPEEDS.indexOf(speed) + by];
    if (next) setSpeed(next);
  };
  rate.addEventListener("change", () => {
    setSpeed(Number(rate.value));
    rate.blur(); // so the keys go back to the player
  });

  const saveHere = () => {
    if (!frames.length) return;
    pause();
    const at = wanted + 1;
    // Waits for the picture to catch up with the timeline before opening Export.
    const take = async () => {
      while (drawn !== wanted || working) await new Promise((done) => setTimeout(done, 30));
      const snap = canvas();
      snap.getContext("2d")!.drawImage(built.canvas, 0, 0);
      openExportDialog({
        width,
        height,
        transparent: isTransparent(drawing.background),
        formats: ["png", "jpeg", "webp"],
        title: "Export timelapse frame",
        onSave: (options: ExportOptions) => {
          runArtworkExport({
            name: `${drawing.name} (step ${at})`,
            width,
            height,
            background: drawing.background ?? "white",
            options,
            picture: () => snap,
            layers: () => [{ name: "Timelapse", visible: true, opacity: 100, canvas: snap }],
          });
        },
      });
    };
    take().catch((error) => {
      console.error(error);
      showNote("Couldn't prepare the picture");
    });
  };

  const exportTimelapseVideo = () => {
    if (!frames.length) return;
    pause();
    const bg = behindColor(drawing.background ?? "white");
    const stepMs = 1000 / (FRAME_RATE * speed);

    const makeSequentialRenderer = () => {
      const seqCanvas = canvas();
      const seqCtx = seqCanvas.getContext("2d")!;
      let seqIndex = -1;
      return async (target: number): Promise<HTMLCanvasElement> => {
        if (target < seqIndex) {
          seqCtx.clearRect(0, 0, width, height);
          seqIndex = -1;
        }
        for (let i = seqIndex + 1; i <= target; i++) {
          const frame = frames[i];
          const piece = await createImageBitmap(frame.blob);
          seqCtx.clearRect(frame.x, frame.y, frame.width, frame.height);
          seqCtx.drawImage(piece, frame.x, frame.y);
          piece.close();
        }
        seqIndex = target;
        const out = canvas();
        const outCtx = out.getContext("2d")!;
        outCtx.fillStyle = bg;
        outCtx.fillRect(0, 0, width, height);
        outCtx.drawImage(seqCanvas, 0, 0);
        return out;
      };
    };

    openExportDialog({
      width,
      height,
      transparent: false,
      formats: ["video", "gif"],
      initialType: "video",
      title: "Export timelapse",
      onSave: (options: ExportOptions) => {
        const make = async (): Promise<Blob> => {
          const renderFrame = makeSequentialRenderer();
          if (options.type === "video") {
            return exportVideo({
              width,
              height,
              frameCount: frames.length,
              renderFrame,
              delayMs: () => stepMs,
              background: bg,
              onProgress: (current, totalCount) => {
                if (current === 1 || current === totalCount || current % 10 === 0) {
                  showNote(`Recording timelapse… (${current}/${totalCount})`);
                }
              },
            });
          }
          const gifFrames = [];
          for (let i = 0; i < frames.length; i++) {
            gifFrames.push({ canvas: await renderFrame(i), delayCs: stepMs / 10 });
          }
          return exportAnimatedGif(width, height, false, gifFrames);
        };
        saveAs(`${drawing.name} timelapse`, options.type, make, () => showNote("Saving…")).then(
          (file) => file && showNote(`Saved ${file}`),
          (error) => {
            console.error(error);
            showNote(`Couldn't export: ${error instanceof Error ? error.message : error}`);
          },
        );
      },
    });
  };

  const play = control("Play", PLAY_ICON, "lapsePlay", toggle);
  const again = control("Back to the start", RESTART_ICON, "lapseRestart", restart);
  const kebab = control("Options", KEBAB_ICON, null, () => {
    const { left, top } = kebab.getBoundingClientRect();
    openContextMenu(left, top, [
      {
        label: "Save artwork at this point",
        icon: SAVE_IMAGE_ICON,
        action: saveHere,
        disabled: !frames.length,
        hint: hint("lapseSave"),
      },
      {
        label: "Save as video",
        icon: VIDEO_ICON,
        action: exportTimelapseVideo,
        disabled: !frames.length,
      },
    ]);
  });
  timeline.addEventListener("input", () => {
    pause();
    goTo(timeline.valueAsNumber);
  });

  const bar = document.createElement("footer");
  bar.className = "timelapse-bar";
  bar.append(play, again, timeline, time, rate, kebab);
  element.append(stage, bar);

  const enable = (on: boolean) => {
    play.disabled = again.disabled = timeline.disabled = rate.disabled = !on;
  };
  enable(false);
  time.value = `${formatClock(0)} / ${formatClock(0)}`;

  /** What there is to see when nothing was recorded: the drawing as it is. */
  const showStill = () => {
    const image = new Image();
    image.onload = () => shown.getContext("2d")!.drawImage(image, 0, 0, width, height);
    image.src = drawing.image;
  };

  loadFrames(drawing.id).then(
    (loaded) => {
      if (gone) return;
      // A recording of only the starting picture has nothing to play.
      if (loaded.length < 2) {
        showStill();
        message.textContent = "Nothing recorded yet. Draw on this one and it will show up here.";
        return;
      }
      frames = loaded;
      message.remove();
      timeline.max = String(frames.length - 1);
      enable(true);
      goTo(frames.length - 1); // opens on the finished picture
    },
    (error) => {
      console.error(error);
      showStill();
      message.textContent = "The recording couldn't be read.";
    },
  );

  const keys = new AbortController();
  bindHotkeys(
    {
      lapsePlay: toggle,
      lapseRestart: restart,
      lapseBack: () => stepBy(-1),
      lapseForward: () => stepBy(1),
      lapseSlower: () => nudgeSpeed(-1),
      lapseFaster: () => nudgeSpeed(1),
      lapseSave: saveHere,
      lapseLeave: onLeave,
    },
    keys.signal,
  );

  return {
    element,
    togglePlay: toggle,
    restart,
    stepBy,
    saveSnapshot: saveHere,
    dispose: () => {
      gone = true;
      pause();
      keys.abort();
    },
  };
}
