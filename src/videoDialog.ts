// "Import Video": choosing a file, asking how to chop it up, and showing progress.
import { fitted } from "./animationStore";
import { showNote } from "./imageExport";
import { openModal } from "./modal";
import { createNumberRow } from "./numberRow";
import { extractFrames, MAX_FRAMES, openSource, type VideoSource } from "./videoImport";

/** Frames bigger than this on their longer side are offered shrunk. */
const COMFORTABLE = 1920;

function pickVideo(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "video/*,image/gif,.mp4,.mov,.m4v,.webm,.gif";
    // Mounting offscreen keeps iOS Safari & PWA standalone file pickers from dropping change events.
    input.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
    let done = false;
    const settle = (file: File | null) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => settle(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => settle(null));
    document.body.append(input);
    input.click();
  });
}

type Problem = (message: string, error: unknown) => void;

export function openVideoImport(
  folderId: string | undefined,
  onDone: (id: string) => void,
  showProblem: Problem,
): void {
  pickVideo()
    .then(async (file) => {
      if (!file) return;
      showNote("Reading the file…");
      const source = await openSource(file);
      document.querySelector(".note-toast")?.remove();
      askHow(file, source, folderId, onDone, showProblem);
    })
    .catch((error) => {
      document.querySelector(".note-toast")?.remove();
      showProblem("Couldn't import that.", error);
    });
}

function askHow(
  file: File,
  source: VideoSource,
  folderId: string | undefined,
  onDone: (id: string) => void,
  showProblem: Problem,
): void {
  const content = document.createElement("div");
  content.className = "text-field video-form";

  const field = (text: string, control: HTMLElement) => {
    const label = document.createElement("label");
    label.className = "video-field";
    label.append(text, control);
    return label;
  };

  const name = document.createElement("input");
  name.type = "text";
  name.maxLength = 60;
  name.autocomplete = "off";
  name.value = file.name.replace(/\.[^.]+$/, "").slice(0, 60);

  const size = document.createElement("select");
  const longest = Math.max(source.width, source.height);
  const sizes: [string, number][] = [
    ["Original", 1],
    ["Three quarters", 0.75],
    ["Half", 0.5],
    ["Quarter", 0.25],
  ];
  if (longest > COMFORTABLE) sizes.push(["Fit 1920", COMFORTABLE / longest]);
  sizes.sort((a, b) => b[1] - a[1]);
  for (const [label, scale] of sizes) {
    const made = fitted(source.width, source.height, Math.round(longest * scale));
    const option = new Option(`${label} (${made.width} × ${made.height})`, String(scale));
    option.dataset.width = String(made.width);
    option.dataset.height = String(made.height);
    size.add(option);
  }
  const fitIndex = sizes.findIndex(([label]) => label === "Fit 1920");
  if (fitIndex >= 0) size.selectedIndex = fitIndex;

  const seconds = (value: number) => {
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.max = String(source.duration);
    input.step = source.duration < 0.1 ? "0.01" : "0.1";
    input.value =
      value === 0 ? "0.00" : source.duration < 0.01 ? String(value) : value.toFixed(source.duration < 0.1 ? 3 : 2);
    return input;
  };
  const start = seconds(0);
  const end = seconds(source.duration);

  const info = document.createElement("p");
  info.className = "note";
  let confirm: HTMLButtonElement | null = null;

  const range = () => {
    const from = Math.min(source.duration, Math.max(0, start.valueAsNumber || 0));
    const to = Math.min(source.duration, Math.max(0, end.valueAsNumber || 0));
    return { from, to, length: Math.max(0, to - from) };
  };
  const count = () => {
    const { length } = range();
    return length > 0 ? Math.max(1, Math.round(length * rate.value())) : 0;
  };
  const refresh = () => {
    const { from, to } = range();
    const frames = count();
    info.textContent =
      to <= from
        ? "Start must be before end."
        : frames > MAX_FRAMES
          ? `${frames} frames is more than the ${MAX_FRAMES} one import can hold. Lower the frame rate or shorten it.`
          : `${source.duration.toFixed(1)} seconds long. This makes ${frames} ${frames === 1 ? "frame" : "frames"}.`;
    if (confirm) confirm.disabled = frames < 1 || frames > MAX_FRAMES;
  };
  const rate = createNumberRow("Frame rate", 1, 60, source.fps, "fps", () => refresh());
  start.addEventListener("input", refresh);
  end.addEventListener("input", refresh);

  content.append(
    field("Project Name", name),
    rate.element,
    field("Frame size", size),
    field("Start (seconds)", start),
    field("End (seconds)", end),
    info,
  );

  let going = false;
  confirm = openModal({
    title: "Import Video",
    content,
    confirmLabel: "Import",
    onConfirm: () => {
      going = true;
      const picked = size.selectedOptions[0];
      run(source, onDone, showProblem, {
        name: name.value.trim(),
        folderId,
        fps: rate.value(),
        width: Number(picked.dataset.width),
        height: Number(picked.dataset.height),
        start: range().from,
        frames: count(),
      });
    },
  });
  refresh();
  // Backing out lets go of the file.
  confirm.closest("dialog")!.addEventListener("close", () => {
    if (!going) source.close();
  });
}

/** Chops the video up behind a popup with a progress bar and a Cancel button. */
function run(
  source: VideoSource,
  onDone: (id: string) => void,
  showProblem: Problem,
  extraction: Parameters<typeof extractFrames>[1],
): void {
  const dialog = document.createElement("dialog");
  dialog.className = "modal";
  dialog.setAttribute("aria-label", "Importing");
  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = "Importing";
  const body = document.createElement("div");
  body.className = "text-field video-form";
  const bar = document.createElement("progress");
  bar.max = extraction.frames;
  bar.value = 0;
  const label = document.createElement("p");
  label.className = "note";
  body.append(bar, label);
  const footer = document.createElement("footer");
  footer.className = "modal-footer";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "button";
  cancel.textContent = "Cancel";
  footer.append(cancel);
  dialog.append(heading, body, footer);

  const stop = new AbortController();
  cancel.addEventListener("click", () => stop.abort());
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault(); // Escape cancels, once the work has stopped
    stop.abort();
  });
  const progress = (done: number) => {
    bar.value = done;
    label.textContent = `Frame ${done} of ${extraction.frames}`;
  };
  progress(0);
  document.body.append(dialog);
  dialog.showModal();

  const end = () => {
    source.close();
    dialog.close();
    dialog.remove();
  };
  extractFrames(source, extraction, stop.signal, progress).then(
    (id) => {
      end();
      if (id) onDone(id);
    },
    (error) => {
      end();
      showProblem("Couldn't finish importing.", error);
    },
  );
}
