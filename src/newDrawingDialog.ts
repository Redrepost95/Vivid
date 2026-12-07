import { getSettings } from "./appSettings";
import { createNumberRow } from "./numberRow";
import { openModal } from "./modal";
import { createPresetList } from "./presetList";
import { PRESETS, VIDEO_PRESETS } from "./presets";

const MIN_SIZE = 1;
const SLIDER_MAX = 4096;
/** The textboxes can go past the slider, up to about the largest canvas browsers support. */
const MAX_SIZE = 16384;
const PREVIEW_SIZE = 200;

type Side = "width" | "height";

const clamp = (value: number) => Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(value)));

export interface NewDrawing {
  /** Blank means the next untitled name. */
  name: string;
  width: number;
  height: number;
  /** Frames per second, for animations. */
  fps: number;
  background: "white" | "light" | "dark";
}

export function openNewDrawingDialog(
  untitled: string,
  onCreate: (drawing: NewDrawing) => void,
  /** Asks about a frame rate too, and offers video shapes. */
  animation = false,
): void {
  const app = getSettings();
  const size: Record<Side, number> = animation
    ? { width: 1920, height: 1080 }
    : { width: app.canvas.defaultWidth, height: app.canvas.defaultHeight };
  let background = app.canvas.defaultBackground;
  const rate = createNumberRow("Frame rate", 1, 60, app.animation.defaultFps, "fps");

  const content = document.createElement("div");
  content.className = "new-drawing";

  const editor = document.createElement("div");
  editor.className = "size-editor";

  const preview = document.createElement("div");
  preview.className = "canvas-preview";
  const outline = document.createElement("div");
  outline.className = "canvas-outline";
  preview.append(outline);

  const sliders = {} as Record<Side, HTMLInputElement>;
  const boxes = {} as Record<Side, HTMLInputElement>;

  /** Redraws every control from `size`. `typing` is left alone so typing isn't disrupted. */
  const refresh = (typing?: HTMLInputElement) => {
    for (const side of ["width", "height"] as const) {
      sliders[side].value = String(size[side]); // the range input caps itself at SLIDER_MAX
      if (boxes[side] !== typing) boxes[side].value = String(size[side]);
    }
    const fallbackBox = window.innerWidth <= 768 || window.innerHeight <= 520 ? 114 : PREVIEW_SIZE;
    const maxW = preview.clientWidth ? preview.clientWidth - 20 : fallbackBox;
    const maxH = preview.clientHeight ? preview.clientHeight - 20 : fallbackBox;
    const maxBox = Math.max(64, Math.min(PREVIEW_SIZE, maxW, maxH));
    const scale = maxBox / Math.max(size.width, size.height);
    outline.style.width = `${Math.max(2, Math.round(size.width * scale))}px`;
    outline.style.height = `${Math.max(2, Math.round(size.height * scale))}px`;
  };

  const presets = createPresetList(
    ({ width, height }) => {
      size.width = width;
      size.height = height;
      refresh();
    },
    animation ? VIDEO_PRESETS : PRESETS,
  );

  const setByHand = (side: Side, value: number, typing?: HTMLInputElement) => {
    size[side] = clamp(value);
    presets.clearSelection();
    refresh(typing);
  };

  const createSliderRow = (side: Side, label: string): HTMLElement => {
    const row = document.createElement("div");
    row.className = "slider-row";

    const text = document.createElement("span");
    text.textContent = label;

    const stepButton = (symbol: string, step: number) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button step-button";
      button.textContent = symbol;
      button.setAttribute("aria-label", `${step > 0 ? "Increase" : "Decrease"} ${side}`);
      button.addEventListener("click", () => setByHand(side, size[side] + step));
      return button;
    };

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = String(MIN_SIZE);
    slider.max = String(SLIDER_MAX);
    slider.setAttribute("aria-label", `${side} slider`);
    slider.addEventListener("input", () => setByHand(side, slider.valueAsNumber));
    sliders[side] = slider;

    row.append(text, stepButton("−", -1), slider, stepButton("+", 1));
    return row;
  };

  const createBox = (side: Side): HTMLInputElement => {
    const box = document.createElement("input");
    box.type = "text";
    box.inputMode = "numeric";
    box.className = "size-box";
    box.setAttribute("aria-label", side);
    box.addEventListener("input", () => {
      box.value = box.value.replace(/\D/g, "");
      const value = Number(box.value);
      if (value >= MIN_SIZE && value <= MAX_SIZE) setByHand(side, value, box);
    });
    // On Enter or leaving the box, snap anything empty or out of range to a valid size.
    box.addEventListener("change", () => {
      if (box.value === "") refresh();
      else setByHand(side, Number(box.value));
    });
    boxes[side] = box;
    return box;
  };

  const boxRow = document.createElement("div");
  boxRow.className = "size-boxes";
  const times = document.createElement("span");
  times.textContent = "x";
  boxRow.append(createBox("width"), times, createBox("height"));

  const nameField = document.createElement("label");
  nameField.className = "text-field";
  const nameBox = document.createElement("input");
  nameBox.type = "text";
  nameBox.maxLength = 60;
  nameBox.autocomplete = "off";
  nameBox.autofocus = true;
  nameBox.placeholder = untitled;
  nameField.append(animation ? "Project Name" : "Drawing Name", nameBox);

  const bgField = document.createElement("div");
  bgField.className = "new-drawing-bg";
  const bgLabel = document.createElement("span");
  bgLabel.textContent = "Background";
  const bgGroup = document.createElement("div");
  bgGroup.className = "segmented";
  const bgBtns = (
    [
      ["white", "White"],
      ["light", "Light"],
      ["dark", "Dark"],
    ] as const
  ).map(([val, label]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.setAttribute("aria-pressed", String(val === background));
    btn.addEventListener("click", () => {
      background = val;
      for (const b of bgBtns) b.btn.setAttribute("aria-pressed", String(b.val === val));
    });
    bgGroup.append(btn);
    return { val, btn };
  });
  bgField.append(bgLabel, bgGroup);

  editor.append(
    nameField,
    preview,
    createSliderRow("width", "W"),
    createSliderRow("height", "H"),
    boxRow,
    bgField,
  );
  if (animation) editor.append(rate.element);
  content.append(editor, presets.element);
  refresh();

  const confirm = openModal({
    title: animation ? "New Animation" : "New Drawing",
    content,
    onConfirm: () =>
      onCreate({ name: nameBox.value.trim(), ...size, fps: rate.value(), background }),
  });
  const observer = new ResizeObserver(() => refresh());
  observer.observe(preview);
  window.requestAnimationFrame(() => refresh());
  confirm.closest("dialog")!.addEventListener("close", () => observer.disconnect());
}
