// The inspect view: one drawing enlarged, with arrows through the rest of its folder.
// Animations get a playback timeline bar here too, and can export frames or video.
import { composeFrame, createCanvas, fitted, loadFrame, piecesOf } from "./animationStore";
import { copyDrawing, openItemMenu } from "./contextMenu";
import { isTransparent, type Drawing } from "./drawings";
import { formatClock, formatDuration } from "./drawingTime";
import { openSavedDrawingExport } from "./exportSaved";
import { bindHotkeys, hint } from "./hotkeys";
import {
  ARROW_LEFT_ICON,
  ARROW_RIGHT_ICON,
  KEBAB_ICON,
  PAUSE_ICON,
  PLAY_ICON,
  RESTART_ICON,
} from "./icons";
import { formatBytes } from "./info";
import { createPlayer, type Player } from "./player";
import type { Screen } from "./screen";

const SPEEDS = [0.25, 0.5, 1, 2, 4];

export interface ViewerOptions {
  /** The drawings in the same directory, in display order. */
  siblings: Drawing[];
  drawing: Drawing;
  onShow: (drawingId: string) => void;
  onLeave: () => void;
  onEdit: () => void;
  onRename: () => void;
  onDelete: () => void;
  onTimelapse: () => void;
  onCollab?: () => void;
  /** Runs when playback starts or stops, so the top bar button stays in step. */
  onPlayState?: (playing: boolean) => void;
}

function iconButton(label: string, icon: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "viewer-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  return button;
}

export interface ViewerScreen extends Screen {
  /** For animations: plays, or stops. */
  togglePlay: (onState?: (playing: boolean) => void) => void;
  openExport: (mode?: "image" | "video") => void;
  step: (delta: number) => void;
  hasSiblings: () => { prev: boolean; next: boolean };
}

export function createViewer(options: ViewerOptions): ViewerScreen {
  const {
    siblings,
    drawing,
    onShow,
    onLeave,
    onEdit,
    onRename,
    onDelete,
    onTimelapse,
    onCollab,
    onPlayState,
  } = options;
  const index = siblings.findIndex((item) => item.id === drawing.id);

  const element = document.createElement("main");
  element.className = "viewer";

  const stage = document.createElement("div");
  stage.className = "viewer-stage";
  const image = document.createElement("img");
  image.src = drawing.image;
  image.alt = drawing.name;
  image.draggable = false;
  if (isTransparent(drawing.background)) image.className = `bg-${drawing.background}`;
  stage.append(image);

  let report: (playing: boolean) => void = onPlayState ?? (() => {});
  let player: Player | null = null;
  let timelineBar: HTMLElement | null = null;
  let currentFrame = 0;

  if (drawing.animation) {
    const { fps: baseFps, frames } = drawing.animation;
    const size = fitted(drawing.width, drawing.height, 1280);
    const screen = createCanvas(size.width, size.height);
    screen.canvas.hidden = true;
    if (isTransparent(drawing.background)) screen.canvas.className = `bg-${drawing.background}`;
    stage.append(screen.canvas);
    const background = isTransparent(drawing.background)
      ? undefined
      : drawing.background && drawing.background !== "white"
        ? drawing.background
        : "#ffffff";

    let totalHolds = 0;
    const holdOffsets = frames.map((frame) => {
      const start = totalHolds;
      totalHolds += frame.hold;
      return start;
    });
    const totalSeconds = totalHolds / baseFps;
    let speed = 1;
    let previewToken = 0;

    const timeline = document.createElement("div");
    timeline.className = "timelapse-bar viewer-timeline";

    const playBtn = iconButton(`Play (${hint("viewTimelapse")})`, PLAY_ICON);
    const restartBtn = iconButton("Back to the start", RESTART_ICON);
    const scrubber = document.createElement("input");
    scrubber.type = "range";
    scrubber.min = "0";
    scrubber.max = String(Math.max(0, frames.length - 1));
    scrubber.value = "0";
    scrubber.disabled = frames.length <= 1;
    scrubber.setAttribute("aria-label", "Timeline");

    const readout = document.createElement("output");
    const rate = document.createElement("select");
    rate.setAttribute("aria-label", "Playback speed");
    for (const value of SPEEDS) {
      rate.add(new Option(`${value}×`, String(value), value === 1, value === 1));
    }

    const reflect = () => {
      const playing = player?.playing() ?? false;
      scrubber.value = String(currentFrame);
      const atSeconds =
        currentFrame >= frames.length - 1
          ? totalSeconds
          : (holdOffsets[currentFrame] ?? 0) / baseFps;
      readout.value = `Frame ${currentFrame + 1} / ${frames.length}  ·  ${formatClock(Math.ceil(atSeconds))} / ${formatClock(Math.ceil(totalSeconds))}`;
      playBtn.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
      const label = playing ? "Stop" : "Play the animation";
      playBtn.title = `${label} (${hint("viewTimelapse")})`;
      playBtn.setAttribute("aria-label", label);
    };

    const showFrame = async (target: number) => {
      if (!frames.length) return;
      currentFrame = Math.min(frames.length - 1, Math.max(0, Math.round(target)));
      reflect();
      const token = ++previewToken;
      const record = await loadFrame(drawing.id, frames[currentFrame].id);
      if (token !== previewToken || player?.playing()) return;
      const picture = await composeFrame(record ? piecesOf(record) : [], size.width, size.height, {
        background,
      });
      if (token !== previewToken || player?.playing()) return;
      screen.context.clearRect(0, 0, size.width, size.height);
      screen.context.drawImage(picture, 0, 0);
      screen.canvas.hidden = false;
      image.hidden = true;
    };

    player = createPlayer({
      frames: () => frames,
      fps: () => baseFps * speed,
      render: async (id) => {
        const record = await loadFrame(drawing.id, id);
        return composeFrame(record ? piecesOf(record) : [], size.width, size.height, { background });
      },
      show: (picture) => {
        screen.context.clearRect(0, 0, size.width, size.height);
        screen.context.drawImage(picture, 0, 0);
        screen.canvas.hidden = false;
        image.hidden = true;
      },
      onFrame: (i) => {
        currentFrame = i;
        reflect();
      },
      onState: (playing) => {
        reflect();
        report(playing);
      },
      loop: () => true,
    });

    playBtn.addEventListener("click", () => {
      playBtn.blur();
      togglePlay();
    });
    restartBtn.addEventListener("click", () => {
      restartBtn.blur();
      player?.stop();
      void showFrame(0);
    });
    scrubber.addEventListener("input", () => {
      player?.stop();
      void showFrame(scrubber.valueAsNumber);
    });
    scrubber.addEventListener("change", () => scrubber.blur());
    rate.addEventListener("change", () => {
      speed = Number(rate.value);
      rate.blur();
    });

    reflect();
    timeline.append(playBtn, restartBtn, scrubber, readout, rate);
    timelineBar = timeline;
  }

  const togglePlay = (onState?: (playing: boolean) => void) => {
    if (!player) return;
    if (onState) report = onState;
    if (player.playing()) player.stop();
    else player.start(currentFrame);
  };

  const openExport = (mode?: "image" | "video") => {
    player?.stop();
    openSavedDrawingExport(drawing, currentFrame, mode);
  };

  const showAt = (position: number) => {
    const next = siblings[position];
    if (next) onShow(next.id);
  };
  const previous = iconButton("Previous drawing", ARROW_LEFT_ICON);
  previous.title += ` (${hint("viewPrevious")})`;
  previous.disabled = index <= 0;
  previous.addEventListener("click", () => showAt(index - 1));
  const next = iconButton("Next drawing", ARROW_RIGHT_ICON);
  next.title += ` (${hint("viewNext")})`;
  next.disabled = index >= siblings.length - 1;
  next.addEventListener("click", () => showAt(index + 1));

  const name = document.createElement("strong");
  name.textContent = drawing.name;
  const details = document.createElement("span");
  details.textContent = [
    `${drawing.width} × ${drawing.height}`,
    ...(drawing.animation
      ? [`${drawing.animation.frames.length} frames at ${drawing.animation.fps} fps`]
      : []),
    formatBytes(new Blob([JSON.stringify(drawing)]).size),
    `Time drawn: ${formatDuration(drawing.timeMs ?? 0)}`,
  ].join("  ·  ");
  const caption = document.createElement("div");
  caption.className = "viewer-caption";
  caption.append(name, details);

  const kebab = iconButton("Options", KEBAB_ICON);
  kebab.addEventListener("click", () => {
    const { left, top } = kebab.getBoundingClientRect();
    openItemMenu(left, top, onRename, onDelete, drawing, {
      onExportImage: () => openExport("image"),
      onExportVideo: () => openExport("video"),
      onCollab,
    });
  });

  const bar = document.createElement("footer");
  bar.className = "viewer-bar";
  bar.append(previous, caption, next, kebab);
  if (timelineBar) element.append(stage, timelineBar, bar);
  else element.append(stage, bar);

  const keys = new AbortController();
  bindHotkeys(
    {
      viewPrevious: () => showAt(index - 1),
      viewNext: () => showAt(index + 1),
      viewEdit: onEdit,
      viewRename: onRename,
      viewDelete: onDelete,
      viewTimelapse: onTimelapse,
      copyImage: () => copyDrawing(drawing),
      saveImage: () => openExport(),
      viewLeave: onLeave,
    },
    keys.signal,
  );

  return {
    element,
    togglePlay,
    openExport,
    step: (delta: number) => showAt(index + delta),
    hasSiblings: () => ({ prev: index > 0, next: index < siblings.length - 1 }),
    dispose: () => {
      player?.stop();
      keys.abort();
    },
  };
}
