// The popup asking how a drawing, animation, or timelapse should be exported.
import { getSettings } from "./appSettings";
import {
  canDouble,
  EXPORT_TYPES,
  type ExportOptions,
  type ExportType,
} from "./exportImage";
import { preferredVideoFormat, videoExportSupported } from "./exportVideo";
import { openModal } from "./modal";

const KEY = "vivid.export";
const FLAT_TYPES = new Set<ExportType>(["png", "jpeg", "webp"]);

/** The choices made last time, falling back to app export defaults. */
function remembered(allowed: ExportType[]): Omit<ExportOptions, "transparent"> {
  const def = getSettings().export;
  const preferred = allowed.includes(def.defaultFormat) ? def.defaultFormat : allowed[0] ?? "png";
  const base = {
    type: preferred as ExportType,
    double: def.defaultDoubleRes,
    gray: def.defaultGrayscale,
  };
  try {
    const saved = { ...base, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    const type = saved.type as ExportType;
    if (!EXPORT_TYPES[type] || !allowed.includes(type)) return { ...saved, type: base.type };
    return saved;
  } catch {
    return base;
  }
}

function heading(text: string): HTMLElement {
  const element = document.createElement("span");
  element.textContent = text;
  return element;
}

function segmented<T extends string>(
  label: string,
  choices: [T, string][],
  initial: T,
  onPick: (value: T) => void,
): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "segmented";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", label);
  const buttons = choices.map(([value, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", () => {
      show(value);
      onPick(value);
    });
    bar.append(button);
    return { value, button };
  });
  const show = (chosen: T) => {
    for (const { value, button } of buttons) {
      button.setAttribute("aria-pressed", String(value === chosen));
    }
  };
  show(initial);
  return bar;
}

function checkbox(text: string, checked: boolean) {
  const label = document.createElement("label");
  label.className = "checkbox-field";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  label.append(input, text);
  return { label, input };
}

export interface ExportDialogOptions {
  width: number;
  height: number;
  /** Whether the drawing's own background is see-through. */
  transparent: boolean;
  /** True for frame-by-frame animations, which can also export as GIF or Video. */
  animated?: boolean;
  /** Override allowed formats (for example timelapse snapshots or videos). */
  formats?: ExportType[];
  /** Override initial selected format. */
  initialType?: ExportType;
  /** When exporting an animation with a chosen frame, notes which frame single-image exports use. */
  selectedFrame?: { index: number; total: number };
  /** Custom modal title. */
  title?: string;
  /** Runs as Save is pressed. */
  onSave: (options: ExportOptions) => void;
}

export function openExportDialog({
  width,
  height,
  transparent,
  animated = false,
  formats: customFormats,
  initialType,
  selectedFrame,
  title,
  onSave,
}: ExportDialogOptions): void {
  const hasVideo = videoExportSupported();
  const defaultFormats: ExportType[] = animated
    ? hasVideo
      ? ["png", "jpeg", "webp", "gif", "video", "psd", "zip"]
      : ["png", "jpeg", "webp", "gif", "psd", "zip"]
    : ["png", "jpeg", "webp", "psd", "zip"];
  const allowed = (customFormats ?? defaultFormats).filter((f) => f !== "video" || hasVideo);

  const saved = remembered(allowed);
  const appExport = getSettings().export;
  const choices: ExportOptions = {
    ...saved,
    type: initialType && allowed.includes(initialType) ? initialType : saved.type,
    transparent: transparent && appExport.includeTransparentBg,
  };
  const doublable = canDouble(width, height);
  choices.double &&= doublable;

  const content = document.createElement("div");
  content.className = "text-field export-form";

  const clear = checkbox("Transparent background", choices.transparent);
  const double = checkbox("Super-resolution ×2", choices.double);
  double.input.disabled = !doublable;
  const size = document.createElement("p");
  size.className = "note";
  const note = document.createElement("p");
  note.className = "note";

  const spaceHeading = heading("Color space");
  const spaceBar = segmented(
    "Color space",
    [
      ["rgb", "RGB"],
      ["gray", "Grayscale (8 bit)"],
    ],
    choices.gray ? "gray" : "rgb",
    (space) => {
      choices.gray = space === "gray";
      refresh();
    },
  );

  /** Greys out or hides what doesn't apply and says what will come out. */
  const refresh = () => {
    const type = choices.type;
    const flat = FLAT_TYPES.has(type);
    const jpeg = type === "jpeg";
    clear.label.hidden = type === "zip" || type === "video";
    clear.input.disabled = jpeg;
    clear.input.checked = choices.transparent && !jpeg;
    spaceHeading.hidden = !flat;
    spaceBar.hidden = !flat;
    double.label.hidden = !flat;

    const times = flat && choices.double ? 2 : 1;
    size.textContent = !flat
      ? `${width} × ${height} pixels`
      : doublable
        ? `${width * times} × ${height * times} pixels`
        : `${width} × ${height} pixels (too big to double)`;

    const notes: string[] = [];
    if (jpeg) notes.push("JPEG files can't be see-through.");
    if (flat && choices.gray && type !== "png") {
      notes.push(
        `${EXPORT_TYPES[type].label} will look gray but is stored in color. Pick PNG for a true 8-bit file.`,
      );
    }
    if (selectedFrame && (flat || type === "psd") && selectedFrame.total > 1) {
      notes.push(`Exports frame ${selectedFrame.index + 1} of ${selectedFrame.total}.`);
    }
    if (type === "psd") {
      notes.push(
        animated
          ? "Saves every layer of this frame for Photoshop, Krita, or Clip Studio."
          : "Saves every layer separately for Photoshop, Krita, or Clip Studio.",
      );
    } else if (type === "zip") {
      notes.push(
        animated
          ? "Saves every frame and all its layers as PNG files inside one ZIP."
          : "Saves every layer as its own PNG image (plus the finished picture) inside one ZIP.",
      );
    } else if (type === "gif") {
      notes.push("Saves every frame as a looping animated GIF.");
    } else if (type === "video") {
      const fmt = preferredVideoFormat();
      const article = fmt.label === "MP4" ? "an" : "a";
      notes.push(
        `Saves every frame as ${article} ${fmt.label} (${fmt.extension}) video. Plays once while recording.`,
      );
    }
    note.textContent = notes.join(" ");
    note.hidden = notes.length === 0;
  };
  clear.input.addEventListener("change", () => (choices.transparent = clear.input.checked));
  double.input.addEventListener("change", () => {
    choices.double = double.input.checked;
    refresh();
  });

  const types = allowed.map((type) => [type, EXPORT_TYPES[type].label] as [ExportType, string]);
  content.append(
    heading("Format"),
    segmented("Format", types, choices.type, (type) => {
      choices.type = type;
      refresh();
    }),
    clear.label,
    spaceHeading,
    spaceBar,
    double.label,
    size,
    note,
  );
  refresh();

  openModal({
    title: title ?? (animated ? "Export animation" : "Export drawing"),
    content,
    confirmLabel: "Save",
    onConfirm: () => {
      if (!customFormats) {
        const { type, double, gray } = choices;
        localStorage.setItem(KEY, JSON.stringify({ type, double, gray }));
      }
      onSave(choices);
    },
  });
}
