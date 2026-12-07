// The transform tool's settings in the left panel.
import { MESH_ICON, PERSPECTIVE_ICON, SCALE_ICON } from "./icons";
import { saveToolSettings, type ToolSettings } from "./toolSettings";
import type { Transform } from "./transform";
import type { TransformMode } from "./transformShapes";
import { INTERPOLATIONS, type Interpolation } from "./warpRender";

const MODES: { mode: TransformMode; label: string; icon: string }[] = [
  { mode: "scale", label: "Scale", icon: SCALE_ICON },
  { mode: "perspective", label: "Perspective", icon: PERSPECTIVE_ICON },
  { mode: "mesh", label: "Mesh", icon: MESH_ICON },
];
const MAX_DIVISIONS = 8;
const MAX_COPIES = 10;

function button(className: string, content: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.innerHTML = content;
  element.addEventListener("click", onClick);
  return element;
}

/** A labelled number with − and + and a slider. */
function stepper(label: string, unit: string, onInput: (value: number) => void) {
  const element = document.createElement("div");
  element.className = "stepper";
  const title = document.createElement("span");
  title.textContent = label;
  const output = document.createElement("output");
  const input = document.createElement("input");
  input.type = "range";
  input.setAttribute("aria-label", label);
  let limits = { min: 0, max: 100 };
  let current = 0;

  const send = (value: number) => onInput(Math.min(limits.max, Math.max(limits.min, value)));
  input.addEventListener("input", () => send(input.valueAsNumber));
  const less = button("step", "−", () => send(current - 1));
  less.setAttribute("aria-label", `Less ${label}`);
  const more = button("step", "+", () => send(current + 1));
  more.setAttribute("aria-label", `More ${label}`);
  element.append(title, output, less, input, more);

  return {
    element,
    set: (value: number, min: number, max: number) => {
      limits = { min, max };
      current = Math.round(value);
      input.min = String(min);
      input.max = String(max);
      input.value = String(current);
      output.value = `${current}${unit}`;
    },
    disable: (disabled: boolean) => {
      input.disabled = less.disabled = more.disabled = disabled;
    },
  };
}

function checkbox(label: string, onChange: (checked: boolean) => void) {
  const element = document.createElement("label");
  element.className = "setting-check";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.addEventListener("change", () => onChange(input.checked));
  element.append(input, label);
  return { element, input };
}

export function createTransformControls(
  settings: ToolSettings,
  getTransform: () => Transform,
  size: { width: number; height: number },
) {
  const options = settings.transform;
  const element = document.createElement("div");
  element.className = "transform-controls";

  /** `rebuild` when the change means starting the transform over. */
  const apply = (rebuild = false) => {
    saveToolSettings(settings);
    getTransform().update(rebuild);
  };

  const modeBar = document.createElement("div");
  modeBar.className = "segmented";
  const modes = MODES.map(({ mode, label, icon }) => {
    const choice = button("transform-mode", `${icon}<span>${label}</span>`, () => {
      options.mode = mode;
      apply(true);
    });
    modeBar.append(choice);
    return { mode, choice };
  });

  const hint = document.createElement("p");
  hint.className = "transform-hint";

  const place = (values: Parameters<Transform["place"]>[0]) => getTransform().place(values);
  const moveX = stepper("Move X", " px", (x) => place({ x }));
  const moveY = stepper("Move Y", " px", (y) => place({ y }));
  const scale = stepper("Size", " %", (percent) => place({ scale: percent / 100 }));
  const angle = stepper("Angle", "°", (degrees) => place({ angle: degrees }));

  const perspective = checkbox("Free corners (perspective)", (checked) => {
    options.perspective = checked;
    apply();
  });

  const divisionX = stepper("Division X", "", (value) => {
    options.divisionX = value;
    apply(true);
  });
  const divisionY = stepper("Division Y", "", (value) => {
    options.divisionY = value;
    apply(true);
  });
  const smoothness = stepper("Smoothness", " %", (value) => {
    options.smoothness = value;
    apply();
  });

  const repeat = checkbox("Repeat (copies side by side)", (checked) => {
    getTransform().setRepeating(checked);
  });
  const setCopies = (x: number, y: number) => {
    getTransform().setCopies(x, y);
    saveToolSettings(settings);
  };
  const copiesX = stepper("Copies across", "", (x) => setCopies(x, options.repeatY));
  const copiesY = stepper("Copies down", "", (y) => setCopies(options.repeatX, y));

  const filterRow = document.createElement("label");
  filterRow.className = "transform-field";
  const filter = document.createElement("select");
  for (const { value, label } of INTERPOLATIONS) filter.add(new Option(label, value));
  filter.addEventListener("change", () => {
    options.interpolation = filter.value as Interpolation;
    apply();
  });
  filterRow.append("Interpolation", filter);

  const targetRow = document.createElement("div");
  targetRow.className = "transform-field";
  const targetBar = document.createElement("div");
  targetBar.className = "segmented";
  const targets = (["layer", "canvas"] as const).map((target) => {
    const label = target === "layer" ? "Current layer" : "Canvas";
    const choice = button("transform-target", label, () => {
      options.target = target;
      apply(true);
    });
    targetBar.append(choice);
    return { target, choice };
  });
  targetRow.append("Target", targetBar);

  const frame = checkbox("Show frame around object", (checked) => {
    options.aroundObject = checked;
    apply(true);
  });

  const footer = document.createElement("div");
  footer.className = "transform-footer";
  const confirm = button("button", "Confirm", () => getTransform().confirm());
  const cancel = button("button", "Cancel", () => getTransform().cancel());
  footer.append(confirm, cancel);

  const scaleGroup = [moveX, moveY, scale, angle].map((control) => control.element);
  const meshGroup = [divisionX, divisionY, smoothness].map((control) => control.element);
  element.append(
    modeBar,
    hint,
    ...scaleGroup,
    perspective.element,
    ...meshGroup,
    repeat.element,
    copiesX.element,
    copiesY.element,
    filterRow,
    targetRow,
    frame.element,
    footer,
  );

  /** Makes every control match the settings and the transform's state. */
  function refresh(): void {
    const transform = getTransform();
    const pending = transform.pending();
    const { mode } = options;

    // These would throw away what has been done, so they wait for Confirm or Cancel.
    for (const entry of modes) {
      entry.choice.setAttribute("aria-pressed", String(entry.mode === mode));
      entry.choice.disabled = pending;
    }
    for (const entry of targets) {
      entry.choice.setAttribute("aria-pressed", String(entry.target === options.target));
      entry.choice.disabled = pending;
    }
    frame.input.checked = options.aroundObject;
    frame.input.disabled = pending;
    divisionX.disable(pending);
    divisionY.disable(pending);

    for (const node of scaleGroup) node.hidden = mode !== "scale";
    for (const node of meshGroup) node.hidden = mode !== "mesh";
    perspective.element.hidden = mode !== "perspective";
    hint.textContent = {
      scale: "Drag inside to move, a corner to resize, the top knob to rotate (Ctrl snaps).",
      perspective: "Drag any of the eight dots to stretch. Drag inside to move.",
      mesh: "Drag the dots to bend. Drag inside to move.",
    }[mode];

    const placement = transform.placement();
    moveX.set(placement.x, -size.width, size.width);
    moveY.set(placement.y, -size.height, size.height);
    scale.set(placement.scale * 100, 1, 400);
    angle.set(placement.angle, -180, 180);
    perspective.input.checked = options.perspective;
    divisionX.set(options.divisionX, 1, MAX_DIVISIONS);
    divisionY.set(options.divisionY, 1, MAX_DIVISIONS);
    smoothness.set(options.smoothness, 0, 100);
    filter.value = options.interpolation;

    const repeating = transform.repeating();
    const allowed = transform.canRepeat();
    repeat.input.checked = repeating;
    repeat.input.disabled = !allowed;
    copiesX.element.hidden = copiesY.element.hidden = !repeating;
    copiesX.set(options.repeatX, 1, MAX_COPIES);
    copiesY.set(options.repeatY, 1, MAX_COPIES);
    copiesX.disable(!allowed);
    copiesY.disable(!allowed);

    confirm.disabled = cancel.disabled = !pending;
  }

  return { element, refresh };
}
