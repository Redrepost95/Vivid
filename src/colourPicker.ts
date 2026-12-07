// A hue slider, a saturation and brightness square, a hex box and preset colours.
import { hint } from "./hotkeys";
import { COLOURS_CHANGED, presetColours, removeColour, saveColour } from "./saved";

export interface ColourPicker {
  element: HTMLElement;
  /** Shows a colour chosen elsewhere. */
  set: (hex: string) => void;
}

interface Hsv {
  h: number;
  s: number;
  v: number;
}

function toHex({ h, s, v }: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

/** Greys have no hue of their own, so they keep the one passed in. */
function toHsv(hex: string, hueForGrey: number): Hsv {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  let h = hueForGrey;
  if (range > 0) {
    if (max === r) h = ((g - b) / range + 6) % 6;
    else if (max === g) h = (b - r) / range + 2;
    else h = (r - g) / range + 4;
    h *= 60;
  }
  return { h, s: max === 0 ? 0 : range / max, v: max };
}

export function createColourPicker(
  initial: string,
  onPick: (hex: string) => void,
): ColourPicker {
  let colour = toHsv(initial, 210);
  /** Exactly the colour showing, which the sliders alone can only approximate. */
  let shown = initial;

  const element = document.createElement("div");
  element.className = "picker";
  const heading = document.createElement("h2");
  heading.textContent = "Colour";

  const square = document.createElement("div");
  square.className = "picker-square";
  const dot = document.createElement("i");
  square.append(dot);

  const hue = document.createElement("input");
  hue.type = "range";
  hue.min = "0";
  hue.max = "359";
  hue.className = "picker-hue";
  hue.setAttribute("aria-label", "Hue");

  const box = document.createElement("input");
  box.type = "text";
  box.maxLength = 7;
  box.className = "picker-hex";
  box.autocomplete = "off";
  box.spellcheck = false;
  box.setAttribute("aria-label", "Hex colour");

  const draw = (hex = toHex(colour)) => {
    square.style.background = `linear-gradient(transparent, #000), linear-gradient(90deg, #fff, hsl(${colour.h} 100% 50%))`;
    dot.style.left = `${colour.s * 100}%`;
    dot.style.top = `${(1 - colour.v) * 100}%`;
    hue.value = String(Math.round(colour.h));
    box.value = hex;
    shown = hex;
  };
  const choose = () => {
    draw();
    onPick(toHex(colour));
  };

  const pickFromSquare = (event: PointerEvent) => {
    const bounds = square.getBoundingClientRect();
    const unit = (n: number) => Math.min(1, Math.max(0, n));
    colour.s = unit((event.clientX - bounds.left) / bounds.width);
    colour.v = 1 - unit((event.clientY - bounds.top) / bounds.height);
    choose();
  };
  square.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    square.setPointerCapture(event.pointerId);
    pickFromSquare(event);
  });
  square.addEventListener("pointermove", (event) => {
    if (square.hasPointerCapture(event.pointerId)) pickFromSquare(event);
  });
  hue.addEventListener("input", () => {
    colour.h = hue.valueAsNumber;
    choose();
  });
  box.addEventListener("change", () => {
    const typed = box.value.trim().replace(/^#?/, "#").toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(typed)) {
      colour = toHsv(typed, colour.h);
      draw(typed);
      onPick(typed);
    } else {
      draw();
    }
  });

  const presets = document.createElement("div");
  presets.className = "picker-presets";
  const tile = (className: string, label: string, onClick: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", onClick);
    return button;
  };
  const drawPresets = () => {
    const swatches = presetColours().map((hex) => {
      const swatch = tile("preset-colour", `${hex} (right-click to remove)`, () => {
        colour = toHsv(hex, colour.h);
        draw(hex);
        onPick(hex);
      });
      swatch.style.background = hex;
      swatch.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        removeColour(hex);
      });
      return swatch;
    });
    const save = tile("preset-save", `Save this colour (${hint("saveColour")})`, () =>
      saveColour(shown),
    );
    save.textContent = "+";
    presets.replaceChildren(...swatches, save);
  };
  drawPresets();
  // Every picker follows the same list, until its screen has gone.
  let onScreen = false;
  const follow = () => {
    if (element.isConnected) {
      onScreen = true;
      drawPresets();
    } else if (onScreen) {
      window.removeEventListener(COLOURS_CHANGED, follow);
    }
  };
  window.addEventListener(COLOURS_CHANGED, follow);

  element.append(heading, square, hue, box, presets);
  draw(initial);

  return {
    element,
    set: (hex) => {
      colour = toHsv(hex, colour.h);
      draw(hex);
    },
  };
}
