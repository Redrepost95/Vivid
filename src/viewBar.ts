// The second bar on the canvas screen: sliders and textboxes for zoom and rotation.

export interface ViewState {
  /** Screen pixels per canvas pixel. */
  scale: number;
  /** Degrees clockwise, above -180 and up to 180. */
  angle: number;
}

export interface ViewBarOptions {
  /** The smallest and largest scale allowed. */
  scaleRange: () => [number, number];
  onZoom: (scale: number) => void;
  onRotate: (angle: number) => void;
}

export interface ViewBar {
  element: HTMLElement;
  /** Makes the controls match the view. */
  show: (state: ViewState) => void;
}

/** Zoom spans a huge range, so its slider moves by ratios rather than fixed amounts. */
const ZOOM_STEPS = 1000;

interface Control {
  group: HTMLElement;
  slider: HTMLInputElement;
  box: HTMLInputElement;
}

function createControl(
  label: string,
  unit: string,
  min: number,
  max: number,
  onSlide: (value: number) => void,
  onType: (value: number) => void,
): Control {
  const group = document.createElement("div");
  group.className = "view-control";

  const name = document.createElement("span");
  name.textContent = label;

  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = String(min);
  slider.max = String(max);
  slider.setAttribute("aria-label", `${label} slider`);
  slider.addEventListener("input", () => onSlide(slider.valueAsNumber));

  const box = document.createElement("input");
  box.type = "text";
  box.inputMode = "decimal";
  box.className = "view-box";
  box.autocomplete = "off";
  box.setAttribute("aria-label", `${label} in ${unit === "%" ? "percent" : "degrees"}`);
  box.addEventListener("focus", () => box.select());
  // Applied on Enter or on leaving the box. Anything that isn't a number is dropped.
  box.addEventListener("change", () => {
    const value = Number.parseFloat(box.value);
    box.blur(); // so the box shows what was actually applied
    onType(value);
  });

  const suffix = document.createElement("span");
  suffix.textContent = unit;

  group.append(name, slider, box, suffix);
  return { group, slider, box };
}

export function createViewBar({ scaleRange, onZoom, onRotate }: ViewBarOptions): ViewBar {
  let current: ViewState = { scale: 1, angle: 0 };

  const zoom = createControl(
    "Zoom",
    "%",
    0,
    ZOOM_STEPS,
    (step) => {
      const [min, max] = scaleRange();
      onZoom(min * (max / min) ** (step / ZOOM_STEPS));
    },
    (percent) => onZoom(Number.isFinite(percent) ? percent / 100 : current.scale),
  );
  const rotation = createControl("Rotation", "°", -180, 180, onRotate, (degrees) =>
    onRotate(Number.isFinite(degrees) ? degrees : current.angle),
  );

  const element = document.createElement("div");
  element.className = "view-bar";
  element.append(zoom.group, rotation.group);

  const show = (state: ViewState) => {
    current = state;
    const [min, max] = scaleRange();
    zoom.slider.value = String((Math.log(state.scale / min) / Math.log(max / min)) * ZOOM_STEPS);
    rotation.slider.value = String(state.angle);
    // A box being typed in is left alone.
    if (document.activeElement !== zoom.box) {
      zoom.box.value = String(Number((state.scale * 100).toFixed(1)));
    }
    if (document.activeElement !== rotation.box) {
      rotation.box.value = String(Number(state.angle.toFixed(1)));
    }
  };

  return { element, show };
}
