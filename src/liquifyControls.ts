// The liquify pen's settings: its five modes, thickness, and strength behind a button.
import {
  ENLARGE_ICON,
  ERASER_ICON,
  PUSH_ICON,
  SHRINK_ICON,
  SLIDERS_ICON,
  SMOOTH_ICON,
} from "./icons";
import type { LiquifyMode } from "./liquify";
import { MAX_LIQUIFY_SIZE, type LiquifySettings } from "./toolSettings";

const MODES: { mode: LiquifyMode; label: string; icon: string }[] = [
  { mode: "push", label: "Liquify", icon: PUSH_ICON },
  { mode: "shrink", label: "Shrink", icon: SHRINK_ICON },
  { mode: "enlarge", label: "Enlarge", icon: ENLARGE_ICON },
  { mode: "smooth", label: "Smoothen", icon: SMOOTH_ICON },
  { mode: "revert", label: "Revert", icon: ERASER_ICON },
];

function button(className: string, label: string, content: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.title = label;
  element.setAttribute("aria-label", label);
  element.innerHTML = content;
  return element;
}

/** A slider with its value shown, and − and + either side. */
function stepper(label: string, max: number, unit: string, onChange: (value: number) => void) {
  const element = document.createElement("div");
  element.className = "stepper";
  const title = document.createElement("span");
  title.textContent = label;
  const output = document.createElement("output");
  const input = document.createElement("input");
  input.type = "range";
  input.min = "1";
  input.max = String(max);
  input.setAttribute("aria-label", label);

  const set = (value: number) => {
    input.value = String(value);
    output.value = `${value}${unit}`;
  };
  const change = (value: number) => {
    const next = Math.min(max, Math.max(1, value));
    set(next);
    onChange(next);
  };
  input.addEventListener("input", () => change(input.valueAsNumber));
  const less = button("step", `Less ${label.toLowerCase()}`, "−");
  less.addEventListener("click", () => change(input.valueAsNumber - 1));
  const more = button("step", `More ${label.toLowerCase()}`, "+");
  more.addEventListener("click", () => change(input.valueAsNumber + 1));

  element.append(title, output, less, input, more);
  return { element, set };
}

export function createLiquifyControls(settings: LiquifySettings, onChange: () => void) {
  const element = document.createElement("div");
  element.className = "liquify";

  const bar = document.createElement("div");
  bar.className = "liquify-modes";
  const modes = MODES.map(({ mode, label, icon }) => {
    const choice = button("liquify-mode", label, icon);
    choice.addEventListener("click", () => {
      settings.mode = mode;
      refresh();
      onChange();
    });
    bar.append(choice);
    return { mode, label, choice };
  });
  const more = button("liquify-mode liquify-more", "Strength", SLIDERS_ICON);
  more.setAttribute("aria-expanded", "false");
  bar.append(more);

  const modeName = document.createElement("p");
  modeName.className = "liquify-name";

  const thickness = stepper("Thickness", MAX_LIQUIFY_SIZE, " px", (value) => {
    settings.size = value;
    onChange();
  });
  const strength = stepper("Strength", 100, " %", (value) => {
    settings.strength = value;
    onChange();
  });
  strength.element.hidden = true;
  more.addEventListener("click", () => {
    strength.element.hidden = !strength.element.hidden;
    more.setAttribute("aria-expanded", String(!strength.element.hidden));
  });

  element.append(bar, modeName, thickness.element, strength.element);

  function refresh(): void {
    for (const { mode, label, choice } of modes) {
      choice.setAttribute("aria-pressed", String(mode === settings.mode));
      if (mode === settings.mode) modeName.textContent = label;
    }
    thickness.set(settings.size);
    strength.set(settings.strength);
  }
  refresh();
  return { element, refresh };
}
