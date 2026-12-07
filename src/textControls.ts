// The text settings in the left panel.
import { createColourPicker } from "./colourPicker";
import { addInstalledFonts, allFonts, canListInstalledFonts, loadFont } from "./fonts";
import { ALIGN_CENTER_ICON, ALIGN_LEFT_ICON, ALIGN_RIGHT_ICON } from "./icons";
import { favouriteFonts, toggleFavouriteFont } from "./saved";
import type { TextTool } from "./textTool";
import type { TextAlign, TextStyle } from "./textRender";

type NumberKey = "size" | "strokeWidth" | "padX" | "padY" | "charSpacing" | "lineSpacing";

/** Sliders cover the usual range; the textbox accepts more. */
const NUMBERS: { key: NumberKey; label: string; min: number; slider: number; max: number }[] = [
  { key: "size", label: "Size", min: 4, slider: 400, max: 2000 },
  { key: "strokeWidth", label: "Stroke thickness", min: 0, slider: 40, max: 200 },
  { key: "padX", label: "Horizontal padding", min: 0, slider: 200, max: 2000 },
  { key: "padY", label: "Vertical padding", min: 0, slider: 200, max: 2000 },
  { key: "charSpacing", label: "Character spacing", min: -20, slider: 100, max: 500 },
  { key: "lineSpacing", label: "Line spacing", min: -50, slider: 200, max: 1000 },
];

function button(className: string, content: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.innerHTML = content;
  element.addEventListener("click", onClick);
  return element;
}

/** A slider with a textbox for exact values. */
function numberControl(
  label: string,
  min: number,
  sliderMax: number,
  max: number,
  onValue: (value: number) => void,
) {
  const element = document.createElement("div");
  element.className = "text-number";
  const title = document.createElement("span");
  title.textContent = label;
  const box = document.createElement("input");
  box.type = "text";
  box.inputMode = "numeric";
  box.autocomplete = "off";
  box.setAttribute("aria-label", label);
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = String(min);
  slider.max = String(sliderMax);
  slider.setAttribute("aria-label", `${label} slider`);

  let current = 0;
  const send = (value: number) => onValue(Math.round(Math.min(max, Math.max(min, value))));
  slider.addEventListener("input", () => send(slider.valueAsNumber));
  box.addEventListener("focus", () => box.select());
  box.addEventListener("change", () => {
    const value = Number.parseFloat(box.value);
    box.blur();
    if (Number.isFinite(value)) send(value);
    else box.value = String(current);
  });

  element.append(title, box, slider);
  return {
    element,
    set: (value: number) => {
      current = value;
      slider.value = String(value);
      if (document.activeElement !== box) box.value = String(value);
    },
  };
}

/** A swatch that unfolds the colour picker. */
function colourControl(label: string, initial: string, onPick: (hex: string) => void) {
  const element = document.createElement("div");
  element.className = "text-colour";
  const picker = createColourPicker(initial, (hex) => {
    swatch.style.background = hex;
    onPick(hex);
  });
  picker.element.hidden = true;
  const row = button("text-colour-row", `<span>${label}</span><i></i>`, () => {
    picker.element.hidden = !picker.element.hidden;
    row.setAttribute("aria-expanded", String(!picker.element.hidden));
  });
  row.setAttribute("aria-expanded", "false");
  const swatch = row.querySelector("i")!;
  element.append(row, picker.element);

  let current = initial;
  swatch.style.background = initial;
  return {
    element,
    set: (hex: string) => {
      swatch.style.background = hex;
      // Only a different colour moves the picker, so greys keep their hue.
      if (hex !== current) picker.set(hex);
      current = hex;
    },
  };
}

/** The font button, which unfolds a searchable list showing each name in its font. */
function fontControl(onPick: (family: string) => void) {
  const element = document.createElement("div");
  element.className = "text-font";
  const current = button("text-font-current", "", () => {
    panel.hidden = !panel.hidden;
    current.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) search.focus();
  });
  current.setAttribute("aria-expanded", "false");

  const panel = document.createElement("div");
  panel.className = "text-font-panel";
  panel.hidden = true;
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Search fonts";
  search.setAttribute("aria-label", "Search fonts");
  const list = document.createElement("ul");
  const status = document.createElement("p");
  let selected = "";

  // A font is only downloaded once its name scrolls into view.
  const seen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const item = entry.target as HTMLElement;
        const family = item.dataset.font!;
        seen.unobserve(item);
        loadFont(family)
          .then(() => (item.style.fontFamily = `"${family}", sans-serif`))
          .catch(() => item.classList.add("is-unavailable"));
      }
    },
    { root: list, rootMargin: "60px" },
  );

  const mark = () => {
    for (const item of list.querySelectorAll<HTMLElement>(".text-font-choice")) {
      item.setAttribute("aria-pressed", String(item.dataset.font === selected));
    }
  };
  const fill = () => {
    seen.disconnect();
    const wanted = search.value.trim().toLowerCase();
    const matches = allFonts().filter((family) => family.toLowerCase().includes(wanted));
    const favourites = favouriteFonts();
    const starred = matches.filter((family) => favourites.includes(family));

    const row = (family: string) => {
      const item = document.createElement("li");
      const choice = button("text-font-choice", "", () => onPick(family));
      choice.textContent = family;
      choice.dataset.font = family;
      const favourite = favourites.includes(family);
      const star = button("text-font-star", favourite ? "★" : "☆", () => favourited(family));
      star.title = favourite ? "Remove from favorites" : "Add to favorites";
      star.setAttribute("aria-label", `${star.title}: ${family}`);
      star.setAttribute("aria-pressed", String(favourite));
      item.append(choice, star);
      seen.observe(choice);
      return item;
    };
    const title = (text: string) => {
      const item = document.createElement("li");
      item.className = "text-font-title";
      item.textContent = text;
      return item;
    };
    // Favourites come first, in a group of their own.
    const others = matches.filter((family) => !favourites.includes(family));
    list.replaceChildren(
      ...(starred.length
        ? [title("Favorites"), ...starred.map(row), title("All fonts")]
        : []),
      ...others.map(row),
    );
    status.textContent = `${matches.length} ${matches.length === 1 ? "font" : "fonts"}`;
    mark();
  };
  const favourited = (family: string) => {
    toggleFavouriteFont(family);
    const { scrollTop } = list;
    fill();
    list.scrollTop = scrollTop;
  };
  search.addEventListener("input", fill);
  panel.append(search, list, status);

  if (canListInstalledFonts()) {
    const mine = button("button", "Add fonts from this PC", () => {
      addInstalledFonts()
        .then((count) => {
          fill();
          mine.textContent = `Added ${count} from this PC`;
        })
        .catch(() => (mine.textContent = "The browser didn't allow that"));
    });
    panel.append(mine);
  }

  element.append(current, panel);
  fill();
  return {
    element,
    toggleFavourite: () => favourited(selected),
    set: (family: string) => {
      if (family === selected) return;
      selected = family;
      current.textContent = family;
      loadFont(family)
        .then(() => (current.style.fontFamily = `"${family}", sans-serif`))
        .catch(console.error);
      mark();
    },
  };
}

export function createTextControls(initial: TextStyle, getTool: () => TextTool) {
  const element = document.createElement("div");
  element.className = "text-controls";
  const change = (values: Partial<TextStyle>) => getTool().restyle(values);

  const hint = document.createElement("p");
  hint.className = "transform-hint";
  hint.textContent = "Click the canvas to type. Enter applies, Shift+Enter makes a new line.";

  const font = fontControl((family) => change({ font: family }));

  const group = <T extends string>(
    choices: { value: T; label: string; content: string }[],
    onPick: (value: T) => void,
  ) => {
    const bar = document.createElement("div");
    bar.className = "segmented";
    const buttons = choices.map(({ value, label, content }) => {
      const choice = button("", content, () => onPick(value));
      choice.title = label;
      choice.setAttribute("aria-label", label);
      bar.append(choice);
      return { value, choice };
    });
    return {
      element: bar,
      set: (selected: T) => {
        for (const entry of buttons) {
          entry.choice.setAttribute("aria-pressed", String(entry.value === selected));
        }
      },
    };
  };
  const align = group<TextAlign>(
    [
      { value: "left", label: "Align left", content: ALIGN_LEFT_ICON },
      { value: "center", label: "Align middle", content: ALIGN_CENTER_ICON },
      { value: "right", label: "Align right", content: ALIGN_RIGHT_ICON },
    ],
    (value) => change({ align: value }),
  );
  const direction = group<"across" | "down">(
    [
      { value: "across", label: "Horizontal text", content: "Horizontal" },
      { value: "down", label: "Vertical text", content: "Vertical" },
    ],
    (value) => change({ vertical: value === "down" }),
  );

  const colour = colourControl("Color", initial.colour, (hex) => change({ colour: hex }));
  const stroke = colourControl("Stroke", initial.strokeColour, (hex) =>
    change({ strokeColour: hex }),
  );

  const numbers = NUMBERS.map(({ key, label, min, slider, max }) => ({
    key,
    control: numberControl(label, min, slider, max, (value) => change({ [key]: value })),
  }));
  const [size, strokeWidth, ...rest] = numbers.map(({ control }) => control.element);

  element.append(
    hint,
    font.element,
    align.element,
    direction.element,
    size,
    colour.element,
    stroke.element,
    strokeWidth,
    ...rest,
  );

  /** Makes every control match the box in hand. */
  function refresh(): void {
    const style = getTool().style();
    font.set(style.font);
    align.set(style.align);
    direction.set(style.vertical ? "down" : "across");
    colour.set(style.colour);
    stroke.set(style.strokeColour);
    for (const { key, control } of numbers) control.set(style[key]);
  }

  const openFonts = () => {
    const toggle = font.element.querySelector<HTMLButtonElement>(".text-font-current")!;
    if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
    else font.element.querySelector<HTMLInputElement>('input[type="search"]')!.focus();
  };

  return { element, refresh, openFonts, toggleFavourite: font.toggleFavourite };
}
